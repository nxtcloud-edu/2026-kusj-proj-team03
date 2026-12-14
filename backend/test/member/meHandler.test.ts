import { describe, expect, it, vi } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeFunctionHandler, loadMeSettings, MEMBER_ENV, MEMBER_RETENTION_ENV } from '../../src/handlers/me'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildTombItem } from '../../src/member/items'
import { ALLOWED_LOG_KEYS, createLogger } from '../../src/log/logger'

// Requirements 4.8, 14.10, 15 / design 5.3, 6.2

const SUB = '11111111-2222-3333-4444-555555555555'
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup() {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table)
  const lines: string[] = []
  const logger = createLogger((l) => lines.push(l), () => T0)
  const handler = createMeHandler({ store, config: { tableName: 't' }, logger, now: () => T0, policy: POLICY })
  return { table, store, lines, handler }
}

function event(method: string, rawPath: string, extra: Partial<MeEvent> = {}, sub: string | null = SUB): MeEvent {
  return {
    rawPath,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: sub ? { jwt: { claims: { sub, token_use: 'access' } } } : undefined,
    },
    ...extra,
  }
}

const JSON_HEADERS = { 'content-type': 'application/json' }
const consentEvent = (kind: string, body: unknown) =>
  event('PUT', `/me/consent/${kind}`, { headers: JSON_HEADERS, body: JSON.stringify(body) })
const codeOf = (r: { body: string }) => JSON.parse(r.body).error?.code

describe('MeFunction 라우팅', () => {
  it('GET /me를 getMe로 연결한다', async () => {
    const { handler } = setup()
    const r = await handler(event('GET', '/me'))
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(r.body).account).toEqual({ state: 'ACTIVE' })
    expect(r.headers['Cache-Control']).toBe('no-store')
  })

  it('PUT /me/consent/{kind}를 putConsent로 연결한다', async () => {
    const { handler, table } = setup()
    const r = await handler(consentEvent('storage', { granted: true, textVersion: '2' }))
    expect(r.statusCode).toBe(200)
    expect(table.dump().some((i) => i.sk === 'META')).toBe(true)
  })

  it('표에 없는 경로와 메서드는 404 NOT_FOUND이며 아무것도 쓰지 않는다', async () => {
    const { handler, table } = setup()
    for (const [m, p] of [
      ['GET', '/me/unknown'],
      ['GET', '/me/account'],
      ['PUT', '/me/account'],
      ['POST', '/me'],
      ['GET', '/other'],
      ['GET', ''],
    ]) {
      const r = await handler(event(m, p))
      expect(r.statusCode).toBe(404)
      expect(codeOf(r)).toBe('NOT_FOUND')
    }
    expect(table.dump()).toEqual([])
  })

  it('인증 정보가 없으면 401이다', async () => {
    const { handler } = setup()
    const r = await handler(event('GET', '/me', {}, null))
    expect(r.statusCode).toBe(401)
    expect(codeOf(r)).toBe('UNAUTHORIZED')
  })
})

describe('계정 상태 게이트', () => {
  it('DELETING이면 /me/* 모두 409 ACCOUNT_DELETING이고 쓰지 않는다', async () => {
    const { handler, table } = setup()
    table.seed(buildDeletingMetaItem(SUB, '2026-03-01T00:00:00.000Z', 'job-1') as unknown as Item)
    const before = table.dump()
    for (const e of [event('GET', '/me'), consentEvent('storage', { granted: true, textVersion: '2' })]) {
      const r = await handler(e)
      expect(r.statusCode).toBe(409)
      expect(codeOf(r)).toBe('ACCOUNT_DELETING')
    }
    expect(table.dump()).toEqual(before)
  })

  it('TOMB이면 401이다', async () => {
    const { handler, table } = setup()
    table.seed(buildTombItem(SUB, '2026-03-01T00:00:00.000Z', 4_000_000_000) as unknown as Item)
    for (const e of [event('GET', '/me'), consentEvent('storage', { granted: true, textVersion: '2' })]) {
      const r = await handler(e)
      expect(r.statusCode).toBe(401)
    }
    expect(table.dump().filter((i) => i.sk === 'META')).toEqual([])
  })
})

