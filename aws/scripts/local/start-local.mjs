// 로컬 테스트 모드를 한 번에 띄운다(AWS·API Key·Docker 불필요). Ctrl+C로 모두 종료.
//   MySQL 8.4(mysql-memory-server, 포트 3307, 데이터는 종료 시 사라짐) → 마이그레이션
//   → Gemini/Nova Lambda 에뮬레이터(Mock AI) → Express(3000) → Vite 프론트(5173)
// 사전: backend, lambda/gemini, frontend에서 npm install, 루트 .venv에 pymysql 설치, backend에서 npm run build
// 실제 Gemini로 시험하려면: $env:GEMINI_API_KEY = '...'; $env:REAL_GEMINI = 'true' 후 실행
// 사용: node scripts/local/start-local.mjs
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'backend', 'package.json'));
const { createDB } = await import(pathToFileURL(require.resolve('mysql-memory-server')).href);
const PY = process.env.PYTHON || [join(root, '.venv', 'Scripts', 'python.exe'), join(root, '.venv', 'bin', 'python')].find(existsSync) || 'python3';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const procs = [];

if (!existsSync(join(root, 'backend', 'dist', 'server.js'))) {
  console.error('backend/dist가 없습니다. 먼저 cd backend && npm run build 를 실행하세요.');
  process.exit(1);
}

function start(name, cmd, args, env, cwd = root) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: cmd === NPM && process.platform === 'win32' });
  const tag = `[${name}]`.padEnd(10);
  const out = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => console.log(tag, l));
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', (c) => console.log(tag, `종료(code ${c})`));
  procs.push(p);
  return p;
}
const run = (cmd, args, env, cwd) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`${args.join(' ')} 종료 코드 ${c}`))));
  });

let db;
const stop = async () => {
  for (const p of procs) p.kill();
  if (db) await db.stop().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const port = Number(process.env.LOCAL_MYSQL_PORT || 3307);
console.log(`MySQL 8.4 시작 중(포트 ${port}, 첫 실행은 바이너리 다운로드)…`);
db = await createDB({ version: '8.4.x', dbName: 'tarotapp', port, logLevel: 'ERROR' });
const dbEnv = { DB_HOST: '127.0.0.1', DB_PORT: String(db.port), DB_USER: db.username, DB_PASSWORD: '', DB_NAME: db.dbName };
await run(process.execPath, ['dist/database/migrate.js'], dbEnv, join(root, 'backend'));

const realGemini = process.env.REAL_GEMINI === 'true' && !!process.env.GEMINI_API_KEY;
start('gemini', process.execPath, ['scripts/local/gemini-lambda-server.mjs'], { ...dbEnv, MOCK_AI: realGemini ? 'false' : 'true' });
start('nova', PY, ['scripts/local/bedrock-lambda-server.py'], { ...dbEnv, MOCK_AI: 'true', PYTHONUTF8: '1' });
start('backend', process.execPath, ['dist/server.js'], {
  ...dbEnv,
  PORT: '3000',
  CORS_ORIGINS: 'http://localhost:5173',
  LAMBDA_INVOKE_MODE: 'url',
  LAMBDA_URL_AUTH: 'none',
  GEMINI_FUNCTION_URL: 'http://127.0.0.1:9001',
  NOVA_FUNCTION_URL: 'http://127.0.0.1:9002',
}, join(root, 'backend'));
start('frontend', NPM, ['run', 'dev', '--', '--port', '5173', '--strictPort'], { VITE_SERVER_URL: 'http://localhost:3000', VITE_POLL_INTERVAL_MS: process.env.VITE_POLL_INTERVAL_MS || '10000' }, join(root, 'frontend'));

console.log(`
  프론트   http://localhost:5173
  API      http://localhost:3000/health
  MySQL    127.0.0.1:${db.port} user=${db.username} db=${db.dbName} (종료하면 데이터 삭제)
  AI       Gemini=${realGemini ? '실제 API' : 'Mock'}, Nova=Mock
  종료     Ctrl+C
`);
setInterval(() => {}, 1 << 30);
