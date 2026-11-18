import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { configScenarioHandler, MOCK_TARGET_NAMESPACE } from '../mocks/handlers'
import { server } from '../mocks/node'
import { CONFIG_TIMEOUT_MS, getConfig, type ConfigResult } from './config'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  server.events.removeAllListeners()
  vi.useRealTimers()
})
afterAll(() => server.close())

function useConfigResponse(resolver: () => Response | Promise<Response>) {
  server.use(http.get('/api/config', resolver))
}

describe('getConfig 요청', () => {
  it('apiUrl("config")로 GET 한다', async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      seen.push(`${request.method} ${new URL(request.url).pathname}`)
    })
    await getConfig()
    expect(seen).toEqual(['GET /api/config'])
  })
})

describe('성공 (→ ok)', () => {
  it('받은 target_namespace를 그대로 돌려준다', async () => {
    expect(await getConfig()).toEqual({ kind: 'ok', targetNamespace: MOCK_TARGET_NAMESPACE })
  })

  it.each(['container-1', 'team-x'])('서버 값 %s를 바꾸지 않는다 (기본값 없음)', async (value) => {
    useConfigResponse(() => HttpResponse.json({ target_namespace: value }))
    expect(await getConfig()).toEqual({ kind: 'ok', targetNamespace: value })
  })

  it('다른 필드는 무시한다', async () => {
    useConfigResponse(() => HttpResponse.json({ target_namespace: 'team-x', extra: 1 }))
    expect(await getConfig()).toEqual({ kind: 'ok', targetNamespace: 'team-x' })
  })
})

describe('공개 모드 판별 (403 + X-Kubot-Public-Mode: 1)', () => {
  it('403 + 헤더 → public', async () => {
    server.use(configScenarioHandler('public'))
    expect(await getConfig()).toEqual({ kind: 'public', httpStatus: 403 })
  })

  it('403 + 헤더 없음(HTML) → failed (공개 모드로 오인하지 않음)', async () => {
    server.use(configScenarioHandler('forbidden_plain'))
    expect(await getConfig()).toEqual({ kind: 'failed', reason: 'http', httpStatus: 403 })
  })

  it('403 + Agent JSON → failed (공개 모드로 오인하지 않음)', async () => {
    server.use(configScenarioHandler('forbidden_json'))
    expect(await getConfig()).toEqual({ kind: 'failed', reason: 'http', httpStatus: 403 })
  })

  it.each(['0', 'true', ''])('헤더 값이 "1"이 아니면(%j) 공개 모드가 아니다', async (value) => {
    useConfigResponse(
      () => new HttpResponse(null, { status: 403, headers: { 'X-Kubot-Public-Mode': value } }),
    )
    expect((await getConfig()).kind).toBe('failed')
  })

  it('403이 아니면 헤더가 있어도 공개 모드가 아니다', async () => {
    useConfigResponse(
      () => new HttpResponse(null, { status: 502, headers: { 'X-Kubot-Public-Mode': '1' } }),
    )
    expect((await getConfig()).kind).toBe('failed')
  })
})

describe('실패 (→ failed, 기본값으로 대체하지 않음)', () => {
  const failed = (reason: string, httpStatus: number | null): ConfigResult =>
    ({ kind: 'failed', reason, httpStatus }) as ConfigResult

  it.each([
    ['HTML 502', () => configScenarioHandler('error'), failed('http', 502)],
    ['네트워크 단절', () => configScenarioHandler('network'), failed('network', null)],
    ['공백만 있는 값', () => configScenarioHandler('invalid'), failed('schema', 200)],
  ])('%s', async (_label, handler, expected) => {
    server.use(handler())
    expect(await getConfig()).toEqual(expected)
  })

  it.each([
    ['빈 문자열', { target_namespace: '' }],
    ['필드 누락', {}],
    ['숫자', { target_namespace: 1 }],
    ['null', { target_namespace: null }],
    ['배열 본문', ['demo']],
  ])('잘못된 값 (%s) → schema', async (_label, body) => {
    useConfigResponse(() => HttpResponse.json(body))
    expect(await getConfig()).toEqual(failed('schema', 200))
  })

  it('JSON이 아닌 Content-Type → content_type', async () => {
    useConfigResponse(
      () => new HttpResponse('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    )
    expect(await getConfig()).toEqual(failed('content_type', 200))
  })

  it('JSON 파싱 실패 → json_parse', async () => {
    useConfigResponse(
      () => new HttpResponse('{', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    expect(await getConfig()).toEqual(failed('json_parse', 200))
  })

  it('Agent 오류 JSON(500)도 실패', async () => {
    useConfigResponse(() => HttpResponse.json({ status: 'error' }, { status: 500 }))
    expect(await getConfig()).toEqual(failed('http', 500))
  })

  it('10초 안에 응답이 없으면 → timeout (fake timer)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useConfigResponse(async () => {
      await new Promise(() => {}) // 응답하지 않음
      return HttpResponse.json({})
    })

    let settled: ConfigResult | undefined
    const pending = getConfig().then((r) => (settled = r))
    await vi.advanceTimersByTimeAsync(CONFIG_TIMEOUT_MS - 1)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(settled).toEqual(failed('timeout', null))
  })
})

it('호출한 쪽이 취소하면 → aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  expect(await getConfig({ signal: controller.signal })).toEqual({ kind: 'aborted' })
})
