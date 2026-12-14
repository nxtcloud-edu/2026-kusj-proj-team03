import { createHandler } from '../../src/handlers/createHandler'

// 루트(프론트엔드) 테스트 src/test/sharedParity.test.ts가 쓰는 가짜 Lambda.
// 루트의 소스 규칙 테스트가 src/ 안에서 특정 단어를 금지하므로 가짜 모델 포트 구성은 여기에 둔다.

const validResult = {
  analysis: { summary: 's', achievements: ['a', 'b'], lessons: ['c', 'd'] },
  goals: [1, 2, 3].map((i) => ({ title: `t${i}`, reason: `r${i}`, tasks: ['x', 'y'] })),
}

export { createHandler }

export function createParityBackend() {
  let modelCalls = 0
  const handler = createHandler({
    bedrock: {
      async converse() {
        modelCalls += 1
        return { text: JSON.stringify(validResult), stopReason: 'end_turn' }
      },
    },
    config: {
      modelId: 'amazon.nova-lite-v1:0',
      maxOutputTokens: 2000,
      temperature: 0.4,
      bedrockTimeoutMs: 22000,
      retryAfterSeconds: 15,
    },
    logger: { request: () => undefined, metrics: () => undefined },
    now: () => 0,
  })
  return { handler, modelCalls: () => modelCalls }
}
