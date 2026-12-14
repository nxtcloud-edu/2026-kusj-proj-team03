import { describe, expect, it, vi } from 'vitest'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable, allOrders, runSchedule } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildPendingItem, buildPurgeJobItem } from '../../src/member/items'
import { PENDING_PK, jobIdOf, purgeSk, userPk } from '../../src/member/keys'
import {
  backoffMs,
  requirePendingJobsConfig,
  selectRunnableJobs,
  sweepPendingJobs,
} from '../../src/member/pendingJobs'
import type { PendingJobsConfig } from '../../src/member/pendingJobs'
import type { PendingJob } from '../../src/member/recordStore'
import type { DocClientLike } from '../../src/member/transact'

// Requirements 14.6, 14.12 / design 9.6.2, 9.6.3 / T-04, T-06, T-11
// 수치는 모두 이 테스트가 주입한 값이다. 운영 값(D-11)이 아니다.

const SUB = '11111111-2222-3333-4444-555555555555'
const CONFIG: PendingJobsConfig = { backoffBaseMs: 10, backoffCapMs: 40, maxConsecutiveFailures: 3 }
const LEASE = 100
const T0 = 1_000_000

const KINDS = ['archetype', 'mission', 'fortune', 'goal'] as const

function jobItem(index: number, nextAttemptAt = T0): Item {
  const kind = KINDS[index % KINDS.length] as (typeof KINDS)[number]
  const from = index < KINDS.length ? null : `2026-01-${String(index).padStart(2, '0')}`
  const sk = purgeSk(SUB, `${kind}:${from ?? '*'}:*`)
  const requestedAt = `2026-03-01T00:00:${String(index).padStart(2, '0')}.000Z`
  const entry = {
    jobId: jobIdOf(sk),
    kind,
    from,
    to: null,
    cutoff: requestedAt,
    requestedAt,
  }
  return buildPurgeJobItem(SUB, sk, entry, nextAttemptAt) as unknown as Item
}

function setup(count: number, opts: { pageSize?: number; config?: Partial<PendingJobsConfig> } = {}) {
  const table = new InMemoryTable()
  for (let i = 0; i < count; i++) table.seed(jobItem(i))
  const store = new InMemoryRecordStore(table, { pendingJobs: opts.config ?? CONFIG, pendingPageSize: opts.pageSize })
  return { table, store }
}

const pendingItems = (table: InMemoryTable) => table.dump().filter((i) => i.pk === PENDING_PK)
const itemOf = (table: InMemoryTable, sk: string) => pendingItems(table).find((i) => i.sk === sk) as Item

describe('설정과 백오프', () => {
  it('설정이 없거나 올바르지 않으면 던진다 (운영 기본값 없음)', () => {
    expect(() => requirePendingJobsConfig(undefined)).toThrow('InvalidPendingJobsConfig')
    expect(() => requirePendingJobsConfig({ backoffBaseMs: 10, backoffCapMs: 40 })).toThrow('InvalidPendingJobsConfig')
    expect(() => requirePendingJobsConfig({ ...CONFIG, backoffCapMs: 5 })).toThrow('InvalidPendingJobsConfig')
    expect(() => requirePendingJobsConfig({ ...CONFIG, maxConsecutiveFailures: 0 })).toThrow('InvalidPendingJobsConfig')
    expect(requirePendingJobsConfig(CONFIG)).toEqual(CONFIG)
  })

  it('min(base × 2^(n−1), cap)이며 아주 큰 n에서도 cap이다', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffMs(n, CONFIG))).toEqual([10, 20, 40, 40, 40])
    expect(backoffMs(5000, CONFIG)).toBe(40)
  })

  it('recordFailure는 설정이 없으면 던지고 아무것도 쓰지 않는다', async () => {
    const table = new InMemoryTable()
    table.seed(jobItem(0))
    const store = new InMemoryRecordStore(table)
    const [job] = await store.listJobs()
    const held = await store.tryAcquireLease(job as PendingJob, 'w1', T0, LEASE)
    await expect(store.recordFailure(held as PendingJob, 'w1', { code: 'X', name: 'X' }, T0)).rejects.toThrow('InvalidPendingJobsConfig')
    expect(itemOf(table, (job as PendingJob).sk).status).toBe('RUNNING')
  })
})

