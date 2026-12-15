import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createGateway } from '../../src/gateway/createGateway'
import type { GatewayConfig, Upstream, UpstreamResponse } from '../../src/gateway/createGateway'
import { createLambdaUpstream } from '../../src/gateway/lambdaUpstream'
import type { LambdaLike } from '../../src/gateway/lambdaUpstream'
import { createRateLimiter } from '../../src/gateway/rateLimiter'

const ORIGIN = 'http://kusj-dl-28-s3.s3-website-us-east-1.amazonaws.com'
const GOOD = { achievements: 'a', regrets: 'b', goals: 'c' }
const OK_RESPONSE: UpstreamResponse = { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysis: {}, goals: [] }) }

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))))
})

type Started = { url: string; logs: string[]; calls: Array<{ body: string; contentType: string }> }

async function start(options: { upstream?: Upstream; config?: Partial<GatewayConfig> } = {}): Promise<Started> {
  const logs: string[] = []
  const calls: Started['calls'] = []
  const upstream: Upstream =
    options.upstream ??
    (async () => OK_RESPONSE)
  const wrapped: Upstream = async (req, signal) => {
    calls.push(req)
    return upstream(req, signal)
  }
  const gateway = createGateway({
    upstream: wrapped,
    config: { allowedOrigins: [ORIGIN], rateLimit: { limit: 100, windowMs: 60_000 }, maxConcurrent: 8, upstreamTimeoutMs: 2_000, ...options.config },
    log: (line) => logs.push(line),
  })
  const server = createServer((req, res) => void gateway(req, res))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  servers.push(server)
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, logs, calls }
}

const post = (url: string, body: unknown = GOOD, headers: Record<string, string> = {}) =>
  fetch(`${url}/report`, { method: 'POST', headers: { 'content-type': 'application/json', Origin: ORIGIN, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })

describe('경로와 메서드', () => {
  it('GET /health는 200이다', async () => {
    const g = await start()
    const r = await fetch(`${g.url}/health`)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ status: 'ok' })
  })

  it('알 수 없는 경로는 404, GET /report는 405와 Allow 헤더다', async () => {
    const g = await start()
    expect((await fetch(`${g.url}/nope`)).status).toBe(404)
    const r = await fetch(`${g.url}/report`)
    expect(r.status).toBe(405)
    expect(r.headers.get('allow')).toBe('POST, OPTIONS')
    expect(g.calls).toHaveLength(0)
  })

  it('모든 응답이 no-store이고 nosniff다', async () => {
    const g = await start()
    for (const r of [await fetch(`${g.url}/health`), await post(g.url), await fetch(`${g.url}/nope`)]) {
      expect(r.headers.get('cache-control')).toBe('no-store')
      expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    }
  })
})

