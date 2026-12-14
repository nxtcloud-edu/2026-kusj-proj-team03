import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // 개발 중에는 /api/report를 개발 API로 넘긴다. 기본은 로컬 개발 API(backend의 `npm run dev-api`)이고,
    // DEV_API_TARGET으로 배포된 Lambda Function URL 같은 다른 주소를 지정할 수 있다(서버 쪽에서 넘기므로 CORS가 필요 없다).
    proxy: {
      '/api': {
        target: process.env.DEV_API_TARGET ?? 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
})
