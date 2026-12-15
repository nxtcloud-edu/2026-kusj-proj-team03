// 기존 tarot(FastAPI)의 SQLite 공유 결과(data/shares.db)를 MySQL readings 테이블로 옮긴다.
//  - 기존 공유 링크(/r/{id})가 그대로 열리도록 id를 share_id로 보존한다.
//  - 이미 옮긴 행(같은 share_id)은 건너뛰므로 여러 번 실행해도 안전하다. SQLite 파일은 읽기 전용으로만 연다.
//  - 사용: npm run import-legacy -- ../../tarot/data/shares.db
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { DECK, TIERS, cardKeywords, isTopic } from '../tarot.js';
import { createPool } from './pool.js';

interface LegacyRow {
  id: string;
  created: number;
  tier: number;
  score: number;
  topic: string;
  card_id: number;
  reversed: number;
  reading: string;
}

export async function importLegacyShares(pool: Pool, sqlitePath: string): Promise<{ imported: number; skipped: number; invalid: number }> {
  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  let imported = 0;
  let skipped = 0;
  let invalid = 0;
  try {
    const rows = sqlite.prepare('SELECT id, created, tier, score, topic, card_id, reversed, reading FROM shares ORDER BY created').all() as unknown as LegacyRow[];
    for (const r of rows) {
      const card = DECK[r.card_id];
      if (!card || !isTopic(r.topic) || !TIERS[r.tier] || !/^[A-Za-z0-9_-]{4,16}$/.test(r.id)) {
        invalid += 1;
        continue;
      }
      const [res] = await pool.execute<ResultSetHeader>(
        'INSERT IGNORE INTO readings (share_id, session_id, tier, score, topic, card_id, card_name, card_keywords, `reversed`, base_reading, created_at) VALUES (?,NULL,?,?,?,?,?,?,?,?,?)',
        [r.id, r.tier, r.score, r.topic, r.card_id, card.name, cardKeywords(card, !!r.reversed), r.reversed ? 1 : 0, r.reading, new Date(r.created * 1000)],
      );
      if (res.affectedRows > 0) imported += 1;
      else skipped += 1;
    }
  } finally {
    sqlite.close();
  }
  return { imported, skipped, invalid };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const path = process.argv[2];
  if (!path) {
    process.stderr.write('사용법: npm run import-legacy -- <shares.db 경로>\n');
    process.exit(2);
  }
  const pool = await createPool(loadConfig());
  try {
    logger.info('legacy_import_done', await importLegacyShares(pool, path));
  } catch (err) {
    logger.error('legacy_import_failed', { error: (err as Error).message });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
