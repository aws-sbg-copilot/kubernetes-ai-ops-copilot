// 테스트 전용: tests/contracts/fixtures/의 Agent HTTP fixture를 원본 그대로 불러온다(복사본 없음).
// *.test.ts(x)에서만 import한다. 앱 코드(src/main.tsx에서 도달하는 파일)에서 import하면 안 된다.
//
// import.meta.glob을 쓰는 이유:
// - *.json만 대상이라 .gitkeep이 자동 제외되고, fixture가 늘어도 이 파일을 고칠 필요가 없다.
// - 정적 JSON import와 달리 tsc가 frontend/ 밖 파일을 직접 읽지 않으므로,
//   frontend/만 복사하는 Docker 빌드의 `tsc -b`가 깨지지 않는다.

import type { ChatResponse } from '../api/types'
import { validateChatResponse } from '../api/validate'

// fixture 파일 형식. request는 null이거나 일부러 잘못된 값(타입 오류·추가 필드·누락)일 수 있어 unknown.
export interface AgentHttpFixture<TResponse = unknown> {
  name: string
  http_status: number
  request: unknown
  request_meta?: unknown
  response: TResponse
}

export interface LoadedFixture extends AgentHttpFixture {
  file: string // 예: oomkilled_diagnosis.json
}

const modules = import.meta.glob<unknown>('../../../tests/contracts/fixtures/*.json', {
  eager: true,
  import: 'default',
})

function toFixture(path: string, raw: unknown): LoadedFixture {
  const file = path.split('/').pop() ?? path
  if (typeof raw !== 'object' || raw === null) throw new Error(`${file}: 객체가 아님`)
  const f = raw as Record<string, unknown>
  if (typeof f.name !== 'string') throw new Error(`${file}: name이 문자열이 아님`)
  if (typeof f.http_status !== 'number') throw new Error(`${file}: http_status가 숫자가 아님`)
  if (!('request' in f)) throw new Error(`${file}: request 누락`)
  if (!('response' in f)) throw new Error(`${file}: response 누락`)
  return {
    file,
    name: f.name,
    http_status: f.http_status,
    request: f.request,
    request_meta: f.request_meta,
    response: f.response,
  }
}

/** 모든 fixture (파일명 순). response는 검증 전 원본(unknown). */
export const agentFixtures: readonly LoadedFixture[] = Object.entries(modules)
  .map(([path, raw]) => toFixture(path, raw))
  .sort((a, b) => a.file.localeCompare(b.file))

/**
 * 화면 개발·테스트용: 이름으로 fixture를 찾아 response를 ChatResponse로 검증해 돌려준다.
 * 계약에 맞지 않으면 예외를 던진다.
 */
export function getChatFixture(name: string): AgentHttpFixture<ChatResponse> {
  const fixture = agentFixtures.find((f) => f.name === name)
  if (!fixture) throw new Error(`fixture 없음: ${name}`)
  const result = validateChatResponse(fixture.response, fixture.http_status)
  if (!result.ok) throw new Error(`${fixture.file}: ${result.errors.join('; ')}`)
  return { ...fixture, response: result.value }
}
