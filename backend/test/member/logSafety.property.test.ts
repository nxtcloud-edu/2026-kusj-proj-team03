/**
 * Property 3 (회원 핸들러 확장): `MeFunction`과 `AccountDeletionFunction`의 모든 경로에서
 * 로그는 허용된 키만 담고 사용자 식별자, 이메일, 기록 필드, 요청 본문, 오류 원문을 담지 않는다.
 *
 * **Validates: Requirements 15**
 */
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { ALLOWED_LOG_KEYS, createLogger } from '../../src/log/logger'
import { createDeletionFunctionHandler, DELETION_ENV } from '../../src/handlers/accountDeletion'
import { createMeFunctionHandler, MEMBER_ENV } from '../../src/handlers/me'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import type { CognitoAdmin } from '../../src/member/cognitoAdmin'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildMetaItem, buildPendingItem, buildTombItem } from '../../src/member/items'
import { accountDeleteSk, jobIdOf, userPk } from '../../src/member/keys'

const NUM_RUNS = 100

// 식별자는 UUID 형식이어야 인증을 통과하므로 고유 값 자체를 금지 문자열로 쓴다.
const SUB = '7a1c5e90-3b2d-4f68-9e41-0d6b8c2f1a77'
const OTHER_SUB = '0f9e8d7c-6b5a-4938-8271-605f4e3d2c1b'
const EMAIL = 'zq.mail.mark4471@example.test'
const MARK_BODY = 'ZQBODYMARK8812'
const MARK_FIELD = 'ZQFIELDMARK2290'
const MARK_ERROR = 'ZQERRORMARK3356'
const MARK_PATH = 'ZQPATHMARK6671'
const MARK_ENV = 'ZQENVMARK1180'
const FORBIDDEN = [SUB, OTHER_SUB, EMAIL, MARK_BODY, MARK_FIELD, MARK_ERROR, MARK_PATH, MARK_ENV]

const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const PK = userPk(SUB)

// 허용 키 목록이 늘지 않았음을 고정한다. 키를 늘리려면 이 테스트와 요구사항 15를 함께 바꿔야 한다.
const EXPECTED_ALLOWED_KEYS = ['requestId', 'route', 'status', 'durationMs', 'errorCode', 'errorName', 'inputChars']
const FORBIDDEN_KEYS = new Set(['sub', 'userId', 'email', 'claims', 'body', 'message', 'stack', 'cause', 'records', 'query', 'path', 'rawPath', 'headers'])

// ---------------------------------------------------------------------------
// console 출력과 logger 출력을 모두 수집한다.
// ---------------------------------------------------------------------------

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
let consoleLines: string[] = []

beforeEach(() => {
  consoleLines = []
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

function assertSafe(lines: string[], extra: string[] = []) {
  const all = [...lines, ...extra].join('\n')
  for (const forbidden of FORBIDDEN) expect(all).not.toContain(forbidden)
  for (const line of lines) {
    const parsed = JSON.parse(line) as Record<string, unknown>
    for (const key of Object.keys(parsed)) {
      expect(ALLOWED_LOG_KEYS as readonly string[]).toContain(key)
      expect(FORBIDDEN_KEYS.has(key)).toBe(false)
    }
    // 오류 이름은 이름 자체만이며 오류 원문은 없다.
    if (typeof parsed.errorName === 'string') expect(parsed.errorName.length).toBeLessThanOrEqual(200)
  }
}

describe('허용 로그 키 목록', () => {
  it('허용 키가 늘지 않았다', () => {
    expect([...ALLOWED_LOG_KEYS]).toEqual(EXPECTED_ALLOWED_KEYS)
  })
})

// ---------------------------------------------------------------------------
// MeFunction
// ---------------------------------------------------------------------------

const JSON_HEADERS = { 'content-type': 'application/json' }
const noise = fc.stringMatching(/^[a-z0-9]{0,12}$/)

type MeScenario = {
  label: string
  /** 저장소와 의존성을 바꾸는 훅 */
  prepare?: (table: InMemoryTable, store: InMemoryRecordStore) => void
  queued?: () => Promise<void>
  event: MeEvent
}

function meEvent(method: string, rawPath: string, extra: Partial<MeEvent> = {}, claims: Record<string, unknown> | null = null): MeEvent {
  return {
    rawPath,
    queryStringParameters: null,
    headers: { 'x-forwarded-for': '203.0.113.9', 'user-agent': MARK_BODY },
    requestContext: {
      requestId: 'req-1',
      http: { method, sourceIp: '203.0.113.9', userAgent: MARK_BODY },
      authorizer: claims === null ? { jwt: { claims: { sub: SUB, email: EMAIL, token_use: 'access' } } } : { jwt: { claims } },
    } as MeEvent['requestContext'],
    ...extra,
  }
}

function seedMeta(table: InMemoryTable) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: { granted: true, textVersion: '2', changedAt: NOW },
    analysis: { granted: true, textVersion: '3', changedAt: NOW },
    rev: 1,
  } as unknown as Item)
}

