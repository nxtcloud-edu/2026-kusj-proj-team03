// 마이그레이션이 기존 데이터를 지우지 않고, 여러 번 실행해도 안전한지 확인한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/database/migrate.js';
import { makePool } from './helpers.js';

const DB = 'tarotapp_migrate_test';
const admin = () => makePool(undefined, true);

beforeAll(async () => {
  const a = admin();
  await a.query(`DROP DATABASE IF EXISTS ${DB}`);
  await a.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
  await a.end();
});
afterAll(async () => {
  const a = admin();
  await a.query(`DROP DATABASE IF EXISTS ${DB}`);
  await a.end();
});

describe('마이그레이션', () => {
  it('빈 데이터베이스에 전체 스키마를 만들고, 요구 컬럼이 모두 있다', async () => {
    const pool = makePool(DB, true);
    expect(await migrate(pool)).toEqual(['001_create_readings.sql']);
    const [cols] = await pool.query('SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [DB, 'readings']);
    const names = (cols as { name: string }[]).map((c) => c.name);
    for (const c of ['id', 'base_reading', 'ai_note', 'ai_type', 'ai_status', 'request_id', 'error_message', 'created_at', 'updated_at']) expect(names).toContain(c);
    await pool.end();
  });

  it('데이터가 있는 상태에서 다시 실행해도 아무것도 바꾸지 않고 데이터를 보존한다', async () => {
    const pool = makePool(DB, true);
    await pool.query(
      "INSERT INTO readings (share_id, tier, score, topic, card_id, card_name, card_keywords, base_reading) VALUES ('keep1234', 2, 5, 'love', 3, '여황제', '풍요', '보존되어야 하는 해석')",
    );
    expect(await migrate(pool)).toEqual([]);
    // 이력만 지우고 다시 실행해도(IF NOT EXISTS) 데이터는 그대로다
    await pool.query('DELETE FROM schema_migrations');
    expect(await migrate(pool)).toEqual(['001_create_readings.sql']);
    const [rows] = await pool.query("SELECT base_reading, ai_status FROM readings WHERE share_id = 'keep1234'");
    expect(rows).toEqual([{ base_reading: '보존되어야 하는 해석', ai_status: 'idle' }]);
    await pool.end();
  });
});
