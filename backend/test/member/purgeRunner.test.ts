import { describe, expect, it, vi } from 'vitest'
import { ALLOWED_LOG_KEYS, createLogger } from '../../src/log/logger'
import { createDeletionHandler, requireDeletionRunConfig, runDeletionJobs } from '../../src/member/deletionRunner'
import type { DeletionRunConfig } from '../../src/member/deletionRunner'
import { buildPurgeEntry } from '../../src/member/consentChange'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem, buildPendingItem, buildPurgeJobItem } from '../../src/member/items'
import { PENDING_PK, accountDeleteSk, purgeSk, userPk } from '../../src/member/keys'
import type { PendingJobsConfig } from '../../src/member/pendingJobs'
import { PURGE_START_DELAY_MS } from '../../src/member/purgeBegin'
import { requirePurgeSliceConfig } from '../../src/member/purgeSlice'
import type { PendingJob, PurgeScope } from '../../src/member/recordStore'
import type { DocClientLike } from '../../src/member/transact'

// Requirements 12.7~12.10, 13.13, 14.6 / design 9.6.3, 9.6.5, 9.6.7 / T-05, T-07
// 수치는 모두 이 테스트가 주입한 값이다. 운영 값(D-11)이 아니다.

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const REQUESTED = '2026-03-01T00:00:00.000Z'
const REQUESTED_MS = Date.parse(REQUESTED)
const START_MS = REQUESTED_MS + PURGE_START_DELAY_MS
const PENDING_CONFIG: PendingJobsConfig = { backoffBaseMs: 1_000, backoffCapMs: 4_000, maxConsecutiveFailures: 3 }
const RUN: DeletionRunConfig = { sliceMs: 10_000, runBudgetMs: 60_000, leaseMs: 5_000 }
const ALL: PurgeScope = { kind: 'all', from: null, to: null }

const hex8 = (i: number) => i.toString(16).padStart(8, '0')
const day = (d: number) => String(d).padStart(2, '0')

function arch(d: number, createdAt = `2026-02-${day(d)}T00:00:00.000Z`): Item {
  return { pk: PK, sk: `ARCH#${createdAt}#${hex8(d)}`, createdAt, cardId: 1 } as unknown as Item
}
function fortune(d: number): Item {
  const createdAt = `2026-02-${day(d)}T12:00:00.000Z`
  return { pk: PK, sk: `FORT#${createdAt}#${hex8(d)}`, createdAt, category: 'love' } as unknown as Item
}
function mission(date: string, createdAt: string): Item {
  return { pk: PK, sk: `MSN#${date}#3#courage#easy`, createdAt, status: 'PROPOSED' } as unknown as Item
}
const consentHistory = { pk: PK, sk: 'CONSENT#2026-01-01T00:00:00.000Z#storage', kind: 'storage', granted: true } as unknown as Item

type Harness = {
  table: InMemoryTable
  store: InMemoryRecordStore
  /** `auto`는 시계를 읽을 때마다 흐르는 시간(ms). 기본 0 */
  clock: { t: number; auto: number }
  run: (config?: DeletionRunConfig) => ReturnType<typeof runDeletionJobs>
}

function setup(opts: { pageSize?: number; state?: 'ACTIVE' | 'DELETING' | 'NONE'; scopes?: PurgeScope[]; nextAttemptAtMs?: number } = {}): Harness {
  const table = new InMemoryTable()
  const clock = { t: START_MS, auto: 0 }
  const now = () => (clock.t += clock.auto)
  const store = new InMemoryRecordStore(table, {
    pendingJobs: PENDING_CONFIG,
    purge: { pageSize: opts.pageSize ?? 2, leaseMs: RUN.leaseMs },
    now,
  })
  const purges: Record<string, unknown> = {}
  for (const scope of opts.scopes ?? [ALL]) {
    const { scopeKey, entry } = buildPurgeEntry(SUB, scope, REQUESTED)
    purges[scopeKey] = entry
    table.seed(buildPurgeJobItem(SUB, purgeSk(SUB, scopeKey), entry, opts.nextAttemptAtMs ?? START_MS) as unknown as Item)
  }
  if (opts.state !== 'NONE') {
    table.seed({ ...buildMetaItem(SUB, '2026-01-01T00:00:00.000Z', opts.state ?? 'ACTIVE'), purges } as unknown as Item)
  }
  table.seed(consentHistory)
  return { table, store, clock, run: (config = RUN) => runDeletionJobs(store, config, { owner: 'worker-1', now }) }
}

