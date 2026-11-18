// POST /api/chat 호출 모듈. 화면 코드와 분리해 결과를 kind로 구분한 union으로 돌려준다(예외를 던지지 않음).
//
// 결과 분류 (docs/contracts.md 2.4, 「Agent 공통 오류 응답」, 2.9):
//   ok               2xx + application/json + ChatResponse 검증 통과 (answered / insufficient_evidence)
//   agent_error      non-2xx + application/json + ChatResponse 검증 통과 (Agent가 만든 오류. error.code·근거·이력 보존)
//   http_error       non-2xx인데 Agent 오류 형식이 아님 (Nginx/ALB의 HTML·빈 본문·계약 밖 JSON)
//                    → Nginx 403은 Agent의 FORBIDDEN_NAMESPACE가 아니다. ChatResponse로 꾸미지 않는다.
//   invalid_response 2xx인데 Content-Type 불일치 / JSON 파싱 실패 / 계약 검증 실패 → "응답 형식 오류"(FE-10)
//   network          fetch 자체 실패 (연결 거부·DNS·CORS·연결 끊김)
//   timeout          CHAT_TIMEOUT_MS 안에 응답 본문까지 받지 못함
//   aborted          호출한 쪽이 signal로 취소 (화면 이동 등). 오류로 표시하지 않아도 된다.

import { apiUrl } from '../lib/url'
import type { AnalysisChatResponse, ChatRequest, ErrorChatResponse } from './types'
import { validateChatResponse } from './validate'

// Frontend 70초 · proxy 75초 이상 · Agent 60초 (docs/contracts.md 2.9)
export const CHAT_TIMEOUT_MS = 70_000

// 비정상 본문은 디버깅용으로 앞부분만 보관한다. 화면에 원문(HTML)을 그대로 보여주지 않는다.
export const BODY_PREVIEW_LIMIT = 300

export type InvalidResponseReason = 'content_type' | 'json_parse' | 'schema'

export type ChatResult =
  | { kind: 'ok'; httpStatus: number; response: AnalysisChatResponse }
  | { kind: 'agent_error'; httpStatus: number; response: ErrorChatResponse }
  | {
      kind: 'http_error'
      httpStatus: number
      traceId: string | null // X-Trace-ID 헤더 (프록시 오류에는 보통 없음)
      contentType: string | null
      bodyPreview: string
    }
  | {
      kind: 'invalid_response'
      httpStatus: number
      traceId: string | null // 본문이 깨져도 X-Trace-ID 헤더가 있으면 보존
      reason: InvalidResponseReason
      errors: string[]
    }
  | { kind: 'network' }
  | { kind: 'timeout'; timeoutMs: number }
  | { kind: 'aborted' }

export interface SendChatOptions {
  /** 호출한 쪽의 취소 신호. 취소되면 kind: 'aborted' */
  signal?: AbortSignal
  /** 테스트용. 기본 CHAT_TIMEOUT_MS */
  timeoutMs?: number
}

/** 'application/json', 'application/json; charset=utf-8' 등. 대소문자 무시. */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false
  return contentType.split(';')[0].trim().toLowerCase() === 'application/json'
}

function preview(text: string): string {
  return text.length > BODY_PREVIEW_LIMIT ? `${text.slice(0, BODY_PREVIEW_LIMIT)}…` : text
}

type ParsedBody = { ok: true; value: unknown } | { ok: false }

function parseJson(text: string): ParsedBody {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

function classify(httpStatus: number, headers: Headers, text: string): ChatResult {
  const traceId = headers.get('X-Trace-ID')
  const contentType = headers.get('Content-Type')
  const isSuccess = httpStatus >= 200 && httpStatus < 300

  // non-2xx: Agent 오류 JSON이면 agent_error, 그 외(HTML·빈 본문·계약 밖 JSON)는 http_error
  if (!isSuccess) {
    if (isJsonContentType(contentType)) {
      const parsed = parseJson(text)
      if (parsed.ok) {
        const result = validateChatResponse(parsed.value, httpStatus)
        if (result.ok && result.value.status === 'error') {
          return { kind: 'agent_error', httpStatus, response: result.value }
        }
      }
    }
    return { kind: 'http_error', httpStatus, traceId, contentType, bodyPreview: preview(text) }
  }

  // 2xx: 하나라도 어긋나면 "응답 형식 오류"
  if (!isJsonContentType(contentType)) {
    return {
      kind: 'invalid_response',
      httpStatus,
      traceId,
      reason: 'content_type',
      errors: [`Content-Type이 application/json이 아님: ${contentType ?? '(없음)'}`],
    }
  }
  const parsed = parseJson(text)
  if (!parsed.ok) {
    return {
      kind: 'invalid_response',
      httpStatus,
      traceId,
      reason: 'json_parse',
      errors: ['응답 본문을 JSON으로 해석할 수 없음'],
    }
  }
  const result = validateChatResponse(parsed.value, httpStatus)
  if (!result.ok) {
    return { kind: 'invalid_response', httpStatus, traceId, reason: 'schema', errors: result.errors }
  }
  if (result.value.status === 'error') {
    // validateChatResponse가 2xx의 error를 이미 거부하므로 도달하지 않는다. 타입 좁히기용.
    return {
      kind: 'invalid_response',
      httpStatus,
      traceId,
      reason: 'schema',
      errors: ['2xx 응답의 status가 error'],
    }
  }
  return { kind: 'ok', httpStatus, response: result.value }
}

/**
 * 질문을 Agent로 보낸다. 실패해도 예외를 던지지 않고 kind로 구분한 결과를 돌려준다.
 * URL은 apiUrl('chat') (로컬 /api/chat, 배포 {base}api/chat)이다.
 */
export async function sendChat(request: ChatRequest, options: SendChatOptions = {}): Promise<ChatResult> {
  const { signal: callerSignal, timeoutMs = CHAT_TIMEOUT_MS } = options
  if (callerSignal?.aborted) return { kind: 'aborted' }

  // 취소 원인을 오류 이름이 아니라 플래그로 구분한다(브라우저마다 AbortError 형태가 다를 수 있음).
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onCallerAbort = () => controller.abort()
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

  try {
    const response = await fetch(apiUrl('chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })
    // 본문까지 받아야 끝난다. 본문을 받는 도중의 timeout·끊김도 아래 catch에서 구분한다.
    const text = await response.text()
    return classify(response.status, response.headers, text)
  } catch {
    if (timedOut) return { kind: 'timeout', timeoutMs }
    if (callerSignal?.aborted) return { kind: 'aborted' }
    return { kind: 'network' }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}
