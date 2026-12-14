import { describe, expect, it } from 'vitest'
import {
  InMemoryTable,
  TransactionCanceledError,
  TransactionConflictError,
  ValidationError,
  allOf,
  allOrders,
  exists,
  notExists,
  removeMapEntry,
  runSchedule,
  setMapEntry,
  type Item,
  type TransactOp,
} from '../../src/member/inMemoryRecordStore'

// Requirements 14.11, 4.12: 단일 테이블 의미, 트랜잭션 원자성, 직렬화, 결정적 스케줄러
const meta = (extra: Record<string, unknown> = {}): Item => ({ pk: 'USER#a', sk: 'META', state: 'ACTIVE', purges: {}, ...extra })
const rec = (sk: string): Item => ({ pk: 'USER#a', sk, v: 1 })
const isActive = (e: Readonly<Item> | undefined) => e?.state === 'ACTIVE'

/** META 확인 + 기록 Put (putRecord 모양) */
const writeOps = (sk: string): TransactOp[] => [
  { type: 'ConditionCheck', key: { pk: 'USER#a', sk: 'META' }, condition: isActive, returnOldOnFailure: true },
  { type: 'Put', item: rec(sk), condition: notExists },
]
/** META를 DELETING으로 (requestAccountDeletion 모양: Update 조건 + 다른 항목 Put) */
const beginDelete = (): TransactOp[] => [
  { type: 'Update', key: { pk: 'USER#a', sk: 'META' }, update: (e) => ({ ...(e ?? meta()), state: 'DELETING' }), condition: (e) => !e || e.state !== 'DELETING' },
  { type: 'Put', item: { pk: 'PENDING', sk: 'ACCOUNT_DELETE#a' }, condition: notExists },
]

describe('InMemoryTable 기본 의미', () => {
  it('조건부 put/delete/update와 Query 정렬, 접두사, 페이지', async () => {
    const t = new InMemoryTable()
    await t.putItem(rec('MSN#2'), { condition: notExists })
    await t.putItem(rec('MSN#1'))
    await t.putItem(rec('ARCH#1'))
    await expect(t.putItem(rec('MSN#1'), { condition: notExists })).rejects.toMatchObject({ name: 'ConditionalCheckFailedException' })
    await t.updateItem({ pk: 'USER#a', sk: 'MSN#1' }, (e) => ({ ...(e as Item), v: 2 }), { condition: exists })
    await t.updateItem({ pk: 'USER#a', sk: 'NEW' }, (e) => ({ ...(e ?? { pk: 'USER#a', sk: 'NEW' }), v: 9 })) // upsert
    const page1 = await t.query({ pk: 'USER#a', skPrefix: 'MSN#', limit: 1 })
    expect(page1.items.map((i) => i.sk)).toEqual(['MSN#1'])
    const page2 = await t.query({ pk: 'USER#a', skPrefix: 'MSN#', limit: 1, exclusiveStartKey: page1.lastEvaluatedKey })
    expect(page2.items.map((i) => i.sk)).toEqual(['MSN#2'])
    expect((await t.query({ pk: 'USER#a', ascending: false })).items[0]?.sk).toBe('NEW')
    await t.deleteItem({ pk: 'USER#a', sk: 'ARCH#1' })
    expect(await t.getItem({ pk: 'USER#a', sk: 'ARCH#1' })).toBeUndefined()
    expect(t.calls.query).toBe(3)
  })

  it('읽기 결과를 바꿔도 저장된 항목은 변하지 않는다', async () => {
    const t = new InMemoryTable()
    await t.putItem(meta())
    const got = await t.getItem({ pk: 'USER#a', sk: 'META' })
    ;(got as Item).state = 'HACKED'
    expect((await t.getItem({ pk: 'USER#a', sk: 'META' }))?.state).toBe('ACTIVE')
  })

  it('다른 파티션은 Query에 보이지 않는다', async () => {
    const t = new InMemoryTable()
    t.seed({ pk: 'USER#b', sk: 'MSN#1' })
    t.seed(rec('MSN#1'))
    expect((await t.query({ pk: 'USER#a' })).items).toHaveLength(1)
  })
})

