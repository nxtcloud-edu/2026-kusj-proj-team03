import { AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider'
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import { buildPurgeEntry } from '../../src/member/consentChange'
import { createCognitoAdmin } from '../../src/member/cognitoAdmin'
import type { CognitoAdmin } from '../../src/member/cognitoAdmin'
import { runDeletionJobs, requireDeletionRunConfig } from '../../src/member/deletionRunner'
import type { DeletionRunConfig } from '../../src/member/deletionRunner'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildPendingItem, buildPurgeJobItem } from '../../src/member/items'
import { PENDING_PK, accountDeleteSk, jobIdOf, purgeSk, userPk } from '../../src/member/keys'
import type { PendingJobsConfig } from '../../src/member/pendingJobs'
import type { PendingJob } from '../../src/member/recordStore'

// Requirements 14.1~14.7, 14.12 / design 9.6.4, 9.6.7, 9.6.8 / T-10
// 수치는 모두 이 테스트가 주입한 값이다. 운영 값(D-01, D-11)이 아니다.

const SUB = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const OTHER_PK = userPk(OTHER)
const REQUESTED = '2026-03-01T00:00:00.000Z'
const START_MS = Date.parse(REQUESTED) + 1_000
// PURGE 작업은 이번 실행 대상이 아니다. 계정 삭제가 정리하는지만 본다
const LATER_MS = START_MS + 10 * 86_400_000
const TOKEN_VALIDITY_MS = 3_600_000
const MARGIN_MS = 300_000
const PENDING_CONFIG: PendingJobsConfig = { backoffBaseMs: 1_000, backoffCapMs: 4_000, maxConsecutiveFailures: 5 }
const RUN: DeletionRunConfig = {
  sliceMs: 10_000,
  runBudgetMs: 60_000,
  leaseMs: 5_000,
  tokenMaxValidityMs: TOKEN_VALIDITY_MS,
  tombMarginMs: MARGIN_MS,
}
const ACCOUNT_SK = accountDeleteSk(SUB)
const TOMB_FIELDS = ['deletedAt', 'expiresAt', 'pk', 'schemaVersion', 'sk']

const hex8 = (i: number) => i.toString(16).padStart(8, '0')
const day = (d: number) => String(d).padStart(2, '0')
const arch = (pk: string, d: number): Item =>
  ({ pk, sk: `ARCH#2026-02-${day(d)}T00:00:00.000Z#${hex8(d)}`, createdAt: `2026-02-${day(d)}T00:00:00.000Z`, cardId: 1 }) as unknown as Item
const fortune = (pk: string, d: number): Item =>
  ({ pk, sk: `FORT#2026-02-${day(d)}T12:00:00.000Z#${hex8(d)}`, createdAt: `2026-02-${day(d)}T12:00:00.000Z` }) as unknown as Item
const consentOf = (pk: string): Item => ({ pk, sk: 'CONSENT#2026-01-01T00:00:00.000Z#storage', kind: 'storage', granted: true }) as unknown as Item

type FakeCognito = CognitoAdmin & { calls: string[]; existing: Set<string>; failAfterDelete: number }

function fakeCognito(): FakeCognito {
  const fake: FakeCognito = {
    calls: [],
    existing: new Set([SUB]),
    failAfterDelete: 0,
    async deleteUser(sub) {
      fake.calls.push(sub)
      fake.existing.delete(sub) // 이미 없는 사용자는 성공이다
      if (fake.failAfterDelete > 0) {
        fake.failAfterDelete -= 1
        throw Object.assign(new Error('NetworkingError'), { name: 'NetworkingError' })
      }
    },
  }
  return fake
}

