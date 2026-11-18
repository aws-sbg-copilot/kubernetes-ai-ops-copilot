/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, searchForWorkspaceRoot, type Plugin, type ProxyOptions } from 'vite'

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

// `npm run dev:mock`(= vite --mode mock)은 VITE_API_MOCK=true로 개발 서버를 띄운다.
// 앱은 DEV && VITE_API_MOCK === 'true'일 때만 MSW를 켜므로 빌드(--mode mock 포함)에는 영향이 없다.
export const MOCK_MODE = 'mock'

// Mock fixture 위치. 개발 서버가 frontend/ 밖의 이 폴더를 읽을 수 있게 허용한다.
const CONTRACT_FIXTURES_DIR = fileURLToPath(new URL('../tests/contracts/fixtures', import.meta.url))

// MSW 워커 파일을 개발 서버에서만 ${base}mockServiceWorker.js로 제공한다.
// public/에 두면 빌드 결과(dist)에 복사되므로 두지 않는다. 설치된 msw의 파일을 그대로 쓰므로 버전도 항상 맞는다.
export function mockServiceWorkerPlugin(): Plugin {
  return {
    name: 'kubot:msw-dev-worker',
    apply: 'serve',
    configureServer(server) {
      const workerUrl = `${server.config.base}mockServiceWorker.js`
      const workerFile = createRequire(import.meta.url).resolve('msw/mockServiceWorker.js')
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== workerUrl) return next()
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(readFileSync(workerFile))
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === MOCK_MODE) process.env.VITE_API_MOCK = 'true'
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxyTarget = env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET
  const base = resolveBasePath(env.BASE_PATH)

  return {
    base,
    plugins: [react(), tailwindcss(), mockServiceWorkerPlugin()],
    server: {
      proxy: createApiProxy(base, apiProxyTarget),
      fs: {
        allow: [searchForWorkspaceRoot(process.cwd()), CONTRACT_FIXTURES_DIR],
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: true,
    },
  }
})