const pendingItems = (table: InMemoryTable) => table.dump().filter((i) => i.pk === PENDING_PK)
const sksOf = (table: InMemoryTable) => table.dump().filter((i) => i.pk === PK).map((i) => i.sk)
const accountOf = (table: InMemoryTable) => table.dump().find((i) => i.pk === PK && i.sk === 'META') as Item | undefined

describe('T-05: 모든 페이지를 처리한다', () => {
  it('작은 페이지 크기로 여러 페이지를 순회해 범위의 모든 기록을 지우고 작업을 끝낸다', async () => {
    const { table, run } = setup({ pageSize: 2 })
    for (let d = 1; d <= 7; d++) table.seed(arch(d))
    for (let d = 1; d <= 3; d++) table.seed(fortune(d))
    table.seed(mission('2026-02-05', '2026-02-05T00:00:00.000Z'))
    const queriesBefore = table.calls.query

    const summary = await run()

    expect(summary).toMatchObject({ ran: 1, succeeded: 1, failed: 0, needsAttention: 0 })
    // 페이지 크기 2로 11건을 읽으므로 질의가 여러 번이다
    expect(table.calls.query - queriesBefore).toBeGreaterThanOrEqual(6)
    // 활동 기록은 모두 지워지고 계정 항목과 동의 이력은 남는다
    expect(sksOf(table).sort()).toEqual(['CONSENT#2026-01-01T00:00:00.000Z#storage', 'META'])
    expect(pendingItems(table)).toEqual([])
    expect(accountOf(table)?.purges).toEqual({})
    expect(accountOf(table)?.state).toBe('ACTIVE')
  })

  it('종류와 날짜 범위 밖의 기록은 지우지 않는다', async () => {
    const { table, run } = setup({ scopes: [{ kind: 'archetype', from: '2026-02-03', to: '2026-02-05' }] })
    for (let d = 1; d <= 7; d++) table.seed(arch(d))
    table.seed(fortune(4))

    await run()

    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#')).map((sk) => sk.slice(5, 15))).toEqual([
      '2026-02-01',
      '2026-02-02',
      '2026-02-06',
      '2026-02-07',
    ])
    expect(sksOf(table).some((sk) => sk.startsWith('FORT#'))).toBe(true)
    expect(pendingItems(table)).toEqual([])
  })

  it('시간 예산이 슬라이스마다 끊겨도 같은 호출에서 이어서 모두 지운다', async () => {
    const { table, clock, run } = setup({ pageSize: 1 })
    for (let d = 1; d <= 5; d++) table.seed(arch(d))
    // 시계를 읽을 때마다 3ms가 흐른다. 슬라이스(5ms)는 한 페이지만 처리하고 끝난다
    clock.auto = 3

    const summary = await run({ sliceMs: 5, runBudgetMs: 1_000_000, leaseMs: RUN.leaseMs })

    expect(summary.rounds).toBeGreaterThan(1)
    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#'))).toEqual([])
    expect(pendingItems(table)).toEqual([])
  })
})

