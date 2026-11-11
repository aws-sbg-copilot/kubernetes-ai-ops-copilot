// @vitest-environment node
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createServer as createViteServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 가짜 Agent API(로컬 HTTP 서버)를 띄우고, 실제 vite.config.ts로 dev 서버를 실행해
// /api 요청이 경로 변경 없이 전달되는지 확인한다. 외부 네트워크 호출 없음.
describe('vite /api proxy', () => {
  let backend: Server
  let vite: ViteDevServer
  const received: { method?: string; url?: string; body: string }[] = []

  beforeAll(async () => {
    backend = createHttpServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        received.push({ method: req.method, url: req.url, body })
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ path: req.url }))
      })
    })
    await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve))
    const { port } = backend.address() as AddressInfo

    process.env.API_PROXY_TARGET = `http://127.0.0.1:${port}`
    vite = await createViteServer({
      configFile: 'vite.config.ts',
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
    })
    await vite.listen()
  })

  afterAll(async () => {
    await vite?.close()
    await new Promise<void>((resolve) => backend?.close(() => resolve()))
    delete process.env.API_PROXY_TARGET
  })

  it('forwards /api/chat to the target without stripping /api', async () => {
    const { port } = vite.httpServer!.address() as AddressInfo
    const payload = JSON.stringify({ question: 'test', namespace: 'demo' })

    const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ path: '/api/chat' })
    expect(received.at(-1)).toEqual({ method: 'POST', url: '/api/chat', body: payload })
  })
})
