// 기존 tarot의 SQLite 공유 결과를 MySQL로 옮기는 스크립트: 링크 ID 보존, 중복 실행 안전, 원본 불변
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Pool } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importLegacyShares } from '../src/database/importLegacyShares.js';
import { buildTestApp, resetDb } from './helpers.js';

let pool: Pool;
let dir: string;
let dbPath: string;

beforeAll(async () => {
  pool = await resetDb();
  dir = mkdtempSync(join(tmpdir(), 'legacy-'));
  dbPath = join(dir, 'shares.db');
  const s = new DatabaseSync(dbPath);
  // 원본 store.py와 같은 구조
  s.exec('CREATE TABLE shares (id TEXT PRIMARY KEY, created INTEGER, tier INTEGER, score INTEGER, topic TEXT, card_id INTEGER, reversed INTEGER, reading TEXT)');
  const ins = s.prepare('INSERT INTO shares VALUES (?,?,?,?,?,?,?,?)');
  ins.run('AbCd-_12', 1_700_000_000, 3, 7, 'love', 0, 1, '바보 역방향 기존 해석');
  ins.run('Zx9Yw8Vu', 1_700_000_100, 5, 10, 'money', 77, 0, '왕 정방향 기존 해석');
  ins.run('bad!id!!', 1_700_000_200, 1, 2, 'daily', 3, 0, '잘못된 ID');
  ins.run('Qq11Ww22', 1_700_000_300, 1, 2, 'weather', 3, 0, '잘못된 주제');
  s.close();
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await pool.end();
});

describe('레거시 공유 결과 이전', () => {
  it('유효한 행만 옮기고, 기존 /r/{id} 링크의 ID를 그대로 쓴다', async () => {
    const before = readFileSync(dbPath);
    expect(await importLegacyShares(pool, dbPath)).toEqual({ imported: 2, skipped: 0, invalid: 2 });
    expect(readFileSync(dbPath).equals(before)).toBe(true); // 원본 파일은 바뀌지 않는다

    const { app } = buildTestApp(pool);
    const res = await request(app).get('/api/share/AbCd-_12').expect(200);
    expect(res.body).toMatchObject({
      share_id: 'AbCd-_12',
      score: 7,
      topic: 'love',
      tier: { index: 3, name: 'DIAMOND' },
      card: { id: 0, name: '바보', reversed: true, keywords: '무모함, 망설임' },
      base_reading: '바보 역방향 기존 해석',
      ai_status: 'idle',
    });
    const king = await request(app).get('/readings/Zx9Yw8Vu').expect(200);
    expect(king.body.card.name).toBe('펜타클 왕');
    expect(new Date(king.body.created_at).toISOString()).toBe('2023-11-14T22:15:00.000Z');
  });

  it('다시 실행하면 중복 없이 건너뛴다', async () => {
    expect(await importLegacyShares(pool, dbPath)).toEqual({ imported: 0, skipped: 2, invalid: 2 });
    const [[{ n }]] = (await pool.query('SELECT COUNT(*) AS n FROM readings')) as unknown as [[{ n: number }]];
    expect(n).toBe(2);
  });
});
