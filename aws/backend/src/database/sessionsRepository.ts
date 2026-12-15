// 퀴즈 세션 저장소(MySQL). 요청마다 행을 잠그고(FOR UPDATE) 상태를 바꾸므로
// 같은 세션에 동시에 들어온 요청(더블 클릭 등)이 서로의 변경을 덮어쓰지 않는다.
import { randomBytes } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';

export interface QuizState {
  classic?: {question: string; cards: unknown[]};
  questions: { q: string; choices: string[]; answer: number; explain: string }[];
  i: number;
  score: number;
  awaiting: boolean;
  done: boolean;
  servedAt: number; // 문제를 내보낸 시각(epoch ms)
  tier: number | null;
  topic: string | null;
  draw: { id: number; rev: boolean }[] | null;
  picked: boolean;
}

export class SessionExpired extends Error {}

export class SessionsRepository {
  constructor(private readonly db: Pool) {}

  async isLive(sid: string): Promise<boolean> {
    const [rows] = await this.db.execute<RowDataPacket[]>('SELECT sid FROM quiz_sessions WHERE sid = ? AND expires_at > NOW(3)', [sid]);
    return rows[0]?.sid === sid;
  }

  async create(state: QuizState, ttlSeconds: number): Promise<string> {
    // 만료된 세션을 조금씩 정리한다(별도 배치 없이).
    await this.db.execute('DELETE FROM quiz_sessions WHERE expires_at < NOW(3) LIMIT 200');
    const sid = randomBytes(16).toString('base64url'); // 22자
    await this.db.execute('INSERT INTO quiz_sessions (sid, state, expires_at) VALUES (?, ?, NOW(3) + INTERVAL ? SECOND)', [
      sid,
      JSON.stringify(state),
      ttlSeconds,
    ]);
    return sid;
  }

  /**
   * 세션을 잠그고 fn(state, conn)을 실행한다. fn이 정상 종료하면 변경된 state를 저장하고,
   * 예외를 던지면 전체를 되돌린다. 세션이 없거나 만료되면 SessionExpired.
   */
  async withSession<T>(sid: string, fn: (state: QuizState, conn: PoolConnection) => Promise<T> | T): Promise<T> {
    const conn = await this.db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute<(RowDataPacket & { state: QuizState | string; live: number })[]>(
        'SELECT state, (expires_at > NOW(3)) AS live FROM quiz_sessions WHERE sid = ? FOR UPDATE',
        [sid],
      );
      const row = rows[0];
      if (!row || !row.live) {
        await conn.rollback();
        throw new SessionExpired();
      }
      const state: QuizState = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
      if (state.classic) throw new SessionExpired();
      const result = await fn(state, conn);
      await conn.execute('UPDATE quiz_sessions SET state = ? WHERE sid = ?', [JSON.stringify(state), sid]);
      await conn.commit();
      return result;
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  }
}
