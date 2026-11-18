// fixture에 없는 "Agent 밖" 응답 시나리오 (개발·테스트용 합성 데이터).
// Nginx·ALB가 Agent 대신 돌려주는 HTML/빈 본문 오류, 깨진 2xx 응답, 네트워크 단절, 무응답을 재현한다.
// fixture 시나리오와 이름이 겹치면 안 된다(handlers.test.ts에서 확인).

import { delay, HttpResponse } from 'msw'

// 합성 trace_id. 실제 요청에서 나온 값이 아니다.
const SYNTHETIC_TRACE_ID = '00000000-0000-4000-8000-000000000000'

function proxyHtml(status: number, title: string): Response {
  const body = `<html><head><title>${status} ${title}</title></head><body><center><h1>${status} ${title}</h1></center><hr><center>nginx</center></body></html>`
  return new HttpResponse(body, { status, headers: { 'Content-Type': 'text/html' } })
}

export const SYNTHETIC_SCENARIOS: Record<string, () => Response | Promise<Response>> = {
  // 프록시 오류 (Agent 오류 JSON이 아님 → http_error)
  proxy_html_403: () => proxyHtml(403, 'Forbidden'),
  proxy_html_502: () => proxyHtml(502, 'Bad Gateway'),
  proxy_html_504: () => proxyHtml(504, 'Gateway Time-out'),
  proxy_empty_502: () => new HttpResponse(null, { status: 502 }),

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

// 시나리오를 지정하지 않으면 대표 시나리오(OOMKilled)를 쓴다.
export const DEFAULT_SCENARIO = 'oomkilled_diagnosis'

/** 페이지 주소의 ?scenario=이름 을 읽는다. 없으면 DEFAULT_SCENARIO */
export function scenarioFromSearch(search: string): string {
  return new URLSearchParams(search).get('scenario')?.trim() || DEFAULT_SCENARIO
}
