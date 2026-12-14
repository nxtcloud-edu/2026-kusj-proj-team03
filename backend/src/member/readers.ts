import { isConsentValid } from '../../shared/memberConsent'
import type { ConsentPolicy, ConsentRecord, ConsentState } from '../../shared/memberConsent'
import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import type { RecordByKind } from '../../shared/memberRecords'
import { KIND_PREFIX } from '../../shared/memberRecords'
import type { Item, ItemKey, QueryParams, QueryResult } from './inMemoryRecordStore'
import { SK, decodeCursor, encodeCursor, idToSk, skToId, userPk } from './keys'
import type {
  OwnerListQuery,
  OwnerReader,
  PersonalizationQuery,
  RecordItem,
  VerifiedActivityInput,
} from './recordStore'
import type { MemberContext } from './auth/context'

/**
 * 읽기 계층 (design 3.6). `OwnerReader`(동의 검사 없음)와 `PersonalizationReader`(목적별 동의 검증)를
 * 분리해 구현한다. 둘 다 아래 `ReadTable`만 알며, `InMemoryTable`과 이후 DynamoDB 어댑터가 이를 구현한다.
 */

/** 읽기에 필요한 최소 테이블 접근. `consistentRead`는 DynamoDB의 `ConsistentRead`에 대응한다. */
export interface ReadTable {
  getItem(key: ItemKey, opts?: { consistentRead?: boolean }): Promise<Item | undefined>
  query(params: QueryParams & { consistentRead?: boolean }): Promise<QueryResult>
}

export type ReaderDeps = {
  table: ReadTable
  policy: ConsentPolicy
  /** 만료 판정 기준 시각. 테스트에서 고정한다. */
  now?: () => Date
}

// ---- purge 판정 (순수 함수) ----

export type PurgeEntry = {
  kind: RecordKind | 'all'
  from: string | null
  to: string | null
  cutoff: string
}
export type Purges = Readonly<Record<string, PurgeEntry>>

/** 정렬 키 최댓값 쪽 경계. 본문(날짜 뒤)에는 `T`, `#`, 숫자만 오므로 DEL 문자가 항상 더 크다. */
const SK_UPPER = '\u007f'

/** purge 범위(`from`/`to`, 양끝 포함 날짜)를 종류의 정렬 키 범위로 바꾼다. 본문이 날짜로 시작하는 것에 기댄다. */
export function scopeToSkRange(kind: RecordKind, from: string | null, to: string | null): { skFrom: string; skTo: string } {
  const prefix = KIND_PREFIX[kind]
  return { skFrom: `${prefix}${from ?? ''}`, skTo: `${prefix}${to ?? ''}${SK_UPPER}` }
}

/** 활성 purge 중 하나라도 종류와 범위가 맞고 `createdAt <= cutoff`이면 true. */
export function isHiddenByPurge(purges: Purges, kind: RecordKind, sk: string, createdAt: string): boolean {
  return Object.values(purges).some((p) => {
    if (p.kind !== 'all' && p.kind !== kind) return false
    const { skFrom, skTo } = scopeToSkRange(kind, p.from, p.to)
    return sk >= skFrom && sk <= skTo && createdAt <= p.cutoff
  })
}

// ---- META 해석 ----

type AccountView = {
  exists: boolean
  deleting: boolean
  tomb: boolean
  consent: ConsentState | null
  purges: Purges
}

const NO_CONSENT: ConsentRecord = { granted: false, textVersion: null, changedAt: null }

function toConsent(v: unknown): ConsentRecord {
  if (typeof v !== 'object' || v === null) return { ...NO_CONSENT }
  const r = v as Record<string, unknown>
  return {
    granted: r.granted === true,
    textVersion: typeof r.textVersion === 'string' ? r.textVersion : null,
    changedAt: typeof r.changedAt === 'string' ? r.changedAt : null,
  }
}

