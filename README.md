# Kubernetes AI Ops Copilot

> **Kubernetes의 실제 운영 상태를 읽고, AI Agent가 근거 기반으로 장애 원인을 조사하는 Read-only Copilot**

이 프로젝트는 AWS Cloud Club SBG의 **5인 팀 MVP 프로젝트**입니다. 사용자가 웹에서 "이 Pod는 왜 재시작돼?"라고 질문하면, Agent가 MCP 도구를 선택해 Kubernetes API를 조회하고 **관측 사실·원인 후보·권장 확인 사항**을 반환합니다.

**현재 상태:** 초기 프로젝트 구조 및 공통 계약 준비 단계. 아래의 소스 폴더가 있다는 사실만으로 서버나 Helm 배포가 구현된 것은 아닙니다. 실행 가능한 명령은 실제 구현이 완료되면 이 문서에 추가합니다.

## MVP에서 만드는 것

- 웹 채팅으로 단일 Kubernetes 클러스터의 **지정된 Namespace** 상태 질의
- LLM Tool Calling → MCP Tool 호출 → Kubernetes API 조회 → 정규화 → 후속 판단(Agent Loop)
- Pod, Pod logs, Event, Deployment, ReplicaSet의 **조회 전용 MCP Tool 6개**
- 실제 Pod의 `lastState.terminated.reason=OOMKilled`를 근거로 한 장애 진단 데모
- Docker/Helm으로 로컬 **Minikube**에서 검증 후 동아리에서 허용한 **AWS EKS**에 배포

**하지 않는 것:** 자동 복구·리소스 수정, 멀티 클러스터, 사용자 인증/공개 SaaS, RAG/Vector DB, Prometheus/Loki/Grafana 연동, 지속 모니터링·알림 등. 사용자 인증이 없으므로 인터넷에 무인증 공개하지 않습니다.

## 전체 흐름

```text
Browser (React)
  └─ POST /api/chat
       └─ Agent API (FastAPI, OpenAI Responses API)
            └─ MCP Client ── Streamable HTTP ── MCP Server (Python)
                                                └─ Kubernetes Python Client
                                                     └─ Kubernetes API Server
                                                          └─ 대상 Namespace의 리소스
```

