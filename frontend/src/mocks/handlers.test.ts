import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { apiUrl } from '../lib/url'
import { agentFixtures } from './fixtures'
import { createHandlers, MOCK_TARGET_NAMESPACE } from './handlers'
import {
  CONFIG_SCENARIOS,
  configScenarioFromSearch,
  DEFAULT_CONFIG_SCENARIO,
  DEFAULT_SCENARIO,
  scenarioFromSearch,
  SYNTHETIC_SCENARIOS,
} from './scenarios'

// 배포 base에서도 핸들러 경로가 apiUrl()과 같은지 확인한다.
const BASE = '/container-1/'
let scenario = DEFAULT_SCENARIO
let configScenario = DEFAULT_CONFIG_SCENARIO
const server = setupServer(
  ...createHandlers({ base: BASE, getScenario: () => scenario, getConfigScenario: () => configScenario }),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  scenario = DEFAULT_SCENARIO
  configScenario = DEFAULT_CONFIG_SCENARIO
})
afterAll(() => server.close())

const post = () =>
  fetch(apiUrl('chat', BASE), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'q', namespace: MOCK_TARGET_NAMESPACE }),
  })

describe('MSW handlers (base /container-1/)', () => {
  it('GET {base}api/config → 합성 target_namespace', async () => {
    const res = await fetch(apiUrl('config', BASE))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ target_namespace: MOCK_TARGET_NAMESPACE })
  })

  it.each([
    ['error', 502, 'text/html'],
    ['public', 403, 'text/html'],
    ['forbidden_plain', 403, 'text/html'],
    ['forbidden_json', 403, 'application/json'],
    ['invalid', 200, 'application/json'],
  ])('config 시나리오 %s → HTTP %d (%s)', async (name, status, contentType) => {
    configScenario = name
    const res = await fetch(apiUrl('config', BASE))
    expect(res.status).toBe(status)
    expect(res.headers.get('Content-Type')).toContain(contentType)
  })

  it('config 시나리오 public만 X-Kubot-Public-Mode: 1을 붙인다', async () => {
    for (const name of ['public', 'forbidden_plain', 'forbidden_json']) {
      configScenario = name
      const res = await fetch(apiUrl('config', BASE))
      expect(res.headers.get('X-Kubot-Public-Mode')).toBe(name === 'public' ? '1' : null)
    }
  })

  it('config 시나리오 network → 연결 실패', async () => {
    configScenario = 'network'
    await expect(fetch(apiUrl('config', BASE))).rejects.toThrow()
  })

  it('알 수 없는 config 시나리오는 경고 후 ok로 응답한다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    configScenario = 'nope'
    const res = await fetch(apiUrl('config', BASE))
    expect(await res.json()).toEqual({ target_namespace: MOCK_TARGET_NAMESPACE })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nope'))
    warn.mockRestore()
  })

  it('시나리오를 지정하지 않으면 기본 fixture로 응답한다', async () => {
    const fixture = agentFixtures.find((f) => f.name === DEFAULT_SCENARIO)!
    const res = await post()
    expect(res.status).toBe(fixture.http_status)
    expect(await res.json()).toEqual(fixture.response)
  })

  it('fixture의 http_status·response·X-Trace-ID를 그대로 돌려준다', async () => {
    scenario = 'chat_error_502_with_progress'
    const fixture = agentFixtures.find((f) => f.name === scenario)!
    const res = await post()
    const body = await res.json()
    expect(res.status).toBe(fixture.http_status)
    expect(body).toEqual(fixture.response)
    expect(res.headers.get('X-Trace-ID')).toBe(body.trace_id)
  })

  it('알 수 없는 시나리오는 경고 후 기본 시나리오로 응답한다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    scenario = 'no_such_scenario'
    const res = await post()
    expect(res.status).toBe(200)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no_such_scenario'))
    warn.mockRestore()
  })

  it('base 밖 경로(/api/chat)는 처리하지 않는다', () => {
    const paths = createHandlers({ base: BASE }).map((h) => h.info.header)
    expect(paths).toEqual(['GET /container-1/api/config', 'POST /container-1/api/chat'])
  })
})

describe('시나리오', () => {
  it('합성 시나리오 이름이 fixture 이름과 겹치지 않는다', () => {
    const fixtureNames = new Set(agentFixtures.map((f) => f.name))
    expect(Object.keys(SYNTHETIC_SCENARIOS).filter((n) => fixtureNames.has(n))).toEqual([])
  })

  it('기본 시나리오는 실제 fixture다', () => {
    expect(agentFixtures.some((f) => f.name === DEFAULT_SCENARIO)).toBe(true)
  })

  it.each([
    ['', DEFAULT_SCENARIO],
    ['?scenario=', DEFAULT_SCENARIO],
    ['?scenario=chat_error_504', 'chat_error_504'],
    ['?x=1&scenario=proxy_html_403', 'proxy_html_403'],
  ])('scenarioFromSearch(%j) → %s', (search, expected) => {
    expect(scenarioFromSearch(search)).toBe(expected)
  })
})

describe('config 시나리오', () => {
  it('기본은 ok이고 목록에 있다', () => {
    expect(DEFAULT_CONFIG_SCENARIO).toBe('ok')
    expect(Object.keys(CONFIG_SCENARIOS).sort()).toEqual(
      ['error', 'forbidden_json', 'forbidden_plain', 'invalid', 'network', 'ok', 'public', 'slow'].sort(),
    )
  })

  it.each([
    ['', 'ok'],
    ['?config=', 'ok'],
    ['?config=public', 'public'],
    ['?scenario=chat_error_504&config=error', 'error'],
  ])('configScenarioFromSearch(%j) → %s', (search, expected) => {
    expect(configScenarioFromSearch(search)).toBe(expected)
  })
})
