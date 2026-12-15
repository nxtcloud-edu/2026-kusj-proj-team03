import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    fileParallelism: false, // 같은 MySQL 데이터베이스를 쓰므로 파일을 순서대로 실행
    testTimeout: 30_000,
    hookTimeout: 240_000, // 첫 실행 때 MySQL 바이너리 다운로드
    env: { LOG_SILENT: 'true' },
  },
});
