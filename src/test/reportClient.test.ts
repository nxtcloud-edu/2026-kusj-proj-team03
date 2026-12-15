import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_TIMEOUT_MS, submitReport } from '../api/reportClient'
import { DEFAULT_RETRY_AFTER_SECONDS } from '../../backend/shared/retryAfter'

const BASE = 'https://api.example.test'
const validRequest = { achievements: '성과', regrets: '아쉬움', goals: '목표' }
const validResult = {
  analysis: { summary: '요약', achievements: ['가', '나'], lessons: ['다', '라'] },
  goals: [1, 2, 3].map((n) => ({ title: `목표${n}`, reason: '이유', tasks: ['할 일 1', '할 일 2'] })),
}

const fetchMock = vi.fn()

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('VITE_API_BASE_URL', BASE)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('submitReport', () => {
  // Validates: Requirements 11.9
  it('정상 응답은 ok와 데이터를 돌려주고 /report로 POST한다', async () => {
    fetchMock.mockResolvedValue(respond(200, validResult))
    const result = await submitReport(validRequest)
    expect(result).toEqual({ kind: 'ok', data: validResult })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/report`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual(validRequest)
  })

  // Validates: Requirements 4.14
  it('검증에 실패하면 요청을 보내지 않는다', async () => {
    const result = await submitReport({ achievements: '', regrets: '아쉬움', goals: '목표' })
    expect(result.kind).toBe('invalid')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Validates: Requirements 11.10
  it('Retry-After가 있는 429는 model, 없으면 gateway다', async () => {
    fetchMock.mockResolvedValueOnce(respond(429, {}, { 'Retry-After': '30' }))
    expect(await submitReport(validRequest)).toEqual({ kind: 'rate_limited', retryAfterSeconds: 30, source: 'model' })
    fetchMock.mockResolvedValueOnce(respond(429))
    expect(await submitReport(validRequest)).toEqual({
      kind: 'rate_limited',
      retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS,
      source: 'gateway',
    })
  })

  // Validates: Requirements 11.11
  it.each(['abc', '0', '-5', '121', '1.5', ''])('유효하지 않은 Retry-After(%j)는 기본값이다', async (value) => {
    fetchMock.mockResolvedValue(respond(429, {}, { 'Retry-After': value }))
    const result = await submitReport(validRequest)
    expect(result).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS })
  })

  // Validates: Requirements 11.12
  it('네트워크 오류는 network다', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to load'))
    expect(await submitReport(validRequest)).toEqual({ kind: 'network' })
  })

  it('시간 초과는 network다', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    const pending = submitReport(validRequest)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(await pending).toEqual({ kind: 'network' })
  })

  // Validates: Requirements 11.13
  it.each([500, 502, 503])('%i 응답은 unavailable이다', async (status) => {
    fetchMock.mockResolvedValue(respond(status, { message: 'x' }))
    expect(await submitReport(validRequest)).toEqual({ kind: 'unavailable' })
  })

  // Validates: Requirements 5.8
  it('기본 주소가 없으면 요청 없이 unavailable이다', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    expect(await submitReport(validRequest)).toEqual({ kind: 'unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Validates: Requirements 11.14
  it('서버 응답 본문이 결과에 새지 않는다', async () => {
    const secret = 'INTERNAL-STACK-TRACE-9f3a'
    for (const status of [400, 429, 500, 502, 503]) {
      fetchMock.mockResolvedValueOnce(respond(status, { message: secret, detail: secret }))
      expect(JSON.stringify(await submitReport(validRequest))).not.toContain(secret)
    }
  })

  // Validates: Requirements 11.14
  it('형식이 어긋난 200 응답은 unavailable이고 본문이 새지 않는다', async () => {
    fetchMock.mockResolvedValue(respond(200, { ...validResult, extra: 'LEAK' }))
    const result = await submitReport(validRequest)
    expect(result).toEqual({ kind: 'unavailable' })
  })

  // Validates: Requirements 5.8
  it('사용 중 웹 저장소에 접근하지 않는다', async () => {
    const spies = (['getItem', 'setItem', 'removeItem', 'clear'] as const).map((name) =>
      vi.spyOn(Storage.prototype, name),
    )
    fetchMock.mockResolvedValue(respond(200, validResult))
    await submitReport(validRequest)
    fetchMock.mockResolvedValue(respond(500))
    await submitReport(validRequest)
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled())
  })

  // Validates: Requirements 11.9
  it.each([400, 413, 415])('%i 응답은 invalid이고 violations는 비어 있다', async (status) => {
    fetchMock.mockResolvedValue(respond(status, { error: { code: 'X' } }))
    expect(await submitReport(validRequest)).toEqual({ kind: 'invalid', violations: [] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // Validates: Requirements 11.14
  it.each([400, 413, 415])('%i 응답 본문의 민감정보는 invalid 결과에 새지 않는다', async (status) => {
    const secret = 'SECRET-MARKER-7c1d'
    fetchMock.mockResolvedValue(
      respond(status, { message: secret, error: { code: secret, violations: [{ field: secret, rule: secret }] } }),
    )
    const result = await submitReport(validRequest)
    expect(result.kind).toBe('invalid')
    expect(JSON.stringify(result)).not.toContain(secret)
  })

  describe('외부 AbortSignal (내부 시간 초과와 별개)', () => {
    it('이미 취소된 신호는 fetch를 호출하지 않고 network를 반환한다', async () => {
      fetchMock.mockResolvedValue(respond(200, validResult))
      const controller = new AbortController()
      controller.abort()
      const result = await submitReport(validRequest, controller.signal)
      expect(result).toEqual({ kind: 'network' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('요청 진행 중 신호를 취소하면 요청이 취소되고 network를 반환한다', async () => {
      let passedSignal: AbortSignal | undefined
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            passedSignal = init.signal ?? undefined
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          }),
      )
      const controller = new AbortController()
      const pending = submitReport(validRequest, controller.signal)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(passedSignal?.aborted).toBe(false)
      controller.abort()
      expect(await pending).toEqual({ kind: 'network' })
      expect(passedSignal?.aborted).toBe(true)
    })

    it('취소하지 않은 외부 신호는 정상 응답을 방해하지 않는다', async () => {
      fetchMock.mockResolvedValue(respond(200, validResult))
      const controller = new AbortController()
      expect(await submitReport(validRequest, controller.signal)).toEqual({ kind: 'ok', data: validResult })
    })
  })
})