describe('CORS와 출처', () => {
  it('사전 요청: 허용된 출처에는 허용 헤더를, 그 밖의 출처에는 CORS 헤더 없이 204를 돌려준다', async () => {
    const g = await start()
    const ok = await fetch(`${g.url}/report`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' } })
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(ok.headers.get('access-control-allow-methods')).toContain('POST')
    expect(ok.headers.get('access-control-allow-headers')).toBe('content-type')
    const bad = await fetch(`${g.url}/report`, { method: 'OPTIONS', headers: { Origin: 'http://evil.example.test' } })
    expect(bad.status).toBe(204)
    expect(bad.headers.get('access-control-allow-origin')).toBeNull()
    expect(g.calls).toHaveLength(0)
  })

  it('허용된 출처의 요청은 처리하고 응답에 CORS 헤더를 붙인다(retry-after를 읽을 수 있게 노출)', async () => {
    const g = await start()
    const r = await post(g.url)
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(r.headers.get('access-control-expose-headers')).toBe('retry-after')
    expect(r.headers.get('vary')).toBe('Origin')
  })

  it('허용되지 않은 출처의 브라우저 요청은 403이고 Lambda를 부르지 않는다', async () => {
    const g = await start()
    const r = await post(g.url, GOOD, { Origin: 'http://evil.example.test' })
    expect(r.status).toBe(403)
    expect(r.headers.get('access-control-allow-origin')).toBeNull()
    expect(await r.json()).toEqual({ error: { code: 'FORBIDDEN_ORIGIN' } })
    expect(g.calls).toHaveLength(0)
  })

  it('Origin이 없는 호출(서버 간, curl)은 이 검사로 막지 않는다', async () => {
    const g = await start()
    const r = await fetch(`${g.url}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(GOOD) })
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('와일드카드 출처는 허용하지 않는다', async () => {
    const g = await start({ config: { allowedOrigins: ['*'] } })
    const r = await post(g.url, GOOD, { Origin: 'http://anything.example.test' })
    expect(r.status).toBe(403)
  })
})

describe('요청 검사', () => {
  it('Content-Type이 JSON이 아니면 415이고 Lambda를 부르지 않는다', async () => {
    const g = await start()
    const r = await post(g.url, 'x', { 'content-type': 'text/plain' })
    expect(r.status).toBe(415)
    expect(g.calls).toHaveLength(0)
  })

  it('charset이 붙은 JSON Content-Type은 허용한다', async () => {
    const g = await start()
    expect((await post(g.url, GOOD, { 'content-type': 'application/json; charset=utf-8' })).status).toBe(200)
  })

  it('본문이 16KB를 넘으면 413이고 Lambda를 부르지 않는다', async () => {
    const g = await start()
    const r = await post(g.url, JSON.stringify({ ...GOOD, goals: 'x'.repeat(17 * 1024) }))
    expect(r.status).toBe(413)
    expect(await r.json()).toEqual({ error: { code: 'PAYLOAD_TOO_LARGE' } })
    expect(g.calls).toHaveLength(0)
  })

  it('본문은 있는 그대로 Lambda에 넘긴다(검증은 Lambda의 몫)', async () => {
    const g = await start()
    const raw = '{"achievements":"가","regrets":"나","goals":"다","extra":1}'
    await post(g.url, raw)
    expect(g.calls).toEqual([{ body: raw, contentType: 'application/json' }])
  })
})

describe('상위(Lambda) 응답 전달', () => {
  it('상태 코드와 본문을 그대로 돌려준다(검증 실패 400 포함)', async () => {
    const body = JSON.stringify({ error: { code: 'VALIDATION_FAILED', violations: [{ field: 'goals', rule: 'required' }] } })
    const g = await start({ upstream: async () => ({ status: 400, headers: {}, body }) })
    const r = await post(g.url)
    expect(r.status).toBe(400)
    expect(await r.text()).toBe(body)
  })

  it('429의 Retry-After를 전달하고 형식이 이상한 값은 버린다', async () => {
    let value = '12'
    const g = await start({ upstream: async () => ({ status: 429, headers: { 'retry-after': value }, body: '{"error":{"code":"MODEL_THROTTLED"}}' }) })
    expect((await post(g.url)).headers.get('retry-after')).toBe('12')
    value = '12; drop table'
    expect((await post(g.url)).headers.get('retry-after')).toBeNull()
  })

  it('상위의 CORS 헤더나 알 수 없는 헤더는 전달하지 않는다', async () => {
    const g = await start({ upstream: async () => ({ status: 200, headers: { 'access-control-allow-origin': '*', 'x-secret': 'v', 'set-cookie': 'a=b' }, body: '{}' }) })
    const r = await post(g.url)
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(r.headers.get('x-secret')).toBeNull()
    expect(r.headers.get('set-cookie')).toBeNull()
  })

  it('예상하지 못한 상태 코드는 서비스 불가(503)로 바꾼다', async () => {
    const g = await start({ upstream: async () => ({ status: 418, headers: {}, body: 'teapot' }) })
    const r = await post(g.url)
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ error: { code: 'MODEL_UNAVAILABLE' } })
  })

  it('Lambda 호출이 실패하면 503이고 오류 내용을 응답과 로그에 싣지 않는다', async () => {
    const g = await start({
      upstream: async () => {
        throw new Error('SECRET-INTERNAL-DETAIL arn:aws:lambda:...')
      },
    })
    const r = await post(g.url)
    expect(r.status).toBe(503)
    expect(await r.text()).not.toContain('SECRET')
    expect(g.logs.join('\n')).not.toContain('SECRET')
  })

  it('제한 시간 안에 끝나지 않으면 호출을 취소하고 503이다', async () => {
    let aborted = false
    const g = await start({
      config: { upstreamTimeoutMs: 100 },
      upstream: (_req, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true
            reject(new Error('aborted'))
          })
        }),
    })
    const r = await post(g.url)
    expect(r.status).toBe(503)
    expect(aborted).toBe(true)
  })
})

describe('요청 제한', () => {
  it('같은 주소에서 한도를 넘으면 429와 Retry-After를 돌려주고 Lambda를 부르지 않는다', async () => {
    const g = await start({ config: { rateLimit: { limit: 2, windowMs: 60_000 } } })
    expect((await post(g.url)).status).toBe(200)
    expect((await post(g.url)).status).toBe(200)
    const r = await post(g.url)
    expect(r.status).toBe(429)
    expect(await r.json()).toEqual({ error: { code: 'MODEL_THROTTLED' } })
    const retry = Number(r.headers.get('retry-after'))
    expect(retry).toBeGreaterThanOrEqual(1)
    expect(retry).toBeLessThanOrEqual(60)
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(g.calls).toHaveLength(2)
  })

  it('/health와 사전 요청은 제한 횟수에 들어가지 않는다', async () => {
    const g = await start({ config: { rateLimit: { limit: 1, windowMs: 60_000 } } })
    for (let i = 0; i < 5; i++) {
      await fetch(`${g.url}/health`)
      await fetch(`${g.url}/report`, { method: 'OPTIONS', headers: { Origin: ORIGIN } })
    }
    expect((await post(g.url)).status).toBe(200)
  })

  it('동시에 처리하는 요청 수가 상한이면 429(Retry-After 5)이고, 끝나면 다시 받는다', async () => {
    let release: (r: UpstreamResponse) => void = () => {}
    let first = true
    const g = await start({
      config: { maxConcurrent: 1 },
      upstream: () => {
        if (first) {
          first = false
          return new Promise<UpstreamResponse>((r) => (release = r))
        }
        return Promise.resolve(OK_RESPONSE)
      },
    })
    const slow = post(g.url)
    await vi_waitFor(() => g.calls.length === 1)
    const busy = await post(g.url)
    expect(busy.status).toBe(429)
    expect(busy.headers.get('retry-after')).toBe('5')
    release(OK_RESPONSE)
    expect((await slow).status).toBe(200)
    expect((await post(g.url)).status).toBe(200)
  })
})

async function vi_waitFor(cond: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('timeout')
}

describe('로그', () => {
  it('요청마다 한 줄이고 경로, 상태, 시간만 있으며 본문과 주소가 없다', async () => {
    const g = await start({ upstream: async () => ({ status: 200, headers: {}, body: '{"SECRET":"MODEL-OUTPUT"}' }) })
    await post(g.url, { achievements: 'SECRET-INPUT', regrets: 'b', goals: 'c' })
    await fetch(`${g.url}/health`)
    expect(g.logs).toHaveLength(2)
    const entry = JSON.parse(g.logs[0])
    expect(Object.keys(entry).sort()).toEqual(['durationMs', 'route', 'status', 'upstreamStatus'])
    expect(entry).toMatchObject({ route: 'POST /report', status: 200, upstreamStatus: 200 })
    const all = g.logs.join('\n')
    expect(all).not.toContain('SECRET')
    expect(all).not.toContain('127.0.0.1')
  })
})

describe('createRateLimiter', () => {
  it('창 안에서 한도까지 허용하고 창이 지나면 다시 센다', () => {
    let t = 0
    const l = createRateLimiter({ limit: 2, windowMs: 1000 }, () => t)
    expect(l.check('a')).toEqual({ allowed: true })
    expect(l.check('a')).toEqual({ allowed: true })
    expect(l.check('a')).toEqual({ allowed: false, retryAfterSeconds: 1 })
    t = 999
    expect(l.check('a').allowed).toBe(false)
    t = 1000
    expect(l.check('a')).toEqual({ allowed: true })
  })

  it('주소마다 따로 센다', () => {
    const l = createRateLimiter({ limit: 1, windowMs: 1000 }, () => 0)
    expect(l.check('a').allowed).toBe(true)
    expect(l.check('b').allowed).toBe(true)
    expect(l.check('a').allowed).toBe(false)
  })

  it('Retry-After는 남은 시간을 올림한 1~120초다', () => {
    let t = 0
    const l = createRateLimiter({ limit: 1, windowMs: 600_000 }, () => t)
    l.check('a')
    t = 100
    expect(l.check('a')).toEqual({ allowed: false, retryAfterSeconds: 120 })
    const short = createRateLimiter({ limit: 1, windowMs: 2500 }, () => t)
    short.check('b')
    t = 100
    expect(short.check('b')).toEqual({ allowed: false, retryAfterSeconds: 3 })
  })

  it('키가 상한을 넘으면 오래된 키부터 지워 메모리가 늘어나지 않는다', () => {
    const l = createRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 3 }, () => 0)
    for (const k of ['a', 'b', 'c', 'd', 'e']) l.check(k)
    // 가장 오래된 키는 잊혀 다시 허용된다
    expect(l.check('a').allowed).toBe(true)
  })

  it('잘못된 설정은 거부한다', () => {
    expect(() => createRateLimiter({ limit: 0, windowMs: 1000 })).toThrow()
    expect(() => createRateLimiter({ limit: 1, windowMs: 0 })).toThrow()
  })
})

describe('createLambdaUpstream', () => {
  const lambda = (payload: unknown, extra: { FunctionError?: string } = {}) => {
    const sent: unknown[] = []
    const client: LambdaLike = {
      async send(command) {
        sent.push((command as unknown as { input: unknown }).input)
        return { ...extra, Payload: new TextEncoder().encode(typeof payload === 'string' ? payload : JSON.stringify(payload)) }
      },
    }
    return { client, sent }
  }
  const signal = new AbortController().signal

  it('Function URL과 같은 모양의 이벤트로 RequestResponse 호출하고 응답을 해석한다', async () => {
    const { client, sent } = lambda({ statusCode: 200, headers: { 'Content-Type': 'application/json', 'Retry-After': '9' }, body: '{"ok":true}' })
    const up = createLambdaUpstream({ functionName: 'fn', client })
    const out = await up({ body: '{"a":1}', contentType: 'application/json' }, signal)
    expect(out).toEqual({ status: 200, headers: { 'content-type': 'application/json', 'retry-after': '9' }, body: '{"ok":true}' })
    const input = sent[0] as { FunctionName: string; InvocationType: string; Payload: Uint8Array }
    expect(input.FunctionName).toBe('fn')
    expect(input.InvocationType).toBe('RequestResponse')
    expect(JSON.parse(new TextDecoder().decode(input.Payload))).toEqual({
      version: '2.0',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      isBase64Encoded: false,
      requestContext: { http: { method: 'POST' } },
    })
  })

  it('함수 오류와 형식이 틀린 응답은 이름만 가진 오류로 던진다', async () => {
    const req = { body: '{}', contentType: 'application/json' }
    await expect(createLambdaUpstream({ functionName: 'fn', client: lambda({ errorMessage: 'SECRET' }, { FunctionError: 'Unhandled' }).client })(req, signal)).rejects.toMatchObject({ name: 'LambdaFunctionError', message: 'LambdaFunctionError' })
    await expect(createLambdaUpstream({ functionName: 'fn', client: lambda('not json').client })(req, signal)).rejects.toMatchObject({ name: 'LambdaInvalidPayload' })
    await expect(createLambdaUpstream({ functionName: 'fn', client: lambda({ statusCode: 'x', body: 1 }).client })(req, signal)).rejects.toMatchObject({ name: 'LambdaInvalidPayload' })
  })

  it('SDK 오류의 메시지는 버리고 이름만 남긴다', async () => {
    const client: LambdaLike = {
      async send() {
        const e = new Error('SECRET-ARN arn:aws:lambda:us-east-1:123:function:fn')
        e.name = 'AccessDeniedException'
        throw e
      },
    }
    const err = await createLambdaUpstream({ functionName: 'fn', client })({ body: '{}', contentType: 'application/json' }, signal).catch((e: Error) => e)
    expect(err).toMatchObject({ name: 'AccessDeniedException', message: 'AccessDeniedException' })
  })
})