describe('T-11: PENDING 항목에는 expiresAt이 없다', () => {
  it('생성 함수가 만든 항목에 없고, 임대와 연장과 실패 기록 뒤에도 생기지 않는다', async () => {
    expect('expiresAt' in buildPendingItem({ sk: 'x', type: 'PURGE', jobId: 'j', requestedAt: 'r' })).toBe(false)
    expect('expiresAt' in jobItem(0)).toBe(false)

    const { table, store } = setup(1)
    const [job] = await store.listJobs()
    const held = (await store.tryAcquireLease(job as PendingJob, 'w1', T0, LEASE)) as PendingJob
    await store.extendLease(held, 'w1', T0 + 10, LEASE)
    await store.recordFailure(held, 'w1', { code: 'Boom', name: 'BoomError' }, T0 + 20)
    expect(pendingItems(table).every((i) => !('expiresAt' in i))).toBe(true)
  })
})

describe('listJobs (InMemory)', () => {
  it('작은 페이지 크기로도 PENDING 전체를 읽고 사용자 항목은 읽지 않는다', async () => {
    const { table, store } = setup(5, { pageSize: 2 })
    table.seed({ pk: userPk(SUB), sk: 'META' })
    const jobs = await store.listJobs()
    expect(jobs).toHaveLength(5)
    expect(new Set(jobs.map((j) => j.sk)).size).toBe(5)
    expect(table.calls.query).toBe(3)
  })

  it('작업 필드를 포트 모양으로 옮긴다', async () => {
    const { store } = setup(1)
    const [job] = await store.listJobs()
    expect(job).toMatchObject({
      type: 'PURGE',
      status: 'QUEUED',
      failureCount: 0,
      nextAttemptAtMs: T0,
      requestedAt: '2026-03-01T00:00:00.000Z',
    })
    expect(job?.leaseOwner).toBeUndefined()
  })

  it('알아볼 수 없는 항목은 건너뛰고 나머지를 돌려준다', async () => {
    const { table, store } = setup(2)
    table.seed({ pk: PENDING_PK, sk: 'PURGE#garbage', type: 'NOPE' })
    expect(await store.listJobs()).toHaveLength(2)
  })
})

describe('T-04: 임대는 하나만 성공한다', () => {
  it('두 워커의 모든 실행 순서에서 정확히 한 쪽만 임대를 얻는다', async () => {
    for (const order of allOrders({ a: 2, b: 2 })) {
      const table = new InMemoryTable()
      table.seed(jobItem(0))
      const sk = (jobItem(0) as Item).sk
      const job = { type: 'PURGE', sk, jobId: jobIdOf(sk), status: 'QUEUED', requestedAt: 'r' } as PendingJob
      const worker = (owner: string) => async (gate: (l: string) => Promise<void>) =>
        new InMemoryRecordStore(table.withGate(gate), { pendingJobs: CONFIG }).tryAcquireLease(job, owner, T0, LEASE)

      const { outcomes } = await runSchedule({ a: worker('a'), b: worker('b') }, order)
      const results = ['a', 'b'].map((n) => {
        const o = outcomes[n]
        return o?.ok ? o.value : 'ERROR'
      })
      expect(results.filter((r) => r !== null)).toHaveLength(1)
      const winner = results[0] !== null ? 'a' : 'b'
      expect(itemOf(table, sk)).toMatchObject({ status: 'RUNNING', leaseOwner: winner, leaseUntil: T0 + LEASE, attempts: 1 })
    }
  })

  it('임대 경계: leaseUntil과 같은 시각에는 얻을 수 없고 지나면 얻는다', async () => {
    const { store } = setup(1)
    const [job] = (await store.listJobs()) as [PendingJob]
    expect(await store.tryAcquireLease(job, 'a', T0, LEASE)).not.toBeNull()
    expect(await store.tryAcquireLease(job, 'b', T0 + LEASE, LEASE)).toBeNull()
    expect(await store.tryAcquireLease(job, 'b', T0 + LEASE + 1, LEASE)).not.toBeNull()
  })

  it('nextAttemptAt 전에는 얻을 수 없다', async () => {
    const table = new InMemoryTable()
    table.seed(jobItem(0, T0 + 500))
    const store = new InMemoryRecordStore(table, { pendingJobs: CONFIG })
    const [job] = (await store.listJobs()) as [PendingJob]
    expect(await store.tryAcquireLease(job, 'a', T0 + 499, LEASE)).toBeNull()
    expect(await store.tryAcquireLease(job, 'a', T0 + 500, LEASE)).toMatchObject({ status: 'RUNNING', leaseOwner: 'a' })
  })

  it('없어진 작업은 null이다', async () => {
    const { table, store } = setup(1)
    const [job] = (await store.listJobs()) as [PendingJob]
    await table.deleteItem({ pk: PENDING_PK, sk: job.sk })
    expect(await store.tryAcquireLease(job, 'a', T0, LEASE)).toBeNull()
    expect(pendingItems(table)).toHaveLength(0)
  })
})