function setup(opts: { pageSize?: number; records?: number; purgeJobs?: boolean } = {}) {
  const table = new InMemoryTable()
  const clock = { t: START_MS, auto: 0 }
  const now = () => (clock.t += clock.auto)
  const cognito = fakeCognito()
  const store = new InMemoryRecordStore(table, {
    pendingJobs: PENDING_CONFIG,
    purge: { pageSize: opts.pageSize ?? 2, leaseMs: RUN.leaseMs },
    now,
    cognito,
  })
  const jobId = jobIdOf(ACCOUNT_SK)
  table.seed(buildDeletingMetaItem(SUB, REQUESTED, jobId) as unknown as Item)
  table.seed({
    ...buildPendingItem({ sk: ACCOUNT_SK, type: 'ACCOUNT_DELETE', jobId, requestedAt: REQUESTED }),
    phase: 'RECORDS',
    attempts: 0,
    consecutiveFailures: 0,
    nextAttemptAt: START_MS,
    updatedAt: REQUESTED,
  } as unknown as Item)
  for (let d = 1; d <= (opts.records ?? 5); d++) table.seed(arch(PK, d))
  table.seed(fortune(PK, 3))
  table.seed(consentOf(PK))
  // 다른 사용자는 건드리지 않는다
  table.seed(arch(OTHER_PK, 1))
  table.seed(consentOf(OTHER_PK))
  if (opts.purgeJobs !== false) {
    const mine = buildPurgeEntry(SUB, { kind: 'all', from: null, to: null }, REQUESTED)
    table.seed(buildPurgeJobItem(SUB, purgeSk(SUB, mine.scopeKey), mine.entry, LATER_MS) as unknown as Item)
    const mission = buildPurgeEntry(SUB, { kind: 'mission', from: null, to: null }, REQUESTED)
    table.seed(buildPurgeJobItem(SUB, purgeSk(SUB, mission.scopeKey), mission.entry, LATER_MS) as unknown as Item)
    const theirs = buildPurgeEntry(OTHER, { kind: 'all', from: null, to: null }, REQUESTED)
    table.seed(buildPurgeJobItem(OTHER, purgeSk(OTHER, theirs.scopeKey), theirs.entry, LATER_MS) as unknown as Item)
  }
  const run = (config: DeletionRunConfig = RUN) => runDeletionJobs(store, config, { owner: 'worker-1', now })
  return { table, store, clock, cognito, run }
}

const dump = (table: InMemoryTable) => table.dump()
const mine = (table: InMemoryTable) => dump(table).filter((i) => i.pk === PK)
const pending = (table: InMemoryTable) => dump(table).filter((i) => i.pk === PENDING_PK)
const tombOf = (table: InMemoryTable) => mine(table).find((i) => i.sk === 'TOMB')

describe('T-10: 계정 삭제 실행 RECORDS → COGNITO → FINALIZE', () => {
  it('기록과 동의 이력, 이 사용자의 PURGE 작업, Cognito 사용자, META, PENDING을 지우고 TOMB만 남긴다', async () => {
    const { table, cognito, clock, run } = setup({ pageSize: 2 })
    const queriesBefore = table.calls.query

    const summary = await run()

    expect(summary).toMatchObject({ ran: 1, succeeded: 1, failed: 0, needsAttention: 0 })
    // 페이지 크기 2로 7건을 읽으므로 질의가 여러 번이다
    expect(table.calls.query - queriesBefore).toBeGreaterThanOrEqual(4)
    expect(cognito.calls).toEqual([SUB])
    expect(cognito.existing.has(SUB)).toBe(false)

    // 이 사용자의 DynamoDB 항목은 TOMB 하나다
    expect(mine(table).map((i) => i.sk)).toEqual(['TOMB'])
    // PENDING에는 이 사용자의 작업이 없다. 다른 사용자의 PURGE 작업은 남는다
    expect(pending(table).map((i) => i.sk)).toEqual([expect.stringContaining(`PURGE#${OTHER}#`)])
    expect(pending(table).some((i) => i.sk === ACCOUNT_SK || i.sk.startsWith(`PURGE#${SUB}#`))).toBe(false)
    expect(dump(table).filter((i) => i.pk === OTHER_PK)).toHaveLength(2)

    // TOMB는 허용된 필드만 갖고, 만료는 토큰 최대 유효 시간 + 여유 이상이다
    const tomb = tombOf(table) as Item
    expect(Object.keys(tomb).sort()).toEqual(TOMB_FIELDS)
    expect(tomb.pk).toBe(PK)
    expect(tomb.expiresAt as number).toBeGreaterThanOrEqual((Date.parse(tomb.deletedAt as string) + TOKEN_VALIDITY_MS + MARGIN_MS) / 1000)
    expect(tomb.deletedAt).toBe(new Date(clock.t).toISOString())
  })

  it('시간 예산이 슬라이스마다 끊겨도 같은 호출에서 이어서 끝낸다', async () => {
    const { table, clock, cognito, run } = setup({ pageSize: 1, records: 6 })
    clock.auto = 3

    const summary = await run({ ...RUN, sliceMs: 5, runBudgetMs: 1_000_000 })

    expect(summary.rounds).toBeGreaterThan(1)
    // 슬라이스마다 한 번씩 실행되므로 실행 횟수가 여러 번이다
    expect(summary.ran).toBeGreaterThan(1)
    expect(summary.failed).toBe(0)
    expect(mine(table).map((i) => i.sk)).toEqual(['TOMB'])
    expect(cognito.calls).toEqual([SUB])
  })

  it('PURGE 작업이 없어도 끝낸다', async () => {
    const { table, run } = setup({ records: 1, purgeJobs: false })
    await run()
    expect(mine(table).map((i) => i.sk)).toEqual(['TOMB'])
    expect(pending(table)).toEqual([])
  })
})

