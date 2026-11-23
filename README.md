# Kubernetes AI Ops Copilot

> **Kubernetes의 실제 운영 상태를 읽고, AI Agent가 근거 기반으로 장애 원인을 조사하는 Read-only Copilot**

이 프로젝트는 AWS Cloud Club SBG의 **5인 팀 MVP 프로젝트**입니다. 사용자가 웹에서 "이 Pod는 왜 재시작돼?"라고 질문하면, Agent가 MCP 도구를 선택해 Kubernetes API를 조회하고 **관측 사실·원인 후보·권장 확인 사항**을 반환합니다.

**현재 상태 (2026-11-23 문서 확인):** Frontend 입력 UI, Agent HTTP/설정·오류 처리, MCP 조회 Tool 6개, Demo 게임과 컴포넌트 Dockerfile·CI가 있습니다. EKS에는 Helm으로 배포해 공용 ALB 게임·공개 API 차단·업데이트/롤백까지 확인했고, 운영진의 MCP RBAC 적용(2026-11-23) 후 비공개 port-forward 경로의 AI 진단도 확인했습니다([배포 기준 10절](docs/deployment.md)). OOM 장애를 Copilot으로 진단하는 전체 흐름은 시연 리허설에서 확인합니다. 로컬 미커밋 기능이나 테스트 파일 존재만으로 실행 성공을 주장하지 않습니다.

## MVP에서 만드는 것

- 웹 채팅으로 단일 Kubernetes 클러스터의 **지정된 Namespace** 상태 질의
- 페이지 초기화 시 대상 Namespace를 자동 조회하고 화면 상단에 표시 (`GET /api/config`, Agent 구현·Frontend 연결 필요)
- LLM Tool Calling → MCP Tool 호출 → Kubernetes API 조회 → 정규화 → 후속 판단(Agent Loop)
- Pod, Pod logs, Event, Deployment, ReplicaSet의 **조회 전용 MCP Tool 6개**
- 실제 Pod의 `lastState.terminated.reason=OOMKilled`를 근거로 한 장애 진단 데모
- Docker/Helm으로 로컬 **Minikube**에서 검증 후 동아리에서 허용한 **AWS EKS**에 배포

**하지 않는 것:** 자동 복구·리소스 수정, 멀티 클러스터, 사용자 인증/공개 SaaS, RAG/Vector DB, Prometheus/Loki/Grafana 연동, 지속 모니터링·알림 등. 사용자 인증이 없으므로 인터넷에 무인증 공개하지 않습니다.

## 전체 흐름

```text
Browser (React)
  ├─ GET /api/config → Agent API의 TARGET_NAMESPACE 조회 → 현재 Namespace 표시
  └─ POST /api/chat
       └─ Agent API (FastAPI, OpenAI Responses API)
            └─ MCP Client ── Streamable HTTP ── MCP Server (Python)
                                                └─ Kubernetes Python Client
                                                     └─ Kubernetes API Server
                                                          └─ 대상 Namespace의 리소스
```

- **Frontend ↔ Agent API:** 일반 HTTP JSON (내부 `GET /api/config`, `POST /api/chat`; 배포 브라우저 URL은 `/container-1/api/...`)
- **Agent API ↔ MCP Server:** MCP; SDK로 Tool 발견 및 호출
- **MCP Server ↔ Kubernetes:** Kubernetes API; ServiceAccount 및 RBAC 적용

채택한 초기화 흐름은 `/api/config`의 `target_namespace`를 State에 저장해 화면 상단에 `Current Namespace: container-1`처럼 표시하고, 질문 전송 시 기존 `/api/chat`의 `namespace`에 같은 값을 넣는 방식입니다. 표시값은 설정 응답에서 받으며 Frontend에 하드코딩하지 않습니다. 설정 조회 중이거나 실패한 경우 전송을 비활성화하고, 로딩·오류 상태와 재조회 방법을 제공합니다. Namespace 선택·변경 UI는 MVP에 포함하지 않습니다.

## 저장소 구조