describe('임대 만료 인수와 이전 워커의 쓰기', () => {
  it('인수 뒤 이전 워커의 연장과 실패 기록은 실패하고 새 워커의 상태를 바꾸지 않는다', async () => {
    const { table, store } = setup(1)
    const [job] = (await store.listJobs()) as [PendingJob]
    const a = (await store.tryAcquireLease(job, 'a', T0, LEASE)) as PendingJob
    expect(await store.extendLease(a, 'a', T0 + 50, LEASE)).toBe(true)

    const takeoverAt = T0 + 50 + LEASE + 1
    const b = (await store.tryAcquireLease(job, 'b', takeoverAt, LEASE)) as PendingJob
    expect(b).toMatchObject({ leaseOwner: 'b', leaseUntilMs: takeoverAt + LEASE })

    expect(await store.extendLease(a, 'a', takeoverAt + 1, LEASE)).toBe(false)
    const before = itemOf(table, job.sk)
    await store.recordFailure(a, 'a', { code: 'Late', name: 'LateError' }, takeoverAt + 2)
    expect(itemOf(table, job.sk)).toEqual(before)
    expect(before).toMatchObject({ status: 'RUNNING', leaseOwner: 'b', attempts: 2, consecutiveFailures: 0 })

    expect(await store.extendLease(b, 'b', takeoverAt + 3, LEASE)).toBe(true)
  })

  it('이미 지워진 작업의 연장은 false, 실패 기록은 아무것도 만들지 않는다', async () => {
    const { table, store } = setup(1)
    const [job] = (await store.listJobs()) as [PendingJob]
    const a = (await store.tryAcquireLease(job, 'a', T0, LEASE)) as PendingJob
    await table.deleteItem({ pk: PENDING_PK, sk: job.sk })
    expect(await store.extendLease(a, 'a', T0 + 1, LEASE)).toBe(false)
    await store.recordFailure(a, 'a', { code: 'X', name: 'X' }, T0 + 2)
    expect(pendingItems(table)).toHaveLength(0)
  })
})

describe('recordFailure: 백오프와 NEEDS_ATTENTION', () => {
  it('연속 실패마다 백오프가 늘고 한도에서 NEEDS_ATTENTION이 되며 cap 간격으로 계속 재시도한다', async () => {
    const { table, store } = setup(1)
    const [first] = (await store.listJobs()) as [PendingJob]
    const sk = first.sk
    let now = T0
    const expected = [
      { status: 'FAILED', wait: 10 },
      { status: 'FAILED', wait: 20 },
      { status: 'NEEDS_ATTENTION', wait: 40 },
      { status: 'NEEDS_ATTENTION', wait: 40 },
    ]
    for (const [i, step] of expected.entries()) {
      const [listed] = (await store.listJobs()) as [PendingJob]
      const held = (await store.tryAcquireLease(listed, 'w', now, LEASE)) as PendingJob
      expect(held).not.toBeNull()
      await store.recordFailure(held, 'w', { code: 'Throttled', name: 'ThrottlingException' }, now)
      const item = itemOf(table, sk)
      expect(item).toMatchObject({ status: step.status, consecutiveFailures: i + 1, nextAttemptAt: now + step.wait })
      expect(item.leaseOwner).toBeUndefined()
      expect(item.leaseUntil).toBeUndefined()
      expect(item.lastError).toEqual({ code: 'Throttled', name: 'ThrottlingException', at: new Date(now).toISOString() })

      // nextAttemptAt 전에는 다시 실행되지 않고, 이후에는 NEEDS_ATTENTION도 다시 실행된다
      expect(await store.tryAcquireLease(listed, 'w', now + step.wait - 1, LEASE)).toBeNull()
      now += step.wait
    }
  })

  it('lastError에는 코드와 이름만 있고 길이가 제한된다', async () => {
    const { table, store } = setup(1)
    const [job] = (await store.listJobs()) as [PendingJob]
    const held = (await store.tryAcquireLease(job, 'w', T0, LEASE)) as PendingJob
    await store.recordFailure(held, 'w', { code: 'c'.repeat(500), name: 'n'.repeat(500) }, T0)
    const err = itemOf(table, job.sk).lastError as Record<string, string>
    expect(Object.keys(err).sort()).toEqual(['at', 'code', 'name'])
    expect(err.code).toHaveLength(80)
    expect(err.name).toHaveLength(80)
  })
})

