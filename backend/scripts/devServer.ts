import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReportHandler } from '../src/handlers/report'
import type { BedrockPort } from '../src/handlers/createHandler'

/**
 * 로컬 개발용 API 서버. 배포된 Lambda와 같은 `createReportHandler`를 그대로 쓰고 HTTP로만 감싼다.
 * 프런트엔드 개발 서버가 `/api/report`를 이 서버의 `POST /report`로 넘긴다(vite.config.ts의 proxy).
 *
 * - 기본: 실제 Bedrock(`amazon.nova-lite-v1:0`)을 호출한다. 실행 환경에 `bedrock:InvokeModel` 권한이 있어야 한다.
 * - `DEV_API_MOCK=1`: Bedrock을 부르지 않고, 형식이 맞는 고정 응답을 돌려준다. 검증, 프롬프트 생성, 응답 파싱은 실제 코드가 수행한다.
 *
 * 이 서버는 127.0.0.1에만 바인딩한다. 배포에 쓰지 않는다.
 */

const PORT = Number(process.env.DEV_API_PORT ?? 8787)
const MOCK = process.env.DEV_API_MOCK === '1'

/** 템플릿 파라미터 기본값과 같다. 환경 변수로 덮어쓸 수 있다. */
const MODEL_ENV = {
  MODEL_ID: process.env.MODEL_ID ?? 'amazon.nova-lite-v1:0',
  MAX_OUTPUT_TOKENS: process.env.MAX_OUTPUT_TOKENS ?? '2000',
  TEMPERATURE: process.env.TEMPERATURE ?? '0.4',
  BEDROCK_TIMEOUT_MS: process.env.BEDROCK_TIMEOUT_MS ?? '22000',
  RETRY_AFTER_SECONDS: process.env.RETRY_AFTER_SECONDS ?? '15',
}

const MOCK_RESULT = {
  analysis: {
    summary: '올해 이룬 일과 아쉬움을 함께 적어 주신 점이 인상적입니다. 작은 성과를 꾸준히 쌓았고, 부족했던 부분은 다음 해의 방향을 알려 줍니다.',
    achievements: ['꾸준히 이어 간 노력이 결과로 남았습니다.', '어려운 순간에도 포기하지 않고 끝까지 해냈습니다.'],
    lessons: ['계획은 작게 쪼갤수록 실천하기 쉽습니다.', '쉬는 시간도 성과를 지키는 중요한 일입니다.'],
  },
  goals: [
    { title: '작은 습관 만들기', reason: '매일 조금씩 쌓는 습관이 큰 변화를 만듭니다.', tasks: ['하루 10분 같은 시간에 시작하기', '한 주 끝에 한 줄로 돌아보기'] },
    { title: '아쉬웠던 일 다시 도전', reason: '아쉬움은 가장 분명한 다음 목표의 힌트입니다.', tasks: ['다시 해볼 일을 하나만 고르기', '첫 단계를 이번 달 안에 시작하기'] },
    { title: '나를 돌보는 시간', reason: '지치지 않아야 목표도 오래 이어집니다.', tasks: ['주 1회 쉬는 날 정하기', '잠자리 시간을 일정하게 지키기'] },
  ],
}

const mockBedrock: BedrockPort = {
  async converse() {
    return { text: JSON.stringify(MOCK_RESULT), stopReason: 'end_turn' }
  },
}

const handler = createReportHandler(MODEL_ENV, MOCK ? { createBedrock: () => mockBedrock } : {})

function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (req.method !== 'POST' || url.pathname !== '/report') {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 'NOT_FOUND' } }))
    return
  }
  // 본문 크기 상한은 핸들러가 정한다. 여기서는 메모리 보호용으로 넉넉히만 자른다.
  const body = await readBody(req, 64 * 1024)
  if (body === null) {
    res.writeHead(413, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 'PAYLOAD_TOO_LARGE' } }))
    return
  }
  const result = await handler({
    headers: req.headers as Record<string, string | undefined>,
    body,
    isBase64Encoded: false,
    requestContext: { requestId: `dev-${Date.now()}` },
  })
  res.writeHead(result.statusCode, result.headers).end(result.body)
}

createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { code: 'INTERNAL' } }))
  })
}).listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`dev api: http://127.0.0.1:${PORT}/report (${MOCK ? 'mock 응답' : `Bedrock ${MODEL_ENV.MODEL_ID}`})\n`)
})
