import { describe, expect, it } from 'vitest'
import {
  ALLOWED_LOG_KEYS,
  createLogger,
  errorNameOf,
} from '../../src/log/logger'

function setup() {
  const lines: string[] = []
  const logger = createLogger((line) => lines.push(line), () => 1700000000000)
  return { lines, logger }
}

describe('logger', () => {
  it('허용 키만 기록하고 나머지는 런타임에 버린다', () => {
    const { lines, logger } = setup()
    logger.request({
      requestId: 'r1',
      route: 'POST /report',
      status: 200,
      durationMs: 12,
      inputChars: 30,
      message: 'secret',
      stack: 'trace',
      sourceIp: '1.2.3.4',
      body: 'text',
    } as never)
    const parsed = JSON.parse(lines[0])
    expect(Object.keys(parsed).sort()).toEqual(
      ['durationMs', 'inputChars', 'requestId', 'route', 'status'].sort(),
    )
    for (const key of Object.keys(parsed)) {
      expect(ALLOWED_LOG_KEYS).toContain(key)
    }
    expect(lines[0]).not.toContain('secret')
    expect(lines[0]).not.toContain('1.2.3.4')
  })

  it('오류는 이름과 코드만 남기고 message와 stack은 남기지 않는다', () => {
    const { lines, logger } = setup()
    const error = new TypeError('user text MARKER')
    logger.request({
      requestId: 'r2',
      status: 500,
      errorCode: 'INTERNAL',
      errorName: errorNameOf(error),
    })
    const parsed = JSON.parse(lines[0])
    expect(parsed.errorName).toBe('TypeError')
    expect(parsed.errorCode).toBe('INTERNAL')
    expect(lines[0]).not.toContain('MARKER')
    expect(lines[0]).not.toContain('stack')
    expect(lines[0]).not.toContain('message')
  })

  it('잘못된 타입의 값은 버린다', () => {
    const { lines, logger } = setup()
    logger.request({ status: '200', requestId: { a: 1 }, durationMs: NaN } as never)
    expect(JSON.parse(lines[0])).toEqual({})
  })

  it('EMF 한 줄에 세 지표를 담고 차원은 비어 있다', () => {
    const { lines, logger } = setup()
    logger.metrics({ invocations: 1, failures: 1, throttles: 1 })
    expect(lines).toHaveLength(1)
    const emf = JSON.parse(lines[0])
    const metric = emf._aws.CloudWatchMetrics[0]
    expect(metric.Namespace).toBe('Arcana/Report')
    expect(metric.Dimensions).toEqual([[]])
    expect(metric.Metrics.map((m: { Name: string }) => m.Name)).toEqual([
      'BedrockInvocations',
      'BedrockFailures',
      'BedrockThrottles',
    ])
    expect(emf._aws.Timestamp).toBe(1700000000000)
    expect(emf.BedrockInvocations).toBe(1)
    expect(emf.BedrockFailures).toBe(1)
    expect(emf.BedrockThrottles).toBe(1)
  })

  it('지표 값이 없으면 0이고 요청자 IP 필드가 없다', () => {
    const { lines, logger } = setup()
    logger.metrics({ invocations: 1 })
    logger.request({ requestId: 'r3', status: 200 })
    const emf = JSON.parse(lines[0])
    expect(emf.BedrockFailures).toBe(0)
    expect(emf.BedrockThrottles).toBe(0)
    for (const line of lines) {
      expect(line.toLowerCase()).not.toMatch(/ip|address|forwarded/)
    }
  })
})
