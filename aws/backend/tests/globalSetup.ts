// 테스트용 실제 MySQL 8.4를 띄운다.
//  - TEST_DB_HOST 등이 있으면 그 서버(예: docker compose의 mysql)를 쓴다.
//  - 없으면 mysql-memory-server로 임시 MySQL을 내려받아 실행한다(Docker 불필요).
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    db: { host: string; port: number; user: string; password: string; database: string };
  }
}

export default async function setup(project: TestProject) {
  if (process.env.TEST_DB_HOST) {
    if (process.env.TEST_DB_NAME && !process.env.TEST_DB_NAME.endsWith('_test')) throw new Error('A separate *_test database is required');
    project.provide('db', {
      host: process.env.TEST_DB_HOST,
      port: Number(process.env.TEST_DB_PORT || 3306),
      user: process.env.TEST_DB_USER || 'root',
      password: process.env.TEST_DB_PASSWORD || '',
      database: process.env.TEST_DB_NAME || 'tarotapp_test',
    });
    return;
  }
  const { createDB } = await import('mysql-memory-server');
  const db = await createDB({ version: '8.4.x', dbName: 'tarotapp_test', logLevel: 'ERROR' });
  project.provide('db', { host: '127.0.0.1', port: db.port, user: db.username, password: '', database: db.dbName });
  return async () => {
    await db.stop();
  };
}
