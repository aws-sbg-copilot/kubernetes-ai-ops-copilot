/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

// 로컬 개발 시 /api 요청을 받을 Agent API 주소. 비밀값이 아니며 환경변수로 덮어쓸 수 있다.
const DEFAULT_API_PROXY_TARGET = 'http://localhost:8000'

// 배포 base path (docs/deployment.md 3절). 빌드 시점 값이라 컨테이너 env로는 이미 만든 번들이 바뀌지 않는다.
const DEFAULT_BASE_PATH = '/'

// '/'로 시작하고 '/'로 끝나야 한다. 빈 구간('//')·공백도 거부한다. 예: '/', '/container-1/'
const BASE_PATH_PATTERN = /^\/([^/\s]+\/)*$/

export function resolveBasePath(raw: string | undefined): string {
  if (raw === undefined || raw === '') return DEFAULT_BASE_PATH
  if (!BASE_PATH_PATTERN.test(raw)) {
    throw new Error(
      `BASE_PATH는 '/'로 시작하고 '/'로 끝나야 합니다 (예: /container-1/). 받은 값: ${JSON.stringify(raw)}`,
    )
  }
  return raw
}

// ${base}api 요청을 Agent API로 전달한다.
// base 부분만 지우고 /api는 그대로 둔다: /container-1/api/chat → {target}/api/chat
// base가 '/'이면 rewrite 없이 /api/chat → {target}/api/chat
export function createApiProxy(base: string, target: string): Record<string, ProxyOptions> {
  const options: ProxyOptions = { target, changeOrigin: true }
  if (base !== DEFAULT_BASE_PATH) {
    const basePrefix = base.slice(0, -1) // '/container-1/' → '/container-1'
    options.rewrite = (path) => path.slice(basePrefix.length)
  }
  return { [`${base}api`]: options }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxyTarget = env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET
  const base = resolveBasePath(env.BASE_PATH)

  return {
    base,
    plugins: [react(), tailwindcss()],
    server: {
      proxy: createApiProxy(base, apiProxyTarget),
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: true,
    },
  }
})
