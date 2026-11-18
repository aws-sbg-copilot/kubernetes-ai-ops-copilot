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
| `npm run dev` | Vite 개발 서버 (`/api`는 실제 Agent로 프록시) |
| `npm run dev:mock` | Vite 개발 서버 + Mock API(MSW). Agent 없이 fixture로 화면 개발 |
| `npm test` | Vitest 1회 실행 (`vitest run`, CI용) |
| `npm run test:watch` | Vitest watch 모드 |
| `npm run build` | 타입 검사(`tsc -b`) + 프로덕션 빌드 → `dist/` |
| `npm run lint` | ESLint |

CI 권장 순서: `npm ci` → `npm run lint` → `npm test` → `npm run build`

## Base path (`BASE_PATH`)

배포에서는 화면이 `/container-1/` 아래에서 열립니다([배포 기준](../docs/deployment.md) 3절). Vite `base`는 **빌드 시점** 환경변수 `BASE_PATH`로 정합니다.

| BASE_PATH | 화면·자산 | API | 게임 링크 |
| --- | --- | --- | --- |
| 없음 (기본 `/`) | `/`, `/assets/...` | `/api/chat`, `/api/config` | `/game/` |
| `/container-1/` | `/container-1/`, `/container-1/assets/...` | `/container-1/api/chat`, `/container-1/api/config` | `/container-1/game/` |

```bash
BASE_PATH=/container-1/ npm run build   # dist/index.html이 /container-1/assets/...를 참조
BASE_PATH=/container-1/ npm run dev     # http://localhost:5173/container-1/
```

- 값은 `/`로 시작하고 `/`로 끝나야 합니다. 아니면(`/container-1`, `container-1/`, `//` 등) 빌드·dev 서버 시작이 실패합니다.
- 빌드 시점 값이라 **컨테이너 env로는 이미 만든 번들이 바뀌지 않습니다.** 다른 base가 필요하면 다시 빌드합니다.
- 앱 코드는 경로를 직접 쓰지 않고 `src/lib/url.ts`의 `apiUrl('chat' | 'config')`, `gameUrl()`만 사용합니다. 이 헬퍼가 `import.meta.env.BASE_URL`(= base)을 붙입니다.
- Windows Git Bash에서는 `/container-1/`이 Windows 경로로 바뀌므로 `MSYS_NO_PATHCONV=1 BASE_PATH=/container-1/ npm run build`처럼 실행합니다.
- `frontend/Dockerfile`은 아직 `BASE_PATH` 빌드 인자를 받지 않습니다(후속 이슈). 지금 `docker build`는 base `/`로 빌드됩니다.

## `/api` 프록시 (로컬 개발)

- 개발 서버는 `${base}api/*` 요청을 Agent API로 전달합니다. **base 부분만 지우고 `/api`는 그대로** 둡니다.
  - base `/`: `/api/chat` → `http://localhost:8000/api/chat` (rewrite 없음)
  - base `/container-1/`: `/container-1/api/chat` → `http://localhost:8000/api/chat` (배포 Nginx가 prefix를 제거하는 동작과 같음)
- 대상 주소는 기본 `http://localhost:8000`이며 `API_PROXY_TARGET` 환경변수로 바꿀 수 있습니다.

  ```bash
  API_PROXY_TARGET=http://localhost:9000 npm run dev
  ```

- `tests/viteProxy.test.ts`가 실제 `vite.config.ts`로 dev 서버를 띄워 base 유무별 경로 전달을 검증합니다.
- 로컬 dev 서버에는 게임(`/game/`) 프록시가 없습니다.

## Mock API (MSW)

Agent 없이 `tests/contracts/fixtures/`의 응답(HTTP 상태 + 본문)을 그대로 재현합니다.

```bash
npm run dev:mock                      # http://localhost:5173  (기본 시나리오: oomkilled_diagnosis)
BASE_PATH=/container-1/ npm run dev:mock   # http://localhost:5173/container-1/
```

