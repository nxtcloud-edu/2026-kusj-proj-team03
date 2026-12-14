import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import type { CognitoAdmin } from '../../src/member/cognitoAdmin'
import { runDeletionJobs } from '../../src/member/deletionRunner'
import type { DeletionRunConfig } from '../../src/member/deletionRunner'
import { InMemoryRecordStore, InMemoryTable, allOrders, runSchedule } from '../../src/member/inMemoryRecordStore'
import type { Gate, Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { userPk } from '../../src/member/keys'
import type { PendingJobsConfig } from '../../src/member/pendingJobs'
import type { RetentionPolicy } from '../../src/member/retention'

// Requirements 14.11 / design 3.7.4, 9.6.4 / T-01 (경쟁 부분)
// 결정적 스케줄러(runSchedule + allOrders)로 "삭제 시작"을 쓰기의 앞, 사이, 뒤에 놓은 모든 순서를 실행한다.
//   (a) 삭제 시작이 먼저면 쓰기는 실패한다.
//   (b) 쓰기가 먼저 성공했으면 삭제가 끝난 뒤 그 기록은 남지 않는다.
//   (c) 삭제가 끝난 뒤에는 어떤 쓰기도 기록을 만들지 못한다.
//
// 한계(V-M12): 여기서 확인하는 것은 InMemory 모사 위의 순서다. 스케줄러는 코드가 `gate`를 부른 지점
// (getItem, query, 단일 쓰기, transact:prepare, transact:commit)에서만 끼어들 수 있다. 그 사이의 실제 인터리빙,
// DynamoDB의 트랜잭션 충돌 타이밍, 조건식 평가 자체는 재현하지 못한다. 실제 서비스에서 "META 조건과 쓰기가 같은
// 요청 안에서 원자적으로 평가된다"는 성질은 정적 테스트(writePaths.static)의 요청 모양 단언과 배포 후 통합 테스트가 맡는다.
// `ConditionCheck`끼리의 충돌 여부(V-M12)도 확인하지 못해, 모사는 안전한 쪽(모든 작업 종류를 충돌)으로 둔다.

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const ctx = { userId: SUB }
const NOW = '2026-03-01T00:00:00.000Z'
const CLOCK_MS = Date.parse(NOW) + 1_000
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const RETENTION: RetentionPolicy = { archetype: { months: 12 }, mission: { months: 6 }, goal: { months: null }, fortune: { months: 3 } }
const PENDING_CONFIG: PendingJobsConfig = { backoffBaseMs: 1_000, backoffCapMs: 4_000, maxConsecutiveFailures: 5 }
const RUN: DeletionRunConfig = {
  sliceMs: 10_000,
  runBudgetMs: 60_000,
  leaseMs: 5_000,
  tokenMaxValidityMs: 3_600_000,
  tombMarginMs: 300_000,
}

const cognito: CognitoAdmin = { async deleteUser() {} }

function storeOn(table: InMemoryTable, nowMs: () => number = () => CLOCK_MS): InMemoryRecordStore {
  return new InMemoryRecordStore(table, {
    consentPolicy: POLICY,
    knownStorageVersions: ['1', '2', '3'],
    retention: RETENTION,
    rand8: () => 'abcd1234',
    pendingJobs: PENDING_CONFIG,
    purge: { pageSize: 2, leaseMs: RUN.leaseMs },
    now: nowMs,
    cognito,
  })
}

/** 저장 동의가 있는 활성 계정. 기록은 아직 없다. */
function activeTable(): InMemoryTable {
  const table = new InMemoryTable()
  table.seed({ ...buildMetaItem(SUB, NOW), storage: { granted: true, textVersion: '2', changedAt: NOW }, rev: 1 } as unknown as Item)
  return table
}

const runner = (store: InMemoryRecordStore, nowMs: () => number = () => CLOCK_MS) =>
  runDeletionJobs(store, RUN, { owner: 'worker-1', now: nowMs })

// ---- 쓰기 쪽 작업 ----

type Outcome = { ok: boolean }
type Writer = { name: string; write: (store: InMemoryRecordStore) => Promise<Outcome> }

const WRITERS: Writer[] = [
  { name: 'putRecord(archetype)', write: (s) => s.putRecord(ctx, { kind: 'archetype', body: { cardId: 3 } }, NOW) },
  { name: 'setConsent(analysis 동의)', write: (s) => s.setConsent(ctx, { kind: 'analysis', granted: true, textVersion: '3' }, NOW) },
]

// ---- 관찰 ----

type Snapshot = { label: string; deleting: boolean; records: number }
const isRecordItem = (i: Item) => i.pk === PK && i.sk !== 'META' && i.sk !== 'TOMB'

function snapshot(table: InMemoryTable, label: string): Snapshot {
  const items = table.dump()
  const meta = items.find((i) => i.pk === PK && i.sk === 'META')
  const tomb = items.some((i) => i.pk === PK && i.sk === 'TOMB')
  return { label, deleting: tomb || meta?.state === 'DELETING', records: items.filter(isRecordItem).length }
}

type TaskFn = (store: InMemoryRecordStore) => Promise<Outcome>

/** 각 작업이 한 단계를 마칠 때(멈추거나 끝날 때)마다 테이블 상태를 기록한다. 한 단계에는 쓰기 커밋이 하나뿐이라 순서가 정확하다. */
function observe(table: InMemoryTable, tasks: Record<string, TaskFn>) {
  const snaps: Snapshot[] = [snapshot(table, 'start')]
  const wrapped: Record<string, (gate: Gate) => Promise<Outcome>> = {}
  for (const [name, fn] of Object.entries(tasks)) {
    wrapped[name] = async (gate) => {
      const gated: Gate = async (label) => {
        snaps.push(snapshot(table, `${name}@${label}`))
        await gate(label)
      }
      try {
        return await fn(storeOn(table.withGate(gated)))
      } finally {
        snaps.push(snapshot(table, `${name}@done`))
      }
    }
  }
  return { snaps, wrapped }
}

/** 작업을 혼자 돌려 단계 수를 센다. 모든 순서를 만드는 데 쓴다. */
async function stepCount(name: string, make: () => { table: InMemoryTable; tasks: Record<string, TaskFn> }): Promise<number> {
  const { table, tasks } = make()
  const { wrapped } = observe(table, { [name]: tasks[name] as TaskFn })
  const { trace } = await runSchedule(wrapped, [])
  return trace.length
}

type RaceCase = { make: () => { table: InMemoryTable; tasks: Record<string, TaskFn> } }

/**
 * 삭제 시작(D)과 쓰기(W)의 모든 순서를 실행하고 (a)(b)와 "삭제 시작 뒤에는 기록이 늘지 않는다"를 단언한다.
 * 삭제 시작이 충돌로 거절되면(409 재시도 가능) 호출자가 다시 요청하는 것으로 보고, 마지막에 삭제를 끝까지 진행한다.
 */
async function exploreAllOrders(c: RaceCase): Promise<number> {
  let succeeded = 0
  let refused = 0
  const counts = { W: await stepCount('W', c.make), D: await stepCount('D', c.make) }
  const orders = allOrders(counts)
  expect(orders.length).toBeGreaterThan(1)

  for (const order of orders) {
    const { table, tasks } = c.make()
    const { snaps, wrapped } = observe(table, tasks)
    const { outcomes } = await runSchedule(wrapped, order)
    const where = `order=${order.join('')}`

    const w = outcomes.W
    expect(w?.ok, where).toBe(true) // 작업 자체는 던지지 않는다(거절은 값으로 돌려준다)
    const writeOk = w?.ok === true && w.value.ok
    if (writeOk) succeeded++
    else refused++

    const deleteAt = snaps.findIndex((s) => s.deleting)
    if (deleteAt >= 0) {
      // 삭제 시작 뒤에는 어떤 쓰기도 기록을 늘리지 못한다
      const baseline = (snaps[deleteAt] as Snapshot).records
      for (const s of snaps.slice(deleteAt)) expect(s.records, `${where} ${s.label}`).toBeLessThanOrEqual(baseline)
    }
    const firstRecordAt = snaps.findIndex((s) => s.records > 0)
    if (writeOk) {
      // 쓰기가 성공했다면 그 커밋은 삭제 시작보다 앞이었다
      expect(firstRecordAt, where).toBeGreaterThanOrEqual(0)
      if (deleteAt >= 0) expect(firstRecordAt, where).toBeLessThan(deleteAt)
    } else {
      // (a) 쓰기가 실패했다면 기록을 남기지 않았다
      expect(snaps.some((s) => s.records > 0), where).toBe(false)
    }
    // 삭제가 먼저 시작됐다면 쓰기는 실패여야 한다
    if (deleteAt >= 0 && (firstRecordAt < 0 || firstRecordAt > deleteAt)) expect(writeOk, where).toBe(false)

    // 삭제 요청이 충돌로 거절됐으면 다시 요청한다. 이미 끝났으면(TOMB) 다시 요청하지 않는다.
    // 실행 중 META 잠금과 겹쳐 슬라이스가 실패하면 작업에 백오프가 걸린다. 시계를 앞으로 보내 다음 실행에서 마저 끝낸다.
    const hasTomb = () => table.dump().some((i) => i.pk === PK && i.sk === 'TOMB')
    if (!hasTomb()) {
      const again = await storeOn(table).requestAccountDeletion(ctx, NOW)
      expect(again.ok, where).toBe(true)
    }
    let clock = CLOCK_MS
    const later = () => clock
    const store = storeOn(table, later)
    for (let round = 0; round < 5 && !hasTomb(); round++) {
      clock += 60_000
      await runner(store, later)
    }
    expect(hasTomb(), where).toBe(true)
    // (b) 삭제가 끝난 뒤 이 사용자의 항목은 TOMB 하나다. 먼저 성공한 쓰기의 기록도 남지 않는다
    expect(table.dump().filter((i) => i.pk === PK).map((i) => i.sk), where).toEqual(['TOMB'])
    expect(table.dump().filter((i) => i.pk === 'PENDING'), where).toEqual([])
  }
  // 순서에 따라 성공과 거절이 모두 나와야 한다(한쪽만 나오면 순서 탐색이 의미가 없다)
  expect(succeeded).toBeGreaterThan(0)
  expect(refused).toBeGreaterThan(0)
  return orders.length
}

describe('삭제 시작과 쓰기의 모든 순서 (삭제 요청 한 번의 트랜잭션)', () => {
  for (const writer of WRITERS) {
    it(`${writer.name}: 앞, 사이, 뒤의 모든 순서에서 (a)(b)가 성립한다`, async () => {
      const count = await exploreAllOrders({
        make: () => ({
          table: activeTable(),
          tasks: { W: writer.write, D: (s) => s.requestAccountDeletion(ctx, NOW) },
        }),
      })
      // 쓰기 3단계(시작, 준비, 커밋) x 삭제 3단계의 모든 순열이다
      expect(count).toBeGreaterThanOrEqual(20)
    })
  }
})

describe('삭제 시작과 쓰기의 모든 순서 (삭제 실행까지 한 작업으로)', () => {
  // Z: 삭제 요청 뒤 곧바로 삭제 실행기를 돌린다. 실행기의 질의와 쓰기 사이에도 쓰기가 끼어들 수 있다.
  const chain = (s: InMemoryRecordStore): Promise<Outcome> =>
    s.requestAccountDeletion(ctx, NOW).then(async (r) => {
      if (r.ok) await runner(s)
      return r
    })

  for (const writer of WRITERS) {
    it(`${writer.name}: 삭제 실행 중 어느 지점에 끼어들어도 기록이 남지 않는다`, async () => {
      const count = await exploreAllOrders({
        make: () => ({
          table: activeTable(),
          tasks: { W: writer.write, D: chain },
        }),
      })
      expect(count).toBeGreaterThan(100)
    })
  }
})

describe('삭제가 끝난 뒤에는 어떤 쓰기도 기록을 만들지 못한다 (c)', () => {
  async function completed() {
    const table = activeTable()
    const store = storeOn(table)
    await store.putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW)
    expect((await store.requestAccountDeletion(ctx, NOW)).ok).toBe(true)
    await runner(store)
    expect(table.dump().filter((i) => i.pk === PK).map((i) => i.sk)).toEqual(['TOMB'])
    return { table, store }
  }

  it('모든 쓰기 경로가 거절되고 테이블이 그대로다', async () => {
    const { table, store } = await completed()
    const before = table.dump()

    const results = [
      await store.putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW),
      await store.putRecord(ctx, { kind: 'mission', body: { date: '2026-03-01', cardId: 5, category: 'study', difficulty: 'easy', origin: 'RULE' } }, NOW),
      await store.deleteRecord(ctx, 'archetype', `${NOW}_abcd1234`),
      await store.beginPurge(ctx, { kind: 'all', from: null, to: null }, NOW),
      await store.setConsent(ctx, { kind: 'storage', granted: true, textVersion: '2' }, NOW),
      await store.setConsent(ctx, { kind: 'analysis', granted: true, textVersion: '3' }, NOW),
      await store.requestAccountDeletion(ctx, NOW),
    ]
    for (const r of results) expect(r).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(table.dump()).toEqual(before)
  })

  it('삭제 완료 직전과 직후 사이에 끼어든 쓰기도 기록을 만들지 못한다', async () => {
    // 최종 정리(TOMB Put + META Delete + PENDING Delete)의 앞, 사이, 뒤에 쓰기를 놓는다.
    const make = () => {
      const table = activeTable()
      return { table, tasks: { W: WRITERS[0]?.write as TaskFn, D: chainFull } }
    }
    const chainFull: TaskFn = async (s) => {
      const r = await s.requestAccountDeletion(ctx, NOW)
      if (r.ok) await runner(s)
      return r
    }
    const count = await exploreAllOrders({ make })
    expect(count).toBeGreaterThan(100)
  })
})
