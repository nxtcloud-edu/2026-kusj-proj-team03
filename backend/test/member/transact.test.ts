import { describe, expect, it } from 'vitest'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { classifyMetaItem, resolveMetaFailure, transactWrite } from '../../src/member/transact'
import type { DocClientLike, TransactItem } from '../../src/member/transact'

const TABLE = 'test-table'
const SUB = 'sub-1'
const ITEMS: TransactItem[] = [
  { ConditionCheck: { TableName: TABLE, Key: { pk: 'U#sub-1', sk: 'META' }, ConditionExpression: 'attribute_exists(sk)' } },
]
const noSleep = async () => {}

class CancelError extends Error {
  CancellationReasons: unknown[]
  constructor(reasons: unknown[]) {
    super('canceled')
    this.name = 'TransactionCanceledException'
    this.CancellationReasons = reasons
  }
}

type Sent = { name: string; input: any }

/** 미리 정한 응답을 차례로 돌려주는 가짜 클라이언트. AWS를 호출하지 않는다. */
function fakeClient(responses: Array<unknown | Error>): DocClientLike & { sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    async send(command: any) {
      sent.push({ name: command.constructor.name, input: command.input })
      const next = responses.shift()
      if (next instanceof Error) throw next
      return next ?? {}
    },
  }
}

const conditionFailed = (Item?: Record<string, unknown>) => ({ Code: 'ConditionalCheckFailed', Item })
const none = { Code: 'None' }
const VERSIONS = ['2026-01']

const activeMeta = (storage: Record<string, unknown>) => ({ pk: 'U#sub-1', sk: 'META', state: 'ACTIVE', storage })

describe('transactWrite', () => {
  it('성공하면 한 번만 보낸다', async () => {
    const client = fakeClient([{}])
    expect(await transactWrite(client, ITEMS, { sleep: noSleep })).toEqual({ ok: true })
    expect(client.sent).toHaveLength(1)
    expect(client.sent[0].name).toBe('TransactWriteCommand')
    expect(client.sent[0].input.TransactItems).toBe(ITEMS)
  })

  it('조건 실패 취소는 다시 시도하지 않고 사유를 돌려준다', async () => {
    const client = fakeClient([new CancelError([conditionFailed({ state: 'DELETING' }), none])])
    const out = await transactWrite(client, ITEMS, { sleep: noSleep })
    expect(client.sent).toHaveLength(1)
    expect(out).toMatchObject({ ok: false, reason: 'CANCELED' })
    if (!out.ok && out.reason === 'CANCELED') {
      expect(out.reasons[0]).toMatchObject({ Code: 'ConditionalCheckFailed', Item: { state: 'DELETING' } })
      expect(out.reasons[1].Code).toBe('None')
    }
  })

  it('TransactionConflict는 재시도하고 이후 성공하면 성공이다', async () => {
    const client = fakeClient([new CancelError([{ Code: 'TransactionConflict' }]), {}])
    const sleeps: number[] = []
    const out = await transactWrite(client, ITEMS, { sleep: async (ms) => void sleeps.push(ms), random: () => 0 })
    expect(out).toEqual({ ok: true })
    expect(client.sent).toHaveLength(2)
    expect(sleeps).toHaveLength(1)
  })

  it('TransactionConflict가 3회 이어지면 CONFLICT', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, none])
    const client = fakeClient([conflict(), conflict(), conflict(), {}])
    const out = await transactWrite(client, ITEMS, { sleep: noSleep })
    expect(out).toEqual({ ok: false, reason: 'CONFLICT' })
    expect(client.sent).toHaveLength(3)
  })

  it('재시도 중 조건 실패로 바뀌면 그 사유를 돌려준다', async () => {
    const client = fakeClient([
      new CancelError([{ Code: 'TransactionConflict' }]),
      new CancelError([conditionFailed({ state: 'DELETING' })]),
    ])
    const out = await transactWrite(client, ITEMS, { sleep: noSleep })
    expect(out).toMatchObject({ ok: false, reason: 'CANCELED' })
    expect(client.sent).toHaveLength(2)
  })

  it('AttributeValue 모양의 Item도 일반 값으로 바꾼다', async () => {
    const marshalled = { sk: { S: 'META' }, state: { S: 'DELETING' }, rev: { N: '2' }, storage: { M: { granted: { BOOL: true } } } }
    const client = fakeClient([new CancelError([conditionFailed(marshalled)])])
    const out = await transactWrite(client, ITEMS, { sleep: noSleep })
    expect(out).toMatchObject({
      reasons: [{ Item: { sk: 'META', state: 'DELETING', rev: 2, storage: { granted: true } } }],
    })
  })

  it('취소가 아닌 오류는 이름만 가진 오류로 던진다', async () => {
    const raw = new Error('secret table detail U#sub-1')
    raw.name = 'ProvisionedThroughputExceededException'
    const client = fakeClient([raw])
    const err = await transactWrite(client, ITEMS, { sleep: noSleep }).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).name).toBe('ProvisionedThroughputExceededException')
    expect((err as Error).message).not.toContain('secret')
  })
})