describe('단계별 실패 주입: PENDING이 남고 재시도로 끝난다', () => {
  function expectLeftBehind(table: InMemoryTable) {
    expect(pending(table).filter((i) => i.sk === ACCOUNT_SK)).toHaveLength(1)
    expect(mine(table).some((i) => i.sk === 'META')).toBe(true)
    expect(tombOf(table)).toBeUndefined()
  }

  async function retryToCompletion(h: ReturnType<typeof setup>) {
    h.clock.t += 60_000 // 백오프 이후
    const again = await h.run()
    expect(again).toMatchObject({ failed: 0, succeeded: 1 })
    expect(mine(h.table).map((i) => i.sk)).toEqual(['TOMB'])
    expect(pending(h.table).some((i) => i.sk === ACCOUNT_SK || i.sk.startsWith(`PURGE#${SUB}#`))).toBe(false)
    expect(Object.keys(tombOf(h.table) as Item).sort()).toEqual(TOMB_FIELDS)
  }

  it('기록 삭제 중 실패', async () => {
    const h = setup({ pageSize: 2 })
    const real = h.table.deleteItem.bind(h.table)
    let calls = 0
    vi.spyOn(h.table, 'deleteItem').mockImplementation(async (key, opts) => {
      calls += 1
      if (calls === 3) throw Object.assign(new Error('boom'), { name: 'InternalServerError' })
      return real(key, opts)
    })

    const first = await h.run()

    expect(first).toMatchObject({ ran: 1, failed: 1, succeeded: 0 })
    expectLeftBehind(h.table)
    expect(h.cognito.calls).toEqual([])
    await retryToCompletion(h)
  })

  it('Cognito 삭제 직후 실패', async () => {
    const h = setup()
    h.cognito.failAfterDelete = 1

    const first = await h.run()

    expect(first).toMatchObject({ failed: 1, succeeded: 0 })
    expect(h.cognito.existing.has(SUB)).toBe(false)
    expectLeftBehind(h.table)
    await retryToCompletion(h)
    // 이미 없는 Cognito 사용자에 다시 보내도 성공이다
    expect(h.cognito.calls).toEqual([SUB, SUB])
  })

  it('최종 정리 직전 실패', async () => {
    const h = setup()
    const real = h.store.finalizeAccount.bind(h.store)
    const spy = vi.spyOn(h.store, 'finalizeAccount').mockRejectedValueOnce(Object.assign(new Error('boom'), { name: 'InternalServerError' }))

    const first = await h.run()

    expect(first).toMatchObject({ failed: 1, succeeded: 0 })
    expectLeftBehind(h.table)
    // 기록과 Cognito는 이미 끝났다
    expect(mine(h.table).map((i) => i.sk).sort()).toEqual(['META'])
    spy.mockImplementation(real)
    await retryToCompletion(h)
  })

  it('실패가 기록되어도 TOMB에는 허용된 필드만 있고 PENDING에는 expiresAt이 없다', async () => {
    const h = setup()
    h.cognito.failAfterDelete = 1
    await h.run()
    const job = pending(h.table).find((i) => i.sk === ACCOUNT_SK) as Item
    expect(job.status).toBe('FAILED')
    expect(job.consecutiveFailures).toBe(1)
    expect('expiresAt' in job).toBe(false)
  })
})

