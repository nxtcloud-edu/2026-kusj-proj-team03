import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandOutput,
} from '@aws-sdk/client-bedrock-runtime'
import { isFoundationModelId } from '../../shared/modelId'
import type { BedrockPort } from '../handlers/createHandler'

export const BEDROCK_REGION = 'us-east-1'

type ConverseRequest = Parameters<BedrockPort['converse']>[0]

/** 테스트에서 바꿔 끼울 수 있도록 `send`만 요구한다. */
export type BedrockRuntimeLike = {
  send(
    command: ConverseCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<ConverseCommandOutput>
}

export type CreateBedrockPortOptions = {
  /** `BEDROCK_TIMEOUT_MS`. SDK 요청 제한 시간에 쓴다. */
  timeoutMs: number
  /** 기본값은 실제 SDK 클라이언트다. 테스트에서만 주입한다. */
  client?: BedrockRuntimeLike
}

// mapBedrockError가 알아보는 이름. 이 밖의 이름은 UnknownError로 바꾼다.
const KNOWN_ERROR_NAMES = new Set([
  'ThrottlingException',
  'AbortError',
  'TimeoutError',
  'ModelTimeoutException',
  'ServiceUnavailableException',
  'InternalServerException',
  'ModelNotReadyException',
  'ServiceQuotaExceededException',
  'ModelErrorException',
  'AccessDeniedException',
  'ValidationException',
  'ResourceNotFoundException',
])

function createNamedError(name: string): Error {
  // 원본 message와 stack, 원인 객체를 옮기지 않는다. 이름만 남긴다.
  const error = new Error(name)
  error.name = name
  return error
}

/** SDK 예외를 이름만 가진 새 예외로 바꾼다. */
export function normalizeBedrockError(error: unknown): Error {
  if (typeof error === 'object' && error !== null) {
    const { name, $metadata } = error as {
      name?: unknown
      $metadata?: { httpStatusCode?: unknown }
    }
    if (typeof name === 'string' && KNOWN_ERROR_NAMES.has(name)) return createNamedError(name)
    if ($metadata?.httpStatusCode === 429) return createNamedError('ThrottlingException')
  }
  return createNamedError('UnknownError')
}

function extractText(output: ConverseCommandOutput): string {
  const blocks = output.output?.message?.content ?? []
  return blocks
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('')
}

export function createBedrockPort(options: CreateBedrockPortOptions): BedrockPort {
  const client: BedrockRuntimeLike =
    options.client ??
    new BedrockRuntimeClient({
      region: BEDROCK_REGION,
      maxAttempts: 1,
      requestHandler: {
        requestTimeout: options.timeoutMs,
        connectionTimeout: options.timeoutMs,
      },
    })

  return {
    async converse(req: ConverseRequest) {
      // 지역 접두사(us., global.)와 ARN은 호출 전에 거부한다.
      if (!isFoundationModelId(req.modelId)) {
        throw createNamedError('InvalidModelIdError')
      }

      const command = new ConverseCommand({
        modelId: req.modelId,
        system: [{ text: req.system }],
        messages: [{ role: 'user', content: [{ text: req.userText }] }],
        inferenceConfig: { maxTokens: req.maxTokens, temperature: req.temperature },
      })

      // 호출마다 제한 시간을 건다. 시간이 지나면 AbortError가 되어 503으로 매핑된다.
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), req.timeoutMs)
      try {
        const output = await client.send(command, { abortSignal: controller.signal })
        return { text: extractText(output), stopReason: String(output.stopReason ?? '') }
      } catch (error) {
        throw normalizeBedrockError(error)
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