function toPurges(v: unknown): Purges {
  if (typeof v !== 'object' || v === null) return {}
  const out: Record<string, PurgeEntry> = {}
  for (const [key, raw] of Object.entries(v)) {
    const p = raw as Record<string, unknown> | null
    if (!p || typeof p.cutoff !== 'string') continue
    const kind = p.kind
    if (kind !== 'all' && !(RECORD_KINDS as readonly unknown[]).includes(kind)) continue
    out[key] = {
      kind: kind as PurgeEntry['kind'],
      from: typeof p.from === 'string' ? p.from : null,
      to: typeof p.to === 'string' ? p.to : null,
      cutoff: p.cutoff,
    }
  }
  return out
}

function toAccount(metaItem: Item | undefined, tomb: Item | undefined): AccountView {
  return {
    exists: metaItem !== undefined,
    deleting: metaItem?.state === 'DELETING',
    tomb: tomb !== undefined,
    consent: metaItem
      ? { storage: toConsent(metaItem.storage), analysis: toConsent(metaItem.analysis), rev: typeof metaItem.rev === 'number' ? metaItem.rev : 0 }
      : null,
    purges: metaItem ? toPurges(metaItem.purges) : {},
  }
}

// ---- 항목 변환과 가시성 ----

const STRIPPED = new Set(['pk', 'sk', 'schemaVersion', 'createdAt', 'expiresAt'])

function toRecordItem(kind: RecordKind, item: Item): RecordItem {
  const data: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(item)) if (!STRIPPED.has(k)) data[k] = v
  return {
    kind,
    id: skToId(kind, item.sk),
    createdAt: item.createdAt as string,
    data: data as RecordByKind[typeof kind],
  } as RecordItem
}

function isVisible(item: Item, kind: RecordKind, purges: Purges, nowSec: number): boolean {
  if (typeof item.expiresAt === 'number' && item.expiresAt <= nowSec) return false
  if (typeof item.createdAt !== 'string') return false
  return !isHiddenByPurge(purges, kind, item.sk, item.createdAt)
}

/** 목록 한 번이 읽는 페이지 수의 상한(시간 예산 대용). 넘으면 거기까지 읽은 지점의 커서를 돌려준다. */
const MAX_PAGES = 20

export type PersonalizationResult =
  | { ok: true; verified: VerifiedActivityInput; items: RecordItem[] }
  | { ok: false; missing: Array<'storage' | 'analysis'> }

export type MemberReaders = OwnerReader & {
  /** `PersonalizationReader`를 만족하는 더 좁은 반환 타입. 통과 시 보이는 항목도 돌려준다(추천 모듈이 요약을 만든다). */
  listForPersonalization(
    ctx: MemberContext,
    purpose: 'RULE_PERSONALIZATION' | 'AI_ANALYSIS',
    q: PersonalizationQuery,
  ): Promise<PersonalizationResult>
}

