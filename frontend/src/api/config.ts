// GET /api/config 호출 모듈. 분석 대상 Namespace(target_namespace)를 받는다 (docs/contracts.md 「Namespace 조회」, 2.8).
// 결과를 kind로 구분해 돌려준다(예외를 던지지 않음).
//   ok         200 + application/json + target_namespace 검증 통과
//   public     403 + X-Kubot-Public-Mode: 1. 공개 listener(8080)의 /api/ 차단 → 공개 데모 모드.
//              재조회해도 바뀌지 않으므로 재조회하지 않는다 (docs/deployment.md 3절).
//   failed     그 밖의 non-2xx(표식 없는 403·Agent 403 JSON 포함)·HTML·Content-Type 불일치·
//              JSON 파싱 실패·검증 실패·네트워크·타임아웃
//   aborted    호출한 쪽이 signal로 취소 (화면 정리 등)
// 실패해도 demo/default 같은 임의 기본값으로 대체하지 않는다.

import { apiUrl } from '../lib/url'
import { fetchText, isJsonContentType, isPublicModeResponse, parseJson } from './http'
import { validateConfigResponse } from './validate'

// config는 LLM·MCP·Kubernetes를 호출하지 않고 설정값만 돌려주므로 chat(70초)보다 짧게 둔다.
export const CONFIG_TIMEOUT_MS = 10_000

export type ConfigFailureReason =
  | 'http'
  | 'content_type'
  | 'json_parse'
  | 'schema'
  | 'network'
  | 'timeout'

export type ConfigResult =
  | { kind: 'ok'; targetNamespace: string }
  | { kind: 'public'; httpStatus: 403 }
  | { kind: 'failed'; reason: ConfigFailureReason; httpStatus: number | null }
  | { kind: 'aborted' }

export interface GetConfigOptions {
  signal?: AbortSignal
  /** 테스트용. 기본 CONFIG_TIMEOUT_MS */
  timeoutMs?: number
}

export async function getConfig(options: GetConfigOptions = {}): Promise<ConfigResult> {
  const result = await fetchText(
    apiUrl('config'),
    { method: 'GET', headers: { Accept: 'application/json' } },
    { signal: options.signal, timeoutMs: options.timeoutMs ?? CONFIG_TIMEOUT_MS },
  )
  if (result.kind === 'aborted') return result
  if (result.kind === 'network' || result.kind === 'timeout') {
    return { kind: 'failed', reason: result.kind, httpStatus: null }
  }

  const { status, headers, text } = result
  if (isPublicModeResponse(status, headers)) return { kind: 'public', httpStatus: 403 }
  if (status !== 200) return { kind: 'failed', reason: 'http', httpStatus: status }
  if (!isJsonContentType(headers.get('Content-Type'))) {
    return { kind: 'failed', reason: 'content_type', httpStatus: status }
  }
  const parsed = parseJson(text)
  if (!parsed.ok) return { kind: 'failed', reason: 'json_parse', httpStatus: status }
  const validated = validateConfigResponse(parsed.value)
  if (!validated.ok) return { kind: 'failed', reason: 'schema', httpStatus: status }
  return { kind: 'ok', targetNamespace: validated.value.target_namespace }
}