describe('오류 매핑과 로그', () => {
  it('저장소 예외는 500 INTERNAL이고 로그에는 오류 이름만 남는다', async () => {
    const { store, lines } = setup()
    const secret = 'SECRET-DETAIL'
    vi.spyOn(store.table, 'getItem').mockRejectedValue(Object.assign(new Error(secret), { name: 'BoomError' }))
    const logger = createLogger((l) => lines.push(l), () => T0)
    const handler = createMeHandler({ store, config: { tableName: 't' }, logger, now: () => T0, policy: POLICY })
    const r = await handler(event('GET', '/me'))
    expect(r.statusCode).toBe(500)
    expect(codeOf(r)).toBe('INTERNAL')
    expect(r.body).not.toContain(secret)
    expect(lines.join('\n')).not.toContain(secret)
    expect(JSON.parse(lines[0]).errorName).toBe('BoomError')
  })

  it('로그는 허용 키만 쓰고 사용자 식별자와 경로 변수, 본문을 남기지 않는다', async () => {
    const { handler, lines } = setup()
    await handler(event('GET', '/me'))
    await handler(consentEvent('storage', { granted: true, textVersion: '2' }))
    await handler(event('GET', '/me/records/zzz-secret-path'))
    expect(lines).toHaveLength(3)
    for (const line of lines) {
      expect(line).not.toContain(SUB)
      expect(line).not.toContain('zzz-secret-path')
      for (const key of Object.keys(JSON.parse(line))) expect(ALLOWED_LOG_KEYS as readonly string[]).toContain(key)
    }
    expect(JSON.parse(lines[1])).toMatchObject({ route: 'PUT /me/consent/{kind}', status: 200 })
  })
})

describe('초기화 오류', () => {
  const GOOD = {
    [MEMBER_ENV.tableName]: 'tbl',
    [MEMBER_ENV.minTextVersionStorage]: '1',
    [MEMBER_ENV.minTextVersionAnalysis]: '1.2',
    [MEMBER_ENV.knownStorageVersions]: '1,1.1,2',
    [MEMBER_RETENTION_ENV.archetype]: '13',
    [MEMBER_RETENTION_ENV.mission]: '18',
    [MEMBER_RETENTION_ENV.goal]: '24',
    [MEMBER_RETENTION_ENV.fortune]: '13',
  }

  it('환경 변수가 없거나 잘못되면 모든 요청에 500 INTERNAL이다', async () => {
    const lines: string[] = []
    const logger = createLogger((l) => lines.push(l), () => T0)
    for (const env of [{}, { ...GOOD, [MEMBER_ENV.tableName]: '' }, { ...GOOD, [MEMBER_ENV.minTextVersionStorage]: 'x' }, { ...GOOD, [MEMBER_ENV.knownStorageVersions]: undefined }, { ...GOOD, [MEMBER_RETENTION_ENV.mission]: undefined }]) {
      const createStore = vi.fn()
      const h = createMeFunctionHandler(env, { logger, createStore })
      for (const e of [event('GET', '/me'), event('GET', '/nope', {}, null)]) {
        const r = await h(e)
        expect(r.statusCode).toBe(500)
        expect(codeOf(r)).toBe('INTERNAL')
      }
      expect(createStore).not.toHaveBeenCalled()
    }
    expect(JSON.parse(lines[0]).errorName).toBe('Error')
  })

  it('보존 기간과 알려진 문구 버전은 기본값 없이 환경 변수에서 읽는다', () => {
    const settings = loadMeSettings(GOOD)
    expect(settings.knownStorageVersions).toEqual(['1', '1.1', '2'])
    expect(settings.retention).toEqual({
      archetype: { months: 13 },
      mission: { months: 18 },
      goal: { months: 24 },
      fortune: { months: 13 },
    })
    for (const name of Object.values(MEMBER_RETENTION_ENV)) {
      for (const bad of [undefined, '', '0', '-1', '1.5', 'x', '01', '1000']) {
        expect(() => loadMeSettings({ ...GOOD, [name]: bad }), `=`).toThrow('InvalidMemberConfig')
      }
    }
    for (const bad of [undefined, '', '1,', ',1', '1,x', '1, 2', 'x']) {
      expect(() => loadMeSettings({ ...GOOD, [MEMBER_ENV.knownStorageVersions]: bad }), String(bad)).toThrow('InvalidMemberConfig')
    }
  })

  it('정상 환경이면 주입한 저장소로 요청을 처리한다', async () => {
    const table = new InMemoryTable()
    const store = new InMemoryRecordStore(table)
    const h = createMeFunctionHandler(GOOD, { createStore: () => store, logger: createLogger(() => {}) })
    const r = await h(event('GET', '/me'))
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(r.body).requiredTextVersion).toEqual({ storage: '1', analysis: '1.2' })
  })
})
