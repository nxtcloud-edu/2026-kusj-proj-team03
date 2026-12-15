import { describe, expect, it } from 'vitest'
import { mapBedrockError } from '../../src/pipeline/errors'

function named(name: string): Error {
  const error = new Error('secret input and model output')
  error.name = name
  return error
}

describe('mapBedrockError', () => {
  it('maps ThrottlingException to 429 with Retry-After', () => {
    const result = mapBedrockError(named('ThrottlingException'), 7)
    expect(result.status).toBe(429)
    expect(result.body).toEqual({ error: { code: 'MODEL_THROTTLED' } })
    expect(result.headers).toEqual({ 'Retry-After': '7' })
    expect(result.metric).toBe('BedrockThrottles')
  })

  it.each([
    'AbortError',
    'ModelTimeoutException',
    'ServiceUnavailableException',
    'InternalServerException',
    'ModelNotReadyException',
    'ServiceQuotaExceededException',
    'ModelErrorException',
  ])('maps %s to 503 without Retry-After', (name) => {
    const result = mapBedrockError(named(name), 7)
    expect(result.status).toBe(503)
    expect(result.body).toEqual({ error: { code: 'MODEL_UNAVAILABLE' } })
    expect(result.headers).toEqual({})
    expect(result.metric).toBe('BedrockFailures')
  })

  it.each([named('AccessDeniedException'), named('ValidationException'), named('ResourceNotFoundException'), named('Other'), 'text', null])(
    'maps other errors to 500',
    (error) => {
      const result = mapBedrockError(error, 7)
      expect(result.status).toBe(500)
      expect(result.body).toEqual({ error: { code: 'INTERNAL' } })
      expect(result.headers).toEqual({})
      expect(JSON.stringify(result)).not.toContain('secret')
    },
  )
})
