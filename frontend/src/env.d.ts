/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'true'이고 개발 서버일 때만 MSW Mock API를 켠다. `npm run dev:mock`이 설정한다. */
  readonly VITE_API_MOCK?: string
}
