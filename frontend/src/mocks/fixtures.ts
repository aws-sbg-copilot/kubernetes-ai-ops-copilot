// 개발용 Mock(MSW)과 테스트가 함께 쓰는 fixture 로더.
// tests/contracts/fixtures/의 Agent HTTP fixture를 원본 그대로 불러온다(복사본 없음).
//
// - src/mocks/는 개발 전용이다. main.tsx가 DEV && VITE_API_MOCK일 때만 dynamic import하므로
//   프로덕션 번들에는 들어가지 않는다(tests/distNoMock.test.ts로 확인).
// - import.meta.glob을 쓰므로 tsc가 frontend/ 밖 파일을 직접 읽지 않는다.
//   frontend/만 복사하는 Docker 빌드에서는 매칭 파일이 없어 빈 목록이 될 뿐 빌드가 깨지지 않는다.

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

export function findFixture(name: string): LoadedFixture | undefined {
  return agentFixtures.find((f) => f.name === name)
}
