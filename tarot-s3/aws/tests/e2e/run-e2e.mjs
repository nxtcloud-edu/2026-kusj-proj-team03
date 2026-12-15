// 전체 흐름 E2E 테스트 (AWS·API Key·Docker 불필요)
//   실제 MySQL 8.4(mysql-memory-server) + 빌드된 Express 백엔드 + 실제 Lambda 코드(Node Gemini, Python Nova, Mock AI)
//   백엔드는 Function URL 모드(LAMBDA_INVOKE_MODE=url, LAMBDA_URL_AUTH=none)로 로컬 Lambda 에뮬레이터를 호출한다.
// 사전: backend·lambda/gemini에서 npm install, backend에서 npm run build, 루트 .venv에 pymysql 설치
// 사용: node tests/e2e/run-e2e.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'backend', 'package.json'));
const { createDB } = await import(pathToFileURL(require.resolve('mysql-memory-server')).href);
const mysql = (await import(pathToFileURL(require.resolve('mysql2/promise')).href)).default;
const PY = process.env.PYTHON || [join(root, '.venv', 'Scripts', 'python.exe'), join(root, '.venv', 'bin', 'python')].find(existsSync) || 'python3';

const API_PORT = 3999, G_PORT = 9101, N_PORT = 9102;
const API = `http://127.0.0.1:${API_PORT}`;
const procs = [];
let db;
let passed = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (name, fn) => {
  const t = Date.now();
  await fn();
  passed += 1;
  console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
};

function start(name, cmd, args, env) {
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.output = '';
  p.stdout.on('data', (d) => (p.output += d));
  p.stderr.on('data', (d) => (p.output += d));
  p.name = name;
  procs.push(p);
  return p;
}

async function waitFor(fn, label, timeoutMs = 20000, every = 300) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(every);
  }
  throw new Error(`시간 초과: ${label} (마지막 값: ${JSON.stringify(last)})`);
}

const http = async (method, path, body, sid) => {
  const res = await fetch(API + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(sid && { 'x-reading-session': sid }) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const waitStatus = (shareId, want) =>
  waitFor(async () => {
    const s = (await http('GET', `/api/readings/${shareId}/status`)).body;
    return s.ai_status === want ? s : null;
  }, `${shareId} → ${want}`);
const runNode = (args, env) =>
  new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd: join(root, 'backend'), env: { ...process.env, ...env }, stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`${args.join(' ')} 종료 코드 ${c}`))));
  });

let conn, sdkReceiver;
/** 서버 DB의 세션 정답표를 보고 correct개를 맞히며 배치고사를 끝낸 뒤 topic 카드를 고른다. */
async function playReading(correct, topic) {
  const s = await http('POST', '/api/quiz/start');
  assert.equal(s.status, 200);
  const sid = s.body.sid;
  const [[row]] = await conn.query('SELECT state FROM quiz_sessions WHERE sid = ?', [sid]);
  const state = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
  let last;
  for (let i = 0; i < 10; i += 1) {
    const a = state.questions[i].answer;
    last = await http('POST', '/api/quiz/answer', { sid, choice: i < correct ? a : (a + 1) % 4 });
    assert.equal(last.status, 200);
    if (!last.body.done) assert.equal((await http('POST', '/api/quiz/next', { sid })).status, 200);
  }
  const d = await http('POST', '/api/reading/draw', { sid, topic });
  assert.equal(d.status, 200);
  const p = await http('POST', '/api/reading/pick', { sid, pick: 2 });
  assert.equal(p.status, 201);
  return { sid, rank: last.body.result, reading: p.body };
}

