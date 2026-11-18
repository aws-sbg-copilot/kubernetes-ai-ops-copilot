// @vitest-environment node
import type { AddressInfo } from 'node:net'
import { createServer as createViteServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 실제 vite.config.ts로 dev 서버를 띄워 Mock(MSW) 개발 환경을 확인한다. 외부 네트워크 호출 없음.
// - 워커 파일은 public/이 아니라 플러그인이 ${base}mockServiceWorker.js로 제공한다.
// - src/mocks/fixtures.ts가 frontend/ 밖의 fixture를 읽을 수 있다 (server.fs.allow).
// - npm run dev:mock(--mode mock)이면 VITE_API_MOCK=true, 기본 dev는 꺼짐.
function startDevServer(options: { basePath?: string; mode?: string }) {
  const ctx = { vite: undefined as ViteDevServer | undefined, url: '' }

  beforeAll(async () => {
    delete process.env.VITE_API_MOCK
    if (options.basePath === undefined) delete process.env.BASE_PATH
    else process.env.BASE_PATH = options.basePath
    ctx.vite = await createViteServer({
      configFile: 'vite.config.ts',
      logLevel: 'silent',
      mode: options.mode,
      server: { port: 0, host: '127.0.0.1' },
    })
    await ctx.vite.listen()
    const { port } = ctx.vite.httpServer!.address() as AddressInfo
    ctx.url = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await ctx.vite?.close()
    delete process.env.BASE_PATH
    delete process.env.VITE_API_MOCK
  })

  return ctx
}

describe('dev 서버 (BASE_PATH=/container-1/, npm run dev:mock)', () => {
  const ctx = startDevServer({ basePath: '/container-1/', mode: 'mock' })

  it('VITE_API_MOCK이 켜진다', () => {
    expect(ctx.vite!.config.env.VITE_API_MOCK).toBe('true')
  })

  it('워커 파일을 base 아래에서 제공한다', async () => {
    const res = await fetch(`${ctx.url}/container-1/mockServiceWorker.js`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('javascript')
    expect(await res.text()).toContain('Mock Service Worker')
  })

  it('src/mocks/fixtures.ts가 저장소 tests/contracts/fixtures를 읽을 수 있다', async () => {
    const mod = await fetch(`${ctx.url}/container-1/src/mocks/fixtures.ts`)
    expect(mod.status).toBe(200)
    const source = await mod.text()
    const fixtureImport = source.match(/["']([^"']*tests\/contracts\/fixtures\/[^"']+\.json[^"']*)["']/)
    expect(fixtureImport).not.toBeNull()

    const fixture = await fetch(`${ctx.url}${fixtureImport![1]}`)
    expect(fixture.status).toBe(200)
  })
})

describe('dev 서버 (기본 npm run dev)', () => {
  const ctx = startDevServer({})

  it('VITE_API_MOCK은 기본으로 꺼져 있다', () => {
    expect(ctx.vite!.config.env.VITE_API_MOCK).toBeUndefined()
  })
})