describe('classifyMetaItem', () => {
  it('DELETING은 ACCOUNT_DELETING', () => {
    expect(classifyMetaItem({ state: 'DELETING' }, 'WRITE_GUARD', VERSIONS)).toEqual({ kind: 'ACCOUNT_DELETING' })
    expect(classifyMetaItem({ state: 'DELETING' }, 'ACTIVE_GUARD', VERSIONS)).toEqual({ kind: 'ACCOUNT_DELETING' })
  })

  it('ACTIVE에서 저장 동의가 없거나 문구 버전이 낮으면 CONSENT_REQUIRED', () => {
    const consent = { kind: 'CONSENT_REQUIRED', missing: ['storage'] }
    expect(classifyMetaItem(activeMeta({ granted: false, textVersion: null }), 'WRITE_GUARD', VERSIONS)).toEqual(consent)
    expect(classifyMetaItem(activeMeta({ granted: true, textVersion: '2025-01' }), 'WRITE_GUARD', VERSIONS)).toEqual(consent)
  })

  it('동의가 충분한데 조건이 실패했거나 ACTIVE_GUARD이면 CONFLICT', () => {
    expect(classifyMetaItem(activeMeta({ granted: true, textVersion: '2026-01' }), 'WRITE_GUARD', VERSIONS)).toEqual({ kind: 'CONFLICT' })
    expect(classifyMetaItem(activeMeta({ granted: false, textVersion: null }), 'ACTIVE_GUARD', VERSIONS)).toEqual({ kind: 'CONFLICT' })
  })
})

describe('resolveMetaFailure', () => {
  const input = { sub: SUB, guard: 'WRITE_GUARD' as const, allowedStorageVersions: VERSIONS }

  it('사유에 현재 값이 있으면 다시 읽지 않는다', async () => {
    const client = fakeClient([])
    const out = await resolveMetaFailure(client, TABLE, { Code: 'ConditionalCheckFailed', Item: { state: 'DELETING' } }, input)
    expect(out).toEqual({ kind: 'ACCOUNT_DELETING' })
    expect(client.sent).toHaveLength(0)
  })

  it('사유에 값이 없으면 META를 ConsistentRead로 읽어 응답을 고른다', async () => {
    const client = fakeClient([{ Item: { sk: 'META', state: 'DELETING' } }])
    const out = await resolveMetaFailure(client, TABLE, { Code: 'ConditionalCheckFailed' }, input)
    expect(out).toEqual({ kind: 'ACCOUNT_DELETING' })
    expect(client.sent).toHaveLength(1)
    expect(client.sent[0].name).toBe('GetCommand')
    expect(client.sent[0].input).toMatchObject({
      TableName: TABLE,
      Key: { pk: 'U#sub-1', sk: 'META' },
      ConsistentRead: true,
    })
  })

  it('META가 없고 TOMB가 있으면 UNAUTHORIZED', async () => {
    const client = fakeClient([{}, { Item: { sk: 'TOMB' } }])
    const out = await resolveMetaFailure(client, TABLE, { Code: 'ConditionalCheckFailed' }, input)
    expect(out).toEqual({ kind: 'UNAUTHORIZED' })
    expect(client.sent.map((s) => s.input.Key.sk)).toEqual(['META', 'TOMB'])
    expect(client.sent[1].input.ConsistentRead).toBe(true)
  })

  it('META도 TOMB도 없으면 CONSENT_REQUIRED(storage)', async () => {
    const client = fakeClient([{}, {}])
    expect(await resolveMetaFailure(client, TABLE, { Code: 'ConditionalCheckFailed' }, input)).toEqual({
      kind: 'CONSENT_REQUIRED',
      missing: ['storage'],
    })
  })

  it('deleteRecord(ACTIVE_GUARD)는 META도 TOMB도 없으면 204 대상', async () => {
    const client = fakeClient([{}, {}])
    const out = await resolveMetaFailure(client, TABLE, { Code: 'ConditionalCheckFailed' }, { ...input, guard: 'ACTIVE_GUARD' })
    expect(out).toEqual({ kind: 'NOTHING_TO_DELETE' })
  })
})

describe('DynamoRecordStore 골격', () => {
  it('생성만으로는 클라이언트를 호출하지 않는다', () => {
    const client = fakeClient([])
    const store = new DynamoRecordStore({ tableName: TABLE, client })
    expect(store.tableName).toBe(TABLE)
    expect(client.sent).toHaveLength(0)
  })

  it('기본 클라이언트는 지연 생성이라 생성자가 AWS에 접근하지 않는다', () => {
    expect(() => new DynamoRecordStore({ tableName: TABLE })).not.toThrow()
  })
})
