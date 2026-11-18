// sendChat 결과(ChatResult)를 화면 상태로 해석한다. HTTP 코드는 sendChat이 이미 분류했으므로 다시 해석하지 않는다.
// - RequestState: idle | loading | success | insufficient | error
// - 오류 결과 한 줄 (시안 p.12~20 첫 줄): "✗ error · CODE  HTTP xxx · n.ns". 오류별 안내·재시도는 lib/errorGuide.
// - 상태줄 문구 (시안 p.6~20 하단)

import type { ChatResult } from '../api/chat'
import { formatSeconds } from './elapsed'

export type RequestState = 'idle' | 'loading' | 'success' | 'insufficient' | 'error'
export type FinishedState = Exclude<RequestState, 'idle' | 'loading'>

/** 화면에 남기는 결과 (aborted는 남기지 않는다) */
export type FinishedResult = Exclude<ChatResult, { kind: 'aborted' }>

export function requestStateOf(result: FinishedResult): FinishedState {
  if (result.kind !== 'ok') return 'error'
  return result.response.status === 'insufficient_evidence' ? 'insufficient' : 'success'
}

export interface ErrorLine {
  badge: string // 빨간 배지 문구
  meta: string // 배지 옆 회색 문구
}

/** 오류 결과 한 줄. ok 결과면 null (AnswerView가 표시) */
export function errorLine(result: FinishedResult, elapsedMs: number): ErrorLine | null {
  const time = formatSeconds(elapsedMs)
  switch (result.kind) {
    case 'ok':
      return null
    case 'agent_error': {
      const calls = result.response.tool_calls.length
      return {
        badge: `✗ error · ${result.response.error.code}`,
        meta: `HTTP ${result.httpStatus} · ${time}${calls > 0 ? ` · ${calls} tool calls` : ''}`,
      }
    }
    case 'http_error':
      return { badge: '✗ HTTP 오류', meta: `HTTP ${result.httpStatus} · ${time}` }
    case 'invalid_response':
      return { badge: '✗ 응답 형식 오류', meta: `HTTP ${result.httpStatus} · ${time}` }
    case 'public_disabled':
      return { badge: '✗ 공개 데모 · AI 진단 비활성', meta: `HTTP ${result.httpStatus} · ${time}` }
    case 'network':
      return { badge: '✗ 연결 오류', meta: `응답 없음 · ${time}` }
    case 'timeout':
      return { badge: '✗ 응답 시간 초과', meta: `응답 없음 · ${time}` }
  }
}

export type StatusTone = 'muted' | 'running' | 'success' | 'warning' | 'error'

export interface ChatStatus {
  text: string // 상태줄 가운데 (예: answered 12.4s)
  tone: StatusTone
  detail: string | null // 상태줄 오른쪽 (예: trace trace-004, no response)
}

function traceDetail(traceId: string | null): string | null {
  return traceId ? `trace ${traceId}` : null
}

/** 마지막 결과의 상태줄 문구 */
export function finishedStatus(result: FinishedResult, elapsedMs: number): ChatStatus {
  const time = formatSeconds(elapsedMs)
  switch (result.kind) {
    case 'ok':
      return result.response.status === 'insufficient_evidence'
        ? { text: `insufficient_evidence ${time}`, tone: 'warning', detail: traceDetail(result.response.trace_id) }
        : { text: `answered ${time}`, tone: 'success', detail: traceDetail(result.response.trace_id) }
    case 'agent_error':
      return { text: `error ${result.httpStatus}`, tone: 'error', detail: traceDetail(result.response.trace_id) }
    case 'http_error':
    case 'public_disabled':
      return {
        text: `error ${result.httpStatus}`,
        tone: 'error',
        detail: result.kind === 'http_error' ? traceDetail(result.traceId) : null,
      }
    case 'invalid_response':
      return { text: 'invalid response', tone: 'error', detail: traceDetail(result.traceId) }
    case 'network':
      return { text: 'network error', tone: 'error', detail: 'no response' }
    case 'timeout':
      return {
        text: `client timeout ${Math.round(result.timeoutMs / 1000)}s`,
        tone: 'error',
        detail: 'no response',
      }
  }
}

/** 결과 도착을 보조기술에 알리는 짧은 문구 (aria-live) */
export function announcement(result: FinishedResult): string {
  switch (requestStateOf(result)) {
    case 'success':
      return '답변이 도착했어요 · answered'
    case 'insufficient':
      return '답변이 도착했어요 · 근거 부족 (insufficient_evidence)'
    default:
      return `요청이 실패했어요 · ${errorLine(result, 0)?.badge.replace('✗ ', '') ?? 'error'}`
  }
}
