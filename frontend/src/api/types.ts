// Frontend ↔ Agent API 타입. 기준: docs/contracts.md 2장.
// enum 값은 런타임 검증(validate.ts)에서도 쓰도록 const 배열로 정의하고 타입은 배열에서 도출한다.

export const CHAT_STATUSES = ['answered', 'insufficient_evidence', 'error'] as const
export type ChatStatus = (typeof CHAT_STATUSES)[number]

// MCP Tool 정확히 6개 (contracts.md 3.1)
export const TOOL_NAMES = [
  'list_pods',
  'get_pod',
  'get_pod_logs',
  'list_events',
  'get_deployment',
  'get_replicasets',
] as const
export type ToolName = (typeof TOOL_NAMES)[number]

export const TOOL_STATUSES = ['success', 'error'] as const
export type ToolStatus = (typeof TOOL_STATUSES)[number]

// Agent HTTP 공통 오류 (contracts.md 「Agent 공통 오류 응답 및 상태 구분」의 9종 + 429).
// 429 TOO_MANY_REQUESTS는 Agent 담당이 정한 코드이며 contracts.md 표에는 아직 반영되지 않았다
// (합성 fixture: chat_error_429).
// MCP Tool 실행 오류 코드(INVALID_ARGUMENT 등)와 별개다.
export const ERROR_CODES = [
  'FORBIDDEN_NAMESPACE', // 403
  'NOT_FOUND', // 404 (HTTP 경로)
  'METHOD_NOT_ALLOWED', // 405
  'UNSUPPORTED_MEDIA_TYPE', // 415
  'VALIDATION_ERROR', // 422
  'TOO_MANY_REQUESTS', // 429 (동시 분석 1개 초과)
  'INTERNAL_ERROR', // 500
  'LLM_UNAVAILABLE', // 502
  'MCP_UNAVAILABLE', // 503
  'REQUEST_TIMEOUT', // 504
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

// POST /api/chat 요청. namespace는 /api/config의 target_namespace를 그대로 쓴다(하드코딩 금지).
export interface ChatRequest {
  question: string
  namespace: string
}

export type EvidenceValue = string | number | boolean | null

export interface Evidence {
  tool: ToolName
  resource: string
  field: string
  value: EvidenceValue
}

export interface ToolCall {
  tool: ToolName
  status: ToolStatus
}

export interface ApiErrorDetail {
  code: ErrorCode
  message: string
}

interface ChatResponseBase {
  trace_id: string
  answer: string
  evidence: Evidence[]
  tool_calls: ToolCall[]
}

// HTTP 200: answered / insufficient_evidence, error 필드 없음
export interface AnalysisChatResponse extends ChatResponseBase {
  status: Exclude<ChatStatus, 'error'>
  error?: never
}

// non-2xx: status="error"와 error 필드. 5xx에서도 evidence/tool_calls가 비어 있지 않을 수 있다.
export interface ErrorChatResponse extends ChatResponseBase {
  status: 'error'
  error: ApiErrorDetail
}

export type ChatResponse = AnalysisChatResponse | ErrorChatResponse

// GET /api/config 응답. ChatResponse로 감싸지 않는다.
export interface ConfigResponse {
  target_namespace: string
}
