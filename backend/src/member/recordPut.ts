import type { ConsentPolicy } from '../../shared/memberConsent'
import type { RecordKind } from '../../shared/memberContract'
import { allowedStorageVersions } from './accountState'
import type { Item } from './inMemoryRecordStore'
import { buildRecordItem } from './items'
import { newRand8, recordSk, skToId } from './keys'
import type { PutRecordRequest, PutResult } from './recordStore'
import { computeExpiresAt } from './retention'
import type { RetentionPolicy } from './retention'
import type { MetaFailureResponse } from './transact'

/**
 * `putRecord`의 순수 계획 (design 3.7.4, 4.3, 6.2.1). 두 저장소 구현(`InMemoryRecordStore`, `DynamoRecordStore`)이
 * 같은 항목과 같은 실패 해석을 쓰도록 한 곳에 둔다. DynamoDB를 호출하지 않는다.
 *
 * 안전 판정은 이 계획을 실행하는 트랜잭션의 `META` 조건(`WRITE_GUARD`)이 한다.
 * 보존 기간과 문구 버전 목록은 호출자가 주입하며 이 모듈에는 운영 기본값이 없다.
 */

export type PutConfig = {
  consentPolicy: ConsentPolicy
  /** 서버가 아는 저장 동의 문구 버전 전체. `WRITE_GUARD`의 `IN` 목록은 이 중 최소 버전 이상인 것이다 */
  knownStorageVersions: readonly string[]
  retention: RetentionPolicy
}

export type PutPlan = {
  kind: RecordKind
  sk: string
  /** 클라이언트에 보이는 ID */
  id: string
  item: Item
  allowedVersions: string[]
}

/** 설정이 없으면 던진다. 운영 기본값을 두지 않기 위해서다. 호출자는 `500 INTERNAL`로 응답한다. */
export function requirePutConfig(config: Partial<PutConfig>): PutConfig {
  if (!config.consentPolicy || !config.knownStorageVersions || !config.retention) throw new Error('InvalidMemberConfig')
  return { consentPolicy: config.consentPolicy, knownStorageVersions: config.knownStorageVersions, retention: config.retention }
}

/**
 * 요청을 저장 항목으로 바꾼다. 시각은 모두 `now`(서버)이며 클라이언트 값은 쓰지 않는다.
 * `goal`은 2단계에서 활성화한다. 그 전에는 던진다(경로의 단계 게이트가 먼저 거부한다).
 */
export function planPut(sub: string, req: PutRecordRequest, now: string, config: PutConfig, rand8: () => string = newRand8): PutPlan {
  const allowedVersions = allowedStorageVersions(config.consentPolicy, config.knownStorageVersions)
  const expiresAt = computeExpiresAt(req.kind, now, config.retention)

  let sk: string
  let data: Record<string, unknown>
  switch (req.kind) {
    case 'archetype':
      sk = recordSk('archetype', now, rand8())
      data = { cardId: req.body.cardId, achievedAt: now }
      break
    case 'fortune':
      sk = recordSk('fortune', now, rand8())
      data = { category: req.body.category, cardId: req.body.cardId, viewedAt: now }
      break
    case 'mission':
      // 정렬 키가 날짜와 속성으로 정해지므로 같은 요청의 반복은 같은 키가 된다(멱등)
      sk = recordSk('mission', req.body)
      data = { ...req.body, status: 'PROPOSED', statusChangedAt: now, version: 1 }
      break
    default:
      throw new Error('record kind is not active')
  }

  const item = buildRecordItem(sub, sk, now, data as never, expiresAt) as unknown as Item
  return { kind: req.kind, sk, id: skToId(req.kind, sk), item, allowedVersions }
}

/** `META` 조건 실패의 응답 선택(3.7.5)을 `putRecord`의 거절로 바꾼다. */
export function refusalFromMeta(response: MetaFailureResponse): Extract<PutResult, { ok: false }> {
  switch (response.kind) {
    case 'ACCOUNT_DELETING':
      return { ok: false, reason: 'ACCOUNT_DELETING' }
    case 'UNAUTHORIZED':
      return { ok: false, reason: 'UNAUTHORIZED' }
    case 'CONFLICT':
      return { ok: false, reason: 'CONFLICT' }
    case 'CONSENT_REQUIRED':
    case 'NOTHING_TO_DELETE':
      return { ok: false, reason: 'CONSENT_REQUIRED' }
  }
}
