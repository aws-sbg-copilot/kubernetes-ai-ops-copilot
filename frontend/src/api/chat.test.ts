import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { chatScenarioHandler } from '../mocks/handlers'
import { server } from '../mocks/node'
import { agentFixtures } from '../test-utils/contractFixtures'
import { BODY_PREVIEW_LIMIT, CHAT_TIMEOUT_MS, sendChat, type ChatResult } from './chat'
import { isJsonContentType } from './http'
import type { ChatRequest } from './types'

// 합성 요청. namespace는 실제로는 /api/config 값을 쓴다.
const REQUEST: ChatRequest = { question: 'backend Pod가 왜 재시작돼?', namespace: 'demo' }
const TRACE = '11111111-2222-4333-8444-555555555555' // 합성 값

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  vi.useRealTimers()
})
afterAll(() => server.close())

function useChatResponse(resolver: () => Response | Promise<Response>) {
  server.use(http.post('/api/chat', resolver))
}

function expectKind<K extends ChatResult['kind']>(result: ChatResult, kind: K) {
  expect(result.kind).toBe(kind)
  return result as Extract<ChatResult, { kind: K }>
}

describe('sendChat 요청', () => {
  it('apiUrl("chat")로 JSON POST를 보낸다', async () => {
    let received: { method: string; path: string; contentType: string | null; body: unknown } | undefined
    useChatResponse(() => new HttpResponse(null, { status: 500 }))
    server.events.on('request:start', async ({ request }) => {
      received = {
        method: request.method,
        path: new URL(request.url).pathname,
        contentType: request.headers.get('Content-Type'),
        body: await request.clone().json(),
      }
    })

    await sendChat(REQUEST)
    server.events.removeAllListeners()

    expect(received).toEqual({
      method: 'POST',
      path: '/api/chat',
      contentType: 'application/json',
      body: REQUEST,
    })
  })
})

// 개수를 하드코딩하지 않고 tests/contracts/fixtures 전체를 MSW로 재현한다.
describe.each(agentFixtures.map((f) => [f.name, f] as const))('fixture %s', (name, fixture) => {
  it(`HTTP ${fixture.http_status} 응답을 계약대로 분류한다`, async () => {
    server.use(chatScenarioHandler(name))
    const result = await sendChat(REQUEST)

    if (fixture.http_status >= 200 && fixture.http_status < 300) {
      const ok = expectKind(result, 'ok')
      expect(ok.httpStatus).toBe(fixture.http_status)
      expect(ok.response).toEqual(fixture.response)
    } else {
      // Agent 4xx/5xx JSON → error.code·evidence·tool_calls·trace_id 보존
      const err = expectKind(result, 'agent_error')
      const expected = fixture.response as Record<string, unknown>
      expect(err.httpStatus).toBe(fixture.http_status)
      expect(err.response.error).toEqual(expected.error)
      expect(err.response.evidence).toEqual(expected.evidence)
      expect(err.response.tool_calls).toEqual(expected.tool_calls)
      expect(err.response.trace_id).toBe(expected.trace_id)
    }
  })
})

describe('응답 형식 오류 (2xx → invalid_response)', () => {
  const valid = () => ({
    trace_id: TRACE,
    status: 'answered',
    answer: '합성 답변',
    evidence: [],
    tool_calls: [],
  })

  it.each([
    ['필드 누락 (answer)', () => {
      const { answer: _omit, ...rest } = valid()
      void _omit
      return rest
    }],
    ['타입 불일치 (evidence가 배열이 아님)', () => ({ ...valid(), evidence: {} })],
    ['타입 불일치 (answer가 숫자)', () => ({ ...valid(), answer: 1 })],
    ['허용되지 않은 status', () => ({ ...valid(), status: 'ok' })],
    ['200인데 error 필드', () => ({ ...valid(), error: { code: 'INTERNAL_ERROR', message: 'x' } })],
  ])('%s → schema', async (_label, makeBody) => {
    useChatResponse(() => HttpResponse.json(makeBody(), { headers: { 'X-Trace-ID': TRACE } }))
    const result = expectKind(await sendChat(REQUEST), 'invalid_response')
    expect(result.reason).toBe('schema')
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.traceId).toBe(TRACE)
  })

  it('JSON 파싱 실패 → json_parse, X-Trace-ID 보존', async () => {
    server.use(chatScenarioHandler('invalid_json_200'))
    const result = expectKind(await sendChat(REQUEST), 'invalid_response')
    expect(result.reason).toBe('json_parse')
    expect(result.traceId).not.toBeNull()
  })

  it('Content-Type이 JSON이 아니면 본문이 맞아도 → content_type', async () => {
    useChatResponse(
      () =>
        new HttpResponse(JSON.stringify(valid()), {
          status: 200,
          headers: { 'Content-Type': 'text/plain', 'X-Trace-ID': TRACE },
        }),
    )
    const result = expectKind(await sendChat(REQUEST), 'invalid_response')
    expect(result.reason).toBe('content_type')
    expect(result.traceId).toBe(TRACE)
  })

  it('200 HTML (SPA index 등) → content_type', async () => {
    server.use(chatScenarioHandler('html_200'))
    const result = expectKind(await sendChat(REQUEST), 'invalid_response')
    expect(result.reason).toBe('content_type')
    expect(result.traceId).toBeNull()
  })

  it('X-Trace-ID가 없으면 traceId는 null', async () => {
    useChatResponse(() => HttpResponse.json({ ...valid(), answer: 1 }))
    const result = expectKind(await sendChat(REQUEST), 'invalid_response')
    expect(result.traceId).toBeNull()
  })
})

