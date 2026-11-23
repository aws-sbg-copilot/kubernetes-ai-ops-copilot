# Architecture — Kubernetes AI Ops Copilot

이 문서는 **시스템이 왜, 어떻게 연결되는지**를 설명합니다. 구체적인 HTTP 요청·응답과 MCP Tool 필드는 [contracts.md](contracts.md)를 참고하세요. 개인별 역할·일정은 팀 Notion 및 GitHub Issues에서 관리합니다.

> **현재 상태 (2026-11-17):** HTTP 기반·MCP Tool·Frontend 입력 UI·Demo·Docker/CI 코드가 있습니다. 실제 Agent Loop·UI API 연결·전체 Helm/경로 구성은 후속 구현 대상입니다. 아래는 채택 설계이며 테스트·배포 성공의 선언이 아닙니다. 상세 배포 기준은 [deployment.md](deployment.md)를 따릅니다.

## 1. 목표와 경계

사용자가 자연어로 Kubernetes 장애를 질문하면, AI Agent가 적절한 MCP Tool을 호출하고 **실제 Kubernetes API의 관측값**에 근거해 원인 후보와 권장 확인 사항을 제시합니다.

**MVP 포함**

- 단일 Kubernetes 클러스터, 지정된 **단일 대상 Namespace**
- Helm 설정을 공유하고 `GET /api/config`로 현재 Namespace를 UI에 표시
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
| Agent API | Python 3.12, FastAPI, Pydantic | `/api/config`, `/api/chat`, LLM 호출, MCP Client, Agent Loop |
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
  │ GET /api/config (초기화), POST /api/chat (질문, JSON)
  ▼
Frontend (React + Vite/Nginx)
  │ /api reverse proxy
  ▼
Agent API (FastAPI) ───────► OpenAI Responses API (/api/chat 처리만)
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

### 대상 Namespace 설정과 Frontend 초기화 (Agent 구현, UI 연결 필요)

```text
Helm: release Namespace와 일치하는 공통 targetNamespace (실습: container-1)
  ├─ Agent API Deployment: TARGET_NAMESPACE
  │    └─ GET /api/config → {"target_namespace": "container-1"}
  │         └─ Frontend State → 상단 표시 → POST /api/chat의 namespace
  └─ MCP Server Deployment: TARGET_NAMESPACE (Agent와 동일한 값)
```

Agent의 설정 조회는 `TARGET_NAMESPACE`만 읽고 Kubernetes API·MCP·LLM을 호출하지 않습니다. Namespace 목록 탐색·사용자별 권한 확인·설정 변경 기능이 아니며, Credential 등 다른 설정을 공개하지 않습니다. 누락·유효하지 않은 설정은 임의 값으로 대체하지 않고 Agent 시작을 실패시킵니다. 설정 API에서 별도 detail/503을 반환하는 과거안은 사용하지 않습니다. 정상 응답은 Namespace 존재·Kubernetes 접근 권한·MCP 가용성을 보장하지 않습니다.

Frontend는 초기화 시 `/api/config`를 조회하고 State에 저장한 값으로 `Current Namespace: container-1`를 표시합니다(표시값은 설정 API에서 수신). 같은 값을 기존 `/api/chat` 요청의 `namespace`에 사용하며 요청·응답 스키마는 유지합니다. 설정 조회 중·실패 시에는 전송을 비활성화하고 로딩·오류 상태와 재조회 방법을 제공합니다. 하드코딩된 기본값이나 Namespace 변경·선택 UI는 사용하지 않습니다.

### 네트워크 규약

