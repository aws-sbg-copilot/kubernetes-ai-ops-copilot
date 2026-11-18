// 테스트 전용: fixture를 ChatResponse로 검증해 꺼내는 헬퍼.
// *.test.ts(x)에서만 import한다. 앱 코드(src/main.tsx에서 도달하는 파일)에서 import하면 안 된다.
// fixture 로딩 자체는 개발용 Mock과 같은 src/mocks/fixtures.ts를 쓴다.

import type { ChatResponse } from '../api/types'
import { validateChatResponse } from '../api/validate'
import { agentFixtures, findFixture, type AgentHttpFixture } from '../mocks/fixtures'

export { agentFixtures }
export type { AgentHttpFixture, LoadedFixture } from '../mocks/fixtures'

/**
 * 화면 개발·테스트용: 이름으로 fixture를 찾아 response를 ChatResponse로 검증해 돌려준다.
 * 계약에 맞지 않으면 예외를 던진다.
 */
export function getChatFixture(name: string): AgentHttpFixture<ChatResponse> {
  const fixture = findFixture(name)
  if (!fixture) throw new Error(`fixture 없음: ${name}`)
  const result = validateChatResponse(fixture.response, fixture.http_status)
  if (!result.ok) throw new Error(`${fixture.file}: ${result.errors.join('; ')}`)
  return { ...fixture, response: result.value }
}
