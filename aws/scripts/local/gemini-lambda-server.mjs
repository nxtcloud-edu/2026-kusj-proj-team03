// 로컬 Gemini Lambda 에뮬레이터: lambda/gemini/index.js의 handler를 Function URL 형식으로 실행한다.
// 사용: node scripts/local/gemini-lambda-server.mjs  (기본 포트 9001)
// 필요한 환경변수: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, MOCK_AI(true면 키 없이 동작) 또는 GEMINI_API_KEY
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { handler } = await import(pathToFileURL(join(root, 'lambda', 'gemini', 'index.js')).href);
const port = Number(process.env.GEMINI_LAMBDA_PORT || 9001);

createServer(async (req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(405).end();
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const event = { version: '2.0', requestContext: { http: { method: 'POST', path: req.url } }, headers: req.headers, body: Buffer.concat(chunks).toString('utf8'), isBase64Encoded: false };
  try {
    const out = await handler(event);
    res.writeHead(out.statusCode ?? 200, out.headers ?? { 'content-type': 'application/json' }).end(out.body ?? '');
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', fn: 'gemini-local', error: err.message }));
    res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'lambda error' }));
  }
}).listen(port, process.env.GEMINI_LAMBDA_HOST || '127.0.0.1', () => console.log(JSON.stringify({ msg: 'gemini_lambda_local_listening', port, mock: process.env.MOCK_AI === 'true' })));
