import type { Item } from './inMemoryRecordStore'
import { SK } from './keys'
import type { CognitoAdmin } from './cognitoAdmin'
import type { PendingJob, SliceResult } from './recordStore'

/**
 * 계정 삭제 작업 한 슬라이스의 실행 규칙 (design 9.6.4, 9.6.7). 두 저장소 구현(InMemory, Dynamo)이
 * 같은 순회와 같은 종료 판정을 쓰도록 한 곳에 둔다. DynamoDB를 호출하지 않으며 입출력은 `AccountSliceIo`로 받는다.
 *
 * 이 슬라이스는 `RECORDS`와 `COGNITO`까지 맡는다. `FINALIZE`(`TOMB` 생성)는 슬라이스가 `done: true`를 돌려준 뒤
 * 러너가 `finalizeAccount`로 실행한다. 단계 위치를 따로 저장하지 않는다. 모든 단계가 멱등이라서 다시 실행하면
 * 이미 끝난 단계는 아무 일도 하지 않고 지나간다(지운 기록은 다시 나오지 않고, 이미 없는 Cognito 사용자는 성공이다).
 */

export type AccountSliceConfig = {
  /** 한 페이지에서 읽고 지우는 항목 수 */
  pageSize: number
  /** 페이지마다 연장하는 임대 시간(ms) */
  leaseMs: number
}

/** `ACCOUNT_DELETE#<sub>`에서 `sub`를 꺼낸다. 모양이 맞지 않으면 null이다. */
export function parseAccountDeleteSk(sk: string): string | null {
  if (!sk.startsWith(SK.accountDeletePrefix)) return null
  const sub = sk.slice(SK.accountDeletePrefix.length)
  return /^[A-Za-z0-9-]{1,128}$/.test(sub) ? sub : null
}

export type AccountPage = {
  /** 지울 대상의 정렬 키. `META`와 `TOMB`는 제외되어 있다 */
  sks: string[]
  /** 다음 페이지가 있으면 이번 페이지에서 마지막으로 평가한 항목의 정렬 키 */
  lastSk?: string
}

export interface AccountSliceIo {
  /** 사용자 파티션을 `ConsistentRead`로 한 페이지 읽는다 */
  queryPage(sub: string, limit: number, exclusiveStartSk?: string): Promise<AccountPage>
  /** 사용자 파티션의 항목을 조건 없이 지운다. 없는 항목은 성공이다 */
  deleteItems(sub: string, sks: readonly string[]): Promise<void>
  /** `PENDING`에서 그 사용자의 `PURGE#<sub>#` 작업 정렬 키를 모든 페이지에서 읽는다 */
  listPurgeJobSks(sub: string): Promise<string[]>
  /** `PENDING`의 항목을 지운다. 없는 항목은 성공이다 */
  deletePendingBySk(sk: string): Promise<void>
  /** `leaseOwner = :me` 조건으로 임대를 늘린다. 잃었으면 false */
  extendLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<boolean>
  /** `leaseOwner = :me` 조건으로 임대를 풀고 `QUEUED`로 돌린다. 잃었으면 false */
  release(job: PendingJob, owner: string, nowMs: number): Promise<boolean>
}

/**
 * `RECORDS` → `COGNITO`. `budgetMs`를 넘기면 현재 페이지까지 처리하고 임대를 풀어 `QUEUED`로 돌린다(`done: false`).
 * 한 페이지는 항상 처리하므로 예산이 0이어도 진행한다. 임대를 잃으면 즉시 멈춘다(`done: false`).
 *
 * `RECORDS`는 사용자 파티션 전체를 처음부터 끝까지 훑어 지운다. 한 번 훑는 동안 지운 것이 하나도 없을 때까지 반복한다.
 * 삭제 시작 이후에는 새 기록이 생길 수 없으므로(`state = ACTIVE` 조건) 이 확인으로 충분하다 (9.6.4).
 */
export async function runAccountSliceCore(
  job: PendingJob,
  owner: string,
  budgetMs: number,
  io: AccountSliceIo,
  config: AccountSliceConfig,
  cognito: CognitoAdmin,
  now: () => number,
): Promise<SliceResult> {
  const sub = parseAccountDeleteSk(job.sk)
  if (sub === null) throw new Error('InvalidAccountDeleteJob')
  const startedAt = now()
  let deleted = 0

  // RECORDS
  for (;;) {
    let foundInPass = 0
    let cursor: string | undefined
    do {
      const page = await io.queryPage(sub, config.pageSize, cursor)
      if (page.sks.length > 0) {
        await io.deleteItems(sub, page.sks)
        foundInPass += page.sks.length
        deleted += page.sks.length
      }
      cursor = page.lastSk
      if (!(await io.extendLease(job, owner, now(), config.leaseMs))) return { done: false, deleted }
      const unfinished = cursor !== undefined || foundInPass > 0
      if (unfinished && now() - startedAt >= budgetMs) {
        await io.release(job, owner, now())
        return { done: false, deleted }
      }
    } while (cursor !== undefined)
    if (foundInPass === 0) break
  }

  // 이 사용자의 PURGE 작업. 계정 삭제가 그 기록을 모두 지웠으므로 남길 이유가 없다 (9.6.7)
  for (const sk of await io.listPurgeJobSks(sub)) await io.deletePendingBySk(sk)

  // COGNITO. 이미 없는 사용자는 성공이다
  await cognito.deleteUser(sub)
  return { done: true, deleted }
}

/** 슬라이스 종료(시간 예산 소진) 뒤의 `PENDING` 항목. 임대를 풀고 `QUEUED`로 돌린다. */
export function applyAccountRelease(item: Item, nowMs: number): Item {
  const next: Item = { ...item, status: 'QUEUED', updatedAt: new Date(nowMs).toISOString() }
  delete next.leaseOwner
  delete next.leaseUntil
  return next
}