```text
kubernetes-ai-ops-copilot/
├── README.md                  # 신규 개발자용 진입점
├── AGENTS.md                  # AI 코딩 에이전트 공통 지침
├── .env.example               # 실제 비밀값 없는 환경변수 예시
├── .gitignore
├── frontend/                  # React / TypeScript / Vite
├── agent-api/                 # FastAPI / LLM / MCP Client
├── kubernetes-mcp/            # MCP Server / Kubernetes API / 정규화
├── demo-app/                  # OOMKilled 장애 재현용 앱
├── helm/                      # 하나의 Chart + 환경별 values (구현 예정)
├── Makefile                   # 빌드·배포·검증 자동화 (make help)
├── scripts/                   # 보조 스크립트 (현재 비어 있음)
├── tests/                     # 공통 fixture·통합 테스트
├── docs/
│   ├── architecture.md        # 시스템 구조, 기술 선택, 배포·보안
│   └── contracts.md           # HTTP API 및 6개 MCP Tool 계약
└── .github/                   # Issue/PR 템플릿 및 CI
```

기존 프로젝트의 `helm/kubernetes-ai-ops-copilot/`, `tests/contracts/fixtures/` 등 **이미 만든 경로는 불필요하게 이름을 바꾸지 않습니다.** 실제 코드·Helm 템플릿·CI가 생기면 해당 디렉터리에 추가합니다.

## 먼저 읽을 문서

- [아키텍처](docs/architecture.md): 컴포넌트 책임, 로컬/EKS 구조, Read-only 보안
- [컴포넌트 계약](docs/contracts.md): `/api/config`, `/api/chat`, MCP Tool 6개, 공통 JSON 규칙
- [배포 기준](docs/deployment.md): 3·4주차 제약, 경로·포트·자원·공개 범위·인수인계
- [AI 개발 지침](AGENTS.md): 코딩 에이전트와 팀원에게 적용할 핵심 원칙
- **팀 Notion:** 실제 역할·일정·회의록을 관리합니다. 이 README에 인물 배정을 중복하지 않습니다.

문서는 자유롭게 수정합니다. **다른 컴포넌트가 의존하는 요청·응답 계약**을 바꿀 때만 관련 팀원과 합의하고 Mock/테스트를 함께 갱신합니다. 문서 파일명에 `v1.2` 같은 버전을 붙이지 않습니다. 변경 이력은 Git이 관리합니다.

## 개발 환경의 원칙

1. 각 컴포넌트는 우선 **로컬 프로세스 + Mock**으로 독립 개발합니다. 모두가 Minikube를 상시 실행할 필요는 없습니다.
2. 실제 Kubernetes API·RBAC·서비스 네트워크를 검증할 때 Minikube를 이용합니다.
3. **같은 Helm Chart**를 Minikube와 EKS에서 사용하고, 환경별 이미지 레지스트리/접속 방식은 values 파일로 구분합니다.
4. AWS 계정 제공 전에도 로컬 기능 개발을 중단하지 않습니다.

### 로컬 Minikube 배포 (Makefile)

필요 도구: Docker, Minikube, kubectl, Helm. 명령은 모두 레포 루트에서 실행합니다. `make help`로 현재 변수값을 볼 수 있습니다.

```bash
# 1회 준비: Minikube 시작, ingress 애드온, container-1 Namespace + Pod Security(baseline) 라벨
make setup

# 빌드 → Minikube에 이미지 적재 → 로컬 quota 적용 + Helm 배포 → Pod Ready·health 200 확인
make build load deploy test
```

| 명령 | 동작 |
| --- | --- |
| `make build` | 이미지 4개 빌드 (`copilot-*:<Git SHA>`). frontend는 `BASE_PATH=/container-1/` |
| `make load` | 빌드한 이미지를 Minikube에 적재 |
| `make lint` | CI와 같은 `helm lint` (local·eks values) |
| `make deploy` | context·NS 출력 → (local만) `helm/quota-local.yaml` 적용 → `helm upgrade --install app` |
| `make test` | Deployment Available 대기 → port-forward(18090)로 `/container-1/health` 200 확인. AI 진단 E2E는 포함하지 않음 |
| `make clean` | `helm uninstall app`만 수행. Namespace·quota는 삭제하지 않음 |
| `make secret` | `export OPENAI_API_KEY=...` 후 실행. Secret `copilot-llm` 생성/갱신 + agent-api 재시작 |
| `make rollback [REV=n]` | Helm rollback (REV 생략 시 직전 revision) |
| `make push` / `make deploy ENV=eks` / `make test ENV=eks` | 4주차 EKS용 (GHCR amd64 push, quota 적용 생략) |

