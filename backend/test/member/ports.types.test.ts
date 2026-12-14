import { describe, expect, it } from 'vitest'
import type {
  AccountDeletionStore,
  DeletionExecutor,
  OwnerReader,
  PersonalizationReader,
  PersonalizationStore,
  RecordWriter,
} from '../../src/member/recordStore'
import type { MemberContext } from '../../src/member/auth/context'

/**
 * 타입 테스트. `@ts-expect-error`가 불필요해지면 typecheck가 실패하므로,
 * 권한 밖 호출이 컴파일 단계에서 막힘을 `npm run typecheck`가 확인한다 (요구사항 3.7, 3.8, 3.10, 4.8).
 */

const ctx: MemberContext = { userId: 'u' }

// MemberReportFunction 등 추천·리포트 경로: PersonalizationReader만 받는다
async function recommendationPath(store: PersonalizationStore) {
  await store.listForPersonalization(ctx, 'AI_ANALYSIS', {})
  // @ts-expect-error 동의 검사 없는 소유자 읽기는 보이지 않는다
  await store.listForOwner(ctx, { kind: 'all', limit: 1 })
  // @ts-expect-error 쓰기 포트가 없다
  await store.putRecord(ctx, { kind: 'archetype', body: { cardId: 0 } })
  // @ts-expect-error 삭제 실행자 메서드가 없다
  await store.listJobs()
}

// AccountDeletionFunction: DeletionExecutor만 받는다
async function deletionPath(store: AccountDeletionStore) {
  await store.listJobs()
  // @ts-expect-error 기록 읽기가 없다
  await store.listForPersonalization(ctx, 'AI_ANALYSIS', {})
  // @ts-expect-error 소유자 읽기가 없다
  await store.getForOwner(ctx, 'mission', 'x')
  // @ts-expect-error 사용자 쓰기가 없다
  await store.deleteRecord(ctx, 'mission', 'x')
}

// 포트는 서로 대입할 수 없다
function assignments(
  writer: RecordWriter,
  owner: OwnerReader,
  personalization: PersonalizationReader,
  executor: DeletionExecutor,
) {
  // @ts-expect-error 쓰기 포트는 PersonalizationReader가 아니다
  const a: PersonalizationReader = writer
  // @ts-expect-error OwnerReader로는 개인화 읽기를 대신할 수 없다
  const b: PersonalizationReader = owner
  // @ts-expect-error 개인화 읽기로는 OwnerReader를 대신할 수 없다
  const c: OwnerReader = personalization
  // @ts-expect-error 삭제 실행자는 쓰기 포트가 아니다
  const d: RecordWriter = executor
  return [a, b, c, d]
}

// 두 읽기 포트의 결과로 원본 항목 배열이 나오지 않는다
async function verifiedHasNoItems(store: PersonalizationReader) {
  const r = await store.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})
  if (r.ok) {
    // @ts-expect-error 원본 항목을 돌려주지 않는다
    r.verified.items
  }
}

describe('저장소 포트 타입 분리', () => {
  it('타입 검사는 typecheck가 맡고 런타임에는 모듈이 로드된다', () => {
    expect([recommendationPath, deletionPath, verifiedHasNoItems, assignments]).toBeDefined()
  })
})