- **Frontend ↔ Agent API:** 일반 HTTP JSON (`/api/chat`)
- **Agent API ↔ MCP Server:** MCP; SDK로 Tool 발견 및 호출
- **MCP Server ↔ Kubernetes:** Kubernetes API; ServiceAccount 및 RBAC 적용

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
├── scripts/                   # 개발·배포 자동화 (구현 예정)
├── tests/                     # 공통 fixture·통합 테스트
├── docs/
│   ├── architecture.md        # 시스템 구조, 기술 선택, 배포·보안
│   └── contracts.md           # HTTP API 및 6개 MCP Tool 계약
└── .github/                   # Issue/PR 템플릿 및 CI
```

기존 프로젝트의 `helm/kubernetes-ai-ops-copilot/`, `tests/contracts/fixtures/` 등 **이미 만든 경로는 불필요하게 이름을 바꾸지 않습니다.** 실제 코드·Helm 템플릿·CI가 생기면 해당 디렉터리에 추가합니다.

## 먼저 읽을 문서

- [아키텍처](docs/architecture.md): 컴포넌트 책임, 로컬/EKS 구조, Read-only 보안
- [컴포넌트 계약](docs/contracts.md): `/api/chat`, MCP Tool 6개, 공통 JSON 규칙
- [AI 개발 지침](AGENTS.md): 코딩 에이전트와 팀원에게 적용할 핵심 원칙
- **팀 Notion:** 프로젝트 소개, 5인 역할 분담, 협업 가이드, 일정, 회의록 (실제 URL 확정 후 연결)

문서는 자유롭게 수정합니다. **다른 컴포넌트가 의존하는 요청·응답 계약**을 바꿀 때만 관련 팀원과 합의하고 Mock/테스트를 함께 갱신합니다. 문서 파일명에 `v1.2` 같은 버전을 붙이지 않습니다. 변경 이력은 Git이 관리합니다.

## 개발 환경의 원칙

1. 각 컴포넌트는 우선 **로컬 프로세스 + Mock**으로 독립 개발합니다. 모두가 Minikube를 상시 실행할 필요는 없습니다.
2. 실제 Kubernetes API·RBAC·서비스 네트워크를 검증할 때 Minikube를 이용합니다.
3. **같은 Helm Chart**를 Minikube와 EKS에서 사용하고, 환경별 이미지 레지스트리/접속 방식은 values 파일로 구분합니다.
4. AWS 계정 제공 전에도 로컬 기능 개발을 중단하지 않습니다.

### 로컬 클러스터의 기본 확인 명령

아래 명령은 Minikube·kubectl을 설치한 사람만 실행합니다. **서비스 전체를 배포하는 명령은 아직 완성되지 않았을 수 있습니다.**

```bash
minikube start --driver=docker
kubectl config current-context   # 반드시 의도한 클러스터인지 확인
kubectl get nodes
kubectl get pods -A
```

프로젝트가 구현되면 `make dev-up`, `make dev-status`, `make dev-down`, `make test`를 제공하는 것을 목표로 합니다. **구현 전에는 실행된다고 가정하지 마세요.**

## Docker 이미지 빌드 및 Minikube 배포

이 섹션은 프로젝트의 모든 컴포넌트를 Docker 이미지로 빌드하고, Minikube에 Helm Chart를 이용하여 배포하는 표준 절차를 설명합니다.

**현재 상태:** 아래는 전체 시스템 기준의 목표 절차입니다. 현재 Helm Chart에는 **MCP Server 배포(Deployment/Service)와 읽기 전용 ServiceAccount·RBAC만 구현**되어 있으며, Frontend·Agent API·Demo App 배포와 CI는 아직 구현되지 않았습니다. 지금 실행 가능한 MCP 단독 배포·검증 절차는 [10-1. MCP Server 배포 확인](#10-1-mcp-server-배포-확인-구현됨)을 참고합니다.

### 1. 준비 사항

필요한 도구:

- Docker Desktop 또는 Docker Engine
- Minikube
- kubectl
- Helm
- Git

프로젝트에는 다음 파일이 준비되어 있어야 합니다.

```text
kubernetes-ai-ops-copilot/
├── frontend/
│   └── Dockerfile
├── agent-api/
│   └── Dockerfile
├── kubernetes-mcp/
│   └── Dockerfile
├── demo-app/
│   └── Dockerfile
└── helm/
    ├── kubernetes-ai-ops-copilot/
    │   ├── Chart.yaml
    │   ├── values.yaml
    │   └── templates/
    ├── values-local.yaml
    └── values-eks.yaml
```

**중요:** 위 경로는 목표 구조이며, 실제 구현 여부를 확인한 후 명령어를 실행합니다.

### 2. Minikube 시작

프로젝트 루트에서 실행합니다.

```bash
minikube start --driver=docker

# 현재 Kubernetes Context 확인
kubectl config current-context

# 클러스터 Node 상태 확인
kubectl get nodes

# 전체 Namespace 상태 확인
kubectl get pods -A
```

정상적으로 실행되었다면 Minikube Node가 `Ready` 상태여야 합니다.

**주의:** 이후 명령을 실행하기 전에 현재 Context가 `minikube`인지 반드시 확인합니다. EKS 등 다른 클러스터가 선택되어 있다면 진행하지 않습니다.

### 3. Kubernetes Namespace 생성

MVP에서는 Copilot 실행 환경과 장애 분석 대상을 분리합니다.

| Namespace | 용도 |
|---|---|
| `copilot-system` | Frontend, Agent API, MCP Server |
| `demo` | Demo App 및 Kubernetes 장애 분석 대상 |

다음 명령으로 Namespace를 준비합니다.

```bash
kubectl create namespace copilot-system \
  --dry-run=client -o yaml | kubectl apply -f -

