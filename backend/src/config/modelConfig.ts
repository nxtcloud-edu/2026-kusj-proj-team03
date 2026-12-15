import { isFoundationModelId } from '../../shared/modelId'

export type ModelConfig = {
  modelId: string
  maxOutputTokens: number
  temperature: number
  bedrockTimeoutMs: number
  retryAfterSeconds: number
}

export type ModelConfigEnv = Readonly<Record<string, string | undefined>>

// Lambda 제한 시간(27초)에서 응답 처리 여유 2초를 뺀 값이 Bedrock 호출 제한 시간의 상한이다.
export const LAMBDA_TIMEOUT_MS = 27000
export const LAMBDA_TIMEOUT_MARGIN_MS = 2000

const INTEGER_PATTERN = /^[0-9]+$/
const DECIMAL_PATTERN = /^[0-9]+(\.[0-9]+)?$/

function readRaw(env: ModelConfigEnv, name: string): string {
  const raw = env[name]
  if (raw === undefined || raw === '') {
    throw new Error(`Model_Config: ${name} is missing`)
  }
  return raw
}

function readInteger(env: ModelConfigEnv, name: string, min: number, max: number): number {
  const raw = readRaw(env, name)
  if (!INTEGER_PATTERN.test(raw)) {
    throw new Error(`Model_Config: ${name} must be an integer`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Model_Config: ${name} must be between ${min} and ${max}`)
  }
  return value
}

function readNumber(env: ModelConfigEnv, name: string, min: number, max: number): number {
  const raw = readRaw(env, name)
  if (!DECIMAL_PATTERN.test(raw)) {
    throw new Error(`Model_Config: ${name} must be a number`)
  }
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Model_Config: ${name} must be between ${min} and ${max}`)
  }
  return value
}

export function loadModelConfig(env: ModelConfigEnv): ModelConfig {
  const modelId = readRaw(env, 'MODEL_ID')
  if (!isFoundationModelId(modelId)) {
    throw new Error('Model_Config: MODEL_ID must be a foundation model id')
  }
  const timeoutMax = Math.min(25000, LAMBDA_TIMEOUT_MS - LAMBDA_TIMEOUT_MARGIN_MS)
  return {
    modelId,
    maxOutputTokens: readInteger(env, 'MAX_OUTPUT_TOKENS', 256, 4000),
    temperature: readNumber(env, 'TEMPERATURE', 0, 1),
    bedrockTimeoutMs: readInteger(env, 'BEDROCK_TIMEOUT_MS', 1000, timeoutMax),
    retryAfterSeconds: readInteger(env, 'RETRY_AFTER_SECONDS', 1, 120),
  }
}
