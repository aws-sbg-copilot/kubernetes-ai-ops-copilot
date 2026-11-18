// /api/chat·/api/config 호출이 함께 쓰는 fetch 헬퍼.
// 응답 본문까지 텍스트로 받고, 받지 못한 경우를 network / timeout / aborted로 구분한다(예외를 던지지 않음).

export type FetchTextResult =
  | { kind: 'response'; status: number; headers: Headers; text: string }
  | { kind: 'network' }
  | { kind: 'timeout'; timeoutMs: number }
  | { kind: 'aborted' }

export interface FetchTextOptions {
  /** 호출한 쪽의 취소 신호. 취소되면 kind: 'aborted' */
  signal?: AbortSignal
  timeoutMs: number
}

/** 'application/json', 'application/json; charset=utf-8' 등. 대소문자 무시. */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false
  return contentType.split(';')[0].trim().toLowerCase() === 'application/json'
}

// 공개 listener(Nginx 8080)가 /api/ 차단 응답에 붙이는 표식 (Infra 합의, docs/deployment.md 3절).
// HTTP 403 + 이 헤더 값이 정확히 '1'일 때만 공개 모드로 본다. 헤더 없는 403은 공개 모드가 아니다.
export const PUBLIC_MODE_HEADER = 'X-Kubot-Public-Mode'

export function isPublicModeResponse(status: number, headers: Headers): boolean {
  return status === 403 && headers.get(PUBLIC_MODE_HEADER)?.trim() === '1'
}

export type ParsedJson = { ok: true; value: unknown } | { ok: false }

export function parseJson(text: string): ParsedJson {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

export async function fetchText(
  url: string,
  init: RequestInit,
  { signal: callerSignal, timeoutMs }: FetchTextOptions,
): Promise<FetchTextResult> {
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
    const response = await fetch(url, { ...init, signal: controller.signal })
    // 본문까지 받아야 끝난다. 본문을 받는 도중의 timeout·끊김도 아래 catch에서 구분한다.
    const text = await response.text()
    return { kind: 'response', status: response.status, headers: response.headers, text }
  } catch {
    if (timedOut) return { kind: 'timeout', timeoutMs }
    if (callerSignal?.aborted) return { kind: 'aborted' }
    return { kind: 'network' }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}
