import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReportResult } from '../../shared/apiContract'
import type { BedrockPort, HandlerEvent } from '../../src/handlers/createHandler'
import { createReportHandler } from '../../src/handlers/report'
import type { Logger } from '../../src/log/logger'

const MARKER = 'ENV-SECRET-MARKER-77'

const VALID_ENV = {
  MODEL_ID: 'amazon.nova-lite-v1:0',
  MAX_OUTPUT_TOKENS: '2000',
  TEMPERATURE: '0.4',
  BEDROCK_TIMEOUT_MS: '22000',
  RETRY_AFTER_SECONDS: '15',
}

const validResult: ReportResult = {
  analysis: { summary: 'summary', achievements: ['a1', 'a2'], lessons: ['l1', 'l2'] },
  goals: [1, 2, 3].map((i) => ({
    title: `goal${i}`,
    reason: `reason${i}`,
    tasks: [`task${i}-1`, `task${i}-2`],
  })),
}

function event(body: unknown = { achievements: 'a', regrets: 'r', goals: 'g' }): HandlerEvent {
  return {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    requestContext: { requestId: 'req-1' },
  }
}

function recordingLogger() {
  const requests: Parameters<Logger['request']>[0][] = []
  const logger: Logger = {
    request: (e) => requests.push(e),
    metrics: () => undefined,
  }
  return { logger, requests }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('createReportHandler with valid configuration', () => {
  it('builds the Bedrock port once from the loaded config and reuses it across requests', async () => {
    const converse = vi.fn(async () => ({ text: JSON.stringify(validResult), stopReason: 'end_turn' }))
    const createBedrock = vi.fn((): BedrockPort => ({ converse }))
    const { logger } = recordingLogger()
    const handler = createReportHandler(VALID_ENV, { createBedrock, logger, now: () => 0 })

    const first = await handler(event())
    const second = await handler(event())

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(JSON.parse(first.body)).toEqual(validResult)
    expect(createBedrock).toHaveBeenCalledTimes(1)
    expect(createBedrock).toHaveBeenCalledWith({
      modelId: 'amazon.nova-lite-v1:0',
      maxOutputTokens: 2000,
      temperature: 0.4,
      bedrockTimeoutMs: 22000,
      retryAfterSeconds: 15,
    })
    expect(converse).toHaveBeenCalledTimes(2)
    expect(converse).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'amazon.nova-lite-v1:0',
        maxTokens: 2000,
        temperature: 0.4,
        timeoutMs: 22000,
      }),
    )
  })

  it('keeps validation behavior (415 without calling Bedrock)', async () => {
    const converse = vi.fn()
    const handler = createReportHandler(VALID_ENV, {
      createBedrock: () => ({ converse }),
      logger: recordingLogger().logger,
    })
    const response = await handler({ headers: { 'content-type': 'text/plain' }, body: 'x' })
    expect(response.statusCode).toBe(415)
    expect(converse).not.toHaveBeenCalled()
  })
})

describe('createReportHandler with invalid configuration', () => {
  const brokenEnvs: Record<string, Record<string, string | undefined>> = {
    empty: {},
    'missing MODEL_ID': { ...VALID_ENV, MODEL_ID: undefined },
    'region-prefixed MODEL_ID': { ...VALID_ENV, MODEL_ID: 'us.amazon.nova-lite-v1:0' },
    'tokens out of range': { ...VALID_ENV, MAX_OUTPUT_TOKENS: '100' },
    'temperature not a number': { ...VALID_ENV, TEMPERATURE: 'warm' },
    'timeout above Lambda limit margin': { ...VALID_ENV, BEDROCK_TIMEOUT_MS: '26000' },
    'retry-after zero': { ...VALID_ENV, RETRY_AFTER_SECONDS: '0' },
    'secret in invalid value': { ...VALID_ENV, MODEL_ID: `bad ${MARKER}` },
  }

  it.each(Object.keys(brokenEnvs))('%s: 500 INTERNAL on every request, no Bedrock', async (name) => {
    const createBedrock = vi.fn((): BedrockPort => ({ converse: vi.fn() }))
    const { logger, requests } = recordingLogger()
    const handler = createReportHandler(brokenEnvs[name], { createBedrock, logger, now: () => 0 })

    for (let i = 0; i < 2; i += 1) {
      const response = await handler(event())
      expect(response.statusCode).toBe(500)
      expect(response.headers['Content-Type']).toBe('application/json')
      expect(response.headers['Cache-Control']).toBe('no-store')
      expect(response.headers['Retry-After']).toBeUndefined()
      expect(JSON.parse(response.body)).toEqual({ error: { code: 'INTERNAL' } })
    }

    expect(createBedrock).not.toHaveBeenCalled()
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({
      requestId: 'req-1',
      route: 'POST /report',
      status: 500,
      errorCode: 'INTERNAL',
      errorName: 'Error',
    })
    expect(JSON.stringify(requests)).not.toContain(MARKER)
  })

  it('does not fail when the logger throws', async () => {
    const logger: Logger = {
      request: () => {
        throw new Error('log down')
      },
      metrics: () => undefined,
    }
    const handler = createReportHandler({}, { logger })
    expect((await handler(event())).statusCode).toBe(500)
  })
})

describe('module entry (handler export)', () => {
  it('exports handler built from process.env; unset env gives 500 without AWS calls', async () => {
    for (const key of Object.keys(VALID_ENV)) vi.stubEnv(key, '')
    vi.resetModules()
    const mod = await import('../../src/handlers/report')
    expect(typeof mod.handler).toBe('function')
    const response = await mod.handler(event())
    expect(response.statusCode).toBe(500)
  })

  it('with valid env it initializes and rejects bad input before any Bedrock call', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) vi.stubEnv(key, value)
    vi.resetModules()
    const mod = await import('../../src/handlers/report')
    const response = await mod.handler({ headers: { 'content-type': 'text/plain' }, body: 'x' })
    expect(response.statusCode).toBe(415)
  })
})