describe('selectRunnableJobs', () => {
  const base = { type: 'PURGE', jobId: 'j', status: 'QUEUED', requestedAt: 'r' } as const
  it('실행 대상만 updatedAt이 오래된 순으로 고른다', () => {
    const jobs: PendingJob[] = [
      { ...base, sk: 'c', nextAttemptAtMs: 5, updatedAt: '2026-03-03' },
      { ...base, sk: 'a', nextAttemptAtMs: 5, updatedAt: '2026-03-01' },
      { ...base, sk: 'future', nextAttemptAtMs: 99, updatedAt: '2026-02-01' },
      { ...base, sk: 'leased', nextAttemptAtMs: 5, leaseUntilMs: 50, updatedAt: '2026-02-01' },
      { ...base, sk: 'expired', nextAttemptAtMs: 5, leaseUntilMs: 9, updatedAt: '2026-03-02' },
      { ...base, sk: 'noNext', updatedAt: '2026-01-01' },
    ]
    expect(selectRunnableJobs(jobs, 10).map((j) => j.sk)).toEqual(['a', 'expired', 'c'])
    expect(jobs).toHaveLength(6)
  })
})

describe('T-06: 앞쪽 작업의 반복 실패가 뒤쪽 작업을 막지 않는다', () => {
  it('같은 호출에서 뒤쪽 작업이 실행되고, 이후 호출에서도 실패 작업은 백오프 동안 건너뛴다', async () => {
    const { table, store } = setup(3)
    const skOf = (i: number) => (jobItem(i) as Item).sk
    const failing = skOf(0)
    const ran: string[] = []
    let now = T0

    const run = async (job: PendingJob) => {
      ran.push(job.sk)
      if (job.sk === failing) throw Object.assign(new Error('secret message'), { code: 'AccessDenied' })
      await table.deleteItem({ pk: PENDING_PK, sk: job.sk })
    }
    const sweep = () => sweepPendingJobs(store, { owner: 'w', leaseMs: LEASE, now: () => now }, run)

    expect(await sweep()).toEqual({ ran: 3, succeeded: 2, failed: 1, skipped: 0 })
    expect(ran).toEqual([skOf(0), skOf(1), skOf(2)])
    expect(pendingItems(table).map((i) => i.sk)).toEqual([failing])
    expect(itemOf(table, failing)).toMatchObject({ status: 'FAILED', consecutiveFailures: 1, nextAttemptAt: T0 + 10 })
    expect(JSON.stringify(itemOf(table, failing))).not.toContain('secret message')

    // 백오프 안에서는 실행하지 않는다
    now = T0 + 5
    expect(await sweep()).toMatchObject({ ran: 0 })

    // 반복 실패해도 새로 들어온 뒤쪽 작업은 같은 호출에서 실행된다
    for (let i = 0; i < 4; i++) {
      now += 1_000
      table.seed(jobItem(10 + i, now))
      ran.length = 0
      const r = await sweep()
      expect(ran).toContain((jobItem(10 + i) as Item).sk)
      expect(r.failed).toBe(1)
    }
    expect(itemOf(table, failing)).toMatchObject({ status: 'NEEDS_ATTENTION', attempts: 5 })
  })

  it('임대 경쟁에서 진 작업은 건너뛴다', async () => {
    const { store } = setup(2)
    const [a] = (await store.listJobs()) as [PendingJob, PendingJob]
    await store.tryAcquireLease(a, 'other', T0, LEASE)
    const ran: string[] = []
    const r = await sweepPendingJobs(store, { owner: 'w', leaseMs: LEASE, now: () => T0 }, async (j) => void ran.push(j.sk))
    // 임대 중인 작업은 목록 단계에서 이미 대상이 아니다
    expect(r).toEqual({ ran: 1, succeeded: 1, failed: 0, skipped: 0 })
    expect(ran).not.toContain(a.sk)
  })
})

// ---- Dynamo: 가짜 클라이언트로 요청 모양만 확인한다. 조건식의 실제 동작은 배포 후 확인한다 (V-M13) ----

type Sent = { name: string; input: Record<string, unknown> }

function fakeClient(responder: (sent: Sent) => unknown) {
  const sent: Sent[] = []
  const client: DocClientLike = {
    send: vi.fn(async (command: unknown) => {
      const c = command as { constructor: { name: string }; input: Record<string, unknown> }
      const s = { name: c.constructor.name, input: c.input }
      sent.push(s)
      return responder(s)
    }),
  }
  return { client, sent }
}