describe('T-07: cutoff 이전과 이후를 구분한다', () => {
  it('cutoff 이전 기록은 지우고, cutoff 뒤에 만든 기록은 남긴다', async () => {
    const { table, run } = setup()
    table.seed(arch(1))
    table.seed(arch(2, REQUESTED)) // createdAt == cutoff 는 대상이다
    table.seed(arch(3, '2026-03-01T00:00:00.001Z'))
    table.seed(arch(4, '2026-03-02T00:00:00.000Z'))

    await run()

    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#')).map((sk) => sk.slice(5, 29))).toEqual([
      '2026-03-01T00:00:00.001Z',
      '2026-03-02T00:00:00.000Z',
    ])
  })

  it('같은 키로 cutoff 뒤에 다시 만든 미션은 삭제 조건에서 제외된다', async () => {
    const { table, run } = setup()
    table.seed(mission('2026-02-05', '2026-03-02T09:00:00.000Z'))
    table.seed(mission('2026-02-06', '2026-02-06T09:00:00.000Z'))

    await run()

    expect(sksOf(table).filter((sk) => sk.startsWith('MSN#'))).toEqual(['MSN#2026-02-05#3#courage#easy'])
  })

  it('중간에서 재개한 훑기가 끝나면 처음부터 한 번 더 훑어 앞쪽에 남은 기록도 지운다', async () => {
    const { table, run } = setup({ pageSize: 2 })
    const [seeded] = pendingItems(table)
    table.seed({ ...(seeded as Item), resumeSk: arch(4).sk, processedCount: 3 })
    table.seed(arch(1)) // 이전 슬라이스가 놓친 기록(재개 위치보다 앞)
    table.seed(arch(5))

    await run()

    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#'))).toEqual([])
    expect(pendingItems(table)).toEqual([])
  })

  it('순회 중 조건부 삭제가 cutoff 뒤의 항목을 만나면 건너뛴다', async () => {
    const { table, run } = setup({ pageSize: 2 })
    for (let d = 1; d <= 4; d++) table.seed(arch(d))
    const original = table.deleteItem.bind(table)
    let swapped = false
    vi.spyOn(table, 'deleteItem').mockImplementation(async (key, opts) => {
      // 첫 삭제 직전에 다른 기록이 같은 키를 cutoff 뒤의 값으로 덮어쓴다
      if (!swapped && key.sk.startsWith('ARCH#')) {
        swapped = true
        table.seed({ ...arch(1), createdAt: '2026-03-05T00:00:00.000Z' })
      }
      return original(key, opts)
    })

    await run()

    expect(swapped).toBe(true)
    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#'))).toEqual([arch(1).sk])
  })
})

describe('시작 시각', () => {
  it('cutoff + PURGE_START_DELAY 전에는 실행하지 않고, 지난 뒤에 시작한다', async () => {
    const { table, store, clock, run } = setup()
    table.seed(arch(1))
    // 실제 시작 경로가 만든 작업의 nextAttemptAt을 쓴다
    const ticket = await store.beginPurge({ userId: SUB }, { kind: 'archetype', from: null, to: null }, REQUESTED)
    expect(ticket.ok).toBe(true)
    const job = pendingItems(table).find((i) => String(i.sk).includes('archetype')) as Item
    expect(job.nextAttemptAt).toBe(START_MS)

    clock.t = START_MS - 1
    const early = await run()
    expect(early.ran).toBe(0)
    expect(sksOf(table).some((sk) => sk.startsWith('ARCH#'))).toBe(true)

    clock.t = START_MS
    const onTime = await run()
    expect(onTime.succeeded).toBeGreaterThanOrEqual(1)
    expect(sksOf(table).some((sk) => sk.startsWith('ARCH#'))).toBe(false)
  })
})

describe('중간 실패 뒤 재실행은 같은 결과가 된다', () => {
  function seedMany(table: InMemoryTable) {
    for (let d = 1; d <= 6; d++) table.seed(arch(d))
    table.seed(arch(8, '2026-03-09T00:00:00.000Z'))
    for (let d = 1; d <= 3; d++) table.seed(fortune(d))
  }

  it('삭제 중 실패하면 작업이 남아 백오프 뒤 재시도되고 최종 상태는 실패가 없었을 때와 같다', async () => {
    const control = setup({ pageSize: 2 })
    seedMany(control.table)
    await control.run()

    const { table, clock, run } = setup({ pageSize: 2 })
    seedMany(table)
    const original = table.deleteItem.bind(table)
    let calls = 0
    vi.spyOn(table, 'deleteItem').mockImplementation(async (key, opts) => {
      calls += 1
      if (calls === 4) throw new Error('Boom')
      return original(key, opts)
    })

    const first = await run()
    expect(first).toMatchObject({ ran: 1, failed: 1 })
    const [failed] = pendingItems(table)
    expect(failed).toMatchObject({ status: 'FAILED', consecutiveFailures: 1 })
    expect(failed?.leaseOwner).toBeUndefined()
    expect(failed?.nextAttemptAt).toBe(START_MS + PENDING_CONFIG.backoffBaseMs)
    // 오류 메시지 본문은 저장하지 않는다
    expect(JSON.stringify(failed?.lastError)).not.toContain('Boom')
    expect(accountOf(table)?.purges).not.toEqual({})

    // 백오프 안에서는 실행하지 않는다
    expect((await run()).ran).toBe(0)

    clock.t = START_MS + PENDING_CONFIG.backoffBaseMs
    const second = await run()
    expect(second).toMatchObject({ ran: 1, succeeded: 1, failed: 0 })
    expect(table.dump()).toEqual(control.table.dump())
  })

  it('슬라이스가 진행하면 consecutiveFailures가 0으로 돌아가고 resumeSk에서 이어진다', async () => {
    const { table, store, clock } = setup({ pageSize: 2 })
    for (let d = 1; d <= 5; d++) table.seed(arch(d))
    const [seeded] = pendingItems(table)
    table.seed({ ...(seeded as Item), status: 'FAILED', consecutiveFailures: 2, nextAttemptAt: START_MS })
    const [job] = await store.listJobs()
    const held = (await store.tryAcquireLease(job as PendingJob, 'w1', clock.t, RUN.leaseMs)) as PendingJob

    // 예산 0이어도 한 페이지는 처리한다
    const slice = await store.runPurgeSlice(held, 'w1', 0)

    expect(slice).toEqual({ done: false, deleted: 2 })
    const [after] = pendingItems(table)
    expect(after).toMatchObject({ status: 'QUEUED', consecutiveFailures: 0, processedCount: 2, resumeSk: arch(2).sk })
    expect(after?.leaseOwner).toBeUndefined()
    expect(after?.leaseUntil).toBeUndefined()
    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#'))).toEqual([arch(3).sk, arch(4).sk, arch(5).sk])
  })
})