describe('트랜잭션 원자성', () => {
  it('조건이 하나라도 실패하면 아무것도 쓰지 않고 사유를 항목별로 돌려준다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    t.seed(rec('MSN#1'))
    const before = t.dump()
    const err = await t
      .transactWrite([
        { type: 'Put', item: rec('MSN#2'), condition: notExists },
        { type: 'Put', item: { ...rec('MSN#1'), v: 99 }, condition: notExists }, // 실패
        { type: 'Delete', key: { pk: 'USER#a', sk: 'META' } },
      ])
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TransactionCanceledError)
    expect((err as TransactionCanceledError).reasons.map((r) => r.code)).toEqual(['None', 'ConditionalCheckFailed', 'None'])
    expect(t.dump()).toEqual(before)
  })

  it('성공하면 Put/Update/Delete가 함께 적용된다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    t.seed(rec('MSN#old'))
    await t.transactWrite([
      ...writeOps('MSN#1'),
      { type: 'Delete', key: { pk: 'USER#a', sk: 'MSN#old' }, condition: exists },
      { type: 'Update', key: { pk: 'USER#a', sk: 'CNT' }, update: (e) => ({ ...(e ?? { pk: 'USER#a', sk: 'CNT' }), n: 1 }) },
    ])
    expect(t.dump().map((i) => i.sk)).toEqual(['CNT', 'META', 'MSN#1'])
  })

  it('ALL_OLD: 조건 실패 사유에 현재 항목을 담고, 요청한 작업에만 담는다', async () => {
    const t = new InMemoryTable()
    t.seed(meta({ state: 'DELETING' }))
    const err = (await t.transactWrite(writeOps('MSN#1')).catch((e: unknown) => e)) as TransactionCanceledError
    expect(err.reasons[0]).toMatchObject({ code: 'ConditionalCheckFailed', item: { state: 'DELETING' } })
    expect(err.reasons[1]?.item).toBeUndefined()
    // META가 없으면 사유에 항목이 없다
    const t2 = new InMemoryTable()
    const err2 = (await t2.transactWrite(writeOps('MSN#1')).catch((e: unknown) => e)) as TransactionCanceledError
    expect(err2.reasons[0]).toEqual({ code: 'ConditionalCheckFailed' })
  })

  it('같은 항목에 ConditionCheck와 Update를 함께 두면 요청 전체가 거부된다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    await expect(
      t.transactWrite([
        { type: 'ConditionCheck', key: { pk: 'USER#a', sk: 'META' }, condition: exists },
        { type: 'Update', key: { pk: 'USER#a', sk: 'META' }, update: (e) => e as Item },
      ]),
    ).rejects.toBeInstanceOf(ValidationError)
    await expect(t.transactWrite([])).rejects.toBeInstanceOf(ValidationError)
    expect(t.calls.transactWrite).toBe(0)
  })

  it('중첩 Map 경로는 상위 Map이 있어야 하고, 실패하면 전체가 롤백된다', async () => {
    const t = new InMemoryTable()
    t.seed({ pk: 'USER#a', sk: 'META', state: 'ACTIVE' }) // purges 없음
    const ops: TransactOp[] = [
      { type: 'Put', item: rec('PENDING1') },
      { type: 'Update', key: { pk: 'USER#a', sk: 'META' }, update: (e) => setMapEntry(e as Item, 'purges', 'k', { c: 1 }) },
    ]
    const err = (await t.transactWrite(ops).catch((e: unknown) => e)) as TransactionCanceledError
    expect(err.reasons.map((r) => r.code)).toEqual(['None', 'ValidationError'])
    expect(await t.getItem({ pk: 'USER#a', sk: 'PENDING1' })).toBeUndefined()

    t.seed(meta())
    await t.transactWrite(ops)
    const m = await t.getItem({ pk: 'USER#a', sk: 'META' })
    expect(m?.purges).toEqual({ k: { c: 1 } })
    expect(removeMapEntry(m as Item, 'purges', 'k').purges).toEqual({})
  })

  it('조건부 upsert와 키 변경 금지', async () => {
    const t = new InMemoryTable()
    await t.transactWrite(beginDelete())
    expect((await t.getItem({ pk: 'USER#a', sk: 'META' }))?.state).toBe('DELETING')
    const bad = await t
      .transactWrite([{ type: 'Update', key: { pk: 'USER#a', sk: 'X' }, update: () => ({ pk: 'USER#a', sk: 'Y' }) }])
      .catch((e: unknown) => e)
    expect((bad as TransactionCanceledError).reasons[0]?.code).toBe('ValidationError')
  })

  it('allOf로 조건을 조합한다', () => {
    expect(allOf(exists, isActive)(meta())).toBe(true)
    expect(allOf(exists, isActive)(undefined)).toBe(false)
  })
})