- **켜지는 조건:** 개발 서버이고 `VITE_API_MOCK=true`일 때만 동작합니다. `npm run dev:mock`(= `vite --mode mock`)이 이 값을 켭니다. 기본 `npm run dev`는 꺼져 있어 `/api`가 실제 Agent(`API_PROXY_TARGET`, 기본 `http://localhost:8000`)로 갑니다.
- **실제 Agent에 연결:** Mock을 끄고 `npm run dev`로 실행합니다. 주소가 다르면 `API_PROXY_TARGET=http://localhost:9000 npm run dev`.
- **시나리오 전환:** 페이지 주소에 `?scenario=<이름>`을 붙이고 다시 질문합니다. 요청할 때마다 현재 주소를 읽으므로 새로고침하지 않아도 됩니다. 모르는 이름이면 콘솔 경고 후 기본 시나리오로 응답합니다.
  - fixture 이름 (파일명에서 `.json`을 뺀 것): 예 `?scenario=insufficient_evidence`, `?scenario=chat_error_502_with_progress`, `?scenario=forbidden_namespace`
  - 합성 시나리오 (`src/mocks/scenarios.ts`, fixture에 없는 Agent 밖 응답):

    | 이름 | 응답 | `sendChat` 결과 |
    | --- | --- | --- |
    | `proxy_html_403` / `proxy_html_502` / `proxy_html_504` | Nginx식 HTML 오류 | `http_error` |
    | `proxy_empty_502` | 빈 본문 502 | `http_error` |
    | `public_mode_403` | HTML 403 + `X-Kubot-Public-Mode: 1` | `public_disabled` |
    | `invalid_json_200` | 200 + 깨진 JSON | `invalid_response` (`json_parse`) |
    | `invalid_schema_200` | 200 + 계약 위반 JSON | `invalid_response` (`schema`) |
    | `html_200` | 200 + HTML | `invalid_response` (`content_type`) |
    | `network_error` | 연결 실패 | `network` |
    | `no_response` | 응답 없음 (70초 뒤 timeout) | `timeout` |
- **config 시나리오 전환:** `GET /api/config`는 `?config=<이름>`으로 바꿉니다. `?scenario=`와 함께 쓸 수 있습니다(예: `?config=slow&scenario=chat_error_504`). config는 페이지를 열 때 조회하므로 주소를 바꾼 뒤 **새로고침**합니다.

    | 이름 | 응답 | 화면 |
    | --- | --- | --- |
    | `ok` (기본) | 200 `{"target_namespace": "demo"}` (합성 값) | `namespace: demo`, 전송 가능 |
    | `slow` | 3초 뒤 `ok`와 같은 응답 | 조회 중 → 성공 (로딩 화면 확인용) |
    | `error` | Nginx식 HTML 502 | 실패 + 다시 시도 |
    | `network` | 연결 실패 | 실패 + 다시 시도 |
    | `invalid` | 200 `{"target_namespace": "   "}` | 실패 + 다시 시도 |
    | `public` | HTML 403 + `X-Kubot-Public-Mode: 1` (공개 listener 차단) | 공개 데모 모드 |
    | `forbidden_plain` | 표식 없는 HTML 403 | 실패 + 다시 시도 (공개 모드 아님) |
    | `forbidden_json` | Agent 403 JSON (`FORBIDDEN_NAMESPACE`) | 실패 + 다시 시도 (공개 모드 아님) |
- Mock 응답에는 실제처럼 짧은 지연이 들어가 로딩 화면을 볼 수 있습니다.
- **프로덕션 빌드에는 포함되지 않습니다.** `src/mocks/`는 `main.tsx`의 `DEV && VITE_API_MOCK` 조건 안에서만 dynamic import되고, 워커 파일(`mockServiceWorker.js`)은 `public/`에 두지 않고 개발 서버 플러그인(`vite.config.ts`)이 `${base}mockServiceWorker.js`로 제공합니다. `tests/distNoMock.test.ts`가 빌드 결과를 검사합니다.
- 브라우저에 이전 워커가 남아 Mock이 계속 응답하면 개발자 도구 → Application → Service Workers에서 Unregister합니다.

### 분석 대상 Namespace (`src/api/config.ts`, `src/hooks/useNamespaceConfig.ts`)

페이지를 열면 맨 처음 `GET {base}api/config`를 호출해 `target_namespace`를 State에 둡니다. **Namespace 값은 앱 코드에 없습니다**(`tests/noNamespaceLiteral.test.ts`). 실패해도 `demo`·`default` 같은 기본값으로 대체하지 않습니다.

| 상태 | 조건 | 화면 | 전송 |
| --- | --- | --- | --- |
| `loading` | 첫 조회·재조회 중 | `namespace: 확인 중...`, `⠹ Namespace 확인 중...` | 불가 (입력은 가능) |
| `ready` | 200 + JSON + `target_namespace`가 비어 있지 않고 공백만도 아닌 문자열 | `namespace: <받은 값>`, `<값>@kubot:~$` | 가능 |
| `error` | non-2xx(표식 없는 403·Agent 403 JSON 포함)·HTML·Content-Type 불일치·파싱 실패·잘못된 값·네트워크·타임아웃(10초) | `Namespace 정보를 불러올 수 없습니다.` + `↻ 다시 시도` | 불가 |
| `public` | 403 + `X-Kubot-Public-Mode: 1` (공개 listener 차단) | 공개 데모 안내 (아래) | 불가 (입력도 꺼짐) |

