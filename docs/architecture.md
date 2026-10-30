# Architecture — Kubernetes AI Ops Copilot

이 문서는 **시스템이 왜, 어떻게 연결되는지**를 설명합니다. 구체적인 HTTP 요청·응답과 MCP Tool 필드는 [contracts.md](contracts.md)를 참고하세요. 개인별 역할·일정은 팀 Notion 및 GitHub Issues에서 관리합니다.

> **현재 상태:** 아래는 구현 예정인 설계입니다. 현재 저장소에는 문서·설정 예시·협업 템플릿과 개발 폴더의 `.gitkeep`만 있으며, 애플리케이션·Dockerfile·Helm Chart·CI는 아직 구현되지 않았습니다.

## 1. 목표와 경계

사용자가 자연어로 Kubernetes 장애를 질문하면, AI Agent가 적절한 MCP Tool을 호출하고 **실제 Kubernetes API의 관측값**에 근거해 원인 후보와 권장 확인 사항을 제시합니다.

**MVP 포함**

- 단일 Kubernetes 클러스터, 지정된 **단일 대상 Namespace**
- Pod·Pod logs·Event·Deployment·ReplicaSet 조회용 MCP Tool **6개**
- LLM의 Tool 선택 및 여러 번 조회하는 Agent Loop
- JSON으로 최종 분석 답변, 근거(`evidence`), 호출 이력(`tool_calls`) 반환
- OOMKilled 재현용 Demo App, Minikube 실제 통합, AWS EKS 최종 검증

**MVP 제외**

- Kubernetes 수정/자동 복구, 권한 없는 리소스 조회
- 멀티 클러스터·사용자 계정/조직 분리·공용 SaaS
- Prometheus/Loki/Grafana 기반 시계열 모니터링, RAG/Vector DB
- 스트리밍 응답·WebSocket·영속 대화 DB·알림/스케줄링

## 2. 기술 선택

| 구성 | 기술 | 핵심 책임 |
| --- | --- | --- |
| Web UI | React, TypeScript, Vite (배포 시 Nginx) | 질문 입력, 답변·근거·오류 UI |
| Agent API | Python 3.12, FastAPI, Pydantic | `/api/chat`, LLM 호출, MCP Client, Agent Loop |
| LLM | OpenAI Responses API, 초기 `gpt-5-mini` | 조사 도구 선택, 후속 판단, 설명 생성 |
| MCP Server | Python, 공식 MCP SDK v2 | Kubernetes 조회 Tool 노출 |
| K8s Client | Python `kubernetes` | Kubernetes REST API 호출, ServiceAccount 인증 |
| Demo App | Python, FastAPI | 안전하고 재현 가능한 OOMKilled 테스트 |
| 배포 | Docker, Helm, Minikube → EKS | 동일한 앱/Chart, 환경별 values |
| 품질/협업 | pytest, Vitest, GitHub Actions, PR | 단위·계약·통합 검증 |

모델·SDK·라이브러리 버전은 구현 시 검증 후 lockfile에 고정하며, 단순한 예제 코드만 보고 v1·v2 SDK API를 혼용하지 않습니다.

## 3. 데이터 흐름 및 통신 경계

```text
Browser
  │ POST /api/chat (JSON)
  ▼
Frontend (React + Vite/Nginx)
  │ /api reverse proxy
  ▼
Agent API (FastAPI) ───────► OpenAI Responses API
  │                              │ 모델의 Tool 요청
  ◄───────────────────────────────┘
  │ MCP Client SDK
  │ Streamable HTTP / MCP
  ▼
Kubernetes MCP Server (Python)
  │ 입력/Namespace 검증 → Kubernetes API 호출 → 결과 정규화
  ▼
Kubernetes API Server
  │ Pod / Pod log / Event / Deployment / ReplicaSet
  ▼
MCP Tool 결과 → Agent → 필요 시 다음 Tool → 최종 JSON → Frontend
```

**각 계층의 책임을 넘기지 않습니다.**

1. **Frontend ↔ Agent:** 우리가 정의한 REST 스타일 HTTP JSON. 브라우저는 MCP나 Kubernetes에 직접 접근하지 않습니다.
2. **Agent ↔ MCP:** 공식 SDK가 제공하는 MCP Tool 목록 조회 및 호출. Agent가 Kubernetes Python Client를 직접 호출하지 않습니다.
3. **MCP ↔ Kubernetes:** Kubernetes Python Client를 통해 표준 REST API를 조회합니다. MCP Server가 자체적으로 장애 원인을 추론하지 않습니다.
4. **LLM:** 어떤 정보를 더 조사할지 결정하지만, 실제 Tool 실행과 허용 범위 확인은 Agent/MCP 서버 코드가 담당합니다.

### 네트워크 규약

- 브라우저의 API 호출은 **상대 경로 `/api/chat`**입니다.
- 로컬: Vite `/api` Proxy → 로컬 FastAPI 서버.
- Kubernetes: Frontend Nginx `/api` Proxy → `agent-api:8000` Service.
- Agent 내부에서 `MCP_SERVER_URL=http://kubernetes-mcp:8000/mcp`를 사용합니다(설정 가능).
- MCP Service는 **ClusterIP 내부 전용**이고 공개 Ingress/LoadBalancer로 노출하지 않습니다.
- 프론트엔드는 `/api`를 단순 전달하며 요청 경로 `/api/chat`을 불필요하게 잘라내지 않습니다.

