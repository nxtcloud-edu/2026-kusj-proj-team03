import type { IncomingMessage, ServerResponse } from 'node:http'
import { ERROR_STATUS } from '../../shared/apiContract'
import type { ErrorCode } from '../../shared/apiContract'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import { createRateLimiter } from './rateLimiter'
import type { RateLimitConfig } from './rateLimiter'

/**
 * EC2 API 게이트웨이. 브라우저(S3에서 제공한 프런트엔드)의 `POST /report`를 받아 Lambda로 넘긴다.
 *
 * 이 계층이 맡는 일: 허용 출처 검사(CORS), 본문 크기와 형식의 1차 검사, IP별 요청 제한, 동시 처리 상한, 상위 호출의 제한 시간.
 * 입력 검증, 프롬프트, 모델 호출, 응답 검증은 Lambda가 한다(여기서 반복하지 않는다).
 * 요청 본문, 응답 본문, 클라이언트 주소는 로그에 남기지 않는다.
 */

export type UpstreamRequest = { body: string; contentType: string }
export type UpstreamResponse = { status: number; headers: Record<string, string>; body: string }
export type Upstream = (req: UpstreamRequest, signal: AbortSignal) => Promise<UpstreamResponse>

export type GatewayConfig = {
  /** 쉼표로 구분한 출처가 아니라 이미 나눈 목록. 와일드카드(`*`)는 무시한다. */
  allowedOrigins: readonly string[]
  rateLimit: RateLimitConfig
  maxConcurrent: number
  upstreamTimeoutMs: number
}

export type GatewayDeps = {
  upstream: Upstream
  config: GatewayConfig
  now?: () => number
  log?: (line: string) => void
}

/** 상위(Lambda)가 돌려줄 수 있는 상태 코드. 그 밖의 값은 서비스 불가로 바꾼다. */
const PASS_THROUGH = new Set([200, 400, 413, 415, 429, 500, 502, 503])
const BASE_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const
const CONCURRENCY_RETRY_AFTER_SECONDS = 5