- 로컬 Vite는 루트 `/api/config`, `/api/chat`을 Agent 로컬 포트로 전달합니다. Agent8001 사용 시 API_PROXY_TARGET을 지정합니다.
- 배포 브라우저는 base path를 반영한 `/container-1/api/...`를 사용합니다. Nginx에서 팀 prefix를 제거해 내부 `/api/...`는 보존합니다.
- Agent의 MCP 주소는 `http://kubernetes-mcp:8000/mcp`, Agent Service는8000→컨테이너8001입니다. 브라우저에서 내부 DNS를 직접 호출하지 않습니다.
- 공개 HTTP ALB에는 게임·정적 안내·health만 제공합니다. 공개 Nginx8080의 API는403, 비공개8081만 로컬port-forward로 실제 AI를 사용합니다. 공개 API 403은 Minikube·EKS에서 확인했습니다. EKS의 비공개 AI E2E는 MCP RBAC 적용(2026-11-23) 후 확인했습니다.
- MCP는 ClusterIP 내부 전용입니다. Vite 빌드 base·게임 자산/config·WebSocket도 팀 경로를 반영합니다. 세부 경로·포트는 [배포 기준](deployment.md)을 따릅니다.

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
Namespace: container-1 (릴리스 app)
├─ frontend: Nginx (공개8080 / 비공개8081)
├─ agent-api: Service8000 → 컨테이너8001
├─ kubernetes-mcp: Service/컨테이너8000, /mcp
├─ demo-api: 게임8000 + 화면8080 (한Pod 두컨테이너)
└─ MCP ServiceAccount + Role + RoleBinding (같은Namespace)
```

4Pod/5컨테이너, replica1, Recreate·순차 업데이트를 채택합니다. 게임 메모리는 worker/Pod 사이에 공유되지 않으므로 worker1을 유지합니다. 별도 DB·gateway Pod는 추가하지 않습니다. 데모는 테스트 대상일 뿐 MCP 진단 로직에 이름을 하드코딩하지 않습니다.

Agent/MCP/RBAC의 대상은 공통 helper로 release Namespace에서 생성합니다. EKS에서 다른 targetNamespace는 거부합니다. 현재 차트의 demo 기본값·MCP 전용 템플릿은 후속 수정해야 합니다.

MCP는 in-cluster SA 인증, `pods`, `pods/log`, `events`, `deployments`, `replicasets`에 get/list만 허용합니다. 코드에서도 Namespace를 검사합니다. Secret/ConfigMap 내용·쓰기·watch 권한을 부여하지 않습니다. 다른 앱의 불필요한 SA 토큰은 마운트하지 않습니다.

배포자 RBAC 생성/bind/escalate·Secret 권한은 실제 확인 사항입니다. 부족하면 운영진 사전 생성 리소스를 참조하며 권한을 확대하거나 팀 kubeconfig를 Pod에 넣어 우회하지 않습니다.

## 7. 환경별 개발/배포 전략

- **독립 개발:** Frontend Mock config/chat, Agent Mock LLM/MCP, MCP Mock K8s, Demo 로컬 실행. 모든 팀원이 Minikube를 상시 켤 필요는 없습니다.
- **Minikube:** container-1·공통 차트·환경별 values로 실제 권한/네트워크/OOM을 검증합니다. 로컬 quota는 4주차 EKS 조건으로 재현합니다.
- **EKS:** 제공 팀 kubeconfig로 접속합니다. IAM 계정·AWS CLI·클러스터 생성은 기본 절차가 아닙니다. 팀 Namespace 밖 조회 Forbidden은 정상일 수 있습니다.
- **이미지/노출:** GHCR Public(`ghcr.io/g4hyun`, 조직 패키지 권한 부족으로 개인 계정 사용)·amd64·새불변태그, 공용 ALB의 팀 경로, 내부 Service는 모두 ClusterIP. Namespace·Quota·LimitRange·공유 ALB는 운영진 관리입니다.
- **자동화/증거:** [deployment.md](deployment.md)의 자원표·Makefile·Ingress 제한·주차별 제출을 따릅니다. 공개 게임과 비공개 AI 증거를 구분하며, 공개 AI가 평가 필수면 TLS/접근보호 제공을 먼저 해결합니다.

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

**설정/UI:** Agent 시작 시 누락/무효 설정 거부, `/api/config` 정상·통신 실패와 재시도, 조회 성공 전 전송 차단, 상단 표시값과 `/api/chat.namespace` 일치, 설정 조회의 Kubernetes/MCP/LLM 미호출을 검증합니다. Helm 렌더링 시 Agent/MCP에 동일한 `targetNamespace`가 주입되는지도 확인합니다.

**Integration:** MCP 실제 Kubernetes 조회, 타 Namespace·쓰기 권한 거부, Agent 멀티 Tool 호출, Nginx/Vite Proxy 통과.

RBAC 검사에서 `kubectl auth can-i --as`를 쓰려면 검사자의 impersonation(다른 주체를 대신해 요청하는) 권한이 필요합니다. 없으면 실제 MCP Pod의 ServiceAccount로 통합 검증합니다.

**End-to-end:** Demo OOMKilled 재현 → `get_pod` 종료 상태 확인 → 진단 답변의 `evidence`와 실제 결과 일치 → UI 표시.

CI에는 컴포넌트 테스트·빌드, Helm lint/template, Docker 빌드 job이 있습니다. 최신 실행 결과는 별도 확인하며 EKS 자동 배포는 MVP 필수가 아닙니다.

최종 기능은 **실제로 실행하고 재현한 증거**로 검증합니다. 계획된 기능이나 Mock 결과를 실제 EKS 성공으로 표현하지 않습니다.