## 4. MCP와 Agent Loop

Agent는 MCP 도구 메타데이터(이름, 설명, 입력 스키마)를 LLM의 Function Tool 규격에 맞게 제공하고, 모델이 요청한 Tool 호출을 검증한 후 MCP Client SDK로 실행합니다.

```text
질문 수신
  → 허용된 Tool 목록 확보
  → LLM 판단
  → Tool 필요? ─ 아니오 → 최종 답변
       │ 예
       ▼
  Tool 이름·인자·Namespace·횟수 검증
       → MCP 호출 → 결과 수신·검증 → LLM에 전달
       → 필요 시 반복 → 근거 포함 답변
```

초기 가드레일: **LLM 판단 6라운드, MCP 호출 총 8회, 요청 전체 60초, 개별 MCP 호출 10초**. 독립 조회 병렬화는 향후 최적화 대상이며, 초기 구현은 순차 호출이 기본입니다.

Tool 실행 자체가 성공했어도 결과가 불충분하면 `insufficient_evidence`로 답합니다. LLM이 `evidence`를 임의 생성한 값을 그대로 사용자에게 제공하지 말고, 실제 Tool 결과에서 확인할 수 있는 사실만 표시합니다.

## 5. Kubernetes 리소스와 정규화

핵심 Kubernetes 원본 필드:

- `metadata.name`, `metadata.namespace`, `metadata.labels`, `metadata.ownerReferences`
- `status.phase`, `status.containerStatuses[].ready/restartCount/state/lastState`
- `spec.containers[].resources.requests/limits`
- Event 관련 오브젝트, 유형, Reason, 발생 시각
- Deployment/ReplicaSet의 소유 관계와 replica/조건 정보

MCP Server는 이들 중 진단에 필요한 부분만 추려 [contracts.md](contracts.md)의 일정한 JSON 구조로 반환합니다. 누락·`null` 필드와 다중 컨테이너를 처리합니다.

### Pod → ReplicaSet → Deployment

```text
Deployment
  └─ ReplicaSet  (ownerReferences: Deployment)
       └─ Pod   (ownerReferences: ReplicaSet)
```

`get_pod()`로 Pod의 ownerReferences를 조회한 다음, `get_replicasets()`가 반환하는 ReplicaSet의 ownerReferences로 실제 Deployment 이름을 확인합니다. **Pod 이름을 잘라 Deployment를 추정하지 않습니다.** StatefulSet·Job·독립 Pod는 Deployment가 없을 수 있습니다.

### OOMKilled의 근거

- 실제 종료 사유는 해당 컨테이너의 `status.containerStatuses[].lastState.terminated.reason == "OOMKilled"`에서 확인합니다.
- `restartCount`는 **컨테이너 단위**이며, Pod `phase=Running`과 컨테이너 `currentReason=CrashLoopBackOff`는 함께 나타날 수 있습니다.
- Event에 OOMKilled가 반드시 남는 것은 아닙니다. `BackOff` Event는 보조 근거입니다.
- **Exit Code 137만으로 OOMKilled 확정 금지.** OOM 종료와 앱 메모리 누수(근본 원인)도 구분합니다.

## 6. Kubernetes 배포 구조

```text
Kubernetes cluster (Minikube 또는 EKS)
├── Namespace: copilot-system
│   ├── frontend Deployment + Service :80
│   ├── agent-api Deployment + Service :8000
│   ├── kubernetes-mcp Deployment + ClusterIP Service :8000
│   └── ServiceAccount: kubernetes-mcp-reader
└── Namespace: demo (초기 TARGET_NAMESPACE)
    ├── demo-app Deployment + Service
    ├── Role: copilot-readonly
    └── RoleBinding → copilot-system/kubernetes-mcp-reader
```

대상 Namespace 이름은 설정값이며 Demo App 이름을 하드코딩하지 않습니다. 서비스가 여러 앱을 조회할 수 있다는 것은 **같은 클러스터의 허용된 Namespace 안에서 공통 Kubernetes 리소스를 읽는다**는 뜻이지, 임의 클러스터에 무권한 접근한다는 뜻이 아닙니다.

### 최소 권한(RBAC)

- 대상 Namespace에서 `pods`, `pods/log`, `events`(core API), `deployments`, `replicasets`(apps API)에 대해 **`get/list`만** 허용합니다.
- `create/update/patch/delete/watch`, `secrets/configmaps` 내용 조회는 기본 금지합니다.
- Server 코드에서도 `namespace == TARGET_NAMESPACE`를 검증합니다.
- MCP Pod는 `load_incluster_config()`로 ServiceAccount 인증을 사용하며, kubeconfig를 이미지에 넣지 않습니다. 로컬 프로세스는 기본적으로 Mock Client를 쓰고, 실제 조회가 필요할 때만 명시적인 개발 모드에서 개발자 kubeconfig를 사용합니다.
- `TARGET_NAMESPACE`를 바꿀 때 Agent/MCP 설정과 대상 Namespace의 Role/RoleBinding을 함께 조정합니다.
- 애플리케이션 배포 권한(사람/CI)과 MCP Pod의 **조회용 ServiceAccount 권한**은 별개입니다.
- `copilot-system`과 `demo` 두 Namespace를 쓸 수 있는지 EKS 제공 주체에 확인해야 합니다.