function seedRecordWithField(table: InMemoryTable) {
  table.seed({
    pk: PK,
    sk: 'ARCH#2026-02-01T00:00:00.000Z#abcd1234',
    createdAt: '2026-02-01T00:00:00.000Z',
    cardId: 3,
    note: MARK_FIELD,
    summary: MARK_FIELD,
  } as unknown as Item)
}

const boom = () => Object.assign(new Error(`${MARK_ERROR} ${SUB} ${EMAIL}`), { name: 'BoomError', cause: new Error(MARK_ERROR) })

const meScenario: fc.Arbitrary<MeScenario> = fc
  .tuple(noise, noise)
  .chain(([n1, n2]) => {
    const body = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({ cardId: 3, granted: true, textVersion: '2', note: MARK_BODY + n1, ...extra })
    const id = `${MARK_PATH}${n2}`
    const list: MeScenario[] = [
      { label: 'GET /me', prepare: (t) => { seedMeta(t); seedRecordWithField(t) }, event: meEvent('GET', '/me') },
      { label: 'GET /me 쿼리', event: meEvent('GET', '/me', { queryStringParameters: { q: MARK_BODY, from: MARK_PATH } }) },
      { label: 'PUT consent 성공', event: meEvent('PUT', '/me/consent/storage', { headers: JSON_HEADERS, body: body() }) },
      { label: 'PUT consent 검증 실패', event: meEvent('PUT', '/me/consent/storage', { headers: JSON_HEADERS, body: body({ granted: MARK_BODY }) }) },
      { label: 'PUT consent 잘못된 JSON', event: meEvent('PUT', '/me/consent/storage', { headers: JSON_HEADERS, body: `{"note":"${MARK_BODY}${n1}` }) },
      { label: 'PUT consent 잘못된 kind', event: meEvent('PUT', `/me/consent/${id}`, { headers: JSON_HEADERS, body: body() }) },
      { label: 'PUT consent 잘못된 content-type', event: meEvent('PUT', '/me/consent/storage', { headers: { 'content-type': `text/plain; ${MARK_BODY}` }, body: body() }) },
      { label: 'GET export', prepare: (t) => { seedMeta(t); seedRecordWithField(t) }, event: meEvent('GET', '/me/export') },
      { label: 'POST record 성공', prepare: (t) => seedMeta(t), event: meEvent('POST', '/me/records/archetype', { headers: JSON_HEADERS, body: body() }) },
      { label: 'POST record 동의 없음', event: meEvent('POST', '/me/records/archetype', { headers: JSON_HEADERS, body: body() }) },
      { label: 'POST record 검증 실패', prepare: (t) => seedMeta(t), event: meEvent('POST', '/me/records/archetype', { headers: JSON_HEADERS, body: body({ cardId: MARK_BODY, [`x${MARK_BODY}`]: MARK_BODY }) }) },
      { label: 'POST record 잘못된 kind', event: meEvent('POST', `/me/records/${id}`, { headers: JSON_HEADERS, body: body() }) },
      { label: 'GET records 목록', prepare: (t) => { seedMeta(t); seedRecordWithField(t) }, event: meEvent('GET', '/me/records/archetype', { queryStringParameters: { limit: '5' } }) },
      { label: 'GET records 잘못된 커서', prepare: (t) => seedMeta(t), event: meEvent('GET', '/me/records/archetype', { queryStringParameters: { cursor: MARK_PATH + n2 } }) },
      { label: 'GET record 단건', prepare: (t) => { seedMeta(t); seedRecordWithField(t) }, event: meEvent('GET', `/me/records/archetype/${id}`) },
      { label: 'DELETE record', prepare: (t) => seedMeta(t), event: meEvent('DELETE', `/me/records/archetype/${id}`) },
      { label: 'DELETE records 대량', prepare: (t) => seedMeta(t), event: meEvent('DELETE', '/me/records/all', { queryStringParameters: { from: MARK_PATH, to: MARK_BODY } }) },
      { label: 'DELETE records 잘못된 kind', event: meEvent('DELETE', `/me/records/${id}`) },
      { label: 'DELETE account', prepare: (t) => seedMeta(t), event: meEvent('DELETE', '/me/account') },
      { label: 'DELETE account 알림 실패', prepare: (t) => seedMeta(t), queued: () => Promise.reject(boom()), event: meEvent('DELETE', '/me/account') },
      { label: 'DELETE purge 알림 실패', prepare: (t) => seedMeta(t), queued: () => Promise.reject(boom()), event: meEvent('DELETE', '/me/records/archetype') },
      { label: '경로 없음', event: meEvent('GET', `/me/${id}`) },
      { label: '메서드 없음', event: meEvent('PATCH', `/me/records/archetype/${id}`) },
      { label: '인증 없음', event: meEvent('GET', '/me', {}, { email: EMAIL }) },
      { label: '인증 토큰 종류 오류', event: meEvent('GET', '/me', {}, { sub: SUB, email: EMAIL, token_use: 'id' }) },
      { label: '인증 sub 형식 오류', event: meEvent('GET', '/me', {}, { sub: `${SUB}${MARK_BODY}`, email: EMAIL, token_use: 'access' }) },
      { label: 'DELETING', prepare: (t) => t.seed(buildDeletingMetaItem(SUB, NOW, 'job-1') as unknown as Item), event: meEvent('GET', `/me/records/archetype/${id}`) },
      { label: 'TOMB', prepare: (t) => t.seed(buildTombItem(SUB, NOW, 4_000_000_000) as unknown as Item), event: meEvent('GET', '/me') },
      {
        label: '저장소 읽기 예외',
        prepare: (t) => { vi.spyOn(t, 'getItem').mockRejectedValue(boom()) },
        event: meEvent('GET', '/me', { body: body() }),
      },
      {
        label: '저장소 쓰기 예외',
        prepare: (t, s) => {
          seedMeta(t)
          vi.spyOn(s, 'putRecord').mockRejectedValue(boom())
          vi.spyOn(s, 'setConsent').mockRejectedValue(boom())
        },
        event: meEvent('POST', '/me/records/archetype', { headers: JSON_HEADERS, body: body() }),
      },
      {
        label: '문자열이 던져짐',
        prepare: (t) => { vi.spyOn(t, 'getItem').mockRejectedValue(`${MARK_ERROR} ${SUB}`) },
        event: meEvent('GET', '/me'),
      },
    ]
    return fc.constantFrom(...list)
  })

