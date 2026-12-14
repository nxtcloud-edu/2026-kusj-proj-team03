import { beforeEach, describe, expect, it, vi } from 'vitest'

// SDK 모듈을 모킹한다. 이 파일의 어떤 테스트도 실제 AWS 클라이언트를 만들거나 네트워크를 쓰지 않는다.
const state = vi.hoisted(() => ({
  bedrockConfigs: [] as unknown[],
  runtimeConfigs: [] as unknown[],
  sent: [] as { client: string; command: string; input: unknown; options: unknown }[],
  responses: {} as Record<string, unknown>,
  failures: {} as Record<string, unknown>,
}))

vi.mock('@aws-sdk/client-bedrock', () => {
  class BedrockClient {
    constructor(config: unknown) {
      state.bedrockConfigs.push(config)
    }
    async send(command: { constructor: { name: string }; input: unknown }, options?: unknown) {
      const name = command.constructor.name
      state.sent.push({ client: 'bedrock', command: name, input: command.input, options })
      if (name in state.failures) throw state.failures[name]
      return state.responses[name] ?? {}
    }
  }
  class GetFoundationModelCommand {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  }
  class GetFoundationModelAvailabilityCommand {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  }
  return { BedrockClient, GetFoundationModelCommand, GetFoundationModelAvailabilityCommand }
})

vi.mock('@aws-sdk/client-bedrock-runtime', () => {
  class BedrockRuntimeClient {
    constructor(config: unknown) {
      state.runtimeConfigs.push(config)
    }
    async send(command: { constructor: { name: string }; input: unknown }, options?: unknown) {
      const name = command.constructor.name
      state.sent.push({ client: 'runtime', command: name, input: command.input, options })
      if (name in state.failures) throw state.failures[name]
      return state.responses[name] ?? {}
    }
  }
  class ConverseCommand {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  }
  return { BedrockRuntimeClient, ConverseCommand }
})

import { buildSmokeRequest } from '../../scripts/lib/deployPlan'
import { createSdkPorts } from '../../scripts/verifyModel'
import type { CommandRunner } from '../../scripts/predeploy'

const SECRET = 'SECRET-VALUE-8841'
const MODEL = 'amazon.nova-lite-v1:0'

const okRunner =
  (stdout: string): CommandRunner =>
  async () => ({ stdout })

beforeEach(() => {
  state.bedrockConfigs.length = 0
  state.runtimeConfigs.length = 0
  state.sent.length = 0
  state.responses = {}
  state.failures = {}
})

describe('createSdkPorts (SDK 모킹, AWS 호출 없음)', () => {
  it('클라이언트는 us-east-1과 재시도 1회(추가 재시도 없음)로 만든다', () => {
    createSdkPorts(okRunner('{}'))
    expect(state.bedrockConfigs).toEqual([{ region: 'us-east-1', maxAttempts: 1 }])
    expect(state.runtimeConfigs).toEqual([{ region: 'us-east-1', maxAttempts: 1 }])
  })

  it('GetFoundationModel과 GetFoundationModelAvailability를 모델 ID로 호출하고 응답을 그대로 돌려준다', async () => {
    state.responses.GetFoundationModelCommand = { modelDetails: { marker: 'metadata' } }
    state.responses.GetFoundationModelAvailabilityCommand = { regionAvailability: 'AVAILABLE' }
    const ports = createSdkPorts(okRunner('{}'))

    expect(await ports.getFoundationModel(MODEL)).toEqual({ modelDetails: { marker: 'metadata' } })
    expect(await ports.getFoundationModelAvailability(MODEL)).toEqual({ regionAvailability: 'AVAILABLE' })

    expect(state.sent.map(({ client, command, input }) => ({ client, command, input }))).toEqual([
      { client: 'bedrock', command: 'GetFoundationModelCommand', input: { modelIdentifier: MODEL } },
      { client: 'bedrock', command: 'GetFoundationModelAvailabilityCommand', input: { modelId: MODEL } },
    ])
  })

  it('스모크는 buildSmokeRequest 그대로 Converse로 보내고 출력 토큰은 5다', async () => {
    const ports = createSdkPorts(okRunner('{}'))
    await ports.converseSmoke(buildSmokeRequest(MODEL))

    expect(state.sent).toHaveLength(1)
    expect(state.sent[0]).toMatchObject({ client: 'runtime', command: 'ConverseCommand', input: buildSmokeRequest(MODEL) })
    expect((state.sent[0].input as { inferenceConfig: unknown }).inferenceConfig).toEqual({ maxTokens: 5 })
    expect((state.sent[0].options as { abortSignal: unknown }).abortSignal).toBeInstanceOf(AbortSignal)
  })

  it('스모크 호출이 실패하면 예외를 그대로 전달한다(이름은 호출자가 안전하게 꺼낸다)', async () => {
    state.failures.ConverseCommand = Object.assign(new Error(SECRET), { name: 'ThrottlingException' })
    const ports = createSdkPorts(okRunner('{}'))
    await expect(ports.converseSmoke(buildSmokeRequest(MODEL))).rejects.toMatchObject({ name: 'ThrottlingException' })
  })

  it('조회 호출 실패도 전달한다', async () => {
    state.failures.GetFoundationModelAvailabilityCommand = Object.assign(new Error(SECRET), {
      name: 'AccessDeniedException',
    })
    const ports = createSdkPorts(okRunner('{}'))
    await expect(ports.getFoundationModelAvailability(MODEL)).rejects.toMatchObject({ name: 'AccessDeniedException' })
  })
})

describe('계정 ID 조회 (명령 실행기 모킹)', () => {
  it('aws sts get-caller-identity를 us-east-1과 JSON 출력으로 부르고 Account를 돌려준다', async () => {
    const run = vi.fn(async () => ({ stdout: JSON.stringify({ Account: '123456789012', Arn: SECRET, UserId: SECRET }) }))
    const ports = createSdkPorts(run)
    expect(await ports.getCallerAccountId()).toBe('123456789012')
    expect(run).toHaveBeenCalledWith('aws', ['sts', 'get-caller-identity', '--region', 'us-east-1', '--output', 'json'])
  })

  it('실행기 오류, 깨진 JSON, Account 누락은 원본 내용 없이 고정 이름의 오류가 된다', async () => {
    const failing = createSdkPorts(async () => {
      throw Object.assign(new Error(SECRET), { stderr: SECRET })
    })
    await expect(failing.getCallerAccountId()).rejects.toThrow('STS_CALL_FAILED')

    for (const stdout of ['', 'not json', '{}', '{"Account": 5}', `{"Account": ${SECRET}`]) {
      const ports = createSdkPorts(okRunner(stdout))
      const caught = await ports.getCallerAccountId().then(
        () => null,
        (error: Error) => error,
      )
      expect(caught?.message, stdout).toBe('STS_OUTPUT_INVALID')
      expect(String(caught?.stack)).not.toContain(SECRET)
    }
  })
})