## 7. 환경별 개발/배포 전략

### A. 각자 로컬 — 빠른 병렬 개발

- Frontend: Vite + Mock `/api/chat`.
- Agent: FastAPI + Mock MCP/LLM.
- MCP: Mock Kubernetes Client 및 MCP Tool 테스트.
- Demo: FastAPI + pytest, 실제 장애 검증은 로컬 K8s에서.
- 배포: Docker·Helm 템플릿·CI 검증.

서로 다른 컴포넌트가 아직 없어도 `docs/contracts.md`와 합성 fixture를 이용해 개발합니다. **모두가 항상 Minikube를 켤 필요는 없습니다.**

### B. Minikube — 실제 통합

Docker 이미지 빌드 → `minikube image load` → Helm 설치 → 실제 ServiceAccount/RBAC/Kubernetes API 확인 → OOMKilled 재현 → 브라우저 답변 확인.

- 배포 전 `kubectl config current-context`로 대상 클러스터를 확인합니다.
- Helm Chart의 현재 프로젝트 경로는 **`helm/kubernetes-ai-ops-copilot/`**을 유지합니다.
- 환경별 설정 파일을 `helm/values-local.yaml`, `helm/values-eks.yaml`로 분리할 계획입니다.
- Chart, 이미지, Makefile/스크립트는 실제 구현 전에는 실행 가능하다고 가정하지 않습니다.
- 로컬 UI는 `kubectl port-forward` 방식으로 접근하는 것이 기본입니다.

### C. EKS — 제공된 계정에서 최종 검증

- AWS 계정은 데모 약 2주 전 제공 예정이나 구체적인 권한·클러스터 제공 여부는 확인해야 합니다.
- **IAM 로그인만으로 EKS 클러스터와 `kubectl` 권한이 생기지 않습니다.** EKS Access Entry/RBAC, 리전, Node Group, 네트워크를 확인합니다.
- GHCR 또는 ECR 중 접근 가능한 이미지 레지스트리를 사용합니다. Minikube에 로드한 이미지는 EKS로 자동 전달되지 않습니다.
- EKS 노드 아키텍처(예: amd64)와 빌드 이미지 아키텍처를 맞춥니다.
- **같은 소스 코드와 Helm Chart**, 다른 values/레지스트리·네트워크 설정을 사용합니다.
- 비용 한도와 리소스 삭제 일정을 확인하며, EKS 실패 시 검증된 Minikube 시연을 준비합니다.

## 8. 보안과 실패 처리

- API Key, AWS Credential, kubeconfig, Kubernetes Secret 원문을 Git/이미지/문서에 넣지 않습니다.
- OpenAI Key는 팀장 관리, 런타임 환경변수/Secret에 안전하게 주입합니다.
- 로그·Event는 민감정보와 **프롬프트 인젝션**을 포함할 수 있는 비신뢰 데이터입니다. 마스킹·길이 제한 후 사용합니다.
- 사용자 인증이 없으므로 Copilot UI를 무인증 공개 서비스로 열지 않습니다.
- Kubernetes API 403/404/연결 실패/타임아웃을 일관된 Tool 오류로 변환합니다.
- 서버의 `/healthz`가 성공해도 Kubernetes API와 LLM의 가용성을 보장하는 것은 아닙니다.

## 9. 테스트 및 완료 기준

**Unit/Mock:** 각 컴포넌트가 독립 동작, 빈 데이터/다중 컨테이너/null/timeout 처리.

**Contract:** Frontend ↔ Agent 및 Agent ↔ MCP 요청·응답이 `contracts.md`/fixture와 일치.

**Integration:** MCP 실제 Kubernetes 조회, 타 Namespace·쓰기 권한 거부, Agent 멀티 Tool 호출, Nginx/Vite Proxy 통과.

RBAC 검사에서 `kubectl auth can-i --as`를 쓰려면 검사자의 impersonation(다른 주체를 대신해 요청하는) 권한이 필요합니다. 없으면 실제 MCP Pod의 ServiceAccount로 통합 검증합니다.

**End-to-end:** Demo OOMKilled 재현 → `get_pod` 종료 상태 확인 → 진단 답변의 `evidence`와 실제 결과 일치 → UI 표시.

CI는 Python/Frontend 테스트·빌드, Helm lint/template, Docker 빌드 검증을 목표로 구현 예정이며, EKS 자동 배포는 MVP에 포함하지 않습니다.

최종 기능은 **실제로 실행하고 재현한 증거**로 검증합니다. 계획된 기능이나 Mock 결과를 실제 EKS 성공으로 표현하지 않습니다.