헤더의 `namespace:` 칩은 정보 표시용이며 선택·변경할 수 없습니다. 보조기술과 툴팁에는 `Current Namespace: <값>`으로 읽힙니다. 받은 값을 `/api/chat` 요청에 넣는 것은 이슈 8에서 연결합니다.

### 공개 데모 모드

공개 ALB(HTTP)로 들어오면 Nginx 공개 listener(8080)가 `{base}api/` 전체를 403으로 막습니다([배포 기준](../docs/deployment.md) 3절). Frontend는 **HTTP 403 + 응답 헤더 `X-Kubot-Public-Mode: 1`**(Infra 합의)일 때만 공개 모드로 판단합니다. 같은 번들을 공개(8080)·비공개(8081)가 함께 서비스하므로 빌드 시점이 아니라 이 응답으로 판단합니다.

| 응답 | `getConfig` | `sendChat` |
| --- | --- | --- |
| 403 + `X-Kubot-Public-Mode: 1` | `public` | `public_disabled` (화면 연결은 이슈 9) |
| 403, 헤더 없음 (HTML 등) | `failed` | `http_error` |
| 403 + Agent JSON | `failed` | `agent_error` |

- 공개 모드 화면: 파란 안내 박스("공개 데모 화면이에요"), `mode: public demo` 칩, 입력·전송 비활성, 다시 시도 없음, `/api/chat`을 호출하지 않습니다. 오류 화면(빨간색)으로 보이지 않게 합니다.
- 헤더 값은 정확히 `1`이어야 하고, 403이 아니면 헤더가 있어도 무시합니다.
- **Infra 참고:** Nginx `add_header`는 기본적으로 2xx·3xx에만 붙으므로 403 차단에는 `add_header X-Kubot-Public-Mode 1 always;`처럼 `always`가 필요합니다.
- 비밀번호·토큰 입력 UI는 없습니다 (HTTP Basic Auth·URL 토큰·번들 키 금지).

### 데모 게임 링크 (`src/components/layout/GameLink.tsx`)

헤더의 `▶ demo game ↗` 칩(공개·비공개 모두)과 공개 모드 안내의 `▶ 데모 게임 열기 ↗` 버튼은 `gameUrl()`(로컬 `/game/`, 배포 `/container-1/game/`)을 새 탭으로 엽니다. 로컬 dev 서버에는 `/game/` 프록시가 없어 열면 404가 날 수 있습니다.

### `/api/chat` 호출 결과 (`src/api/chat.ts`)

`sendChat(request, { signal? })`은 예외를 던지지 않고 `kind`로 구분한 결과를 돌려줍니다. 타임아웃은 70초(`CHAT_TIMEOUT_MS`)입니다.

| kind | 조건 |
| --- | --- |
| `ok` | 2xx + `application/json` + 계약 검증 통과 (`answered` / `insufficient_evidence`) |
| `agent_error` | non-2xx + Agent 오류 JSON (계약 검증 통과). `error.code`·evidence·tool_calls·trace_id 보존 |
| `public_disabled` | 403 + `X-Kubot-Public-Mode: 1` (공개 listener 차단). 본문보다 우선 |
| `http_error` | non-2xx인데 Agent 오류 형식이 아님 (HTML·빈 본문·계약 밖 JSON). Nginx 403을 `FORBIDDEN_NAMESPACE`로 꾸미지 않음. 본문은 앞 300자만 `bodyPreview`로 보관 |
| `invalid_response` | 2xx인데 Content-Type 불일치·JSON 파싱 실패·계약 검증 실패 → "응답 형식 오류". `X-Trace-ID` 헤더가 있으면 `traceId`로 보존 |
| `network` | 연결 실패 |
| `timeout` | 70초 안에 본문까지 받지 못함 |
| `aborted` | 호출한 쪽이 `signal`로 취소 |

### 질문 전송 흐름 (`src/hooks/useChat.ts`, `src/lib/chatOutcome.ts`)

- 전송 가능: config 조회 성공 + 공개 모드 아님 + 요청 중 아님. 요청 body는 `{question(trim), namespace(config 값)}`뿐이며 이전 대화는 보내지 않습니다.
- 동시에 1요청만 보냅니다(ref 잠금). 요청 중에는 입력·run 버튼이 꺼지고 `⠹ running`, 진행 바(60초 기준 경과 비율), `00:08` 타이머, 상태줄 `running 8s`를 보여줍니다.
- 질문-결과 쌍(turn)은 React state에만 쌓습니다(새로고침하면 사라짐). 새 결과로 자동 스크롤합니다.
- 경과 시간은 프론트에서 잽니다: 결과 줄 `HTTP 200 · 12.4s · …`, 상태줄 `answered 12.4s`.