describe('Agent 밖 HTTP 오류 (→ http_error, Agent 오류로 오인하지 않음)', () => {
  it.each([
    ['proxy_html_403', 403],
    ['proxy_html_429', 429],
    ['proxy_html_502', 502],
    ['proxy_html_504', 504],
    ['proxy_empty_502', 502],
  ])('%s → http_error %d', async (scenario, status) => {
    server.use(chatScenarioHandler(scenario))
    const result = expectKind(await sendChat(REQUEST), 'http_error')
    expect(result.httpStatus).toBe(status)
    expect(result.traceId).toBeNull()
  })

  it('Nginx HTML 403은 FORBIDDEN_NAMESPACE로 꾸미지 않는다', async () => {
    server.use(chatScenarioHandler('proxy_html_403'))
    const result = await sendChat(REQUEST)
    expect(result.kind).toBe('http_error')
    expect(JSON.stringify(result)).not.toContain('FORBIDDEN_NAMESPACE')
    expect(result).not.toHaveProperty('response')
  })

  it('HTML 429는 TOO_MANY_REQUESTS로 꾸미지 않는다', async () => {
    server.use(chatScenarioHandler('proxy_html_429'))
    const result = await sendChat(REQUEST)
    expect(result.kind).toBe('http_error')
    expect(JSON.stringify(result)).not.toContain('TOO_MANY_REQUESTS')
  })

  it('계약 밖 JSON 오류 본문 (예: {"detail": ...}) → http_error', async () => {
    useChatResponse(() => HttpResponse.json({ detail: 'Not Found' }, { status: 404 }))
    const result = expectKind(await sendChat(REQUEST), 'http_error')
    expect(result.contentType).toContain('application/json')
  })

  it('Content-Type은 JSON인데 본문이 깨진 오류 → http_error', async () => {
    useChatResponse(
      () => new HttpResponse('{', { status: 500, headers: { 'Content-Type': 'application/json' } }),
    )
    expectKind(await sendChat(REQUEST), 'http_error')
  })

  it('긴 본문은 앞부분만 보관한다', async () => {
    useChatResponse(
      () =>
        new HttpResponse('<p>'.repeat(1000), { status: 502, headers: { 'Content-Type': 'text/html' } }),
    )
    const result = expectKind(await sendChat(REQUEST), 'http_error')
    expect(result.bodyPreview.length).toBeLessThanOrEqual(BODY_PREVIEW_LIMIT + 1)
  })
})

describe('공개 모드 판별 (403 + X-Kubot-Public-Mode: 1)', () => {
  it('403 + 헤더 → public_disabled', async () => {
    server.use(chatScenarioHandler('public_mode_403'))
    expect(await sendChat(REQUEST)).toEqual({ kind: 'public_disabled', httpStatus: 403 })
  })

  it('403 + 헤더 없음(HTML) → http_error', async () => {
    server.use(chatScenarioHandler('proxy_html_403'))
    expect((await sendChat(REQUEST)).kind).toBe('http_error')
  })

  it('403 + Agent JSON(FORBIDDEN_NAMESPACE) → agent_error', async () => {
    server.use(chatScenarioHandler('forbidden_namespace'))
    const result = expectKind(await sendChat(REQUEST), 'agent_error')
    expect(result.response.error.code).toBe('FORBIDDEN_NAMESPACE')
  })

  it('헤더가 있으면 Agent JSON 본문이어도 public_disabled가 우선한다', async () => {
    const fixture = agentFixtures.find((f) => f.name === 'forbidden_namespace')!
    useChatResponse(() =>
      HttpResponse.json(fixture.response as Record<string, unknown>, {
        status: 403,
        headers: { 'X-Kubot-Public-Mode': '1' },
      }),
    )
    expect((await sendChat(REQUEST)).kind).toBe('public_disabled')
  })
})

describe('연결 문제', () => {
  it('네트워크 단절 → network', async () => {
    server.use(chatScenarioHandler('network_error'))
    expect(await sendChat(REQUEST)).toEqual({ kind: 'network' })
  })

  it('70초 동안 응답이 없으면 → timeout (fake timer)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    server.use(chatScenarioHandler('no_response'))

    let settled: ChatResult | undefined
    const pending = sendChat(REQUEST).then((r) => (settled = r))

    await vi.advanceTimersByTimeAsync(CHAT_TIMEOUT_MS - 1)
    expect(settled).toBeUndefined() // 69.999초까지는 기다린다

    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(settled).toEqual({ kind: 'timeout', timeoutMs: CHAT_TIMEOUT_MS })
  })

  it('응답이 오면 timeout 타이머를 정리한다', async () => {
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    server.use(chatScenarioHandler('pod_health_check'))
    await sendChat(REQUEST)
    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })

  it('호출한 쪽이 취소하면 → aborted (timeout·network와 구분)', async () => {
    server.use(chatScenarioHandler('no_response'))
    const controller = new AbortController()
    const pending = sendChat(REQUEST, { signal: controller.signal })
    controller.abort()
    expect(await pending).toEqual({ kind: 'aborted' })
  })

  it('이미 취소된 signal이면 요청하지 않는다', async () => {
    const onRequest = vi.fn()
    server.events.on('request:start', onRequest)
    const controller = new AbortController()
    controller.abort()
    expect(await sendChat(REQUEST, { signal: controller.signal })).toEqual({ kind: 'aborted' })
    server.events.removeAllListeners()
    expect(onRequest).not.toHaveBeenCalled()
  })
})

describe('isJsonContentType', () => {
  it.each([
    ['application/json', true],
    ['application/json; charset=utf-8', true],
    ['Application/JSON', true],
    ['application/problem+json', false],
    ['text/html', false],
    ['', false],
    [null, false],
  ])('%j → %s', (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected)
  })
})