- 일회성 값 변경은 `HELM_ARGS`로 넘깁니다. 예: `make deploy HELM_ARGS="--set demo.game.playerMemoryMiB=32"` (OOM 실험)
- `ENV=local`인데 kubectl context가 `minikube`가 아니면 deploy·clean·rollback은 중단됩니다.
- `TAG`는 현재 커밋 SHA입니다. 커밋 후에는 `make build load`를 다시 하거나, 앱 코드가 그대로면 `TAG=<이미 적재한 SHA>`를 지정합니다. 없는 태그로 배포하면 Pod가 `ErrImagePull`에서 멈춥니다.
- `helm/quota-local.yaml`은 4주차 EKS 한도(requests 300m/1Gi, limits 1/1280Mi, Pod 5)를 로컬에 재현합니다. EKS에서는 운영진 관리라 적용하지 않습니다.

로컬 접속 (port-forward를 켠 채로 사용):

```bash
kubectl -n container-1 port-forward svc/frontend 18080:80 18081:8081
```

| 주소 | 내용 |
| --- | --- |
| `http://127.0.0.1:18080/container-1/game/` | 공개 게임 (WS `/container-1/game/ws`) |
| `http://127.0.0.1:18080/container-1/api/config` | 공개 포트 API → **403** (정상) |
| `http://127.0.0.1:18081/container-1/` | 비공개 Copilot 화면 (AI 진단) |

18080/18081을 다른 프로세스(예: 로컬 `docker run` 컨테이너)가 이미 쓰고 있으면 port-forward가 붙지 않고 엉뚱한 응답이 옵니다. `lsof -nP -iTCP:18080 -sTCP:LISTEN`으로 확인합니다.

## 컨테이너 실행과 배포