export function createReaders(deps: ReaderDeps): MemberReaders {
  const { table, policy } = deps
  const now = deps.now ?? (() => new Date())

  async function readAccount(ctx: MemberContext): Promise<AccountView> {
    const pk = userPk(ctx.userId)
    const [meta, tomb] = await Promise.all([
      table.getItem({ pk, sk: SK.meta }, { consistentRead: true }),
      table.getItem({ pk, sk: SK.tomb }, { consistentRead: true }),
    ])
    return toAccount(meta, tomb)
  }

  /** 한 종류를 `skFrom..skTo` 범위에서 최신순으로 읽어 보이는 항목만 모은다. */
  async function readKind(
    pk: string,
    kind: RecordKind,
    range: { from?: string; to?: string },
    purges: Purges,
    nowSec: number,
    limit: number | null,
    startSk: string | null,
  ): Promise<{ items: RecordItem[]; nextSk: string | null }> {
    const { skFrom, skTo } = scopeToSkRange(kind, range.from ?? null, range.to ?? null)
    const out: RecordItem[] = []
    let start: ItemKey | undefined = startSk ? { pk, sk: startSk } : undefined
    for (let page = 0; page < MAX_PAGES; page++) {
      const res: QueryResult = await table.query({
        pk,
        skFrom,
        skTo,
        ascending: false,
        limit: limit ?? 100,
        exclusiveStartKey: start,
        consistentRead: true,
      })
      for (let i = 0; i < res.items.length; i++) {
        const row = res.items[i] as Item
        if (!isVisible(row, kind, purges, nowSec)) continue
        out.push(toRecordItem(kind, row))
        if (limit !== null && out.length === limit) {
          const more = i < res.items.length - 1 || res.lastEvaluatedKey !== undefined
          return { items: out, nextSk: more ? row.sk : null }
        }
      }
      if (!res.lastEvaluatedKey) return { items: out, nextSk: null }
      start = res.lastEvaluatedKey
    }
    return { items: out, nextSk: start ? start.sk : null }
  }

  return {
    async listForOwner(ctx, q: OwnerListQuery) {
      const account = await readAccount(ctx)
      if (!account.exists) return { items: [], nextCursor: null }
      const pk = userPk(ctx.userId)
      const nowSec = Math.floor(now().getTime() / 1000)
      const range = { from: q.from, to: q.to }

      if (q.kind === 'all') {
        // 내보내기용: 모든 종류를 끝까지 읽는다. `limit`과 `cursor`는 쓰지 않는다.
        const items: RecordItem[] = []
        for (const kind of RECORD_KINDS) {
          const r = await readKind(pk, kind, range, account.purges, nowSec, null, null)
          items.push(...r.items)
        }
        items.sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1))
        return { items, nextCursor: null }
      }

      let startSk: string | null = null
      if (q.cursor !== undefined && q.cursor !== null) {
        startSk = decodeCursor(q.cursor, q.kind, range)
        if (startSk === null) throw new Error('invalid cursor')
      }
      const r = await readKind(pk, q.kind, range, account.purges, nowSec, q.limit, startSk)
      return { items: r.items, nextCursor: r.nextSk === null ? null : encodeCursor(r.nextSk) }
    },

    async getForOwner(ctx, kind, id) {
      const sk = idToSk(kind, id)
      if (sk === null) return { found: false }
      const pk = userPk(ctx.userId)
      const [meta, item] = await Promise.all([
        table.getItem({ pk, sk: SK.meta }, { consistentRead: true }),
        table.getItem({ pk, sk }, { consistentRead: true }),
      ])
      if (!item) return { found: false }
      const purges = toAccount(meta, undefined).purges
      if (!isVisible(item, kind, purges, Math.floor(now().getTime() / 1000))) return { found: false }
      return { found: true, item: toRecordItem(kind, item) }
    },

    async listForPersonalization(ctx, purpose, q): Promise<PersonalizationResult> {
      // `purpose`는 여기서만 쓰인다. 호출자는 동의 상태를 넘길 수 없다 (design 3.6의 4).
      const required: Array<'storage' | 'analysis'> = purpose === 'AI_ANALYSIS' ? ['storage', 'analysis'] : ['storage']

      const account = await readAccount(ctx)
      if (account.tomb || account.deleting || account.consent === null) return { ok: false, missing: required }

      const minimum = policy.minimumTextVersion
      const missing = required.filter((k) => !isConsentValid(account.consent![k], minimum[k]))
      if (missing.length > 0) return { ok: false, missing }

      const pk = userPk(ctx.userId)
      const nowSec = Math.floor(now().getTime() / 1000)
      const kinds = q.kinds ?? RECORD_KINDS
      const items: RecordItem[] = []
      for (const kind of kinds) {
        const r = await readKind(pk, kind, { from: q.from, to: q.to }, account.purges, nowSec, null, null)
        items.push(...r.items)
      }
      const verified = { purpose, verifiedAt: now().toISOString() } as unknown as VerifiedActivityInput
      return { ok: true, verified, items }
    },
  }
}