describe('임대와 계정 상태', () => {
  it('임대를 잃으면 즉시 멈추고 완료 처리도 하지 않는다', async () => {
    const { table, store, clock } = setup({ pageSize: 2 })
    for (let d = 1; d <= 6; d++) table.seed(arch(d))
    const [job] = await store.listJobs()
    const held = (await store.tryAcquireLease(job as PendingJob, 'w1', clock.t, RUN.leaseMs)) as PendingJob
    // 다른 워커가 인수했다
    table.seed({ ...(pendingItems(table)[0] as Item), leaseOwner: 'w2' })

    const slice = await store.runPurgeSlice(held, 'w1', 10_000)
    expect(slice.done).toBe(false)
    expect(slice.deleted).toBeLessThanOrEqual(2)
    expect(sksOf(table).filter((sk) => sk.startsWith('ARCH#')).length).toBeGreaterThanOrEqual(4)

    await store.completePurge(held, 'w1')
    expect(pendingItems(table)).toHaveLength(1)
    expect(accountOf(table)?.purges).not.toEqual({})
  })

  it.each(['DELETING', 'NONE'] as const)('계정이 %s이면 기록을 건드리지 않고 자기 PENDING 항목만 지운다', async (state) => {
    const { table, run } = setup({ state })
    table.seed(arch(1))
    const before = accountOf(table)

    const summary = await run()

    expect(summary).toMatchObject({ ran: 1, failed: 0 })
    expect(pendingItems(table)).toEqual([])
    expect(sksOf(table)).toContain(arch(1).sk)
    expect(accountOf(table)).toEqual(before)
  })

  it('다른 사용자의 기록은 건드리지 않고, 토큰 설정이 없는 ACCOUNT_DELETE 작업은 끝나지 않는다', async () => {
    const { table, run } = setup()
    const other = { pk: userPk('99999999-2222-3333-4444-555555555555'), sk: arch(1).sk, createdAt: '2026-02-01T00:00:00.000Z' } as unknown as Item
    table.seed(other)
    const accountJob = buildPendingItem({ sk: accountDeleteSk(SUB), type: 'ACCOUNT_DELETE', jobId: 'j', requestedAt: REQUESTED })
    table.seed({ ...accountJob, nextAttemptAt: START_MS } as unknown as Item)

    const summary = await run()

    // ACCOUNT_DELETE 실행기는 등록되어 있다(1.19). 이 실행 설정에는 토큰 유효 시간이 없으므로 그 작업만 실패로 기록된다
    expect(summary).toMatchObject({ ran: 2, succeeded: 1, failed: 1 })
    expect(table.dump()).toContainEqual(other)
    const kept = pendingItems(table).find((i) => i.type === 'ACCOUNT_DELETE') as Item
    expect(kept.status).toBe('FAILED')
    expect(table.dump().some((i) => i.sk === 'TOMB')).toBe(false)
  })
})

