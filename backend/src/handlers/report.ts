import { ERROR_STATUS } from '../../shared/apiContract'
import type { ApiErrorBody } from '../../shared/apiContract'
import { createBedrockPort } from '../bedrock/client'
import { loadModelConfig } from '../config/modelConfig'
import type { ModelConfig, ModelConfigEnv } from '../config/modelConfig'
import { createLogger, errorNameOf } from '../log/logger'
import type { Logger } from '../log/logger'
import { createHandler } from './createHandler'
import type { BedrockPort, HandlerEvent, HandlerResponse } from './createHandler'

export type ReportHandler = (event: HandlerEvent) => Promise<HandlerResponse>

export type ReportHandlerOverrides = {
  logger?: Logger
  now?: () => number
  /** 테스트에서 실제 SDK 클라이언트 대신 가짜 포트를 쓰기 위한 주입 지점이다. */
  createBedrock?: (config: ModelConfig) => BedrockPort
}

const ROUTE = 'POST /report'

/**
 * 환경 변수에서 설정을 한 번 읽어 핸들러를 만든다. 모듈 초기화 때 한 번만 호출한다.
 * 설정이 잘못되면 Bedrock 어댑터를 만들지 않고, 모든 요청에 500 INTERNAL을 반환한다(요구사항 9.4).
 */
export function createReportHandler(
  env: ModelConfigEnv,
  overrides: ReportHandlerOverrides = {},
): ReportHandler {
  const logger = overrides.logger ?? createLogger()
  const now = overrides.now ?? Date.now

  let config: ModelConfig
  try {
    config = loadModelConfig(env)
  } catch (error) {
    // 오류 메시지에는 설정 값이 들어 있을 수 있으므로 이름만 기록한다.
    const errorName = errorNameOf(error)
    const body: ApiErrorBody = { error: { code: 'INTERNAL' } }
    return async (event) => {
      const startedAt = now()
      try {
        logger.request({
          requestId: event?.requestContext?.requestId,
          route: ROUTE,
          status: ERROR_STATUS.INTERNAL,
          durationMs: now() - startedAt,
          errorCode: 'INTERNAL',
          errorName,
        })
      } catch {
        // 로깅 실패가 응답을 막지 않는다.
      }
      return {
        statusCode: ERROR_STATUS.INTERNAL,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify(body),
      }
    }
  }

  const bedrock =
    overrides.createBedrock?.(config) ?? createBedrockPort({ timeoutMs: config.bedrockTimeoutMs })
  return createHandler({ bedrock, config, logger, now })
}

// SAM 템플릿의 Handler 값은 `report.handler`다.
export const handler: ReportHandler = createReportHandler(process.env)
