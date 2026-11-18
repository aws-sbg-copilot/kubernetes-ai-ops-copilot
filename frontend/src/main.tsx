import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/ibm-plex-sans-kr/400.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

function render(): void {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

// Mock API(MSW)는 개발 서버 + VITE_API_MOCK=true(npm run dev:mock)일 때만 켠다.
// 프로덕션 빌드에서는 import.meta.env.DEV가 false로 바뀌어 이 분기 전체(dynamic import 포함)가 번들에서 빠진다.
if (import.meta.env.DEV && import.meta.env.VITE_API_MOCK === 'true') {
  import('./mocks/browser')
    .then(({ startMockWorker }) => startMockWorker())
    // Mock을 못 켜도 화면은 띄운다. 이때 /api 요청은 Vite 프록시(실제 Agent)로 간다.
    .catch((error: unknown) => console.error('[mock] MSW 시작 실패', error))
    .finally(render)
} else {
  render()
}
