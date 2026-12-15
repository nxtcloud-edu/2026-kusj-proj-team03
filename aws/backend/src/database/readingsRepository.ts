// readings 테이블 접근. 모든 쿼리는 매개변수화된 SQL(?)만 사용한다.
import { randomBytes } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

export type AiType = 'gemini' | 'nova';
export type AiStatus = 'idle' | 'pending' | 'processing' | 'completed' | 'failed';
type Db = Pool | PoolConnection;

export interface ReadingRow {
  id: number;
  share_id: string;
  session_id: string | null;
  tier: number;
  score: number;
  topic: string;
  card_id: number;
  card_name: string;
  card_keywords: string;
  reversed: number;
  base_reading: string;
  ai_note: string | null;
  ai_type: AiType | null;
  ai_status: AiStatus;
  request_id: string | null;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface NewReading {
  sessionId: string | null;
  tier: number;
  score: number;
  topic: string;
  cardId: number;
  cardName: string;
  cardKeywords: string;
  reversed: boolean;
  baseReading: string;
}

const COLUMNS =
  'id, share_id, session_id, tier, score, topic, card_id, card_name, card_keywords, `reversed`, base_reading, ai_note, ai_type, ai_status, request_id, error_message, created_at, updated_at';

export const newShareId = () => randomBytes(6).toString('base64url'); // 8자

export class ReadingsRepository {
  constructor(private readonly db: Pool) {}

  async ping(): Promise<void> {
    await this.db.query('SELECT 1');
  }

  async getByShareId(shareId: string, db: Db = this.db): Promise<ReadingRow | null> {
    const [rows] = await db.execute<(ReadingRow & RowDataPacket)[]>(`SELECT ${COLUMNS} FROM readings WHERE share_id = ?`, [shareId]);
    return rows[0] ?? null;
  }

  async getById(id: number, db: Db = this.db): Promise<ReadingRow | null> {
    const [rows] = await db.execute<(ReadingRow & RowDataPacket)[]>(`SELECT ${COLUMNS} FROM readings WHERE id = ?`, [id]);
    return rows[0] ?? null;
  }

  /** share_id가 겹치면(드물다) 새 ID로 몇 번 다시 시도한다. */
  async create(r: NewReading, db: Db = this.db): Promise<ReadingRow> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const shareId = newShareId();
      try {
        const [res] = await db.execute<ResultSetHeader>(
          'INSERT INTO readings (share_id, session_id, tier, score, topic, card_id, card_name, card_keywords, `reversed`, base_reading) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [shareId, r.sessionId, r.tier, r.score, r.topic, r.cardId, r.cardName, r.cardKeywords, r.reversed ? 1 : 0, r.baseReading],
        );
        return (await this.getById(res.insertId, db))!;
      } catch (e) {
        if ((e as { code?: string }).code !== 'ER_DUP_ENTRY') throw e;
      }
    }
    throw new Error('share_id를 만들지 못했습니다.');
  }

  /**
   * 새 AI 요청을 등록한다. 이미 진행 중이면 거부한다(중복 요청 방지).
   * 진행 중 상태가 staleSeconds 넘게 멈춰 있으면 새 요청으로 교체한다.
   * 교체되면 request_id가 바뀌므로 예전 Lambda는 결과를 저장하지 못한다.
   */
  async markPending(id: number, aiType: AiType, requestId: string, staleSeconds: number): Promise<'ok' | 'not_found' | 'busy'> {
    const [res] = await this.db.execute<ResultSetHeader>(
      `UPDATE readings SET ai_status = 'pending', ai_type = ?, request_id = ?, error_message = NULL
        WHERE id = ? AND (ai_status NOT IN ('pending','processing') OR updated_at < NOW(3) - INTERVAL ? SECOND)`,
      [aiType, requestId, id, staleSeconds],
    );
    if (res.affectedRows > 0) return 'ok';
    return (await this.getById(id)) ? 'busy' : 'not_found';
  }

  /** request_id가 일치할 때만 실패로 바꾼다(Lambda 호출 자체가 실패했거나 시간 초과). */
  async markFailed(id: number, requestId: string, message: string): Promise<boolean> {
    const [res] = await this.db.execute<ResultSetHeader>(
      `UPDATE readings SET ai_status = 'failed', error_message = ?
        WHERE id = ? AND request_id = ? AND ai_status IN ('pending','processing')`,
      [message.slice(0, 1000), id, requestId],
    );
    return res.affectedRows > 0;
  }

  /** 오래 멈춘 분석을 실패로 정리한다. 상태 조회 때 호출해 폴링이 끝나게 한다. */
  async expireStale(id: number, staleSeconds: number): Promise<boolean> {
    const [res] = await this.db.execute<ResultSetHeader>(
      `UPDATE readings SET ai_status = 'failed', error_message = 'AI 해석 시간이 초과되었습니다. 다시 요청해 주세요.'
        WHERE id = ? AND ai_status IN ('pending','processing') AND updated_at < NOW(3) - INTERVAL ? SECOND`,
      [id, staleSeconds],
    );
    return res.affectedRows > 0;
  }
}