kubectl create namespace demo \
  --dry-run=client -o yaml | kubectl apply -f -
```

이미 Namespace가 존재하더라도 적용할 수 있습니다.

### 4. Docker 이미지 빌드

각 컴포넌트는 독립적인 Docker 이미지를 사용합니다.

Repository 루트에서 다음 명령을 실행합니다.

```bash
# Frontend
docker build -t copilot-frontend:dev ./frontend

# Agent API
docker build -t copilot-agent:dev ./agent-api

# Kubernetes MCP Server
docker build -t copilot-mcp:dev ./kubernetes-mcp

# Demo Application
docker build -t copilot-demo:dev ./demo-app
```

빌드된 이미지를 확인합니다.

```bash
docker images
```

예상 이미지 이름:

```text
copilot-frontend:dev
copilot-agent:dev
copilot-mcp:dev
copilot-demo:dev
```

이미지 이름과 태그는 `helm/values-local.yaml`에서 참조하는 값과 반드시 일치해야 합니다.

### 5. Minikube에 이미지 로드

로컬 Docker에 이미지를 생성했다고 해서 Minikube가 반드시 해당 이미지를 사용할 수 있는 것은 아닙니다.

개발 환경에서는 `minikube image load`를 이용하여 이미지를 전달합니다.

```bash
minikube image load copilot-frontend:dev
minikube image load copilot-agent:dev
minikube image load copilot-mcp:dev
minikube image load copilot-demo:dev
```

Minikube 내부의 이미지 목록을 확인합니다.

```bash
minikube image ls
```

**이미지 Pull 정책**

로컬 개발용 Helm values에서는 다음과 같이 설정합니다.

```yaml
imagePullPolicy: IfNotPresent
```

이렇게 하면 이미지가 노드에 존재할 때 레지스트리에서 다시 다운로드하지 않고 로컬 이미지를 사용할 수 있습니다.

단, Helm Chart가 실제로 해당 설정을 Deployment에 반영하도록 구현되어 있어야 합니다.

### 6. Helm Chart 검증

배포하기 전에 Helm Chart의 문법과 템플릿 렌더링 결과를 확인합니다.

```bash
# Chart 문법 검증
helm lint ./helm/kubernetes-ai-ops-copilot \
  -f ./helm/values-local.yaml

# Kubernetes YAML 렌더링 검증
helm template copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system \
  -f ./helm/values-local.yaml
```

검증할 사항:

- Deployment 및 Service 설정
- 컨테이너 이미지 이름과 태그
- Namespace 설정
- ServiceAccount 및 RBAC
- 환경변수 및 Secret 참조
- Kubernetes Service 포트

특히 `demo` Namespace에 생성되는 Role/RoleBinding과 `copilot-system`의 ServiceAccount가 올바르게 연결되어 있는지 확인합니다.

### 7. OpenAI API Key 준비

실제 LLM 연동을 실행하려면 OpenAI API Key가 필요합니다.

API Key는 GitHub, Dockerfile, Helm values 파일에 직접 기록하지 않습니다.

Kubernetes 배포에서는 Secret을 통해 Agent API에 주입합니다.

Helm Chart는 Agent API에 다음 환경변수를 주입합니다.

| 환경변수 | 값 | 출처 |
|---|---|---|
| `LLM_MODEL` | `gpt-5-mini` | `values.yaml`의 `agent.llmModel` |
| `TARGET_NAMESPACE` | `demo` | `values.yaml`의 `targetNamespace` |
| `MCP_SERVER_URL` | `http://kubernetes-mcp:8000/mcp` | 템플릿 고정 (같은 Namespace의 MCP Service) |
| `OPENAI_API_KEY` | Secret 값 | Secret `openai-api-key`의 `OPENAI_API_KEY` 키 |

Secret은 Helm이 만들지 않습니다. 배포 전에 클러스터에 직접 생성합니다.

