// MSW 핸들러. 브라우저(개발 서버, browser.ts)와 Vitest(msw/node)가 같은 핸들러를 쓴다.
// - /api/chat: 선택한 시나리오의 fixture를 http_status + response 그대로 돌려준다.
//   fixture가 아닌 이름이면 scenarios.ts의 합성 시나리오(프록시 오류 등)를 쓴다.
// - /api/config: 선택한 config 시나리오(ok / slow / error / network / invalid / public / forbidden_plain / forbidden_json). ok는 합성 target_namespace.
// 경로는 apiUrl()과 같은 BASE_URL 기준이다 (로컬 /api/..., 배포 base /container-1/ → /container-1/api/...).

import { delay, http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw'
import { apiUrl } from '../lib/url'
import { findFixture } from './fixtures'
import {
  CONFIG_SCENARIOS,
  DEFAULT_CONFIG_SCENARIO,
  DEFAULT_SCENARIO,
  SYNTHETIC_SCENARIOS,
} from './scenarios'

export { MOCK_TARGET_NAMESPACE } from './scenarios'

export interface MockHandlerOptions {
  /** Vite base. 기본 import.meta.env.BASE_URL */
  base?: string
  /** /api/chat 요청마다 사용할 시나리오 이름을 돌려준다. 기본 DEFAULT_SCENARIO */
  getScenario?: () => string
  /** /api/config 요청마다 사용할 config 시나리오 이름. 기본 DEFAULT_CONFIG_SCENARIO(ok) */
  getConfigScenario?: () => string
  /** true면 실제처럼 짧게 지연한다(로딩 화면 확인용). 테스트에서는 끈다. */
  latency?: boolean
}

function traceIdOf(response: unknown): string | null {
  if (typeof response !== 'object' || response === null) return null
  const traceId = (response as Record<string, unknown>).trace_id
  return typeof traceId === 'string' ? traceId : null
}

/** 시나리오 이름 하나에 대한 /api/chat 응답을 만든다. 모르는 이름이면 undefined. */
export function scenarioResponse(name: string): Response | Promise<Response> | undefined {
  const fixture = findFixture(name)
  if (fixture) {
    const traceId = traceIdOf(fixture.response)
    return HttpResponse.json(fixture.response as JsonBodyType, {
      status: fixture.http_status,
      headers: traceId ? { 'X-Trace-ID': traceId } : undefined,
    })
  }
  return SYNTHETIC_SCENARIOS[name]?.()
}

export function createHandlers(options: MockHandlerOptions = {}): HttpHandler[] {
  const {
    base = import.meta.env.BASE_URL,
    getScenario = () => DEFAULT_SCENARIO,
    getConfigScenario = () => DEFAULT_CONFIG_SCENARIO,
    latency = false,
  } = options

  return [
    http.get(apiUrl('config', base), async () => {
      if (latency) await delay()
      const name = getConfigScenario()
      const scenario = CONFIG_SCENARIOS[name]
      if (scenario) return scenario()
      console.warn(`[mock] 알 수 없는 config 시나리오 "${name}" → ${DEFAULT_CONFIG_SCENARIO}로 응답합니다.`)
      return CONFIG_SCENARIOS[DEFAULT_CONFIG_SCENARIO]()
    }),

    http.post(apiUrl('chat', base), async () => {
      if (latency) await delay()
      const name = getScenario()
      const response = scenarioResponse(name)
      if (response) return response
      console.warn(`[mock] 알 수 없는 시나리오 "${name}" → ${DEFAULT_SCENARIO}로 응답합니다.`)
      return scenarioResponse(DEFAULT_SCENARIO)!
    }),
  ]
}

/** 테스트용: 이 config 시나리오만 응답하는 /api/config 핸들러 (server.use()로 덮어쓰기) */
export function configScenarioHandler(
  name: string,
  base: string = import.meta.env.BASE_URL,
): HttpHandler {
  return http.get(apiUrl('config', base), () => {
    const scenario = CONFIG_SCENARIOS[name]
    if (!scenario) throw new Error(`config 시나리오 없음: ${name}`)
    return scenario()
  })
}

/** 테스트용: 이 시나리오만 응답하는 /api/chat 핸들러 (server.use()로 덮어쓰기) */
export function chatScenarioHandler(name: string, base: string = import.meta.env.BASE_URL): HttpHandler {
  return http.post(apiUrl('chat', base), () => {
    const response = scenarioResponse(name)
    if (!response) throw new Error(`시나리오 없음: ${name}`)
    return response
  })
}
