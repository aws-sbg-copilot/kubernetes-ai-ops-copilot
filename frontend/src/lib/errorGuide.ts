// 오류 결과별 안내 (FE-09). sendChat이 분류한 kind와 Agent error.code만 보고 화면 문구를 정한다.
// - Agent 오류(agent_error): 서버가 준 answer를 제목으로 쓰고, error.code별 안내를 덧붙인다.
//   error.message·프레임워크 기본 본문·프록시 HTML 원문은 표시하지 않는다.
// - 프록시 오류(http_error)·형식 오류·네트워크·timeout: 프론트 고정 문구. ChatResponse처럼 꾸미지 않는다.
// - 공개 모드(public_disabled)는 공개 안내 화면으로 연결하므로 여기서 다루지 않는다.
// - 재시도는 같은 질문을 그대로 다시 보내는 것이다. 자동 재시도는 하지 않는다.
//   VALIDATION_ERROR(질문을 고쳐야 함)·FORBIDDEN_NAMESPACE(Namespace 설정 문제)는 재시도를 주지 않는다.

import type { ChatResult } from '../api/chat'
import type { ErrorCode } from '../api/types'

export type ErrorTone = 'error' | 'warning'

export interface ErrorGuide {
  tone: ErrorTone
  title: string
  hints: string[]
  retryable: boolean
}

export type GuidedErrorResult = Exclude<ChatResult, { kind: 'ok' | 'aborted' | 'public_disabled' }>

export const NETWORK_ERROR_TEXT = '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'
export const TIMEOUT_ERROR_TEXT = '응답 대기 시간이 초과되었습니다. 다시 시도해 주세요.'
export const INVALID_RESPONSE_TEXT = '서버 응답 형식이 올바르지 않습니다. 잠시 후 다시 시도해 주세요.'
export const PARTIAL_RESULT_HINT = '아래 Tool 이력과 근거는 실패 전까지 실제로 확인된 내용이에요.'

const REPORT_HINT = '계속되면 trace_id와 함께 팀에 알려 주세요.'

const AGENT_ERROR_HINTS: Record<ErrorCode, { hint: string; retryable: boolean; tone?: ErrorTone }> = {
  FORBIDDEN_NAMESPACE: {
    hint: '분석 대상 Namespace가 서버 설정과 맞지 않아요. 페이지를 새로고침해 Namespace를 다시 확인해 주세요.',
    retryable: false,
  },
  VALIDATION_ERROR: { hint: '질문 내용을 확인하고 고친 뒤 다시 보내 주세요.', retryable: false },
  TOO_MANY_REQUESTS: {
    hint: '자동으로 다시 보내지 않아요. 잠시 후 다시 시도를 눌러 주세요.',
    retryable: true,
    tone: 'warning',
  },
  NOT_FOUND: { hint: `화면과 서버의 API 경로가 맞지 않을 수 있어요. ${REPORT_HINT}`, retryable: true },
  METHOD_NOT_ALLOWED: { hint: `화면과 서버의 API 설정이 맞지 않을 수 있어요. ${REPORT_HINT}`, retryable: true },
  UNSUPPORTED_MEDIA_TYPE: { hint: `화면과 서버의 요청 형식이 맞지 않을 수 있어요. ${REPORT_HINT}`, retryable: true },
  INTERNAL_ERROR: { hint: `서버 내부에서 오류가 발생했어요. ${REPORT_HINT}`, retryable: true },
  LLM_UNAVAILABLE: { hint: 'AI 분석 서비스에 일시적으로 연결할 수 없어요.', retryable: true },
  MCP_UNAVAILABLE: { hint: 'Kubernetes 조회 서비스에 일시적으로 연결할 수 없어요.', retryable: true },
  REQUEST_TIMEOUT: { hint: '서버의 분석 제한 시간을 넘었어요. 질문 범위를 좁히면 도움이 될 수 있어요.', retryable: true },
}

export function errorGuide(result: GuidedErrorResult): ErrorGuide {
  switch (result.kind) {
    case 'agent_error': {
      const { answer, error, evidence, tool_calls } = result.response
      const entry = AGENT_ERROR_HINTS[error.code]
      const hints = [entry.hint]
      if (evidence.length > 0 || tool_calls.length > 0) hints.push(PARTIAL_RESULT_HINT)
      return { tone: entry.tone ?? 'error', title: answer, hints, retryable: entry.retryable }
    }
    case 'http_error':
      // Nginx·ALB 등 Agent 밖 오류. 403이어도 FORBIDDEN_NAMESPACE로 보지 않는다. 본문 원문은 보여주지 않는다.
      return {
        tone: 'error',
        title: NETWORK_ERROR_TEXT,
        hints: [`중간 서버가 Agent 응답이 아닌 오류를 돌려줬어요 (HTTP ${result.httpStatus}).`],
        retryable: true,
      }
    case 'invalid_response':
      return {
        tone: 'error',
        title: INVALID_RESPONSE_TEXT,
        hints: ['응답을 해석할 수 없어 결과를 표시하지 않아요.'],
        retryable: true,
      }
    case 'network':
      return { tone: 'error', title: NETWORK_ERROR_TEXT, hints: [], retryable: true }
    case 'timeout':
      return {
        tone: 'error',
        title: TIMEOUT_ERROR_TEXT,
        hints: [`${Math.round(result.timeoutMs / 1000)}초 동안 응답을 받지 못했어요.`],
        retryable: true,
      }
  }
}