```bash
kubectl create namespace copilot-system --dry-run=client -o yaml | kubectl apply -f -

# 입력한 키가 셸 히스토리에 남지 않도록 read -s 사용
read -s OPENAI_API_KEY
kubectl create secret generic openai-api-key \
  -n copilot-system \
  --from-literal=OPENAI_API_KEY="$OPENAI_API_KEY"
unset OPENAI_API_KEY
```

Secret 이름과 키는 `values.yaml`의 `agent.openaiSecret`에서 바꿀 수 있습니다.

Secret 참조는 `optional: true`이므로 **Secret이 없어도 Agent API Pod는 기동합니다.** 이 경우 `OPENAI_API_KEY` 없이 실행되며, Mock LLM 모드로 개발 및 테스트할 수 있습니다.

### 8. Helm으로 전체 시스템 배포

Docker 이미지와 Helm Chart가 준비되었다면 전체 서비스를 배포합니다.

```bash
helm upgrade --install copilot \
  ./helm/kubernetes-ai-ops-copilot \
  --namespace copilot-system \
  --create-namespace \
  --values ./helm/values-local.yaml
```

명령어 설명:

| 옵션 | 의미 |
|---|---|
| `upgrade --install` | 기존 Release가 있으면 업데이트, 없으면 설치 |
| `copilot` | Helm Release 이름 |
| `--namespace` | Helm Release의 기본 Namespace |
| `--create-namespace` | 대상 Namespace가 없으면 생성 |
| `--values` | 로컬 개발 환경의 Helm 설정 적용 |

Helm Chart는 Copilot 서비스와 Demo App 및 필요한 RBAC 리소스를 설치하도록 구현합니다.

**참고:** Demo App을 의도적으로 OOMKilled 상태로 만드는 시나리오는 초기 정상 배포가 완료된 후 별도로 실행하는 것을 권장합니다.

### 9. Kubernetes 배포 상태 확인

Helm Release 상태를 확인합니다.

```bash
helm list -n copilot-system
```

Copilot 서비스 상태:

```bash
kubectl get deployments -n copilot-system
kubectl get pods -n copilot-system
kubectl get services -n copilot-system
```

Demo App 상태:

```bash
kubectl get deployments -n demo
kubectl get pods -n demo
```

특정 Pod에 문제가 있다면 다음 명령으로 조사할 수 있습니다.

```bash
kubectl describe pod <pod-name> -n copilot-system

kubectl logs <pod-name> -n copilot-system
```

`<pod-name>`은 실제 조회된 이름으로 교체합니다.

### 10. 서비스 통신 확인

기본 서비스 구성:

| Service | Namespace | Service 포트 → 컨테이너 포트 | 비고 |
|---|---|---|---|
| `frontend` | `copilot-system` | 80 → 8080 | non-root nginx라 컨테이너는 8080 사용 |
| `agent-api` | `copilot-system` | 8001 → 8001 | frontend `nginx.conf`가 `agent-api:8001`로 프록시하므로 이름·포트 고정 |
| `kubernetes-mcp` | `copilot-system` | 8000 → 8000 | 외부 노출 없음 |
| `demo-game` | `demo` | 8000 → 8000 | 10-2 참고 |
| `demo-web` | `demo` | 8080 → 8080 | 10-2 참고 |

모든 Pod는 non-root(UID 10001)로 실행됩니다.

Frontend의 Nginx는 `/api` 요청을 Agent API로 전달해야 합니다.

```text
Browser
   ↓
Frontend Service
   ↓
Nginx /api Reverse Proxy
   ↓
Agent API Service
   ↓
MCP Server
```

MCP Server는 외부에 노출하지 않고 ClusterIP Service를 사용합니다.

Agent API는 다음 내부 주소를 통해 MCP Server와 연결합니다.

```text
http://kubernetes-mcp:8000/mcp
```

이 주소는 Kubernetes 내부 DNS를 이용하므로 로컬 PC의 일반 브라우저에서 직접 접근하는 주소가 아닙니다.

