// Vitest용 MSW 서버. 브라우저와 같은 handlers.ts를 쓴다.
// 사용하는 테스트 파일에서 listen/resetHandlers/close를 직접 호출한다.
// 시나리오는 server.use(chatScenarioHandler('이름'))으로 바꾼다.

import { setupServer } from 'msw/node'
import { createHandlers } from './handlers'

export const server = setupServer(...createHandlers())
