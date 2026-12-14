import fc from 'fast-check'
import { describe, it } from 'vitest'
import { loadModelConfig } from '../../src/config/modelConfig'
import type { ModelConfigEnv } from '../../src/config/modelConfig'
import { isFoundationModelId } from '../../shared/modelId'

// Feature: arcana-aws-backend, Property 6: Model_Config는 범위 안에 있을 때만 받아들여진다
// Validates: Requirements 9.3, 9.4

type Field = { valid: boolean; value: string | undefined }

const asField = (valid: boolean) => (value: string | undefined): Field => ({ valid, value })

const nonNumeric = fc.constantFrom('abc', 'NaN', 'Infinity', '1e3', '0x10', ' 5 ', '-', '+5', '1,000', '１２３')
const missing = fc.constantFrom<string | undefined>(undefined, '')

const intField = (min: number, max: number): fc.Arbitrary<Field> =>
  fc.oneof(
    fc.integer({ min, max }).map((n) => String(n)).map(asField(true)),
    missing.map(asField(false)),
    nonNumeric.map(asField(false)),
    fc.integer({ min: 0, max: min - 1 }).map((n) => String(n)).map(asField(false)),
    fc.integer({ min: max + 1, max: max + 100000 }).map((n) => String(n)).map(asField(false)),
    fc.integer({ min: -100000, max: -1 }).map((n) => String(n)).map(asField(false)),
    fc
      .tuple(fc.integer({ min, max }), fc.integer({ min: 1, max: 99 }))
      .map(([n, d]) => `${n}.${d}`)
      .map(asField(false)),
  )

const temperatureField: fc.Arbitrary<Field> = fc.oneof(
  fc.integer({ min: 0, max: 100 }).map((n) => String(n / 100)).map(asField(true)),
  missing.map(asField(false)),
  nonNumeric.map(asField(false)),
  fc.integer({ min: 101, max: 100000 }).map((n) => String(n / 100)).map(asField(false)),
  fc.integer({ min: 1, max: 100000 }).map((n) => String(-n / 100)).map(asField(false)),
)

const modelIdField: fc.Arbitrary<Field> = fc.oneof(
  fc
    .constantFrom('amazon.nova-lite-v1:0', 'amazon.nova-micro-v1:0', 'anthropic.claude-3-haiku-20240307-v1:0')
    .filter(isFoundationModelId)
    .map(asField(true)),
  missing.map(asField(false)),
  fc
    .constantFrom(
      'us.amazon.nova-lite-v1:0',
      'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
      'nova lite',
    )
    .map(asField(false)),
)

// 시간 초과 한계: 1000..25000 이면서 Lambda 제한 시간 27000 − 2000 이하.
const timeoutField = intField(1000, 25000)

describe('Property 6: Model_Config는 범위 안에 있을 때만 받아들여진다', () => {
  it('returns a config only when every value is valid, otherwise throws', () => {
    fc.assert(
      fc.property(
        modelIdField,
        intField(256, 4000),
        temperatureField,
        timeoutField,
        intField(1, 120),
        (modelId, tokens, temperature, timeout, retry) => {
          const env: ModelConfigEnv = {
            MODEL_ID: modelId.value,
            MAX_OUTPUT_TOKENS: tokens.value,
            TEMPERATURE: temperature.value,
            BEDROCK_TIMEOUT_MS: timeout.value,
            RETRY_AFTER_SECONDS: retry.value,
          }
          const allValid = [modelId, tokens, temperature, timeout, retry].every((f) => f.valid)
          if (allValid) {
            const config = loadModelConfig(env)
            if (
              config.modelId !== modelId.value ||
              config.maxOutputTokens !== Number(tokens.value) ||
              config.temperature !== Number(temperature.value) ||
              config.bedrockTimeoutMs !== Number(timeout.value) ||
              config.retryAfterSeconds !== Number(retry.value)
            ) {
              throw new Error('config does not match the environment values')
            }
          } else {
            let threw = false
            try {
              loadModelConfig(env)
            } catch {
              threw = true
            }
            if (!threw) throw new Error(`accepted invalid config: ${JSON.stringify(env)}`)
          }
        },
      ),
      { numRuns: 300 },
    )
  })
})
