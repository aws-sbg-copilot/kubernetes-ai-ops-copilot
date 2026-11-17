// 브라우저가 요청하는 동일 출처 URL. 경로 접두사는 빌드 시 Vite base(BASE_PATH)에서만 온다.
// 호스트·포트·접두사를 여기에 적지 않는다. base 인자는 테스트용이며 앱 코드는 생략한다.
// base는 '/'로 시작하고 '/'로 끝난다 (vite.config.ts에서 검사).

export type ApiEndpoint = 'chat' | 'config'

/** 예: base '/' → /api/chat, base '/team/' → /team/api/chat */
export function apiUrl(endpoint: ApiEndpoint, base: string = import.meta.env.BASE_URL): string {
  return `${base}api/${endpoint}`
}

/** 예: base '/' → /game/, base '/team/' → /team/game/ */
export function gameUrl(base: string = import.meta.env.BASE_URL): string {
  return `${base}game/`
}
