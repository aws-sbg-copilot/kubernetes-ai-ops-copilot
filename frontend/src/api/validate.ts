// 외부 JSON이 ChatResponse 계약(docs/contracts.md 2장)을 지키는지 런타임에 확인한다.
// TypeScript 타입은 컴파일 때만 존재하므로 enum 값·필드 타입은 여기서 직접 검사한다.
// 앱 코드에 포함되는 파일이므로 tests/ 경로를 import하지 않는다.

import {
  CHAT_STATUSES,
  ERROR_CODES,
  TOOL_NAMES,
  TOOL_STATUSES,
  type ChatResponse,
  type ConfigResponse,
} from './types'

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] }

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

function isEvidenceValue(value: unknown): boolean {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
}

function checkEvidence(item: unknown, path: string, errors: string[]): void {
  if (!isObject(item)) {
    errors.push(`${path}: 객체가 아님`)
    return
  }
  if (!isOneOf(TOOL_NAMES, item.tool)) errors.push(`${path}.tool: 허용되지 않은 Tool 이름`)
  if (typeof item.resource !== 'string') errors.push(`${path}.resource: 문자열이 아님`)
  if (typeof item.field !== 'string') errors.push(`${path}.field: 문자열이 아님`)
  if (!('value' in item)) errors.push(`${path}.value: 누락`)
  else if (!isEvidenceValue(item.value)) {
    errors.push(`${path}.value: string | number | boolean | null 이 아님`)
  }
}

function checkToolCall(item: unknown, path: string, errors: string[]): void {
  if (!isObject(item)) {
    errors.push(`${path}: 객체가 아님`)
    return
  }
  if (!isOneOf(TOOL_NAMES, item.tool)) errors.push(`${path}.tool: 허용되지 않은 Tool 이름`)
  if (!isOneOf(TOOL_STATUSES, item.status)) errors.push(`${path}.status: success/error가 아님`)
}

function checkArray(
  body: JsonObject,
  key: 'evidence' | 'tool_calls',
  checkItem: (item: unknown, path: string, errors: string[]) => void,
  errors: string[],
): void {
  const list = body[key]
  if (!Array.isArray(list)) {
    errors.push(`${key}: 배열이 아님`)
    return
  }
  list.forEach((item, i) => checkItem(item, `${key}[${i}]`, errors))
}

function checkErrorDetail(error: unknown, errors: string[]): void {
  if (!isObject(error)) {
    errors.push('error: 객체가 아님')
    return
  }
  if (!isOneOf(ERROR_CODES, error.code)) errors.push('error.code: 정의되지 않은 오류 코드')
  if (typeof error.message !== 'string' || error.message.length === 0) {
    errors.push('error.message: 비어 있지 않은 문자열이 아님')
  }
}

/**
 * Agent의 /api/chat 응답 본문을 검증한다.
 * @param body JSON 파싱 결과 (신뢰하지 않음)
 * @param httpStatus 응답 HTTP 상태 코드. status·error 짝 검사에 쓴다.
 */
export function validateChatResponse(
  body: unknown,
  httpStatus: number,
): ValidationResult<ChatResponse> {
  const errors: string[] = []

  if (!isObject(body)) {
    return { ok: false, errors: ['응답 본문이 JSON 객체가 아님'] }
  }

  if (typeof body.trace_id !== 'string' || body.trace_id.length === 0) {
    errors.push('trace_id: 비어 있지 않은 문자열이 아님')
  }
  if (!isOneOf(CHAT_STATUSES, body.status)) {
    errors.push('status: answered/insufficient_evidence/error가 아님')
  }
  if (typeof body.answer !== 'string') errors.push('answer: 문자열이 아님')
  checkArray(body, 'evidence', checkEvidence, errors)
  checkArray(body, 'tool_calls', checkToolCall, errors)

  // HTTP 상태와 status·error의 짝
  const isSuccessHttp = httpStatus >= 200 && httpStatus < 300
  const hasError = 'error' in body && body.error !== undefined

  if (isSuccessHttp) {
    if (body.status === 'error') errors.push(`status: HTTP ${httpStatus}인데 error`)
    if (hasError) errors.push(`error: HTTP ${httpStatus} 응답에 error가 있음`)
  } else {
    if (body.status !== 'error') errors.push(`status: HTTP ${httpStatus}인데 error가 아님`)
    if (!hasError) errors.push(`error: HTTP ${httpStatus} 응답에 error가 없음`)
    else checkErrorDetail(body.error, errors)
    if (typeof body.answer === 'string' && body.answer.length === 0) {
      errors.push('answer: 오류 응답의 answer가 비어 있음')
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: body as unknown as ChatResponse }
}

/**
 * GET /api/config 응답 본문을 검증한다 (docs/contracts.md 「Namespace 조회」).
 * target_namespace는 비어 있지 않고 공백만도 아닌 문자열이어야 한다. 값은 바꾸지 않고 그대로 쓴다.
 * 다른 필드는 무시한다.
 */
export function validateConfigResponse(body: unknown): ValidationResult<ConfigResponse> {
  if (!isObject(body)) return { ok: false, errors: ['응답 본문이 JSON 객체가 아님'] }
  const value = body.target_namespace
  if (typeof value !== 'string') return { ok: false, errors: ['target_namespace: 문자열이 아님'] }
  if (value.trim().length === 0) {
    return { ok: false, errors: ['target_namespace: 비어 있거나 공백만 있음'] }
  }
  return { ok: true, value: { target_namespace: value } }
}