export function createGateway(deps: GatewayDeps) {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((line: string) => process.stdout.write(`${line}\n`))
  const allowed = new Set(deps.config.allowedOrigins.filter((o) => o !== '*' && o !== ''))
  const limiter = createRateLimiter(deps.config.rateLimit, now)
  let inFlight = 0

  function cors(origin: string | undefined): Record<string, string> {
    if (origin && allowed.has(origin)) {
      return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'retry-after', Vary: 'Origin' }
    }
    return {}
  }

  function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
    res.writeHead(status, { ...BASE_HEADERS, ...extra })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  const fail = (res: ServerResponse, code: ErrorCode | 'NOT_FOUND' | 'METHOD_NOT_ALLOWED' | 'FORBIDDEN_ORIGIN', status: number, extra: Record<string, string> = {}) =>
    send(res, status, { error: { code } }, extra)

  function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = []
      let size = 0
      let done = false
      const finish = (value: string | null) => {
        if (!done) {
          done = true
          resolve(value)
        }
      }
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) {
          finish(null)
          req.resume() // 나머지를 버리고 응답은 계속 보낼 수 있게 한다
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')))
      req.on('error', () => finish(null))
    })
  }

  function clientKey(req: IncomingMessage): string {
    return req.socket.remoteAddress ?? 'unknown'
  }

  async function report(req: IncomingMessage, res: ServerResponse, headers: Record<string, string>): Promise<{ status: number; upstream?: number }> {
    const contentType = String(req.headers['content-type'] ?? '')
    if (contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
      fail(res, 'UNSUPPORTED_MEDIA_TYPE', ERROR_STATUS.UNSUPPORTED_MEDIA_TYPE, headers)
      return { status: ERROR_STATUS.UNSUPPORTED_MEDIA_TYPE }
    }

    // 요청 제한은 본문을 읽기 전에 적용한다(큰 본문을 반복해 보내는 요청이 자원을 쓰지 못하게 한다).
    const decision = limiter.check(clientKey(req))
    if (!decision.allowed) {
      req.resume()
      fail(res, 'MODEL_THROTTLED', ERROR_STATUS.MODEL_THROTTLED, { ...headers, 'Retry-After': String(decision.retryAfterSeconds) })
      return { status: ERROR_STATUS.MODEL_THROTTLED }
    }
    if (inFlight >= deps.config.maxConcurrent) {
      req.resume()
      fail(res, 'MODEL_THROTTLED', ERROR_STATUS.MODEL_THROTTLED, { ...headers, 'Retry-After': String(CONCURRENCY_RETRY_AFTER_SECONDS) })
      return { status: ERROR_STATUS.MODEL_THROTTLED }
    }

    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > REPORT_LIMITS.bodyMaxBytes) {
      req.resume()
      fail(res, 'PAYLOAD_TOO_LARGE', ERROR_STATUS.PAYLOAD_TOO_LARGE, headers)
      return { status: ERROR_STATUS.PAYLOAD_TOO_LARGE }
    }
    const body = await readBody(req, REPORT_LIMITS.bodyMaxBytes)
    if (body === null) {
      fail(res, 'PAYLOAD_TOO_LARGE', ERROR_STATUS.PAYLOAD_TOO_LARGE, headers)
      return { status: ERROR_STATUS.PAYLOAD_TOO_LARGE }
    }

    inFlight += 1
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), deps.config.upstreamTimeoutMs)
    try {
      const out = await deps.upstream({ body, contentType: 'application/json' }, controller.signal)
      if (!PASS_THROUGH.has(out.status)) {
        fail(res, 'MODEL_UNAVAILABLE', ERROR_STATUS.MODEL_UNAVAILABLE, headers)
        return { status: ERROR_STATUS.MODEL_UNAVAILABLE, upstream: out.status }
      }
      const extra: Record<string, string> = { ...headers }
      const retryAfter = out.headers['retry-after']
      if (retryAfter !== undefined && /^[0-9]{1,3}$/.test(retryAfter)) extra['Retry-After'] = retryAfter
      send(res, out.status, out.body, extra)
      return { status: out.status, upstream: out.status }
    } catch {
      // 오류 내용(메시지, 요청, 응답)은 사용하지 않는다. 사용자에게는 일반 서비스 불가로 알린다.
      fail(res, 'MODEL_UNAVAILABLE', ERROR_STATUS.MODEL_UNAVAILABLE, headers)
      return { status: ERROR_STATUS.MODEL_UNAVAILABLE }
    } finally {
      clearTimeout(timer)
      inFlight -= 1
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const startedAt = now()
    const url = new URL(req.url ?? '/', 'http://gateway')
    const method = (req.method ?? '').toUpperCase()
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const headers = cors(origin)
    let route = 'unmatched'
    let result: { status: number; upstream?: number }

    try {
      if (url.pathname === '/health') {
        route = 'GET /health'
        send(res, 200, { status: 'ok' })
        result = { status: 200 }
      } else if (url.pathname !== '/report') {
        fail(res, 'NOT_FOUND', 404)
        result = { status: 404 }
      } else if (method === 'OPTIONS') {
        route = 'OPTIONS /report'
        // 사전 요청. 허용된 출처에만 허용 헤더를 돌려준다.
        res.writeHead(204, {
          'Cache-Control': 'no-store',
          ...headers,
          ...(Object.keys(headers).length > 0 ? { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '600' } : {}),
        })
        res.end()
        result = { status: 204 }
      } else if (method !== 'POST') {
        route = `${method} /report`
        fail(res, 'METHOD_NOT_ALLOWED', 405, { Allow: 'POST, OPTIONS' })
        result = { status: 405 }
      } else if (origin !== undefined && !allowed.has(origin)) {
        // 브라우저가 허용되지 않은 출처에서 부른 경우. 출처 헤더가 없는 호출(서버끼리, curl)은 이 검사로 막지 않는다.
        route = 'POST /report'
        req.resume()
        fail(res, 'FORBIDDEN_ORIGIN', 403)
        result = { status: 403 }
      } else {
        route = 'POST /report'
        result = await report(req, res, headers)
      }
    } catch {
      if (!res.headersSent) fail(res, 'INTERNAL', ERROR_STATUS.INTERNAL, headers)
      else res.end()
      result = { status: ERROR_STATUS.INTERNAL }
    }

    try {
      log(JSON.stringify({ route, status: result.status, upstreamStatus: result.upstream, durationMs: now() - startedAt }))
    } catch {
      // 로깅 실패가 응답을 막지 않는다.
    }
  }
}
