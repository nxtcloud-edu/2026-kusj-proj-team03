import type { ConsentKind, ConsentState } from '../../../shared/memberConsent'
import type { RecordKind } from '../../../shared/memberContract'
import { MAJOR_ARCANA } from '../../../shared/tarot/majorArcana'
import { consentStateOf } from '../accountState'
import type { MemberContext } from '../auth/context'
import type { Item } from '../inMemoryRecordStore'
import { SK, userPk } from '../keys'
import type { OwnerReader, RecordItem } from '../recordStore'
import type { ReadTable } from '../readers'

/**
 * `GET /me/export` (design 6.3, 요구사항 12.1~12.3, 12.7, 11.8). 본인의 모든 기록과 동의 이력을 JSON 하나로 돌려준다.
 *
 * - 동의를 요구하지 않는다. 저장 동의를 철회했어도 본인 기록은 내려받을 수 있다.
 * - 기록은 `listForOwner`로만 읽는다. 활성 purge 범위의 기록과 만료된 기록은 그 읽기가 제외한다.
 * - `pk`, `sk`, `expiresAt`, `schemaVersion`, `TOMB`, `PENDING`은 내보내지 않는다. 이메일은 서버가 갖고 있지 않다.
 * - 계정 상태 게이트(`DELETING`, `TOMB`)는 핸들러가 이미 적용한다.
 */

export const EXPORT_VERSION = 1

export type ExportDeps = {
  table: ReadTable
  reader: Pick<OwnerReader, 'listForOwner'>
  /** ISO 8601 UTC 현재 시각 */
  now: () => string
}

export type ExportResponse = { statusCode: number; headers: Record<string, string>; body: string }

type ExportConsentHistory = { kind: ConsentKind; granted: boolean; textVersion: string; changedAt: string }

const HISTORY_PAGE = 100
/** 이력 읽기 페이지 수의 상한. 동의는 사람이 바꾸는 값이라 이 수를 넘기 어렵다. */
const HISTORY_MAX_PAGES = 100

const CARD_NAME = new Map<number, string>(MAJOR_ARCANA.map((c) => [c.id, c.name]))

function toHistory(row: Item): ExportConsentHistory | null {
  if ((row.kind !== 'storage' && row.kind !== 'analysis') || typeof row.granted !== 'boolean') return null
  if (typeof row.textVersion !== 'string' || typeof row.changedAt !== 'string') return null
  return { kind: row.kind, granted: row.granted, textVersion: row.textVersion, changedAt: row.changedAt }
}

async function readHistory(table: ReadTable, pk: string): Promise<ExportConsentHistory[]> {
  const out: ExportConsentHistory[] = []
  let start: { pk: string; sk: string } | undefined
  for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
    const res = await table.query({
      pk,
      skPrefix: SK.consentPrefix,
      ascending: true,
      limit: HISTORY_PAGE,
      exclusiveStartKey: start,
      consistentRead: true,
    })
    for (const row of res.items) {
      const entry = toHistory(row)
      if (entry) out.push(entry)
    }
    if (!res.lastEvaluatedKey) break
    start = res.lastEvaluatedKey
  }
  return out
}

function slim(state: ConsentState) {
  const pick = (r: ConsentState['storage']) => ({ granted: r.granted, textVersion: r.textVersion, changedAt: r.changedAt })
  return { storage: pick(state.storage), analysis: pick(state.analysis) }
}

function cardNameOf(cardId: unknown): string | null {
  return typeof cardId === 'number' ? (CARD_NAME.get(cardId) ?? null) : null
}

/** 기록 하나를 내보내기 모양으로 바꾼다. 저장소 내부 값은 이미 읽기 계층이 제거했다. */
function toExported(item: RecordItem): Record<string, unknown> {
  const data = item.data as Record<string, unknown>
  const named = 'cardId' in data ? { cardName: cardNameOf(data.cardId) } : {}
  return { id: item.id, createdAt: item.createdAt, ...data, ...named }
}

export async function exportMe(deps: ExportDeps, ctx: MemberContext): Promise<ExportResponse> {
  const pk = userPk(ctx.userId)
  const metaItem = await deps.table.getItem({ pk, sk: SK.meta }, { consistentRead: true })
  const consent = consentStateOf(metaItem)
  const history = metaItem === undefined ? [] : await readHistory(deps.table, pk)

  const { items } = await deps.reader.listForOwner(ctx, { kind: 'all', limit: 0 })
  const group = (kind: RecordKind) => items.filter((i) => i.kind === kind).map(toExported)

  const body = {
    exportVersion: EXPORT_VERSION,
    exportedAt: deps.now(),
    consent: { ...slim(consent), history },
    archetypes: group('archetype'),
    missions: group('mission'),
    goals: group('goal'),
    fortunes: group('fortune'),
  }

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="arcana-export.json"',
    },
    body: JSON.stringify(body),
  }
}
