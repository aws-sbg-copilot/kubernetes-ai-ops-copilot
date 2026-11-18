// fixture에 없는 "Agent 밖" 응답 시나리오 (개발·테스트용 합성 데이터).
// Nginx·ALB가 Agent 대신 돌려주는 HTML/빈 본문 오류, 깨진 2xx 응답, 네트워크 단절, 무응답을 재현한다.
// fixture 시나리오와 이름이 겹치면 안 된다(handlers.test.ts에서 확인).

import { delay, HttpResponse } from 'msw'
import { PUBLIC_MODE_HEADER } from '../api/http'

// 합성 trace_id. 실제 요청에서 나온 값이 아니다.
const SYNTHETIC_TRACE_ID = '00000000-0000-4000-8000-000000000000'

function proxyHtml(status: number, title: string): Response {
  const body = `<html><head><title>${status} ${title}</title></head><body><center><h1>${status} ${title}</h1></center><hr><center>nginx</center></body></html>`
  return new HttpResponse(body, { status, headers: { 'Content-Type': 'text/html' } })
}

// 공개 listener(8080)의 /api/ 차단 응답: 403 + X-Kubot-Public-Mode: 1 (Infra 합의)
function publicModeBlocked(): Response {
  const response = proxyHtml(403, 'Forbidden')
  response.headers.set(PUBLIC_MODE_HEADER, '1')
  return response
}

// Agent가 만든 403 오류 JSON (공개 모드 표식 없음). 합성 값.
function agentForbiddenJson(): Response {
  return HttpResponse.json(
    {
      trace_id: SYNTHETIC_TRACE_ID,
      status: 'error',
      answer: '허용되지 않은 Namespace입니다.',
      evidence: [],
      tool_calls: [],
      error: { code: 'FORBIDDEN_NAMESPACE', message: '허용되지 않은 Namespace입니다.' },
    },
    { status: 403, headers: { 'X-Trace-ID': SYNTHETIC_TRACE_ID } },
  )
}

export const SYNTHETIC_SCENARIOS: Record<string, () => Response | Promise<Response>> = {
  // 프록시 오류 (Agent 오류 JSON이 아님 → http_error)
  proxy_html_403: () => proxyHtml(403, 'Forbidden'),
  proxy_html_429: () => proxyHtml(429, 'Too Many Requests'), // Agent의 TOO_MANY_REQUESTS가 아님
  proxy_html_502: () => proxyHtml(502, 'Bad Gateway'),
  proxy_html_504: () => proxyHtml(504, 'Gateway Time-out'),
  proxy_empty_502: () => new HttpResponse(null, { status: 502 }),

  // 공개 listener 차단 (→ public_disabled)
  public_mode_403: publicModeBlocked,

  // 2xx인데 형식이 깨진 응답 (→ invalid_response)
  invalid_json_200: () =>
    new HttpResponse('{"trace_id":', {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'X-Trace-ID': SYNTHETIC_TRACE_ID },
    }),
  invalid_schema_200: () =>
    HttpResponse.json(
      { trace_id: SYNTHETIC_TRACE_ID, status: 'answered', answer: 42, evidence: [], tool_calls: [] },
      { status: 200, headers: { 'X-Trace-ID': SYNTHETIC_TRACE_ID } },
    ),
  html_200: () =>
    new HttpResponse('<!doctype html><html><body>index</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    }),

  // 연결 문제
  network_error: () => HttpResponse.error(),
  no_response: async () => {
    await delay('infinite') // sendChat의 70초 timeout을 확인할 때 사용
    return new HttpResponse(null, { status: 204 })
  },
}

// ---- GET /api/config 시나리오 (주소의 ?config=이름) ----

// 합성 값. 실제 클러스터 Namespace가 아니며 Mock·테스트 데이터에만 있다(앱 코드에는 Namespace 값을 두지 않는다).
export const MOCK_TARGET_NAMESPACE = 'demo'

// slow 시나리오의 지연. 로딩 화면("Namespace 확인 중...")을 눈으로 확인하기 위한 값이다.
export const MOCK_CONFIG_SLOW_MS = 3000

export const CONFIG_SCENARIOS: Record<string, () => Response | Promise<Response>> = {
  ok: () => HttpResponse.json({ target_namespace: MOCK_TARGET_NAMESPACE }),
  slow: async () => {
    await delay(MOCK_CONFIG_SLOW_MS)
    return HttpResponse.json({ target_namespace: MOCK_TARGET_NAMESPACE })
  },
  error: () => proxyHtml(502, 'Bad Gateway'), // Agent가 떠 있지 않음 등
  public: publicModeBlocked, // 공개 listener 차단 → 공개 데모 모드
  forbidden_plain: () => proxyHtml(403, 'Forbidden'), // 표식 없는 403 → 일반 실패
  forbidden_json: agentForbiddenJson, // Agent 403 JSON → 일반 실패 (공개 모드 아님)
  invalid: () => HttpResponse.json({ target_namespace: '   ' }), // 200인데 값이 무효
  network: () => HttpResponse.error(),
}

export const DEFAULT_CONFIG_SCENARIO = 'ok'

/** 페이지 주소의 ?config=이름 을 읽는다. 없으면 DEFAULT_CONFIG_SCENARIO */
export function configScenarioFromSearch(search: string): string {
  return new URLSearchParams(search).get('config')?.trim() || DEFAULT_CONFIG_SCENARIO
}

// ---- POST /api/chat 시나리오 (주소의 ?scenario=이름) ----

// 시나리오를 지정하지 않으면 대표 시나리오(OOMKilled)를 쓴다.
export const DEFAULT_SCENARIO = 'oomkilled_diagnosis'

/** 페이지 주소의 ?scenario=이름 을 읽는다. 없으면 DEFAULT_SCENARIO */
export function scenarioFromSearch(search: string): string {
  return new URLSearchParams(search).get('scenario')?.trim() || DEFAULT_SCENARIO
}
