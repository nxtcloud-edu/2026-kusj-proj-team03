import { describe, expect, it } from 'vitest'
import { loadModelConfig } from '../../src/config/modelConfig'

const valid = {
  MODEL_ID: 'amazon.nova-lite-v1:0',
  MAX_OUTPUT_TOKENS: '1500',
  TEMPERATURE: '0.5',
  BEDROCK_TIMEOUT_MS: '20000',
  RETRY_AFTER_SECONDS: '30',
}

describe('loadModelConfig', () => {
  it('returns a typed config for valid values', () => {
    expect(loadModelConfig(valid)).toEqual({
      modelId: 'amazon.nova-lite-v1:0',
      maxOutputTokens: 1500,
      temperature: 0.5,
      bedrockTimeoutMs: 20000,
      retryAfterSeconds: 30,
    })
  })

  it('accepts boundary values', () => {
    const low = { ...valid, MAX_OUTPUT_TOKENS: '256', TEMPERATURE: '0', BEDROCK_TIMEOUT_MS: '1000', RETRY_AFTER_SECONDS: '1' }
    const high = { ...valid, MAX_OUTPUT_TOKENS: '4000', TEMPERATURE: '1', BEDROCK_TIMEOUT_MS: '25000', RETRY_AFTER_SECONDS: '120' }
    expect(() => loadModelConfig(low)).not.toThrow()
    expect(() => loadModelConfig(high)).not.toThrow()
  })

  it.each([
    ['MODEL_ID', undefined],
    ['MODEL_ID', 'us.amazon.nova-lite-v1:0'],
    ['MODEL_ID', 'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0'],
    ['MAX_OUTPUT_TOKENS', '255'],
    ['MAX_OUTPUT_TOKENS', '4001'],
    ['MAX_OUTPUT_TOKENS', '1500.5'],
    ['MAX_OUTPUT_TOKENS', 'abc'],
    ['TEMPERATURE', '1.1'],
    ['TEMPERATURE', '-0.1'],
    ['TEMPERATURE', 'NaN'],
    ['BEDROCK_TIMEOUT_MS', '999'],
    ['BEDROCK_TIMEOUT_MS', '25001'],
    ['BEDROCK_TIMEOUT_MS', ''],
    ['RETRY_AFTER_SECONDS', '0'],
    ['RETRY_AFTER_SECONDS', '121'],
  ])('throws when %s is %j', (name, value) => {
    expect(() => loadModelConfig({ ...valid, [name]: value })).toThrow()
  })
})