describe('직렬화와 TransactionConflict', () => {
  it('같은 항목을 잡은 두 트랜잭션: 겹치면 나중 쪽이 TransactionConflict로 취소된다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    // a는 커밋 지점에서 멈춘 채 META를 잡고 있고, b가 그 사이에 시작한다
    const { outcomes, trace } = await runSchedule(
      {
        a: (g) => t.withGate(g).transactWrite(writeOps('MSN#a')),
        b: (g) => t.withGate(g).transactWrite(writeOps('MSN#b')),
      },
      ['a', 'a', 'b', 'b', 'a'],
    )
    expect(trace).toEqual(['a@transact:prepare', 'a@transact:commit', 'b@transact:prepare', 'b@done', 'a@done'])
    expect(outcomes.a?.ok).toBe(true)
    const b = outcomes.b as { ok: false; error: TransactionCanceledError }
    expect(b.error.reasons.map((r) => r.code)).toEqual(['TransactionConflict', 'None'])
    expect((await t.query({ pk: 'USER#a', skPrefix: 'MSN#' })).items.map((i) => i.sk)).toEqual(['MSN#a'])
  })

  it('겹치지 않으면 둘 다 성공하고, 취소된 쪽은 다시 시도하면 먼저 커밋된 결과를 본다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    const retry = async (view: InMemoryTable, ops: () => TransactOp[]) => {
      for (let i = 0; i < 3; i++) {
        try {
          return await view.transactWrite(ops())
        } catch (e) {
          if (!(e instanceof TransactionCanceledError && e.hasReason('TransactionConflict'))) throw e
        }
      }
      throw new Error('exhausted')
    }
    // 삭제 시작이 기록 쓰기와 겹쳤다가 재시도: 쓰기는 DELETING을 보고 실패해야 한다
    const { outcomes } = await runSchedule(
      {
        del: (g) => t.withGate(g).transactWrite(beginDelete()),
        write: (g) => retry(t.withGate(g), () => writeOps('MSN#w')),
      },
      ['del', 'del', 'write', 'del', 'write', 'write'],
    )
    expect(outcomes.del?.ok).toBe(true)
    const w = outcomes.write as { ok: false; error: TransactionCanceledError }
    expect(w.error.reasons[0]).toMatchObject({ code: 'ConditionalCheckFailed', item: { state: 'DELETING' } })
    expect(await t.getItem({ pk: 'USER#a', sk: 'MSN#w' })).toBeUndefined()
  })

  it('진행 중 트랜잭션이 잡은 항목에 단일 쓰기가 닿으면 TransactionConflictError, 읽기는 막지 않는다', async () => {
    const t = new InMemoryTable()
    t.seed(meta())
    const { outcomes } = await runSchedule(
      {
        tx: (g) => t.withGate(g).transactWrite(writeOps('MSN#1')),
        single: async (g) => {
          const v = t.withGate(g)
          await v.getItem({ pk: 'USER#a', sk: 'META' })
          await v.putItem({ ...meta(), state: 'X' })
        },
      },
      ['tx', 'tx', 'single', 'single', 'single', 'tx'],
    )
    expect(outcomes.tx?.ok).toBe(true)
    expect((outcomes.single as { ok: false; error: unknown }).error).toBeInstanceOf(TransactionConflictError)
  })

  it('잠금은 성공, 실패, 예외 뒤에 모두 풀린다', async () => {
    const t = new InMemoryTable()
    t.seed(meta({ state: 'DELETING' }))
    await t.transactWrite(writeOps('MSN#1')).catch(() => undefined)
    await t.transactWrite([{ type: 'Put', item: rec('Z') }])
    await t.putItem(rec('Z2'))
    expect(t.dump().map((i) => i.sk)).toEqual(['META', 'Z', 'Z2'])
  })
})