try {
  console.log('E2E: MySQL 시작 중…');
  if (process.env.TAROT_E2E_MYSQL_PORT) {
    const port = Number(process.env.TAROT_E2E_MYSQL_PORT);
    assert.ok(Number.isInteger(port) && port >= 1024 && port < 65536);
    assert.ok(process.env.TAROT_E2E_MYSQL_PASSWORD);
    db = {port, username:'tester', password:process.env.TAROT_E2E_MYSQL_PASSWORD, dbName:'tarotapp_e2e_test', stop:async()=>{}};
  }
  // Windows에서 임시 데이터 폴더 초기화가 가끔 실패하므로 3번까지 다시 시도한다.
  for (let i = 1; !db; i++) {
    try {
      db = await createDB({ version: '8.4.x', dbName: 'tarotapp', logLevel: 'ERROR' });
    } catch (e) {
      if (i >= 3) throw e;
      console.log(`MySQL 시작 재시도 ${i}…`);
      await sleep(1000);
    }
  }
  const dbEnv = { DB_HOST: '127.0.0.1', DB_PORT: String(db.port), DB_USER: db.username, DB_SECRET_ARN: '', DB_SSL: '', DB_PASSWORD: db.password ?? '', DB_NAME: db.dbName };
  await runNode(['dist/database/migrate.js'], { ...dbEnv, LOG_SILENT: 'true' });
  conn = await mysql.createConnection({ host: '127.0.0.1', port: db.port, user: db.username, password: db.password ?? '', database: db.dbName });

  // money 주제는 Nova Mock이 실패하도록 설정해 실패 경로를 검증한다.
  const lambdaEnv = { ...dbEnv, MOCK_AI: 'true', MOCK_DELAY_MS: '400' };
  start('gemini', process.execPath, ['scripts/local/gemini-lambda-server.mjs'], { ...lambdaEnv, GEMINI_LAMBDA_PORT: String(G_PORT) });
  const nova = start('nova', PY, ['scripts/local/bedrock-lambda-server.py'], { ...lambdaEnv, NOVA_LAMBDA_PORT: String(N_PORT), PYTHONIOENCODING: 'utf-8', MOCK_FAIL_TOPIC: 'money' });
  start('backend', process.execPath, ['backend/dist/server.js'], {
    ...dbEnv,
    BIND_HOST: '127.0.0.1', NODE_ENV: 'test', ORIGIN_TLS_SECRET_ARN: '', ORIGIN_VERIFY_SECRET: '',
    PORT: String(API_PORT),
    LAMBDA_INVOKE_MODE: 'url',
    LAMBDA_URL_AUTH: 'none',
    GEMINI_FUNCTION_URL: `http://127.0.0.1:${G_PORT}/`,
    NOVA_FUNCTION_URL: `http://127.0.0.1:${N_PORT}/`,
    CORS_ORIGINS: 'http://localhost:5173',
    AI_RATE_LIMIT_PER_MINUTE: '100',
  });
  await waitFor(async () => (await http('GET', '/health')).status === 200, 'backend /health');
  await waitFor(() => nova.output.includes('nova_lambda_local_listening') && procs[0].output.includes('gemini_lambda_local_listening'), 'lambda emulators');
  console.log('E2E: 모든 서비스 준비 완료\n');

  for (const [spread, model] of [['one','gemini'], ['three','nova']]) {
    await step('클래식 '+spread+' · '+model+' · 세션 검사와 원문 보존', async () => {
      const cards = (await http('GET','/api/draw?spread='+spread)).body;
      const question = '오늘 연습할 것은 무엇일까?';
      const res = await http('POST','/api/classic',{question,cards});
      assert.equal(res.status,201);
      const {sid, reading} = res.body;
      const path = '/api/readings/'+reading.share_id;
      assert.equal((await http('GET',path+'/status')).status,403);
      const req = await http('POST','/api/'+model+'-readings',{shareId:reading.share_id,sid});
      assert.equal(req.status,202);
      const s = await waitFor(async()=>{
        const curr = await http('GET',path+'/status',undefined,sid);
        return curr.body.ai_status==='completed' && curr.body;
      },'classic '+model);
      assert.equal(s.request_id,req.body.request_id);
      assert.equal(s.ai_result.model,'mock-'+model);
      assert.ok(s.ai_result.reading.includes(cards[0].name));
      assert.equal((await http('GET','/api/share/'+reading.share_id)).status,403);
      const saved = await http('GET',path,undefined,sid);
      assert.equal(saved.body.base_reading,reading.base_reading);
      assert.ok(!JSON.stringify(saved.body).includes(question));
    });
  }

  let love;
  await step('GET /health → DB ok', async () => {
    assert.equal((await http('GET', '/health')).body.db, 'ok');
  });

  await step('배치고사 7개 정답 → DIAMOND, 카드 선택 → 201 결과 저장', async () => {
    love = await playReading(7, 'love');
    assert.equal(love.rank.name, 'DIAMOND');
    assert.equal(love.reading.ai_status, 'idle');
    assert.ok(love.reading.base_reading.includes(love.reading.card.name));
  });

  await step('Gemini: 202 → Node Lambda가 DB에 결과 저장 → completed', async () => {
    const r = await http('POST', '/api/gemini-readings', { shareId: love.reading.share_id, sid: love.sid });
    assert.equal(r.status, 202);
    const s = await waitStatus(love.reading.share_id, 'completed');
    assert.equal(s.ai_type, 'gemini');
    assert.equal(s.ai_result.model, 'mock-gemini');
    assert.equal(s.request_id, r.body.request_id);
    assert.ok(s.ai_result.reading.includes(love.reading.card.name));
  });

  await step('Nova: 202 → Python Lambda가 결과 저장 → completed, 결과 교체', async () => {
    const r = await http('POST', '/api/nova-readings', { shareId: love.reading.share_id, sid: love.sid });
    assert.equal(r.status, 202);
    const s = await waitStatus(love.reading.share_id, 'completed');
    assert.equal(s.ai_type, 'nova');
    assert.equal(s.ai_result.model, 'mock-nova');
    for (const k of ['version', 'reading', 'advice', 'keywords', 'model']) assert.ok(k in s.ai_result, k);
  });

  await step('DB에는 공통 규격 JSON이 저장되고 기본 해석은 그대로다', async () => {
    const [[row]] = await conn.query('SELECT ai_note, ai_type, ai_status, error_message, base_reading FROM readings WHERE share_id = ?', [love.reading.share_id]);
    assert.equal(JSON.parse(row.ai_note).version, 1);
    assert.deepEqual([row.ai_type, row.ai_status, row.error_message], ['nova', 'completed', null]);
    assert.equal(row.base_reading, love.reading.base_reading);
  });

  await step('공유 링크 조회(/api/readings, /api/share)에 AI 결과가 포함된다', async () => {
    const a = await http('GET', `/api/readings/${love.reading.share_id}`);
    const b = await http('GET', `/api/share/${love.reading.share_id}`);
    assert.equal(a.status, 200);
    assert.equal(a.body.ai_result.model, 'mock-nova');
    assert.deepEqual(a.body, b.body);
  });

  await step('진행 중 중복 요청 → 409, 다른 세션의 요청 → 403', async () => {
    assert.equal((await http('POST', '/api/gemini-readings', { shareId: love.reading.share_id, sid: love.sid })).status, 202);
    assert.equal((await http('POST', '/api/nova-readings', { shareId: love.reading.share_id, sid: love.sid })).status, 409);
    await waitStatus(love.reading.share_id, 'completed');
    const other = await playReading(0, 'daily');
    assert.equal(other.rank.name, 'BRONZE');
    assert.equal((await http('POST', '/api/gemini-readings', { shareId: love.reading.share_id, sid: other.sid })).status, 403);
  });

  // Exercise the AWS SDK's actual wire format against a loopback endpoint.
  // No AWS credentials or cloud function calls. Deliver twice like a redelivered event.
  const received = [];
  const tasks = [];
  sdkReceiver = createServer(async (req, res) => {
    const route = /^\/2015-03-31\/functions\/test-(gemini|nova)\/invocations$/.exec(req.url);
    if (!route || req.method !== 'POST' || req.headers['x-amz-invocation-type'] !== 'Event' ||
        !req.headers.authorization?.includes('Credential=LOCALTEST/')) return res.writeHead(400).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const model = route[1];
    received.push({model, payload:JSON.parse(body)});
    res.writeHead(202).end();
    const target = 'http://127.0.0.1:'+(model==='gemini'?G_PORT:N_PORT)+'/';
    const deliver = async () => (await fetch(target,{method:'POST',body})).json();
    tasks.push(Promise.all([deliver(),deliver()]).catch(()=>[]));
  });
  sdkReceiver.listen(0,'127.0.0.1');
  await once(sdkReceiver,'listening');
  const sdkBase = 'http://127.0.0.1:3998';
  start('backend-sdk',process.execPath,['backend/dist/server.js'],{
    ...dbEnv, BIND_HOST:'127.0.0.1',PORT:'3998',NODE_ENV:'test',ORIGIN_TLS_SECRET_ARN:'',ORIGIN_VERIFY_SECRET:'',
    LAMBDA_INVOKE_MODE:'sdk',GEMINI_FUNCTION_NAME:'test-gemini',NOVA_FUNCTION_NAME:'test-nova',
    AWS_ACCESS_KEY_ID:'LOCALTEST',AWS_SECRET_ACCESS_KEY:'test-only',AWS_SESSION_TOKEN:'',AWS_PROFILE:'',
    AWS_REGION:'us-east-1',AWS_EC2_METADATA_DISABLED:'true',AWS_MAX_ATTEMPTS:'1',
    AWS_IGNORE_CONFIGURED_ENDPOINT_URLS:'false',AWS_ENDPOINT_URL_LAMBDA:'http://127.0.0.1:'+sdkReceiver.address().port
  });
  await waitFor(async () => (await fetch(sdkBase+'/health')).ok,'backend-sdk');
  for (const model of ['gemini','nova']) {
    await step('SDK Event · '+model+' · 202, 식별자만 전달, 중복 실행 방지',async () => {
      const r = await fetch(sdkBase+'/api/'+model+'-readings',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({shareId:love.reading.share_id,sid:love.sid})});
      assert.equal(r.status,202);
      const accepted=await r.json();
      const {model:target,payload}=received.at(-1);
      assert.equal(target,model);
      assert.deepEqual(Object.keys(payload).sort(),['readingId','requestId']);
      assert.equal(payload.requestId,accepted.request_id);
      const delivered=await tasks.at(-1);
      assert.deepEqual(delivered.map(d=>d.status).sort(),['completed','skipped']);
      const s=await waitStatus(love.reading.share_id,'completed');
      assert.equal(s.ai_result.model,'mock-'+model);
      assert.equal(s.request_id,payload.requestId);
    });
  }

  let money;
  await step('AI 실패(Nova Mock, money 주제) → failed + 사유, 기본 해석 유지', async () => {
    money = await playReading(10, 'money');
    assert.equal(money.rank.name, 'CHALLENGER');
    assert.equal((await http('POST', '/api/nova-readings', { shareId: money.reading.share_id, sid: money.sid })).status, 202);
    const s = await waitStatus(money.reading.share_id, 'failed');
    assert.match(s.error_message, /Mock AI 실패/);
    assert.equal((await http('GET', `/api/readings/${money.reading.share_id}`)).body.base_reading, money.reading.base_reading);
  });

  await step('실패 뒤 Gemini로 재요청 → completed', async () => {
    assert.equal((await http('POST', '/api/gemini-readings', { shareId: money.reading.share_id, sid: money.sid })).status, 202);
    const s = await waitStatus(money.reading.share_id, 'completed');
    assert.equal(s.ai_type, 'gemini');
  });

  await step('Lambda가 내려가 있으면 → failed("연결하지 못했습니다"), 기본 해석 유지', async () => {
    nova.kill();
    await sleep(300);
    assert.equal((await http('POST', '/api/nova-readings', { shareId: love.reading.share_id, sid: love.sid })).status, 202);
    const s = await waitStatus(love.reading.share_id, 'failed');
    assert.match(s.error_message, /연결하지 못했습니다/);
    assert.equal((await http('GET', `/api/readings/${love.reading.share_id}`)).body.base_reading, love.reading.base_reading);
  });

  console.log(`\nE2E 통과: ${passed}개`);
} catch (err) {
  console.error('\nE2E 실패:', err?.message ?? String(err));
  for (const p of procs) console.error(`--- ${p.name} 로그 ---\n${p.output.slice(-3000)}`);
  process.exitCode = 1;
} finally {
  sdkReceiver?.close();
  for (const p of procs) p.kill();
  if (conn) await conn.end().catch(() => {});
  if (db) await db.stop();
}