통신 경로 확인:

```bash
# Frontend → Agent API 프록시 (port-forward 유지한 채 다른 터미널에서 curl)
kubectl port-forward -n copilot-system svc/frontend 8080:80
curl localhost:8080/api/config          # {"target_namespace":"demo"}

# Agent API → MCP Server 내부 통신 (slim 이미지라 curl 대신 python 사용)
kubectl exec -n copilot-system deploy/agent-api -- \
  python -c "import urllib.request;print(urllib.request.urlopen('http://kubernetes-mcp:8000/health').read())"

# non-root 실행 확인 (uid=10001)
kubectl exec -n copilot-system deploy/agent-api -- id
```

### 10-1. MCP Server 배포 확인 (구현됨)

현재 Helm Chart로 배포되는 MCP 관련 리소스:

| 리소스 | 이름 | Namespace | 비고 |
|---|---|---|---|
| Deployment | `kubernetes-mcp` | `copilot-system` | 이미지 `.Values.mcp.image`, `TARGET_NAMESPACE` 주입 |
| Service | `kubernetes-mcp` | `copilot-system` | ClusterIP, 포트 8000 (외부 노출 없음) |
| ServiceAccount | `kubernetes-mcp-reader` | `copilot-system` | MCP Pod 실행 신원 |
| Role / RoleBinding | `copilot-readonly` / `copilot-readonly-binding` | `demo` (`targetNamespace`) | pods, pods/log, events, deployments, replicasets `get/list`만 허용 |

Readiness/Liveness probe는 `GET /health`(200 OK)를 사용합니다. `/mcp`는 MCP 요청(POST + JSON-RPC)만 처리하므로 probe 경로로 쓰지 않습니다.

```bash
# 0. 대상 클러스터와 조회 대상 Namespace 확인
kubectl config current-context          # minikube
kubectl get ns demo || kubectl create namespace demo

# 1. 이미지 빌드 및 로드
docker build -t copilot-mcp:dev kubernetes-mcp/
minikube image load copilot-mcp:dev

# 2. 배포
helm upgrade --install copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system --create-namespace -f ./helm/values-local.yaml

# 3. 상태 확인 (READY 1/1, Endpoints에 Pod IP:8000 표시)
kubectl get pods -n copilot-system
kubectl get svc,endpointslices -n copilot-system

# 4. ServiceAccount 확인 → kubernetes-mcp-reader
kubectl get pod -n copilot-system -l app.kubernetes.io/name=kubernetes-mcp \
  -o jsonpath='{.items[0].spec.serviceAccountName}'

# 5. 접근 확인 (port-forward 유지한 채 다른 터미널에서 curl)
kubectl port-forward svc/kubernetes-mcp 8000:8000 -n copilot-system
curl -i localhost:8000/health   # 200 OK
curl -i localhost:8000/mcp      # 4xx 응답 + mcp-session-id 헤더면 MCP 서버까지 연결된 것
```

실제 Tool 호출은 MCP Inspector(`npx @modelcontextprotocol/inspector`)에서 Transport `Streamable HTTP`, URL `http://localhost:8000/mcp`로 연결해 확인합니다. `list_pods(namespace=demo)`는 `ok: true`, `list_pods(namespace=kube-system)`은 `FORBIDDEN`이어야 합니다.

RBAC 최소 권한 확인:

```bash
SA=system:serviceaccount:copilot-system:kubernetes-mcp-reader
kubectl auth can-i list pods -n demo --as=$SA          # yes
kubectl auth can-i list pods -n kube-system --as=$SA   # no
kubectl auth can-i delete pods -n demo --as=$SA        # no
```

**주의:** 이미지 태그가 `dev`로 고정되어 있으므로, 코드 수정 후 이미지를 다시 로드해도 실행 중인 Pod는 자동으로 교체되지 않습니다. `kubectl rollout restart deployment/kubernetes-mcp -n copilot-system`으로 재시작합니다.

