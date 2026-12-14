import type { ConverseCommand, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime'
import { describe, expect, it } from 'vitest'
import { createBedrockPort, normalizeBedrockError } from '../../src/bedrock/client'
import type { BedrockRuntimeLike } from '../../src/bedrock/client'
import { createHandler } from '../../src/handlers/createHandler'
import type { ModelConfig } from '../../src/config/modelConfig'
import { createLogger } from '../../src/log/logger'

const MARKER = 'SECRET-MARKER-9f3a'

const REQ = {
  modelId: 'amazon.nova-lite-v1:0',
  system: 'system text',
  userText: 'user text',
  maxTokens: 1234,
  temperature: 0.3,
  timeoutMs: 5000,
}

function okOutput(text: string, stopReason = 'end_turn'): ConverseCommandOutput {
  return {
    output: { message: { role: 'assistant', content: [{ text }] } },
    stopReason,
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    metrics: { latencyMs: 1 },
    $metadata: {},
  } as ConverseCommandOutput
}

function sdkError(name: string, extra: Record<string, unknown> = {}): Error {
  const error = Object.assign(new Error(`raw message ${MARKER}`), extra)
  error.name = name
  return error
}

function fakeClient(impl: BedrockRuntimeLike['send']) {
  const calls: { command: ConverseCommand; abortSignal?: AbortSignal }[] = []
  const client: BedrockRuntimeLike = {
    send: (command, options) => {
      calls.push({ command, abortSignal: options?.abortSignal })
      return impl(command, options)
    },
  }
  return { client, calls }
}

describe('createBedrockPort', () => {
  it('sends the Converse request with configured values and returns text and stopReason', async () => {
    const { client, calls } = fakeClient(async () => okOutput('hello'))
    const port = createBedrockPort({ timeoutMs: 5000, client })

    const result = await port.converse(REQ)

    expect(result).toEqual({ text: 'hello', stopReason: 'end_turn' })
    expect(calls).toHaveLength(1)
    expect(calls[0].command.input).toEqual({
      modelId: 'amazon.nova-lite-v1:0',
      system: [{ text: 'system text' }],
      messages: [{ role: 'user', content: [{ text: 'user text' }] }],
      inferenceConfig: { maxTokens: 1234, temperature: 0.3 },
    })
    expect(calls[0].abortSignal).toBeInstanceOf(AbortSignal)
  })

  it('joins multiple text blocks and returns empty text when there is none', async () => {
    const multi = fakeClient(async () => ({
      ...okOutput(''),
      output: { message: { role: 'assistant', content: [{ text: 'a' }, { text: 'b' }] } },
    }) as ConverseCommandOutput)
    expect((await createBedrockPort({ timeoutMs: 1, client: multi.client }).converse(REQ)).text).toBe('ab')

    const none = fakeClient(async () => ({ stopReason: 'end_turn', $metadata: {} }) as ConverseCommandOutput)
    expect(await createBedrockPort({ timeoutMs: 1, client: none.client }).converse(REQ)).toEqual({
      text: '',
      stopReason: 'end_turn',
    })
  })

  it('passes max_tokens stopReason through', async () => {
    const { client } = fakeClient(async () => okOutput('cut', 'max_tokens'))
    const result = await createBedrockPort({ timeoutMs: 1, client }).converse(REQ)
    expect(result.stopReason).toBe('max_tokens')
  })

  it.each([
    'us.amazon.nova-lite-v1:0',
    'global.anthropic.claude-sonnet-4-v1:0',
    'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
    'not a model id',
  ])('rejects %s before calling the SDK', async (modelId) => {
    const { client, calls } = fakeClient(async () => okOutput('x'))
    const port = createBedrockPort({ timeoutMs: 1, client })
    await expect(port.converse({ ...REQ, modelId })).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('aborts after timeoutMs and reports AbortError', async () => {
    const { client } = fakeClient(
      (_command, options) =>
        new Promise((_resolve, reject) => {
          options?.abortSignal?.addEventListener('abort', () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            reject(error)
          })
        }),
    )
    const port = createBedrockPort({ timeoutMs: 20, client })
    await expect(port.converse({ ...REQ, timeoutMs: 20 })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it.each([
    'ThrottlingException',
    'ModelTimeoutException',
    'ServiceUnavailableException',
    'InternalServerException',
    'ModelNotReadyException',
    'ServiceQuotaExceededException',
    'ModelErrorException',
    'AccessDeniedException',
    'ValidationException',
    'ResourceNotFoundException',
    'TimeoutError',
  ])('keeps the name of %s and drops the raw message', async (name) => {
    const { client } = fakeClient(async () => {
      throw sdkError(name)
    })
    let caught: Error | undefined
    try {
      await createBedrockPort({ timeoutMs: 1, client }).converse(REQ)
    } catch (e) {
      caught = e as Error
    }
    if (!caught) throw new Error('expected rejection')
    expect(caught.name).toBe(name)
    expect(caught.message).not.toContain(MARKER)
    expect(String(caught.stack)).not.toContain(MARKER)
    expect(caught.cause).toBeUndefined()
  })

  it('normalizes unknown errors and 429 status', () => {
    expect(normalizeBedrockError(sdkError('WeirdError')).name).toBe('UnknownError')
    expect(normalizeBedrockError('string').name).toBe('UnknownError')
    expect(normalizeBedrockError(null).name).toBe('UnknownError')
    expect(normalizeBedrockError(sdkError('X', { $metadata: { httpStatusCode: 429 } })).name).toBe(
      'ThrottlingException',
    )
  })
})

describe('createBedrockPort with createHandler', () => {
  const config: ModelConfig = {
    modelId: 'amazon.nova-lite-v1:0',
    maxOutputTokens: 2000,
    temperature: 0.4,
    bedrockTimeoutMs: 22000,
    retryAfterSeconds: 9,
  }
  const event = {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ achievements: MARKER, regrets: 'r', goals: 'g' }),
    requestContext: { requestId: 'req-1' },
  }

  function run(send: BedrockRuntimeLike['send']) {
    const lines: string[] = []
    const logger = createLogger((line) => lines.push(line), () => 0)
    const handler = createHandler({
      bedrock: createBedrockPort({ timeoutMs: config.bedrockTimeoutMs, client: { send } }),
      config,
      logger,
      now: () => 0,
    })
    return { handler, lines }
  }

  function metricLine(lines: string[]): Record<string, number> {
    const line = lines.find((l) => l.includes('CloudWatchMetrics'))
    return JSON.parse(line ?? '{}')
  }

  it('records an invocation and a throttle, and returns 429 with Retry-After', async () => {
    const { handler, lines } = run(async () => {
      throw sdkError('ThrottlingException')
    })
    const response = await handler(event)
    expect(response.statusCode).toBe(429)
    expect(response.headers['Retry-After']).toBe('9')
    const metrics = metricLine(lines)
    expect(metrics.BedrockInvocations).toBe(1)
    expect(lines.join('\n')).toContain('"BedrockThrottles":1')
    expect(lines.join('\n')).not.toContain(MARKER)
  })

  it('records a failure and returns 503 for timeouts without leaking text', async () => {
    const { handler, lines } = run(async () => {
      throw sdkError('ModelTimeoutException')
    })
    const response = await handler(event)
    expect(response.statusCode).toBe(503)
    expect(response.headers['Retry-After']).toBeUndefined()
    expect(lines.join('\n')).toContain('"BedrockFailures":1')
    expect(lines.join('\n')).not.toContain(MARKER)
    expect(response.body).not.toContain(MARKER)
  })

  it('returns 500 for access denied and unknown errors', async () => {
    for (const name of ['AccessDeniedException', 'WeirdError']) {
      const { handler, lines } = run(async () => {
        throw sdkError(name)
      })
      const response = await handler(event)
      expect(response.statusCode).toBe(500)
      expect(lines.join('\n')).not.toContain(MARKER)
    }
  })

  it('returns 502 when the model stops at max_tokens', async () => {
    const { handler, lines } = run(async () => okOutput(MARKER, 'max_tokens'))
    const response = await handler(event)
    expect(response.statusCode).toBe(502)
    expect(lines.join('\n')).not.toContain(MARKER)
    expect(response.body).not.toContain(MARKER)
  })
})