describe('최종 정리의 멱등성', () => {
  async function finished() {
    const h = setup()
    await h.run()
    const before = tombOf(h.table) as Item
    return { ...h, before }
  }

  it('중복 최종 정리가 TOMB의 deletedAt과 expiresAt을 덮어쓰지 않는다', async () => {
    const h = await finished()
    // 다른 워커가 같은 작업을 다시 잡은 상황: PENDING만 있고 TOMB는 이미 있다
    h.table.seed({ ...buildPendingItem({ sk: ACCOUNT_SK, type: 'ACCOUNT_DELETE', jobId: 'job', requestedAt: REQUESTED }), leaseOwner: 'w2', leaseUntil: START_MS + 1 } as unknown as Item)
    h.clock.t += 1_000_000
    const job = { type: 'ACCOUNT_DELETE', sk: ACCOUNT_SK, jobId: 'job', status: 'RUNNING', requestedAt: REQUESTED } satisfies PendingJob

    await h.store.finalizeAccount(job, 'w2', 9_999_999_999)
    await h.store.finalizeAccount(job, 'w2', 9_999_999_999)

    expect(tombOf(h.table)).toEqual(h.before)
    expect(pending(h.table).some((i) => i.sk === ACCOUNT_SK)).toBe(false)
  })

  it('META도 TOMB도 없으면 TOMB를 만들지 않고 오류로 보고한다', async () => {
    const h = setup()
    h.table.seed({ ...(dump(h.table).find((i) => i.pk === PK && i.sk === 'META') as Item), state: 'ACTIVE' })
    const job = { type: 'ACCOUNT_DELETE', sk: ACCOUNT_SK, jobId: 'job', status: 'RUNNING', requestedAt: REQUESTED } satisfies PendingJob
    const leased = (await h.store.tryAcquireLease(job, 'w1', START_MS, RUN.leaseMs)) as PendingJob

    await expect(h.store.finalizeAccount(leased, 'w1', 9_999_999_999)).rejects.toThrow('FinalizeFailed')
    expect(tombOf(h.table)).toBeUndefined()
    expect(pending(h.table).some((i) => i.sk === ACCOUNT_SK)).toBe(true)
  })
})

describe('설정과 포트', () => {
  it('토큰 유효 시간과 여유가 없으면 계정 삭제 작업은 아무것도 지우지 않고 실패로 기록된다', async () => {
    const h = setup()
    const summary = await h.run({ sliceMs: 10_000, runBudgetMs: 60_000, leaseMs: 5_000 })

    expect(summary).toMatchObject({ failed: 1, succeeded: 0 })
    expect(h.cognito.calls).toEqual([])
    expect(mine(h.table).length).toBeGreaterThan(5)
  })

  it('requireDeletionRunConfig: 두 값은 함께 있어야 하고 유효 시간은 양수, 여유는 0 이상이다', () => {
    const base = { sliceMs: 1, runBudgetMs: 1, leaseMs: 1 }
    expect(requireDeletionRunConfig(base)).toEqual(base)
    expect(requireDeletionRunConfig({ ...base, tokenMaxValidityMs: 1, tombMarginMs: 0 })).toEqual({ ...base, tokenMaxValidityMs: 1, tombMarginMs: 0 })
    expect(() => requireDeletionRunConfig({ ...base, tokenMaxValidityMs: 1 })).toThrow('InvalidDeletionRunConfig')
    expect(() => requireDeletionRunConfig({ ...base, tombMarginMs: 1 })).toThrow('InvalidDeletionRunConfig')
    expect(() => requireDeletionRunConfig({ ...base, tokenMaxValidityMs: 0, tombMarginMs: 1 })).toThrow('InvalidDeletionRunConfig')
    expect(() => requireDeletionRunConfig({ ...base, tokenMaxValidityMs: 1, tombMarginMs: -1 })).toThrow('InvalidDeletionRunConfig')
  })

  it('Cognito 포트가 없으면 슬라이스가 던지고 기록을 지우지 않는다', async () => {
    const table = new InMemoryTable()
    const store = new InMemoryRecordStore(table, { purge: { pageSize: 2, leaseMs: 1_000 } })
    table.seed(arch(PK, 1))
    const job = { type: 'ACCOUNT_DELETE', sk: ACCOUNT_SK, jobId: 'j', status: 'RUNNING', requestedAt: REQUESTED } satisfies PendingJob
    await expect(store.runAccountSlice(job, 'w', 1_000)).rejects.toThrow('CognitoNotConfigured')
    expect(table.dump()).toHaveLength(1)
  })
})