### 10-2. Demo App(CELLVERSE) 배포 확인

Demo App은 진단 대상이므로 `targetNamespace`(`demo`)에 배포됩니다. 이미지 하나(`copilot-demo`)로 게임 서버와 정적 서버를 각각 띄웁니다.

| 리소스 | 이름 | Namespace | 비고 |
|---|---|---|---|
| Deployment / Service | `demo-game` | `demo` | 게임 서버 8000 (WebSocket `/ws`, probe `/healthz`). Replica 1 고정, 교체 전략 `Recreate` |
| Deployment / Service | `demo-web` | `demo` | 정적 서버 8080 (`python -m cellverse.web`로 실행 명령만 덮어씀) |

게임 상태가 프로세스 메모리에 있으므로 `demo-game`은 Replica를 늘리지 않습니다. 늘리면 Pod마다 서로 다른 맵이 됩니다.

**접속 방식:** 브라우저는 `demo-web`에서 화면을 받은 뒤 `demo-game`에 WebSocket으로 **직접** 연결합니다. 따라서 port-forward를 두 개 띄웁니다. Frontend(8080)·MCP(8000) port-forward와 겹치지 않도록 로컬 포트 8090/8091을 사용합니다.

```bash
# 1. 이미지 빌드 및 로드
docker build -t copilot-demo:dev demo-app/
minikube image load copilot-demo:dev

# 2. 상태 확인 (demo-game, demo-web 모두 READY 1/1)
kubectl get pods,svc -n demo

# 3. 접속 (터미널 두 개에서 각각 유지)
kubectl port-forward -n demo svc/demo-web 8090:8080
kubectl port-forward -n demo svc/demo-game 8091:8000

# 4. 브라우저에서 http://localhost:8090 접속 → 닉네임 입력 후 PLAY
```

로컬 포트는 `values.yaml`의 `demo.access.webPort` / `demo.access.gamePort`로 정합니다. 이 두 값으로 게임 서버의 허용 Origin(`CELLVERSE_ALLOWED_ORIGINS`)과 정적 서버의 `--game-port`가 함께 맞춰지므로, **포트를 바꾸면 port-forward 명령의 로컬 포트도 같은 값으로 바꿔야 합니다.** 값이 어긋나면 WebSocket이 `1008 Origin not allowed`로 끊기거나 연결 자체가 실패합니다.

리소스 limit(`demo.game.resources`)은 이후 OOMKilled 재현 시나리오의 기준값으로 사용합니다.

### 11. 웹 UI 접속

Frontend Service가 준비되어 있다면 `kubectl port-forward`로 접근합니다.

```bash
kubectl port-forward \
  -n copilot-system \
  svc/frontend 8080:80
```

브라우저:

```text
http://localhost:8080
```

실제 Helm 템플릿에서 생성하는 Service 이름이 다르다면 `kubectl get svc -n copilot-system`으로 확인한 이름을 사용합니다.

### 12. OOMKilled 장애 재현 및 확인

초기 정상 배포를 완료한 다음 Demo App에서 준비된 OOMKilled 시나리오를 실행합니다.

장애 발생 방법은 `demo-app/` 구현 시 확정합니다.

Pod 목록 확인:

```bash
kubectl get pods -n demo
```

Pod 상세 확인:

```bash
kubectl describe pod <pod-name> -n demo
```

직전 컨테이너 종료 상태 조회:

```bash
kubectl get pod <pod-name> -n demo \
  -o jsonpath='{range .status.containerStatuses[*]}{.name}{"\t"}{.restartCount}{"\t"}{.lastState.terminated.reason}{"\n"}{end}'
```

출력에서 컨테이너 이름, 재시작 횟수, 직전 종료 원인을 확인할 수 있습니다.

`OOMKilled`가 확인되면 Copilot 웹 UI에서 다음과 같이 질문합니다.

> "현재 재시작 중인 Pod를 찾아서 원인을 분석해 줘."

Copilot이 실제 Kubernetes API의 종료 상태를 조회하고, 근거를 포함한 결과를 제공하는지 확인합니다.

