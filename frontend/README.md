# Frontend — Kubernetes AI Ops Copilot

React + TypeScript(strict) + Vite + Tailwind CSS v4. 패키지 매니저는 **npm**(`package-lock.json`)입니다.

## 시작

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
```

## 스크립트 (CI에서 사용)

| 명령 | 용도 |
| --- | --- |
| `npm run dev` | Vite 개발 서버 |
| `npm test` | Vitest 1회 실행 (`vitest run`, CI용) |
| `npm run test:watch` | Vitest watch 모드 |
| `npm run build` | 타입 검사(`tsc -b`) + 프로덕션 빌드 → `dist/` |
| `npm run lint` | ESLint |

CI 권장 순서: `npm ci` → `npm run lint` → `npm test` → `npm run build`

## `/api` 프록시

- 브라우저 코드는 항상 상대 경로 `fetch('/api/chat', ...)`로 호출합니다.
- 개발 서버는 `/api/*` 요청을 **경로를 바꾸지 않고**(rewrite 없음) Agent API로 전달합니다.
  예: `/api/chat` → `http://localhost:8000/api/chat`
- 대상 주소는 기본 `http://localhost:8000`이며 `API_PROXY_TARGET` 환경변수로 바꿀 수 있습니다.

  ```bash
  API_PROXY_TARGET=http://localhost:9000 npm run dev
  ```

- `tests/viteProxy.test.ts`가 실제 `vite.config.ts`로 dev 서버를 띄워 경로 보존을 검증합니다.

## 테스트 구성

- 환경: jsdom, setup: `src/test/setup.ts` (`@testing-library/jest-dom` matcher 등록)
- 컴포넌트 테스트: `src/**/*.test.tsx`
- 설정/Node 테스트: `tests/` (`tsconfig.node.json`에 포함)

## 비밀값

`.env`, `.env.*`는 루트 `.gitignore`에서 제외됩니다. 프록시 대상 주소 외에 프론트엔드가 필요로 하는 비밀값은 없습니다.