describe('결정적 스케줄러', () => {
  const build = () => {
    const t = new InMemoryTable()
    t.seed(meta())
    return {
      t,
      tasks: {
        a: (g: (l: string) => Promise<void>) => t.withGate(g).transactWrite(writeOps('MSN#a')),
        b: (g: (l: string) => Promise<void>) => t.withGate(g).transactWrite(beginDelete()),
      },
    }
  }

  it('같은 순서는 같은 trace와 같은 최종 상태를 낸다', async () => {
    const order = ['a', 'b', 'b', 'a', 'a', 'b']
    const run = async () => {
      const { t, tasks } = build()
      const r = await runSchedule(tasks, order)
      return { trace: r.trace, dump: t.dump(), ok: Object.fromEntries(Object.entries(r.outcomes).map(([k, v]) => [k, v.ok])) }
    }
    const first = await run()
    expect(await run()).toEqual(first)
    expect(await run()).toEqual(first)
  })

  it('order가 모자라면 남은 작업을 선언 순서로 끝까지 돌리고, 끝난 작업의 항목은 건너뛴다', async () => {
    const { tasks } = build()
    const r = await runSchedule(tasks, ['a', 'a', 'a', 'a', 'a'])
    expect(Object.keys(r.outcomes).sort()).toEqual(['a', 'b'])
    expect(r.trace.filter((x) => x.endsWith('@done'))).toEqual(['a@done', 'b@done'])
  })

  it('모르는 작업 이름은 오류', async () => {
    const { tasks } = build()
    await expect(runSchedule(tasks, ['zzz'])).rejects.toThrow('Unknown task')
  })

  it('삭제 시작과 쓰기의 모든 인터리빙: 기록은 삭제 시작보다 먼저 커밋된 경우에만 남고, 둘 다 성공하는 순서는 직렬화된다', async () => {
    const orders = allOrders({ a: 3, b: 3 })
    expect(orders).toHaveLength(20) // C(6,3)
    for (const order of orders) {
      const { t, tasks } = build()
      const r = await runSchedule(tasks, order)
      const meta2 = await t.getItem({ pk: 'USER#a', sk: 'META' })
      const wrote = (await t.getItem({ pk: 'USER#a', sk: 'MSN#a' })) !== undefined
      const aOk = r.outcomes.a?.ok === true
      const bOk = r.outcomes.b?.ok === true
      expect(wrote).toBe(aOk) // 기록은 쓰기가 성공했을 때만 존재한다
      expect(meta2?.state).toBe(bOk ? 'DELETING' : 'ACTIVE') // 취소된 삭제 시작은 아무것도 바꾸지 않는다
      expect(aOk || bOk).toBe(true) // 둘 다 충돌로 지는 일은 없다 (먼저 잠근 쪽이 이긴다)
    }
  })

  it('allOrders는 중복 순열 수와 같다', () => {
    expect(allOrders({ a: 2, b: 1, c: 1 })).toHaveLength(12)
    expect(allOrders({})).toEqual([[]])
  })
})
