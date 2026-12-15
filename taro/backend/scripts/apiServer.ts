import { createServer } from 'node:http'
import { createGateway } from '../src/gateway/createGateway'
import type { GatewayConfig } from '../src/gateway/createGateway'
import { createLambdaUpstream } from '../src/gateway/lambdaUpstream'

/**
 * EC2에서 실행하는 API 서버. S3의 프런트엔드가 `POST /report`를 보내면 Lambda(Nova)로 넘긴다.
 * 설정은 환경 변수로 받는다. 값이 잘못되면 시작하지 않는다(기본값으로 조용히 넘어가지 않는다).
 *
 *   LAMBDA_FUNCTION_NAME  (필수) 호출할 Lambda 이름. 예: kusj-dl-28-nova
 *   ALLOWED_ORIGINS       (필수) 허용할 프런트엔드 출처, 쉼표로 구분. 예: http://kusj-dl-28-s3.s3-website-us-east-1.amazonaws.com
 *   PORT                  기본 8000
 *   HOST                  기본 0.0.0.0
 *   RATE_LIMIT_PER_MINUTE 기본 6  (IP당 분당 리포트 요청 수)
 *   MAX_CONCURRENT        기본 8  (동시에 처리할 요청 수)
 *   UPSTREAM_TIMEOUT_MS   기본 28000
 */

function integer(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (!/^[0-9]+$/.test(raw)) throw new Error(`${name} must be an integer`)
  const value = Number(raw)
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`)
  return value
}

function main() {
  const functionName = process.env.LAMBDA_FUNCTION_NAME
  if (!functionName || !/^[A-Za-z0-9-_]{1,64}$/.test(functionName)) throw new Error('LAMBDA_FUNCTION_NAME is missing or invalid')

  const origins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o !== '')
  if (origins.length === 0) throw new Error('ALLOWED_ORIGINS is required')
  for (const o of origins) {
    // 출처는 스킴과 호스트(와 포트)만이다. 경로, 끝 슬래시, 와일드카드는 허용하지 않는다.
    if (!/^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(o)) throw new Error('ALLOWED_ORIGINS contains an invalid origin')
  }

  const config: GatewayConfig = {
    allowedOrigins: origins,
    rateLimit: { limit: integer('RATE_LIMIT_PER_MINUTE', 6, 1, 600), windowMs: 60_000 },
    maxConcurrent: integer('MAX_CONCURRENT', 8, 1, 100),
    upstreamTimeoutMs: integer('UPSTREAM_TIMEOUT_MS', 28_000, 1_000, 29_000),
  }
  const port = integer('PORT', 8000, 1, 65535)
  const host = process.env.HOST ?? '0.0.0.0'

  const gateway = createGateway({ upstream: createLambdaUpstream({ functionName }), config })
  const server = createServer((req, res) => {
    void gateway(req, res)
  })
  // 느린 연결이 자원을 오래 잡지 않게 한다.
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000
  server.listen(port, host, () => {
    process.stdout.write(`api server: http://${host}:${port} -> lambda ${functionName} (origins: ${origins.join(', ')})\n`)
  })

  const stop = () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5_000).unref()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

try {
  main()
} catch (error) {
  process.stderr.write(`api server: ${error instanceof Error ? error.message : 'invalid configuration'}\n`)
  process.exit(1)
}
