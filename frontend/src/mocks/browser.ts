// 개발 서버 전용 MSW 워커. main.tsx가 DEV && VITE_API_MOCK === 'true'일 때만 dynamic import한다.
// 워커 파일(mockServiceWorker.js)은 public/에 두지 않는다(public은 빌드 결과에 그대로 복사되기 때문).
// 개발 서버에서만 vite.config.ts의 플러그인이 node_modules의 msw 워커를 ${base}mockServiceWorker.js로 제공한다.

import { setupWorker } from 'msw/browser'
import { createHandlers } from './handlers'
import { configScenarioFromSearch, scenarioFromSearch } from './scenarios'

export async function startMockWorker(): Promise<void> {
  const base = import.meta.env.BASE_URL
  const worker = setupWorker(
    ...createHandlers({
      base,
      // 요청할 때마다 현재 주소의 ?scenario= 를 읽는다. 주소만 바꾸고 다시 질문하면 된다.
      getScenario: () => scenarioFromSearch(window.location.search),
      getConfigScenario: () => configScenarioFromSearch(window.location.search),
      latency: true,
    }),
  )
  await worker.start({
    serviceWorker: { url: `${base}mockServiceWorker.js`, options: { scope: base } },
    onUnhandledRequest: 'bypass', // 폰트·자산 등 /api가 아닌 요청은 그대로 통과
  })
  console.info(
    '[mock] MSW 사용 중. 주소에 ?scenario=<fixture 이름>, ?config=<ok|slow|error|network|invalid|public|forbidden_plain|forbidden_json>를 붙여 시나리오를 바꿉니다 (README "Mock API" 참고).',
  )
}
