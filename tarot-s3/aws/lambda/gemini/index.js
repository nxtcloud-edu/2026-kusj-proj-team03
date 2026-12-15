// Gemini 해석 Lambda (Node.js 22, ESM)
// 호출: EC2 백엔드가 비동기 Invoke(InvocationType=Event) 또는 IAM 인증 Function URL로 {readingId, requestId}를 보낸다.
import mysql from 'mysql2/promise';
import { GoogleGenAI } from '@google/genai';
import { buildPrompt, mockReading, normalizeReading, parseAiJson } from './lib/analysis.js';
import { getDbConfig, getGeminiApiKey } from './lib/config.js';
import { BadRequest, isUrlEvent, parseEvent, processReading } from './lib/worker.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 20000);
const MOCK = process.env.MOCK_AI === 'true';

let pool;
let genai;

async function getPool() {
  // 웜 스타트에서 재사용. Lambda 한 개는 요청을 하나씩 처리하므로 연결은 1~2개면 충분하다.
  if (!pool) {
    pool = mysql.createPool({ ...(await getDbConfig()), connectionLimit: 2, enableKeepAlive: true, charset: 'utf8mb4', timezone: 'Z' });
    pool.pool.on('connection', conn => conn.query("SET time_zone = '+00:00'"));
  }
  return pool;
}

const log = (obj) => console.log(JSON.stringify({ level: 'info', fn: 'gemini', ...obj }));

export async function callGemini(reading) {
  if (MOCK) {
    await new Promise((r) => setTimeout(r, Number(process.env.MOCK_DELAY_MS || 1500)));
    return mockReading(reading, 'mock-gemini');
  }
  genai ??= new GoogleGenAI({ apiKey: await getGeminiApiKey(), httpOptions: { timeout: Math.min(20000, AI_TIMEOUT_MS), retryOptions: { attempts: 1 } } });
  const res = await genai.models.generateContent({
    model: MODEL,
    contents: buildPrompt(reading),
    config: { responseMimeType: 'application/json', temperature: 0.9, maxOutputTokens: 2048 },
  });
  return normalizeReading(parseAiJson(res.text ?? ''), MODEL);
}

export const handler = async (event) => {
  const url = isUrlEvent(event);
  const reply = (statusCode, body) => (url ? { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : body);
  let input;
  try {
    input = parseEvent(event);
  } catch (err) {
    if (err instanceof BadRequest) {
      log({ level: 'warn', msg: 'bad_request', error: err.message });
      return reply(400, { status: 'rejected', error: err.message });
    }
    throw err;
  }
  const result = await processReading({ db: await getPool(), ...input, aiType: 'gemini', analyze: callGemini, log });
  return reply(200, result);
};