describe('createCognitoAdmin: AdminDeleteUser만 보낸다', () => {
  const POOL = 'pool-under-test'

  it('사용자 풀과 사용자 이름으로 AdminDeleteUser 한 번만 보낸다', async () => {
    const sent: unknown[] = []
    const admin = createCognitoAdmin({ userPoolId: POOL, client: { send: async (c) => void sent.push(c) } })

    await admin.deleteUser(SUB)

    expect(sent).toHaveLength(1)
    expect(sent[0]).toBeInstanceOf(AdminDeleteUserCommand)
    expect((sent[0] as AdminDeleteUserCommand).input).toEqual({ UserPoolId: POOL, Username: SUB })
  })

  it('UserNotFoundException은 성공이고 그 밖의 오류는 이름만 가진 오류로 던진다', async () => {
    const notFound = createCognitoAdmin({
      userPoolId: POOL,
      client: { send: async () => Promise.reject(Object.assign(new Error('User does not exist'), { name: 'UserNotFoundException' })) },
    })
    await expect(notFound.deleteUser(SUB)).resolves.toBeUndefined()

    const denied = createCognitoAdmin({
      userPoolId: POOL,
      client: { send: async () => Promise.reject(Object.assign(new Error(`secret ${SUB}`), { name: 'NotAuthorizedException' })) },
    })
    const error = await denied.deleteUser(SUB).catch((e: Error) => e)
    expect(error).toMatchObject({ name: 'NotAuthorizedException', message: 'NotAuthorizedException' })
  })

  it('사용자 풀 ID가 비어 있으면 만들 때 던진다', () => {
    expect(() => createCognitoAdmin({ userPoolId: '  ' })).toThrow('InvalidCognitoConfig')
  })
})

describe('DynamoRecordStore.finalizeAccount: 요청 모양', () => {
  const job = { type: 'ACCOUNT_DELETE', sk: ACCOUNT_SK, jobId: 'j', status: 'RUNNING', requestedAt: REQUESTED } satisfies PendingJob

  it('TOMB Put(attribute_not_exists) + META Delete(DELETING) + PENDING Delete(leaseOwner)를 한 트랜잭션으로 보낸다', async () => {
    const sent: unknown[] = []
    const store = new DynamoRecordStore({ tableName: 'T', client: { send: async (c) => void sent.push(c) }, now: () => START_MS })

    await store.finalizeAccount(job, 'w1', 1_900_000_000)

    expect(sent).toHaveLength(1)
    const input = (sent[0] as TransactWriteCommand).input
    const [put, metaDelete, pendingDelete] = input.TransactItems ?? []
    expect(Object.keys(put?.Put?.Item ?? {}).sort()).toEqual(TOMB_FIELDS)
    expect(put?.Put?.Item).toMatchObject({ pk: PK, sk: 'TOMB', expiresAt: 1_900_000_000, deletedAt: new Date(START_MS).toISOString() })
    expect(put?.Put?.ConditionExpression).toBe('attribute_not_exists(sk)')
    expect(metaDelete?.Delete?.Key).toEqual({ pk: PK, sk: 'META' })
    expect(metaDelete?.Delete?.ConditionExpression).toContain('#state = :DELETING')
    expect(pendingDelete?.Delete?.Key).toEqual({ pk: PENDING_PK, sk: ACCOUNT_SK })
    expect(pendingDelete?.Delete?.ConditionExpression).toContain('leaseOwner = :me')
  })

  it('트랜잭션이 취소되고 TOMB가 이미 있으면 PENDING만 지우고 성공한다', async () => {
    const sent: Array<{ constructor: { name: string }; input: Record<string, unknown> }> = []
    const client = {
      send: async (c: unknown) => {
        const command = c as (typeof sent)[number]
        sent.push(command)
        if (command.constructor.name === 'TransactWriteCommand') {
          throw Object.assign(new Error('canceled'), {
            name: 'TransactionCanceledException',
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
          })
        }
        if (command.constructor.name === 'GetCommand') return { Item: { pk: PK, sk: 'TOMB' } }
        return {}
      },
    }
    const store = new DynamoRecordStore({ tableName: 'T', client, now: () => START_MS })

    await store.finalizeAccount(job, 'w1', 1_900_000_000)

    expect(sent.map((c) => c.constructor.name)).toEqual(['TransactWriteCommand', 'GetCommand', 'DeleteCommand'])
    expect(sent[2]?.input.Key).toEqual({ pk: PENDING_PK, sk: ACCOUNT_SK })
  })
})