describe('completePurge', () => {
  it('META 항목에서 그 범위만 제거하고 PENDING을 지우며, 두 번 불러도 성공한다', async () => {
    const { table, store, clock } = setup({ scopes: [ALL, { kind: 'fortune', from: null, to: null }] })
    const jobs = await store.listJobs()
    const target = jobs.find((j) => j.sk.endsWith('all:*:*')) as PendingJob
    const held = (await store.tryAcquireLease(target, 'w1', clock.t, RUN.leaseMs)) as PendingJob

    await store.completePurge(held, 'w1')
    await store.completePurge(held, 'w1')

    expect(Object.keys(accountOf(table)?.purges as object)).toEqual(['fortune:*:*'])
    expect(pendingItems(table).map((i) => i.sk)).toEqual([purgeSk(SUB, 'fortune:*:*')])
  })

  it('META에 그 범위가 이미 없으면 PENDING만 지운다', async () => {
    const { table, store, clock } = setup()
    const [job] = await store.listJobs()
    const held = (await store.tryAcquireLease(job as PendingJob, 'w1', clock.t, RUN.leaseMs)) as PendingJob
    table.seed({ ...(accountOf(table) as Item), purges: {} })

    await store.completePurge(held, 'w1')

    expect(pendingItems(table)).toEqual([])
    expect(accountOf(table)?.state).toBe('ACTIVE')
  })
})

describe('createDeletionHandler', () => {
  function handlerFor(h: Harness, lines: string[] = []) {
    return createDeletionHandler({
      store: h.store,
      config: RUN,
      logger: createLogger((line) => lines.push(line), () => h.clock.t),
      now: () => h.clock.t,
      ownerId: () => 'owner-1',
    })
  }

  it('이벤트 종류와 상관없이(비동기 호출, EventBridge) 같은 처리를 한다', async () => {
    for (const event of [{}, undefined, { source: 'aws.events', 'detail-type': 'Scheduled Event' }]) {
      const h = setup()
      h.table.seed(arch(1))
      const summary = await handlerFor(h)(event, { awsRequestId: 'req-1' })
      expect(summary).toMatchObject({ ran: 1, succeeded: 1, failed: 0 })
      expect(pendingItems(h.table)).toEqual([])
    }
  })

  it('작업이 실패하면 함수를 오류로 끝내고 로그에는 허용된 키와 오류 이름만 남긴다', async () => {
    const h = setup()
    h.table.seed(arch(1))
    vi.spyOn(h.table, 'deleteItem').mockRejectedValue(new Error(`secret ${SUB}`))
    const lines: string[] = []

    await expect(handlerFor(h, lines)({})).rejects.toThrow('DeletionJobsFailed')

    expect(lines).toHaveLength(1)
    const logged = JSON.parse(lines[0] as string) as Record<string, unknown>
    expect(Object.keys(logged).every((k) => (ALLOWED_LOG_KEYS as readonly string[]).includes(k))).toBe(true)
    expect(logged).toMatchObject({ route: 'deletion', status: 500, errorName: 'DeletionJobsFailed' })
    expect(lines[0]).not.toContain(SUB)
    expect(lines[0]).not.toContain('secret')
  })

  it('NEEDS_ATTENTION 작업이 있으면 이번 호출에서 실패가 없어도 오류로 끝낸다', async () => {
    const h = setup()
    const [job] = pendingItems(h.table)
    h.table.seed({ ...(job as Item), status: 'NEEDS_ATTENTION', consecutiveFailures: 3, nextAttemptAt: START_MS + 99_999 })

    await expect(handlerFor(h)({})).rejects.toThrow('DeletionJobsFailed')
  })

  it('저장소를 읽을 수 없으면 오류 이름만 가진 오류로 끝낸다', async () => {
    const h = setup()
    vi.spyOn(h.store, 'listJobs').mockRejectedValue(Object.assign(new Error('table arn:aws:secret'), { name: 'AccessDeniedException' }))

    const error = await handlerFor(h)({}).catch((e: Error) => e)

    expect((error as Error).name).toBe('AccessDeniedException')
    expect((error as Error).message).toBe('AccessDeniedException')
  })
})

