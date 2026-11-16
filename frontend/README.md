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

- 아래는 **현재 로컬 개발 설정**입니다. 배포 시에는 base path를 반영한 `/container-1/api/...`로 변경해야 합니다.
- 개발 서버는 `/api/*` 요청을 **경로를 바꾸지 않고**(rewrite 없음) Agent API로 전달합니다.
  예: `/api/chat` → `http://localhost:8000/api/chat`
- 대상 주소는 기본 `http://localhost:8000`이며 `API_PROXY_TARGET` 환경변수로 바꿀 수 있습니다.

  ```bash
  API_PROXY_TARGET=http://localhost:9000 npm run dev
  ```

- `tests/viteProxy.test.ts`가 실제 `vite.config.ts`로 dev 서버를 띄워 경로 보존을 검증합니다.

## Docker로 실행

node로 빌드한 정적 파일을 nginx로 서빙하고, `/api` 요청은 `agent-api:8001`로 경로 그대로 프록시한다 (`nginx.conf`).

```bash
docker build -t frontend:dev .
docker network create kubot-net

# agent-api를 먼저 같은 네트워크에 띄워야 한다 (nginx가 시작할 때 agent-api 주소를 찾음)
docker run --rm --name agent-api --network kubot-net \
  -e LLM_MODEL=synthetic-model -e TARGET_NAMESPACE=demo agent-api:dev
docker run --rm --name frontend --network kubot-net -p 8080:8080 frontend:dev

curl localhost:8080/api/config   # agent-api 응답이 오면 프록시 정상
```

- `nginxinc/nginx-unprivileged` 기반, UID 10001로 실행 (gid 0은 이미지 설계상 정상)
- 로컬 개발(vite) 프록시 기본값은 `localhost:8000`, 컨테이너 환경은 `agent-api:8001`

## 테스트 구성

- 환경: jsdom, setup: `src/test/setup.ts` (`@testing-library/jest-dom` matcher 등록)
- 컴포넌트 테스트: `src/**/*.test.tsx`
- 설정/Node 테스트: `tests/` (`tsconfig.node.json`에 포함)

## 비밀값

`.env`, `.env.*`는 루트 `.gitignore`에서 제외됩니다. 프록시 대상 주소 외에 프론트엔드가 필요로 하는 비밀값은 없습니다.

## 3·4주차 배포 인수인계 (후속 구현)

[공유 배포 기준](../docs/deployment.md)에 따라 Vite 빌드 base는 `/container-1/`, config/chat URL은 그 아래에 둡니다. 현재 App의 `namespace=null`과 API TODO, nginx.conf의 루트 프록시는 아직 이 설계를 구현한 상태가 아닙니다. 설정 응답을 표시·전송하고, 조회 전 전송 차단과 재시도를 구현합니다.

Nginx 공개 8080은 게임·정적 안내·health를 제공하고 API는 403으로 거부합니다. 비공개 8081은 port-forward 전용이며 Agent API를 중계합니다. Kubernetes의 Agent upstream은 Service 8000(컨테이너 8001)입니다. 현재 Docker 단독 실행의 `agent-api:8001`은 컨테이너 직접 주소이므로 구분합니다.

게임 `/container-1/game/`와 WS/config 라우팅, JSON이 아닌 프록시 오류를 처리해야 합니다. 공개 API 차단과 비공개 API 동작은 별도로 검증합니다.