데모 배포·연동 담당자는 [Demo 팀원 인수인계 요약](demo-app/README.md#팀원-인수인계-요약)에서 포트·경로·환경변수·자원·역할별 확인 사항을 먼저 확인하세요.

컴포넌트별 실제 실행 명령은 [Frontend](frontend/README.md), [Agent](agent-api/README.md), [MCP](kubernetes-mcp/README.md), [Demo](demo-app/README.md)를 참고합니다.

**[배포 기준](docs/deployment.md)이 3·4주차 반영 기준입니다.** 예전 두 Namespace 배포 예시는 이 실습에 적용하지 않습니다. 현재 차트에는 전체 컴포넌트와 `demo-api` 한 Pod·두 컨테이너 템플릿이 있습니다. Minikube에서는 위 Makefile 절차로 전체 배포·health·공개/비공개 분리를 확인했습니다. EKS 배포 결과(#35)는 [배포 기준 10절](docs/deployment.md)에 기록했습니다.

| 기준 | 채택한 설계 |
| --- | --- |
| Namespace / 릴리스 / 데모 Deployment | container-1 / app / demo-api |
| 기본 배치 | 4Pod·5컨테이너, 데모 한Pod에game+web |
| 내부 Agent | Service8000→컨테이너8001 |
| 공개 경로 | /container-1/game/ 및 정적 안내·health |
| 실제 AI 진단 | 비공개8081을 로컬port-forward, 공개API403 |
| EKS 이미지 | 공개GHCR(`ghcr.io/g4hyun/kubot-*`)·linux/amd64·불변 새태그 |
| 업데이트 | replica1·Recreate·순차, 잠깐 중단 허용 |

EKS는 제공 kubeconfig로 접속합니다. Namespace/Quota/LimitRange는 운영진 관리이며 수정하지 않습니다. 현재 HTTP ALB에 AI를 공개하지 않고, 공개AI가 평가에 필요하면 TLS/접근보호와 인정 범위를 운영진과 해결합니다.

실제 작업 전 `git status --short`, `kubectl config current-context`로 대상을 확인합니다. 다음은 **클러스터를 변경하지 않는** 차트 검토 예시입니다. 차트가 렌더링되어도 전체 배포 기준 충족을 의미하지 않습니다.

```bash
helm lint ./helm/kubernetes-ai-ops-copilot -f ./helm/values-local.yaml
helm template app ./helm/kubernetes-ai-ops-copilot \
  --namespace container-1 -f ./helm/values-eks.yaml
```

배포/Secret 생성/OOM 실험은 대상 Context와 승인된 범위에서 수행합니다.

## 작업 및 PR

1. GitHub Issue를 만들거나 할당받습니다.
2. `main`에서 `feature/<issue>-<topic>` 또는 `docs/<issue>-<topic>` 브랜치를 생성합니다.
3. 작게 구현하고 관련 테스트·계약·README를 함께 수정합니다.
4. PR에서 변경 목적, 검증 결과, 영향받는 인터페이스를 설명합니다.
5. 가능하면 **다른 팀원 1명 리뷰 및 CI 통과** 후 squash merge합니다. 브랜치 규칙 강제 여부는 Organization 플랜에 따라 달라질 수 있습니다.

### CI (GitHub Actions)

`.github/workflows/ci.yml`이 `main` 대상 PR, `main` push, 수동 실행(`workflow_dispatch`) 시 동작합니다. 변경된 컴포넌트의 job만 실행되며, `ci.yml`을 수정하거나 수동 실행하면 전체 job이 실행됩니다. 같은 PR에 새 커밋이 올라오면 이전 실행은 취소됩니다.

| job | 대상 경로 | 검증 내용 |
|---|---|---|
| `helm` | `helm/**` | `helm lint` + `helm template` (`values-local.yaml`, `values-eks.yaml`) |
| `kubernetes-mcp` | `kubernetes-mcp/**` | `pytest`, `docker build` (push 없음) |
| `agent-api` | `agent-api/**` | `uv run --locked pytest` |
| `frontend` | `frontend/**` | `npm ci` → `lint` → `test` → `build` |
| `demo-app` | `demo-app/**` | `python -m pytest -q` |
| `ci-result` | - | 위 job 결과 집계 (실패·취소 시 실패, skip은 통과) |

- 브랜치 보호 규칙을 적용할 경우 required check는 `ci-result` 하나만 지정합니다.
- 워크플로는 Secret을 사용하지 않습니다. 테스트에 외부 API Key가 필요하지 않도록 유지합니다.
- PR 전에 변경한 컴포넌트의 테스트 명령을 로컬에서 먼저 실행합니다. 명령은 위 표 및 각 컴포넌트 README를 따릅니다.

### 작업 전 확인

```bash
git status --short
git branch --show-current
git remote -v
```

**보안:** OpenAI 키, `.env`, kubeconfig, AWS Credential, Kubernetes Secret, 민감한 실제 로그는 Git에 커밋하지 않습니다. 실서비스 자격증명이나 클러스터의 쓰기 권한을 AI에 주지 않습니다.

## 완료 목표

- [ ] `GET /healthz`, `GET /api/config`, `POST /api/chat` 구현 및 테스트
- [ ] 현재 Namespace 자동 표시 및 설정 조회 로딩·실패·재조회 UX
- [ ] MCP 6개 조회 Tool 및 오류 처리
- [ ] 프론트엔드 질문 → 실제 Tool 호출 → 진단 근거 출력
- [ ] OOMKilled 실제 재현 및 원인 근거 검증
- [ ] 대상 Namespace 이외 조회 / 쓰기 RBAC 거부
- [x] Minikube에 Helm으로 재현 가능한 배포
- [ ] 허가된 EKS에서 동일 기능 검증 — 배포·공개 게임·공개 API 403·OOMKilled·업데이트/롤백 완료, AI 진단(비공개) 확인, OOM→Copilot 진단 흐름은 리허설 대기

자세한 구현 제약과 계약 예시는 위의 `docs/` 문서에서 확인합니다.