describe('설정', () => {
  it('값이 없거나 올바르지 않으면 던진다 (운영 기본값 없음)', () => {
    expect(() => requireDeletionRunConfig(undefined)).toThrow('InvalidDeletionRunConfig')
    expect(() => requireDeletionRunConfig({ sliceMs: 1, runBudgetMs: 1 })).toThrow('InvalidDeletionRunConfig')
    expect(() => requirePurgeSliceConfig({ pageSize: 0, leaseMs: 1 })).toThrow('InvalidPurgeSliceConfig')
    expect(() => requirePurgeSliceConfig({ pageSize: 10, leaseMs: 1, concurrency: 11 })).toThrow('InvalidPurgeSliceConfig')
    expect(requirePurgeSliceConfig({ pageSize: 10, leaseMs: 1 })).toEqual({ pageSize: 10, leaseMs: 1, concurrency: 10 })
  })

  it('purge 설정이 없는 저장소는 슬라이스를 실행하지 않는다', async () => {
    const table = new InMemoryTable()
    const store = new InMemoryRecordStore(table)
    await expect(store.runPurgeSlice({ sk: 'x' } as PendingJob, 'w', 1)).rejects.toThrow('InvalidPurgeSliceConfig')
  })
})

describe('DynamoRecordStore의 요청 모양', () => {
  it('읽기는 ConsistentRead, 삭제는 createdAt 조건, 진행 저장은 임대 조건, 완료는 한 트랜잭션이다', async () => {
    const sk = purgeSk(SUB, 'archetype:*:*')
    const { entry } = buildPurgeEntry(SUB, { kind: 'archetype', from: null, to: null }, REQUESTED)
    const jobItem = buildPurgeJobItem(SUB, sk, entry, START_MS) as unknown as Record<string, unknown>
    const account = { ...buildMetaItem(SUB, REQUESTED), purges: { 'archetype:*:*': entry } }
    const sent: Array<{ name: string; input: Record<string, unknown> }> = []
    const client: DocClientLike = {
      async send(command) {
        const { name } = (command as { constructor: { name: string } }).constructor
        const { input } = command as { input: Record<string, unknown> }
        sent.push({ name, input })
        if (name === 'GetCommand') {
          const key = input.Key as { pk: string }
          return { Item: key.pk === PENDING_PK ? jobItem : account }
        }
        if (name === 'QueryCommand') return { Items: [{ sk: arch(1).sk }, { sk: arch(2).sk }] }
        return {}
      },
    }
    const store = new DynamoRecordStore({
      tableName: 'T',
      client,
      pendingJobs: PENDING_CONFIG,
      purge: { pageSize: 50, leaseMs: 5_000 },
      now: () => START_MS,
    })
    const job = { type: 'PURGE', sk, jobId: entry.jobId, status: 'RUNNING', requestedAt: REQUESTED } as PendingJob

    const slice = await store.runPurgeSlice(job, 'w1', 1_000)
    await store.completePurge(job, 'w1')

    expect(slice).toEqual({ done: true, deleted: 2 })
    const byName = (name: string) => sent.filter((s) => s.name === name)
    expect(byName('GetCommand').every((s) => s.input.ConsistentRead === true)).toBe(true)
    const query = byName('QueryCommand')[0]?.input as Record<string, unknown>
    expect(query).toMatchObject({
      ConsistentRead: true,
      Limit: 50,
      KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :from AND :to',
      FilterExpression: '#createdAt <= :cutoff',
    })
    expect((query.ExpressionAttributeValues as Record<string, unknown>)[':cutoff']).toBe(entry.cutoff)
    const deletes = byName('DeleteCommand')
    expect(deletes).toHaveLength(2)
    expect(deletes[0]?.input.ConditionExpression).toBe('#createdAt <= :cutoff')
    const progress = byName('UpdateCommand')[0]?.input as Record<string, unknown>
    expect(progress.ConditionExpression).toBe('attribute_exists(sk) AND leaseOwner = :me')
    expect(progress.UpdateExpression).toContain('consecutiveFailures = :zero')
    const transact = byName('TransactWriteCommand')[0]?.input as { TransactItems: Array<Record<string, Record<string, unknown>>> }
    expect(transact.TransactItems).toHaveLength(2)
    expect(transact.TransactItems[0]?.Update).toMatchObject({
      UpdateExpression: 'REMOVE #purges.#scopeKey',
      ExpressionAttributeValues: { ':jobId': entry.jobId },
    })
    expect(transact.TransactItems[1]?.Delete?.ConditionExpression).toBe('attribute_exists(sk) AND leaseOwner = :me')
  })
})
