/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// 로컬 개발 시 /api 요청을 받을 Agent API 주소. 비밀값이 아니며 환경변수로 덮어쓸 수 있다.
const DEFAULT_API_PROXY_TARGET = 'http://localhost:8000'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxyTarget = env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET

  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        // rewrite 없음: /api/chat → {target}/api/chat 으로 경로를 그대로 전달한다.
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: true,
    },
  }
})