describe('MeFunction 로그 안전성', () => {
  it('모든 경로에서 요청마다 한 줄만 남기고 금지된 값과 키가 없다', async () => {
    await fc.assert(
      fc.asyncProperty(meScenario, async (s) => {
        consoleLines = []
        const table = new InMemoryTable()
        const store = new InMemoryRecordStore(table, { consentPolicy: POLICY, knownStorageVersions: ['1', '2', '3'] })
        s.prepare?.(table, store)
        const handler = createMeHandler({
          store,
          config: { tableName: 't' },
          // 기본 작성기(console.log)를 쓰는 실제 로거다.
          logger: createLogger(undefined, () => T0),
          now: () => T0,
          policy: POLICY,
          onPurgeQueued: s.queued,
          onDeletionQueued: s.queued,
        })

        const response = await handler(s.event)

        expect(response.statusCode).toBeGreaterThanOrEqual(200)
        expect(consoleLines, s.label).toHaveLength(1)
        assertSafe(consoleLines)
        // 오류 응답은 입력과 오류 원문을 되풀이하지 않는다.
        if (response.statusCode >= 400) {
          const bodyText = response.body
          for (const forbidden of [EMAIL, MARK_ERROR, MARK_BODY, MARK_FIELD, OTHER_SUB]) expect(bodyText, s.label).not.toContain(forbidden)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('초기화 오류(환경 변수 값에 표식)에서도 이름만 남긴다', async () => {
    const goodEnv = {
      [MEMBER_ENV.tableName]: 'tbl',
      [MEMBER_ENV.minTextVersionStorage]: '1',
      [MEMBER_ENV.minTextVersionAnalysis]: '1.2',
    }
    const envs = fc.constantFrom<Record<string, string | undefined>>(
      {},
      { ...goodEnv, [MEMBER_ENV.tableName]: '' },
      { ...goodEnv, [MEMBER_ENV.minTextVersionStorage]: MARK_ENV },
      { ...goodEnv, [MEMBER_ENV.minTextVersionAnalysis]: `${MARK_ENV}.${EMAIL}` },
      { [MEMBER_ENV.tableName]: MARK_ENV, [MEMBER_ENV.minTextVersionStorage]: MARK_ENV },
    )
    await fc.assert(
      fc.asyncProperty(envs, fc.constantFrom('GET', 'PUT', 'DELETE'), async (env, method) => {
        consoleLines = []
        const createStore = vi.fn()
        const handler = createMeFunctionHandler(env, { createStore, now: () => T0 })
        const response = await handler(meEvent(method, `/me/records/${MARK_PATH}`, { body: MARK_BODY }))
        expect(createStore).not.toHaveBeenCalled()
        expect(response.statusCode).toBe(500)
        expect(consoleLines).toHaveLength(1)
        assertSafe(consoleLines, [response.body])
        expect(JSON.parse(consoleLines[0])).toMatchObject({ route: 'unknown', errorCode: 'INTERNAL', errorName: 'Error' })
      }),
      { numRuns: 50 },
    )
  })

  it('logger가 던져도 응답은 같고 던진 오류의 원문은 새지 않는다', async () => {
    const table = new InMemoryTable()
    const handler = createMeHandler({
      store: new InMemoryRecordStore(table),
      config: { tableName: 't' },
      logger: { request: () => { throw boom() }, metrics: () => {} },
      now: () => T0,
      policy: POLICY,
    })
    const response = await handler(meEvent('GET', '/me'))
    expect(response.statusCode).toBe(200)
    expect(consoleLines).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// AccountDeletionFunction
// ---------------------------------------------------------------------------

const DELETION_ENV_VALUES: Record<string, string> = {
  [DELETION_ENV.tableName]: 'tbl',
  [DELETION_ENV.pageSize]: '2',
  [DELETION_ENV.leaseMs]: '5000',
  [DELETION_ENV.sliceMs]: '10000',
  [DELETION_ENV.runBudgetMs]: '60000',
  [DELETION_ENV.backoffBaseMs]: '1000',
  [DELETION_ENV.backoffCapMs]: '4000',
  [DELETION_ENV.maxConsecutiveFailures]: '5',
  [DELETION_ENV.tokenMaxValidityMs]: '3600000',
  [DELETION_ENV.tombMarginMs]: '300000',
}

const START_MS = Date.parse(NOW) + 1_000
const ACCOUNT_SK = accountDeleteSk(SUB)

type DeletionScenario = {
  label: string
  cognitoFails?: boolean
  listFails?: boolean
  extraRecords?: boolean
  expectError: boolean
}

const deletionScenario = fc.constantFrom<DeletionScenario>(
  { label: '성공', extraRecords: true, expectError: false },
  { label: '작업 없음', expectError: false },
  { label: 'Cognito 삭제 실패', extraRecords: true, cognitoFails: true, expectError: true },
  { label: '저장소 목록 읽기 실패', listFails: true, expectError: true },
)

function seedDeletion(table: InMemoryTable, withRecords: boolean, withJob: boolean) {
  if (!withJob) return
  const jobId = jobIdOf(ACCOUNT_SK)
  table.seed(buildDeletingMetaItem(SUB, NOW, jobId) as unknown as Item)
  table.seed({
    ...buildPendingItem({ sk: ACCOUNT_SK, type: 'ACCOUNT_DELETE', jobId, requestedAt: NOW }),
    phase: 'RECORDS',
    attempts: 0,
    consecutiveFailures: 0,
    nextAttemptAt: START_MS,
    updatedAt: NOW,
  } as unknown as Item)
  if (withRecords) {
    for (let d = 1; d <= 5; d++) {
      const day = String(d).padStart(2, '0')
      table.seed({
        pk: PK,
        sk: `ARCH#2026-02-${day}T00:00:00.000Z#0000000${d}`,
        createdAt: `2026-02-${day}T00:00:00.000Z`,
        cardId: d,
        note: MARK_FIELD,
        email: EMAIL,
      } as unknown as Item)
    }
    table.seed({ pk: PK, sk: 'CONSENT#2026-01-01T00:00:00.000Z#storage', kind: 'storage', granted: true } as unknown as Item)
  }
}

describe('AccountDeletionFunction 로그 안전성', () => {
  it('성공, 삭제 러너 실패, 저장소 오류 경로 모두에서 금지된 값과 키가 없다', async () => {
    await fc.assert(
      fc.asyncProperty(deletionScenario, fc.constantFrom<unknown>(undefined, { sub: SUB, body: MARK_BODY }, { Records: [MARK_FIELD] }), async (s, event) => {
        consoleLines = []
        const table = new InMemoryTable()
        const cognito: CognitoAdmin = {
          async deleteUser() {
            if (s.cognitoFails) throw Object.assign(new Error(`${MARK_ERROR} ${SUB} ${EMAIL}`), { name: 'NetworkingError' })
          },
        }
        const pendingConfig = { backoffBaseMs: 1_000, backoffCapMs: 4_000, maxConsecutiveFailures: 5 }
        seedDeletion(table, s.extraRecords === true, s.label !== '작업 없음')
        const handler = createDeletionFunctionHandler(DELETION_ENV_VALUES, {
          now: () => START_MS,
          ownerId: () => 'worker-1',
          createStore: () => {
            const store = new InMemoryRecordStore(table, {
              pendingJobs: pendingConfig,
              purge: { pageSize: 2, leaseMs: 5000 },
              now: () => START_MS,
              cognito,
            })
            if (s.listFails) vi.spyOn(store, 'listJobs').mockRejectedValue(boom())
            return store
          },
        })

        let thrown: unknown
        try {
          await handler(event, { awsRequestId: 'aws-req-1' })
        } catch (error) {
          thrown = error
        }

        expect(thrown !== undefined, s.label).toBe(s.expectError)
        expect(consoleLines, s.label).toHaveLength(1)
        const extra: string[] = []
        if (thrown instanceof Error) extra.push(thrown.name, thrown.message, String(thrown.stack ?? '').split('\n')[0])
        assertSafe(consoleLines, extra)
        // Lambda 실행 환경이 기록하는 오류 이름과 메시지에도 원문이 없다.
        if (thrown instanceof Error) {
          expect(thrown.message).not.toContain(MARK_ERROR)
          expect(thrown.cause).toBeUndefined()
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('초기화 오류(환경 변수 값에 표식)에서는 이름만 기록하고 같은 이름으로 실패한다', async () => {
    const envs = fc.constantFrom<Record<string, string | undefined>>(
      {},
      { ...DELETION_ENV_VALUES, [DELETION_ENV.leaseMs]: MARK_ENV },
      { ...DELETION_ENV_VALUES, [DELETION_ENV.pageSize]: `${MARK_ENV}${EMAIL}` },
      { ...DELETION_ENV_VALUES, [DELETION_ENV.tokenMaxValidityMs]: MARK_ENV, [DELETION_ENV.tombMarginMs]: undefined },
      { ...DELETION_ENV_VALUES, [DELETION_ENV.tableName]: '' },
    )
    await fc.assert(
      fc.asyncProperty(envs, async (env) => {
        consoleLines = []
        const createStore = vi.fn()
        const handler = createDeletionFunctionHandler(env, { createStore, now: () => START_MS })
        const error = await handler({ body: MARK_BODY }, { awsRequestId: 'aws-req-1' }).then(
          () => undefined,
          (e: unknown) => e as Error,
        )
        expect(createStore).not.toHaveBeenCalled()
        expect(error).toBeInstanceOf(Error)
        expect(consoleLines).toHaveLength(1)
        assertSafe(consoleLines, [error!.name, error!.message])
        expect(JSON.parse(consoleLines[0])).toMatchObject({ route: 'deletion', status: 500, errorCode: 'INTERNAL' })
      }),
      { numRuns: 50 },
    )
  })

  it('logger가 던져도 실행 결과는 같고 오류 원문은 새지 않는다', async () => {
    const table = new InMemoryTable()
    seedDeletion(table, true, true)
    const handler = createDeletionFunctionHandler(DELETION_ENV_VALUES, {
      logger: { request: () => { throw boom() }, metrics: () => {} },
      now: () => START_MS,
      ownerId: () => 'worker-1',
      createStore: () =>
        new InMemoryRecordStore(table, {
          pendingJobs: { backoffBaseMs: 1_000, backoffCapMs: 4_000, maxConsecutiveFailures: 5 },
          purge: { pageSize: 2, leaseMs: 5000 },
          now: () => START_MS,
          cognito: { async deleteUser() {} },
        }),
    })
    const summary = await handler(undefined, { awsRequestId: 'aws-req-1' })
    expect(summary).toMatchObject({ succeeded: 1, failed: 0 })
    expect(consoleLines).toEqual([])
  })
})