const awsError = (name: string) => Object.assign(new Error(`${name}: sensitive detail`), { name })

function dynamo(client: DocClientLike, extra: { pendingPageSize?: number; pendingJobs?: Partial<PendingJobsConfig> } = {}) {
  return new DynamoRecordStore({ tableName: 'T', client, pendingJobs: CONFIG, ...extra })
}

const sampleJob = { type: 'PURGE', sk: `PURGE#${SUB}#mission:*:*`, jobId: 'j', status: 'QUEUED', requestedAt: 'r' } as PendingJob

describe('DynamoRecordStore.listJobs (요청 모양)', () => {
  it('PENDING 파티션을 ConsistentRead로 Query하고 LastEvaluatedKey가 없어질 때까지 모든 페이지를 읽는다', async () => {
    const pages = [
      { Items: [jobItem(0), jobItem(1)], LastEvaluatedKey: { pk: PENDING_PK, sk: (jobItem(1) as Item).sk } },
      { Items: [jobItem(2)], LastEvaluatedKey: { pk: PENDING_PK, sk: (jobItem(2) as Item).sk } },
      { Items: [jobItem(3), { pk: PENDING_PK, sk: 'bad' }] },
    ]
    let call = 0
    const { client, sent } = fakeClient(() => pages[call++])
    const jobs = await dynamo(client, { pendingPageSize: 2 }).listJobs()

    expect(jobs).toHaveLength(4)
    expect(sent).toHaveLength(3)
    expect(sent.every((s) => s.name === 'QueryCommand')).toBe(true)
    expect(sent[0]?.input).toEqual({
      TableName: 'T',
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': 'PENDING' },
      ConsistentRead: true,
      Limit: 2,
    })
    expect(sent[1]?.input.ExclusiveStartKey).toEqual({ pk: PENDING_PK, sk: (jobItem(1) as Item).sk })
    expect(sent[2]?.input.ExclusiveStartKey).toEqual({ pk: PENDING_PK, sk: (jobItem(2) as Item).sk })
  })

  it('페이지 크기를 지정하지 않으면 Limit을 보내지 않는다 (앞쪽 N건만 읽지 않는다)', async () => {
    const { client, sent } = fakeClient(() => ({ Items: [] }))
    await dynamo(client).listJobs()
    expect('Limit' in (sent[0]?.input ?? {})).toBe(false)
    expect('ExclusiveStartKey' in (sent[0]?.input ?? {})).toBe(false)
  })
})

describe('DynamoRecordStore.tryAcquireLease (요청 모양)', () => {
  it('조건부 UpdateItem이며 조건식과 값이 설계 9.6.3 규칙 2와 같다', async () => {
    const { client, sent } = fakeClient(() => ({ Attributes: { ...jobItem(1), status: 'RUNNING', leaseOwner: 'w', leaseUntil: T0 + LEASE } }))
    const held = await dynamo(client).tryAcquireLease(sampleJob, 'w', T0, LEASE)

    expect(held).toMatchObject({ status: 'RUNNING', leaseOwner: 'w', leaseUntilMs: T0 + LEASE })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.name).toBe('UpdateCommand')
    expect(sent[0]?.input).toEqual({
      TableName: 'T',
      Key: { pk: 'PENDING', sk: sampleJob.sk },
      UpdateExpression: 'SET #status = :running, leaseOwner = :me, leaseUntil = :until, updatedAt = :updatedAt ADD attempts :one',
      ConditionExpression:
        'attribute_exists(sk) AND nextAttemptAt <= :now AND (attribute_not_exists(leaseUntil) OR leaseUntil < :now)',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':running': 'RUNNING',
        ':me': 'w',
        ':until': T0 + LEASE,
        ':updatedAt': new Date(T0).toISOString(),
        ':now': T0,
        ':one': 1,
      },
      ReturnValues: 'ALL_NEW',
    })
  })

  it('조건 실패와 트랜잭션 충돌은 null이고, 다른 오류는 이름만 가진 오류로 던진다', async () => {
    for (const name of ['ConditionalCheckFailedException', 'TransactionConflictException']) {
      const { client } = fakeClient(() => {
        throw awsError(name)
      })
      expect(await dynamo(client).tryAcquireLease(sampleJob, 'w', T0, LEASE)).toBeNull()
    }
    const { client } = fakeClient(() => {
      throw awsError('ProvisionedThroughputExceededException')
    })
    const err = await dynamo(client)
      .tryAcquireLease(sampleJob, 'w', T0, LEASE)
      .catch((e: Error) => e)
    expect((err as Error).name).toBe('ProvisionedThroughputExceededException')
    expect((err as Error).message).not.toContain('sensitive')
  })
})

