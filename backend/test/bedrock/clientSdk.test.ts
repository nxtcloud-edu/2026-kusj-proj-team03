import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  configs: [] as unknown[],
  sends: [] as unknown[],
}))

vi.mock('@aws-sdk/client-bedrock-runtime', () => {
  class BedrockRuntimeClient {
    constructor(config: unknown) {
      state.configs.push(config)
    }
    async send(command: unknown) {
      state.sends.push(command)
      return {
        output: { message: { role: 'assistant', content: [{ text: 'mocked' }] } },
        stopReason: 'end_turn',
      }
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

import { BEDROCK_REGION, createBedrockPort } from '../../src/bedrock/client'

describe('default SDK client construction (SDK mocked, no AWS calls)', () => {
  beforeEach(() => {
    state.configs.length = 0
    state.sends.length = 0
  })

  it('uses us-east-1, a single attempt and the configured request timeout', async () => {
    const port = createBedrockPort({ timeoutMs: 22000 })
    expect(state.configs).toHaveLength(1)
    expect(state.configs[0]).toMatchObject({
      region: 'us-east-1',
      maxAttempts: 1,
      requestHandler: { requestTimeout: 22000 },
    })
    expect(BEDROCK_REGION).toBe('us-east-1')

    const result = await port.converse({
      modelId: 'amazon.nova-lite-v1:0',
      system: 's',
      userText: 'u',
      maxTokens: 300,
      temperature: 0.5,
      timeoutMs: 22000,
    })
    expect(result).toEqual({ text: 'mocked', stopReason: 'end_turn' })
    expect(state.sends).toHaveLength(1)
  })

  it('does not send anything for a region-prefixed model id', async () => {
    const port = createBedrockPort({ timeoutMs: 1000 })
    await expect(
      port.converse({
        modelId: 'us.amazon.nova-lite-v1:0',
        system: 's',
        userText: 'u',
        maxTokens: 300,
        temperature: 0.5,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow()
    expect(state.sends).toHaveLength(0)
  })
})
