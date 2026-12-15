import mysql, { type Pool } from 'mysql2/promise';
import { inject } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { migrate } from '../src/database/migrate.js';
import { ReadingsRepository } from '../src/database/readingsRepository.js';
import { SessionsRepository } from '../src/database/sessionsRepository.js';
import type { AnalysisJob, LambdaInvoker } from '../src/services/lambdaInvoker.js';

export function dbOptions(database?: string) {
  const d = inject('db');
  if (!d.database.endsWith('_test') || !['127.0.0.1','localhost','mysql','::1'].includes(d.host)) {
    throw new Error('테스트는 로컬 전용 *_test 데이터베이스에서만 실행하세요.');
  }
  return { host: d.host, port: d.port, user: d.user, password: d.password, database: database ?? d.database };
}

export function makePool(database?: string, multipleStatements = false): Pool {
  const pool = mysql.createPool({ ...dbOptions(database), connectionLimit: 6, timezone: 'Z', charset: 'utf8mb4', multipleStatements });
  pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));
  return pool;
}

/** 테스트용 DB를 비우고 마이그레이션을 새로 적용한다. */
export async function resetDb(): Promise<Pool> {
  const mig = makePool(undefined, true);
  for (const t of ['readings', 'quiz_sessions', 'schema_migrations']) await mig.query(`DROP TABLE IF EXISTS ${t}`);
  await migrate(mig);
  await mig.end();
  return makePool();
}

/** Lambda 대신 호출 내역만 기록한다. fail=true면 접수 실패를 흉내 낸다. */
export class FakeInvoker implements LambdaInvoker {
  jobs: AnalysisJob[] = [];
  fail = false;
  lateFailures: ((m: string) => void)[] = [];
  async dispatch(job: AnalysisJob, onLateFailure?: (m: string) => void) {
    if (this.fail) throw new Error('lambda down');
    this.jobs.push(job);
    if (onLateFailure) this.lateFailures.push(onLateFailure);
  }
}

export function testConfig(over: Partial<AppConfig['ai']> = {}): AppConfig {
  const c = loadConfig();
  c.corsOrigins = ['https://app.example.com'];
  c.ai = { ...c.ai, staleSeconds: 120, rateLimitPerMinute: 1000, ...over };
  return c;
}

export function buildTestApp(pool: Pool, invoker = new FakeInvoker(), config = testConfig()) {
  const readings = new ReadingsRepository(pool);
  const sessions = new SessionsRepository(pool);
  return { app: createApp({ config, readings, sessions, invoker }), readings, sessions, invoker };
}

/** 서버가 DB에 가진 세션의 정답표를 읽는다(테스트에서 정답을 맞히기 위해). */
export async function sessionState(pool: Pool, sid: string) {
  const [rows] = await pool.query('SELECT state FROM quiz_sessions WHERE sid = ?', [sid]);
  const v = (rows as { state: unknown }[])[0]!.state;
  return (typeof v === 'string' ? JSON.parse(v) : v) as { questions: { answer: number }[]; i: number; score: number; tier: number | null; draw: { id: number; rev: boolean }[] | null };
}