describe('DynamoRecordStore.extendLease (요청 모양)', () => {
  it('leaseOwner 조건으로 leaseUntil만 늘리고, 조건 실패는 false다', async () => {
    const ok = fakeClient(() => ({}))
    expect(await dynamo(ok.client).extendLease(sampleJob, 'w', T0, LEASE)).toBe(true)
    expect(ok.sent[0]?.input).toEqual({
      TableName: 'T',
      Key: { pk: 'PENDING', sk: sampleJob.sk },
      UpdateExpression: 'SET leaseUntil = :until, updatedAt = :updatedAt',
      ConditionExpression: 'attribute_exists(sk) AND leaseOwner = :me',
      ExpressionAttributeValues: { ':me': 'w', ':until': T0 + LEASE, ':updatedAt': new Date(T0).toISOString() },
    })

    const lost = fakeClient(() => {
      throw awsError('ConditionalCheckFailedException')
    })
    expect(await dynamo(lost.client).extendLease(sampleJob, 'old', T0, LEASE)).toBe(false)
  })
})

describe('DynamoRecordStore.recordFailure (요청 모양)', () => {
  it('임대 조건 아래에서 실패 횟수, 다음 시도, lastError를 쓰고 임대를 지운다. expiresAt은 쓰지 않는다', async () => {
    const { client, sent } = fakeClient(() => ({}))
    const held: PendingJob = { ...sampleJob, status: 'RUNNING', failureCount: 1 }
    await dynamo(client).recordFailure(held, 'w', { code: 'AccessDenied', name: 'AccessDeniedException' }, T0)

    const input = sent[0]?.input as Record<string, unknown>
    expect(input).toEqual({
      TableName: 'T',
      Key: { pk: 'PENDING', sk: sampleJob.sk },
      UpdateExpression:
        'SET #status = :status, consecutiveFailures = :failures, nextAttemptAt = :next, lastError = :lastError, updatedAt = :updatedAt REMOVE leaseOwner, leaseUntil',
      ConditionExpression: 'attribute_exists(sk) AND leaseOwner = :me',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':me': 'w',
        ':status': 'FAILED',
        ':failures': 2,
        ':next': T0 + 20,
        ':lastError': { code: 'AccessDenied', name: 'AccessDeniedException', at: new Date(T0).toISOString() },
        ':updatedAt': new Date(T0).toISOString(),
      },
    })
    expect(JSON.stringify(input)).not.toContain('expiresAt')
  })

  it('한도에 이르면 NEEDS_ATTENTION이고 백오프는 cap에서 멈춘다', async () => {
    const { client, sent } = fakeClient(() => ({}))
    await dynamo(client).recordFailure({ ...sampleJob, failureCount: 9 }, 'w', { code: 'X', name: 'X' }, T0)
    const values = (sent[0]?.input.ExpressionAttributeValues ?? {}) as Record<string, unknown>
    expect(values).toMatchObject({ ':status': 'NEEDS_ATTENTION', ':failures': 10, ':next': T0 + 40 })
  })

  it('임대를 잃으면 조용히 끝나고, 다른 오류는 이름만 가진 오류로 던지며, 설정이 없으면 보내지 않고 던진다', async () => {
    const lost = fakeClient(() => {
      throw awsError('ConditionalCheckFailedException')
    })
    await expect(dynamo(lost.client).recordFailure(sampleJob, 'old', { code: 'X', name: 'X' }, T0)).resolves.toBeUndefined()

    const broken = fakeClient(() => {
      throw awsError('InternalServerError')
    })
    const err = await dynamo(broken.client)
      .recordFailure(sampleJob, 'w', { code: 'X', name: 'X' }, T0)
      .catch((e: Error) => e)
    expect((err as Error).name).toBe('InternalServerError')
    expect((err as Error).message).not.toContain('sensitive')

    const none = fakeClient(() => ({}))
    const noConfig = new DynamoRecordStore({ tableName: 'T', client: none.client })
    await expect(noConfig.recordFailure(sampleJob, 'w', { code: 'X', name: 'X' }, T0)).rejects.toThrow('InvalidPendingJobsConfig')
    expect(none.sent).toHaveLength(0)
  })
})