| `sendChat` 결과 | RequestState | 화면 |
| --- | --- | --- |
| `ok` + `answered` | `success` | AnswerView + 근거·Tool 이력, 입력창 비움 |
| `ok` + `insufficient_evidence` | `insufficient` | 노란 배지 + 근거·Tool 이력 |
| 그 밖 (`agent_error` 등) | `error` | 결과 한 줄 `✗ error · CODE  HTTP xxx · n.ns`, 질문을 입력창에 다시 채움. 오류별 안내·재시도는 이슈 9 |
| `aborted` | — | 화면을 떠날 때만 발생, 표시하지 않음 |

결과 도착은 화면에 보이지 않는 짧은 문구(`aria-live`)로 알립니다. 결과 영역 전체에는 `aria-live`를 걸지 않습니다.

## Docker로 실행

node로 빌드한 정적 파일을 nginx로 서빙한다. 설정은 `nginx/*.template`이며 빌드 시 `BASE_PATH`(기본 `/container-1/`)로 채워진다. 공개 8080은 `/container-1/api`를 403으로 막고, 비공개 8081만 `/container-1/api/...`를 `agent-api:8000/api/...`로 프록시한다.

```bash
docker build --build-arg BASE_PATH=/container-1/ -t copilot-frontend:dev .

# nginx는 시작할 때 upstream(agent-api, demo-api) 이름을 찾으므로 단독 실행 시 가짜 호스트를 넣는다
docker run --rm -d --name frontend \
  --add-host agent-api:127.0.0.1 --add-host demo-api:127.0.0.1 \
  -p 18080:8080 -p 18081:8081 copilot-frontend:dev

curl -i  localhost:18080/container-1/health              # 200
curl -sI localhost:18080/container-1 | grep -i location  # Location: /container-1/ (:8080 없음)
curl -i  localhost:18080/container-1/api/config          # 403 (공개)
curl -i  localhost:18081/container-1/api/config          # 502 (비공개: agent-api로 넘기려 함, 단독 실행이라 upstream 없음)
docker rm -f frontend
```

- `nginxinc/nginx-unprivileged` 기반, UID 10001로 실행 (gid 0은 이미지 설계상 정상)
- 로컬 개발(vite) 프록시 기본값은 `localhost:8000`. 컨테이너 nginx의 upstream은 Kubernetes Service 기준 `agent-api:8000`(컨테이너 8001)이므로, API까지 확인하려면 Minikube에서 검증한다

## 테스트 구성

- 환경: jsdom, setup: `src/test/setup.ts` (`@testing-library/jest-dom` matcher 등록)
- 컴포넌트 테스트: `src/**/*.test.tsx`
- 설정/Node 테스트: `tests/` (`tsconfig.node.json`에 포함)
- API 호출 테스트는 개발 Mock과 같은 핸들러를 `msw/node`로 씁니다 (`src/mocks/node.ts`). 시나리오는 `server.use(chatScenarioHandler('이름'))`로 바꿉니다.
- fixture는 `src/mocks/fixtures.ts`가 읽고, 테스트는 `src/test-utils/contractFixtures.ts`(`getChatFixture` 등)를 씁니다. 앱 코드는 `src/mocks`를 `main.tsx`의 조건부 dynamic import로만 부를 수 있습니다 (`tests/appImportBoundary.test.ts`).

## 비밀값

`.env`, `.env.*`는 루트 `.gitignore`에서 제외됩니다. 프록시 대상 주소 외에 프론트엔드가 필요로 하는 비밀값은 없습니다.

## 3·4주차 배포 인수인계 (후속 구현)

[공유 배포 기준](../docs/deployment.md)에 따라 Vite 빌드 base는 `/container-1/`, config/chat URL은 그 아래에 둡니다. 현재 App의 `namespace=null`과 API TODO는 아직 이 설계를 구현한 상태가 아닙니다 (nginx 경로 라우팅은 #32에서 반영). 설정 응답을 표시·전송하고, 조회 전 전송 차단과 재시도를 구현합니다.

Nginx 공개 8080은 게임·정적 안내·health를 제공하고 API는 403으로 거부합니다. 비공개 8081은 port-forward 전용이며 Agent API를 중계합니다. Kubernetes의 Agent upstream은 Service 8000(컨테이너 8001)입니다.

게임 `/container-1/game/`와 WS/config 라우팅, JSON이 아닌 프록시 오류를 처리해야 합니다. 공개 API 차단과 비공개 API 동작은 별도로 검증합니다.