### 13. 코드 수정 후 재배포

컴포넌트 코드를 변경했다면 해당 Docker 이미지를 다시 빌드하고 Minikube에 로드해야 합니다.

예를 들어 Agent API를 수정한 경우:

```bash
docker build -t copilot-agent:dev ./agent-api

minikube image load copilot-agent:dev
```

이후 기존 Pod가 변경된 이미지를 사용하도록 재배포해야 합니다.

같은 태그를 계속 사용하면 Kubernetes가 기존 이미지를 사용하는 경우가 있으므로, 개발 중에는 Deployment 재시작 또는 새로운 이미지 태그를 적용합니다.

```bash
kubectl get deployments -n copilot-system

kubectl rollout restart \
  deployment/<deployment-name> \
  -n copilot-system
```

`<deployment-name>`은 실제 Deployment 이름으로 교체합니다.

재현 가능한 릴리스나 EKS 배포에서는 `:dev` 같은 가변 태그보다 Git Commit SHA 등 불변 이미지 태그 사용을 권장합니다.

### 14. 서비스 종료 및 정리

Helm Release 제거:

```bash
helm uninstall copilot -n copilot-system
```

Minikube 종료:

```bash
minikube stop
```

`helm uninstall`이 모든 Namespace나 별도로 생성한 Secret까지 삭제하는 것은 아닙니다.

클러스터 전체를 삭제하는 `minikube delete`는 필요한 경우에만 명시적으로 수행합니다.

### 15. AWS EKS 배포 시 차이점

EKS에서도 동일한 Helm Chart를 사용합니다.

다만 아래 사항이 달라집니다.

- 로컬 이미지 대신 ECR 또는 GHCR에 업로드한 이미지 사용
- `values-local.yaml` 대신 `values-eks.yaml` 적용
- EKS Node와 Docker 이미지 CPU 아키텍처 확인
- AWS IAM과 Kubernetes 접근 권한 확인
- EKS에서 사용할 Secret 준비
- EKS Pod의 OpenAI API Outbound 연결 확인

EKS 접근 권한과 클러스터가 준비된 이후 다음 형태로 배포합니다.

```bash
# 동아리에서 제공된 리전 및 클러스터 확인 후 실행
aws eks update-kubeconfig \
  --region <region> \
  --name <cluster-name>

# 배포 대상 확인
kubectl config current-context
kubectl get nodes

# 대상 Namespace 준비 (권한이 있는 경우)
kubectl create namespace demo \
  --dry-run=client -o yaml | kubectl apply -f -

# EKS용 이미지와 Secret 설정을 준비한 뒤 배포
helm upgrade --install copilot \
  ./helm/kubernetes-ai-ops-copilot \
  --namespace copilot-system \
  --create-namespace \
  --values ./helm/values-eks.yaml
```

EKS에 사용할 이미지는 먼저 접근 가능한 레지스트리에 업로드되어 있어야 합니다.

**중요:** IAM 계정이 제공되었다고 EKS 클러스터가 자동으로 준비되거나 모든 Kubernetes 권한이 부여되는 것은 아닙니다.

동아리 운영진이 허용한 클러스터, 권한, 리전 및 비용 범위를 확인한 다음 배포합니다.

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

- [ ] `GET /healthz`, `POST /api/chat` 구현 및 테스트
- [ ] MCP 6개 조회 Tool 및 오류 처리
- [ ] 프론트엔드 질문 → 실제 Tool 호출 → 진단 근거 출력
- [ ] OOMKilled 실제 재현 및 원인 근거 검증
- [ ] 대상 Namespace 이외 조회 / 쓰기 RBAC 거부
- [ ] Minikube에 Helm으로 재현 가능한 배포
- [ ] 허가된 EKS에서 동일 기능 검증 (클러스터 제공 조건 확인 후)

자세한 구현 제약과 계약 예시는 위의 `docs/` 문서에서 확인합니다.
