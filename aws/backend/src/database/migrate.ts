// database/migrations/*.sql 을 이름 순서대로 한 번씩 적용한다. 기존 데이터는 지우지 않는다.
// 사용: npm run migrate (빌드 후) / npm run migrate:dev
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Pool } from 'mysql2/promise';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { createPool } from './pool.js';

const here = dirname(fileURLToPath(import.meta.url));

export function findMigrationsDir(): string {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    join(here, '..', '..', '..', 'database', 'migrations'), // 저장소: backend/src|dist/database → ai-note/database
    join(here, '..', '..', 'migrations'), // 배포 번들: backend/dist/database → backend/migrations
  ].filter(Boolean) as string[];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error(`migrations 폴더를 찾지 못했습니다: ${candidates.join(', ')}`);
  return resolve(found);
}

/** @param pool multipleStatements: true 로 만든 마이그레이션 전용 풀 */
export async function migrate(pool: Pool, dir = findMigrationsDir()): Promise<string[]> {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(255) NOT NULL PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  );
  const [rows] = await pool.query('SELECT name FROM schema_migrations');
  const done = new Set((rows as { name: string }[]).map((r) => r.name));
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    // 파일에 여러 문장이 있으므로 pool은 multipleStatements: true 로 만들어야 한다.
    // 이 풀은 마이그레이션 전용이며 사용자 입력은 들어가지 않는다(API 서버 풀은 multipleStatements를 끈다).
    const conn = await pool.getConnection();
    try {
      await conn.query(sql);
      await conn.execute('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
      applied.push(file);
      logger.info('migration_applied', { file });
    } finally {
      conn.release();
    }
  }
  return applied;
}

// CLI로 직접 실행했을 때
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cfg = loadConfig();
  const pool = await createPool(cfg, { multipleStatements: true, connectionLimit: 1 });
  try {
    const applied = await migrate(pool);
    logger.info('migrate_done', { applied });
  } catch (err) {
    logger.error('migrate_failed', { error: (err as Error).message });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
