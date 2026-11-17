// @vitest-environment node
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createServer as createViteServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 가짜 Agent API(로컬 HTTP 서버)를 띄우고, 실제 vite.config.ts로 dev 서버를 실행해
// 요청이 Agent 내부 경로 /api/... 로 전달되는지 확인한다. 외부 네트워크 호출 없음.
function setupProxy(basePath: string | undefined) {
  const ctx = {
    backend: undefined as Server | undefined,
    vite: undefined as ViteDevServer | undefined,
    received: [] as { method?: string; url?: string; body: string }[],
    vitePort: 0,
  }

  beforeAll(async () => {
    ctx.backend = createHttpServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        ctx.received.push({ method: req.method, url: req.url, body })
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ path: req.url }))
      })
    })
    await new Promise<void>((resolve) => ctx.backend!.listen(0, '127.0.0.1', resolve))
    const { port } = ctx.backend.address() as AddressInfo

    process.env.API_PROXY_TARGET = `http://127.0.0.1:${port}`
    if (basePath === undefined) delete process.env.BASE_PATH
    else process.env.BASE_PATH = basePath
    ctx.vite = await createViteServer({
      configFile: 'vite.config.ts',
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
    })
    await ctx.vite.listen()
    ctx.vitePort = (ctx.vite.httpServer!.address() as AddressInfo).port
  })

  afterAll(async () => {
    await ctx.vite?.close()
    await new Promise<void>((resolve) => (ctx.backend ? ctx.backend.close(() => resolve()) : resolve()))
    delete process.env.API_PROXY_TARGET
    delete process.env.BASE_PATH
  })

  return ctx
}

async function postChat(port: number, path: string, payload: string) {
  return fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload,
  })
}

describe('vite /api proxy (BASE_PATH 없음)', () => {
  const ctx = setupProxy(undefined)

  it('forwards /api/chat to the target without stripping /api', async () => {
    const payload = JSON.stringify({ question: 'test', namespace: 'example' })
    const res = await postChat(ctx.vitePort, '/api/chat', payload)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ path: '/api/chat' })
    expect(ctx.received.at(-1)).toEqual({ method: 'POST', url: '/api/chat', body: payload })
  })
})

describe('vite /api proxy (BASE_PATH=/container-1/)', () => {
  const ctx = setupProxy('/container-1/')

  it('removes only the base and keeps /api', async () => {
    const payload = JSON.stringify({ question: 'test', namespace: 'example' })
    const res = await postChat(ctx.vitePort, '/container-1/api/chat', payload)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ path: '/api/chat' })
    expect(ctx.received.at(-1)).toEqual({ method: 'POST', url: '/api/chat', body: payload })
  })

  it('keeps the query string', async () => {
    const res = await fetch(`http://127.0.0.1:${ctx.vitePort}/container-1/api/config?x=1`)
    expect(await res.json()).toEqual({ path: '/api/config?x=1' })
  })
})
