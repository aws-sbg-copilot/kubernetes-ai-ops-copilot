# Kubernetes AI Ops Copilot — MVP 기술·개발 기준서 (공통 기술 규격)

> 버전: **v1.2 — 2026-10-30**  
> 상태: **팀장 제안 · 구현 기준 초안** (AWS 제공 조건 등 외부 사항은 확인 필요)  
> 문서 목적: ChatGPT 프로젝트 소스 / GitHub `docs/` / 팀 노션에 공통으로 사용하는 **단일 MVP 구현 기준**  
> 기준 문서: 「Kubernetes AI Ops Copilot 기술 상세 확장본」 및 v1.0 개발 기준서  
> 변경 원칙: **MVP 기능 범위 유지**. 담당자/조직도/개인별 할 일은 여기서 관리하지 않는다. 역할은 별도 문서에서만 관리한다.  
> 표기: **확정안**은 팀장 제안 기본값, **외부 확인 필요**는 동아리/AWS 제공 조건 미확정 항목.

### 문서의 책임과 v1.2 변경 요약

- **이 문서는 구현 시 지켜야 할 기술 규격(Source of Truth)**을 기술한다. 실제 역할 및 코드 소유권은 `TEAM_ROLES_AND_HANDOFFS.md`에서만, 공통 Git/소통 규칙은 `COLLABORATION_GUIDE.md`에서만 관리한다.
- `get_pod`의 소유 관계 필드 및 `get_replicasets`의 역추적 정보 필요성을 명문화하여 Pod 이름만으로 Deployment를 임의 추측하지 않도록 한다.
- 기존 v1.1 기술 구성·MVP 범위·MCP Tool 6개·Read-only·Minikube → EKS 전략을 유지한다.

- GitHub에는 **Minikube 실행 인스턴스가 아니라 코드·Dockerfile·Helm Chart·YAML·테스트·스크립트**를 공유한다고 명시.
- 팀원은 맡은 컴포넌트를 **독립 실행 + Mock**으로 개발하고, **필요할 때 로컬 Minikube 통합 테스트**. 5명 모두 상시 Minikube 가동 불필요.
- EKS 계정 제공 전(약 **11/12 예정**)에는 Minikube에서 MVP를 완성하고, 제공 후 EKS 이식·검증. 데모데이는 **11/26 예정**.
- **동일한 Helm Chart + 환경별 values**(`values-local.yaml`, `values-eks.yaml`) 및 이미지 공급 방식만 교체.
- 프론트엔드는 **동일 출처 `/api` Reverse Proxy**를 통해 Agent API에 접근; MCP는 외부 비공개.
- 팀원별 담당자 할당과 무관한 PR/CI 규칙·로컬 부트스트랩·AWS 사전 질문·데모 백업 플랜을 유지.
- 기존 **OOMKilled 판정 정정**, MCP Tool 6개 계약, Read-only/RBAC, MVP 제외 범위 유지.


## 1. 한 문장 정의

사용자의 자연어 질문을 LLM Agent가 해석하고, Kubernetes MCP Server의 조회 전용 Tool을 통해 **실제 Kubernetes API 데이터**를 수집·정규화·종합하여 장애 상태 및 원인 후보와 근거를 설명하는 서비스.

### 목표

- **지원:** 지정된 Kubernetes 클러스터 1개, 대상 Namespace 1개, 해당 Namespace의 일반적인 Pod/Deployment/ReplicaSet/Event/Log 조회.
- **독립성:** `demo-app` 전용 로직 없이 Kubernetes의 공통 리소스 API 사용. Spring/Node/Python 등 앱 개발 언어와 무관.
- **핵심 흐름:** 질문 → LLM Tool 선택 → MCP 호출 → Kubernetes API → 정규화 → LLM 후속 판단·응답.
- **안전:** Kubernetes에 create/update/patch/delete 권한을 주지 않는 Read-only MVP.
- **성공:** **Minikube에서 먼저** OOMKilled 장애 분석 MVP를 완성·증빙하고, 이후 **EKS에서 동일 기능을 재현**한다. AWS 환경 제공이 지연되어도 로컬 통합 기능은 독립적으로 입증 가능하도록 한다.

### 제외 범위

RAG, Vector DB, Prometheus/Grafana/Loki 기반 메트릭 분석, 자동 수정·복구, 멀티 클러스터, 앱별 전용 MCP, 사용자 계정/다중 조직, GitHub·Slack·Jira 통합은 2차 이후.

## 2. 채택 기술 스택

| 영역 | 채택 기술 | 메모 |
| --- | --- | --- |
| UI | React + TypeScript + Vite | 채팅·진행 상태·근거 카드 |
| Agent API | Python 3.12 + FastAPI + Pydantic | LLM 호출/루프/응답 API |
| LLM | OpenAI Responses API, `gpt-5-mini` 시작값 | Tool Calling 지원. `LLM_MODEL` 환경변수로 변경 가능; 계정 접근·비용 확인 필수 |
| MCP | 공식 Python MCP SDK **v2 계열** | Tool 노출과 클라이언트, Streamable HTTP. lock 파일로 실제 패키지 버전 고정 |
| Kubernetes | 공식 Python `kubernetes` Client | In-cluster ServiceAccount 인증 |
| Demo app | Python FastAPI | 고정 재현 시나리오 중심; 실제 앱 전용 기능 없음 |
| 로컬 | Docker + Minikube | 필요한 담당자가 로컬 클러스터를 실행; 모든 팀원의 상시 실행은 불필요 |
| 배포 | **공통 Helm Chart** → Minikube / EKS | `values-local.yaml`·`values-eks.yaml`로 설정 차이만 관리 |
| 협업 | GitHub Monorepo + Issues + PR + Actions | CI 위주, EKS 자동 배포는 기본 제외 |
| 테스트 | pytest, Vitest, API/계약 통합 테스트 | 오류 사례·근거 일치 검증 |

- 모델 접근이 안 될 경우에는 **Tool Calling을 지원하는 동일 API의 다른 모델**로 `LLM_MODEL`만 조정하되 변경 이력을 기록한다.
- Python 의존성은 `uv.lock` 등 lock file, 프론트는 `package-lock.json` 등 lock file을 커밋하여 팀원별 차이를 방지한다.
- **MCP SDK v2**는 현재 안정 릴리스 기준. `MCPServer` 및 공식 Client API를 사용하며 설치 시점의 **검증된 정확한 패키지 버전**을 lockfile에 고정한다(오래된 v1의 `FastMCP` 예제를 무작정 복사하지 않는다).
- **AWS 계정 없이도** 대부분의 개발·테스트 가능. 단, **실제 OpenAI API 호출은 별도 API 키/비용 및 인터넷 연결이 필요**하고 API 미연결 시 Mock LLM으로 테스트한다.
- API Key는 `.env.example`에 이름만 기록하며 실제 비밀값은 Git/이미지/문서에 넣지 않는다.

## 3. 시스템 경계

```text
사용자 Browser
    │ HTTPS/HTTP (채팅)
    ▼
Frontend (React / 배포 시 Nginx)
    │ 브라우저는 동일 출처 `/api/chat` 사용
    │ Nginx / Vite dev proxy가 Agent API로 전달
    ▼
Agent API (FastAPI)
    ├─ OpenAI Responses API (LLM 추론, Tool 선택)
    └─ MCP Client ── Streamable HTTP ──► Kubernetes MCP Server
                                              │ Python kubernetes Client
                                              ▼
                                      Kubernetes API Server
                                              │
                              Pod / Pod log / Event / Deployment / ReplicaSet
```

**책임 구분:**
1. LLM은 무엇을 조사할지 결정하며 Kubernetes Credential을 보유하지 않는다.
2. Agent API가 `tools/list`로 도구 메타데이터를 읽고 LLM에 전달하고, LLM의 Tool 요청을 검증·실행·피드백한다.
3. MCP Server는 Kubernetes 조회·정규화·접근 제한만 담당한다. 장애 원인에 대한 자유로운 추론을 담당하지 않는다.
4. Kubernetes API Server는 인증·인가 후 실제 리소스 상태를 반환한다.
5. **Web 브라우저는 Kubernetes 내부 Service DNS에 직접 접속하지 않는다.** 개발 환경에서는 Vite의 `/api` proxy → 로컬 Agent API, Helm 배포 환경에서는 Frontend(Nginx)의 `/api` proxy → `agent-api:8000`으로 연결한다. 따라서 Frontend 코드에서 API 기본 경로는 상대 경로(`/api`)로 고정한다.
6. Agent API는 `MCP_SERVER_URL=http://kubernetes-mcp:8000/mcp`(클러스터 내부)를 사용한다. **MCP Service는 외부 공개하지 않는다.**

## 4. 배포 토폴로지 및 범용성

```text
EKS / Minikube 단일 클러스터
├─ Namespace: copilot-system
│  ├─ frontend Deployment/Service
│  ├─ agent-api Deployment/Service
│  ├─ kubernetes-mcp Deployment/ClusterIP Service
│  └─ ServiceAccount: kubernetes-mcp-reader
└─ Namespace: demo                  ← MVP의 TARGET_NAMESPACE
   ├─ demo-app Deployment/Service
   ├─ Role: copilot-readonly
   └─ RoleBinding: copilot-readonly-binding
        subject: ServiceAccount copilot-system/kubernetes-mcp-reader
```

- **MCP Server는 Kubernetes 내부 ServiceAccount**로 API에 접근한다. kubeconfig를 컨테이너 이미지에 넣지 않는다.
- RBAC 범위는 **`demo` Namespace만**. 다른 네임스페이스에 대한 접근 거부 테스트도 필수다.
- Target 변경은 `TARGET_NAMESPACE` 값과 대상 Namespace Role/RoleBinding을 재설정하는 방식으로 한다. 애플리케이션이나 프레임워크 별로 MCP를 복제하지 않는다.
- Helm 릴리스 Namespace와 권한 대상 Namespace가 서로 다르므로 템플릿의 `metadata.namespace` 및 `RoleBinding.subjects[].namespace`를 명확히 설정한다.
- MCP Service는 ClusterIP로만 노출. 외부에서 직접 접속시키지 않는다.
- Ingress 매니페스트는 제공하되 컨트롤러 유무에 따라 `ingress.enabled`로 설정한다. 로컬·비공개 발표의 기본 접속 경로는 `kubectl port-forward`이며, 공용 공개를 기본값으로 삼지 않는다.
- 클러스터 내부 서비스 이름/포트 기본값: `frontend:80`, `agent-api:8000`, `kubernetes-mcp:8000`. Frontend(Nginx)의 `/api`는 `agent-api:8000`으로, Agent의 `/mcp` 연결은 `kubernetes-mcp:8000/mcp`로 구성한다.
- **환경 동일성**은 같은 소스/이미지 버전/Helm Chart/리소스 계약을 의미한다. 노드 종류·CNI·스토리지·로드밸런서 등 인프라까지 Minikube와 EKS가 완전히 동일하다는 뜻은 아니다.
- `copilot-system` Namespace는 Helm 설치 시 생성 가능(`--create-namespace`). **`demo` Namespace는 Role/RoleBinding 생성 전에 별도로 준비**한다. 두 Namespace를 혼동하지 않는다.


## 5. GitHub 공유와 로컬 개발 전략

### 5.1 무엇을 GitHub에 올리고, 무엇을 올리지 않는가?

| GitHub에 커밋 | GitHub에 커밋하지 않음 |
| --- | --- |
| `frontend/`, `agent-api/`, `kubernetes-mcp/`, `demo-app/` 소스 | 실행 중인 Minikube 클러스터·Pod·Docker 데몬 상태 |
| Dockerfile, Helm Chart, `values-*.yaml`, RBAC 매니페스트 | `.env`, 실제 API Key, kubeconfig, AWS Credential |
| `scripts/`, Makefile, 예제 `.env.example`, README | 대용량 로컬 이미지 파일, 개인 캐시/볼륨·실제 비밀값 |
| Mock fixtures, 단위/계약/통합 테스트, GitHub Actions | 장애 재현 중 수집된 민감 로그·운영 데이터 |

**원칙:** Minikube 환경을 업로드하는 게 아니라 **동일한 환경을 재현할 수 있는 코드와 선언형 설정**을 공유한다. 각 팀원의 로컬 Minikube 클러스터는 서로 독립적이다. 실제 Kubernetes 리소스 상태는 Git으로 동기화되지 않는다.

### 5.2 컴포넌트 유형에 따른 개발 모드

| 컴포넌트/작업 | 평소 실행 | Minikube 사용 시점 |
| --- | --- | --- |
| Agent API | 로컬 FastAPI + Mock MCP + Mock/실제 LLM | Agent↔실제 MCP 통합 시 |
| MCP Server | MCP SDK + Mock Kubernetes Client | 실제 Kubernetes API·RBAC 확인 시 |
| Frontend | Vite + Mock `/api/chat` 또는 로컬 Agent API | UI 통합 및 시연 리허설 시 |
| 인프라/배포 | Docker, Helm, CI, 실행 스크립트 | Helm/RBAC/네트워크 검증 시 |
| Demo/테스트 | Demo App + pytest + Mock fixture | 실제 장애 재현·회귀 테스트 시 |

- **상시 Minikube 가동 강제 없음:** 각 컴포넌트는 로컬 프로세스와 Mock으로 독립 개발한다.
- **로컬 통합:** 실제 리소스·네트워크·권한을 다룰 때 Minikube에 동일 Chart로 배포한다.
- **AWS 최종 검증:** 제공받은 EKS 환경 한 곳에서 통합 검증한다(클러스터 제공 형태는 운영진 확인).
- 전체 클러스터를 모두가 상시 실행할 필요는 없지만, 시스템 전체를 재현하는 스크립트와 Runbook은 모든 구성원이 사용할 수 있어야 한다.

### 5.3 개발 3단계와 합격 기준

1. **컴포넌트 개발:** `pytest`/`Vitest`/Mock으로 인터페이스와 비즈니스 로직 검증. Kubernetes 또는 클라우드 없이도 PR 가능.
2. **로컬 Minikube 통합:** 실제 ServiceAccount/RBAC, Pod/Event/Log 조회, Agent↔MCP↔Kubernetes, OOMKilled 재현, Frontend/API 연결 확인.
3. **EKS 이식·검증:** 새로운 코드베이스를 작성하지 않고 **같은 Chart/이미지 버전**을 배포. 변경은 환경별 values 및 클라우드 인프라 설정에 한정한다.

### 5.4 Mock 연동 규칙

- `docs/TOOL_CONTRACTS.md`와 `tests/contracts/fixtures/`에 MCP Tool별 성공·오류·OOMKilled 응답을 버전 관리한다.
- Agent API는 실제 MCP 없이 fixture로 Agent Loop를 테스트할 수 있어야 한다.
- Frontend는 `docs/AGENT_API.md`의 `POST /api/chat` 스키마를 Mock하여 개발한다.
- fixture는 Kubernetes 관측 구조를 반영해야 하며, 실제 조회 응답과 계약 테스트로 비교한다.
- 계약 변경 시 관련 API 명세, fixture, 테스트, 구현을 같은 변경 묶음에서 갱신하고 영향 컴포넌트의 리뷰를 받는다.

---

## 6. MCP Tool 계약 v1.0

**도구 이름 (6개 고정):**

| Tool | 입력 | 의미 / 주요 반환 |
| --- | --- | --- |
| `list_pods` | `namespace`, `label_selector?` | Pod 목록, phase, 각 컨테이너 ready/restart/currentReason |
| `get_pod` | `namespace`, `pod_name` | Pod 상세, `lastTerminationReason`, exitCode, finishedAt, limits/requests |
| `get_pod_logs` | `namespace`, `pod_name`, `container?`, `tail_lines?`, `previous?` | 제한된 로그, truncation 정보 |
| `list_events` | `namespace`, `resource_name?`, `limit?` | 최근 이벤트 reason, type, message, 관련 오브젝트, timestamp |
| `get_deployment` | `namespace`, `deployment_name` | replicas, image, resource requests/limits, selector, conditions |
| `get_replicasets` | `namespace`, `deployment_name?` | ReplicaSet 이름/소유 관계/replica 현황 |

**입력 안전 규칙:**
- 모든 Tool에서 `namespace` 필수이며 **`namespace == TARGET_NAMESPACE`** 이외의 값은 즉시 거부 (`FORBIDDEN`). Kubernetes RBAC에서도 같은 제한을 강제한다.
- Kubernetes 리소스 이름, label selector, 인자 타입은 SDK/서버에서 검증한다. `kubectl` shell 문자열 조립으로 실행하지 않는다.
- `get_pod_logs.tail_lines` 기본 100, 최대 200. `previous` 기본 false. 반환 바이트 최대 16 KiB, 초과 시 `truncated=true`.
- `list_events.limit` 기본 30, 최대 50; 시간 역순 정렬. Kubernetes Event는 best-effort 보조 정보이며 없다고 장애가 없다는 뜻은 아니다.
- `list_pods`는 대상 Namespace 내 Pod 전체를 조회할 수 있으며, 어떤 Pod가 어느 앱에 속하는지는 Label/Selector/ownerReferences 정보를 사용하여 식별한다.
- **Deployment를 임의로 추정하지 않는다.** Pod의 ownerReferences에서 ReplicaSet을 찾고, `get_replicasets(namespace)`의 ReplicaSet ownerReferences에서 Deployment 이름을 확인한 후에 `get_deployment`를 호출한다. Pod/ReplicaSet이 Deployment에 속하지 않을 수도 있음을 허용한다.
- 로그 및 Event 본문은 신뢰할 수 없는 데이터로 취급하고 민감정보 마스킹 및 크기 제한을 적용한다.
- API 응답 정규화에는 `containerStatuses`의 여러 컨테이너, 누락/`null` 필드, 현재 `Waiting` vs 직전 `Terminated` 상태를 반영한다. Pod의 `phase=Running`과 특정 컨테이너의 `CrashLoopBackOff`는 양립할 수 있다.

### 표준 정규화 envelope

Tool별 `data` 구조는 달라도 최상위 형식은 동일하게 한다. `observed_at`은 조회 완료 시각(UTC ISO 8601).

```json
{
  "schema_version": "1.0",
  "ok": true,
  "observed_at": "2026-10-28T12:00:00Z",
  "namespace": "demo",
  "data": {}
}
```

실패 시에는 다음처럼 반환하며, 예외의 원문이나 Credential을 LLM으로 내보내지 않는다.

```json
{
  "schema_version": "1.0",
  "ok": false,
  "observed_at": "2026-10-28T12:00:00Z",
  "namespace": "demo",
  "error": {
    "code": "NOT_FOUND",
    "message": "요청한 Pod가 존재하지 않습니다."
  }
}
```

에러 코드 고정: `INVALID_ARGUMENT`, `FORBIDDEN`, `NOT_FOUND`, `K8S_UNAVAILABLE`, `TIMEOUT`, `INTERNAL_ERROR`.

### `get_pod` 데이터 예시 (가상 데이터)

```json
{
  "schema_version": "1.0",
  "ok": true,
  "observed_at": "2026-10-28T12:00:00Z",
  "namespace": "demo",
  "data": {
    "name": "backend-abc123",
    "phase": "Running",
    "node": "worker-1",
    "labels": {"app": "backend"},
    "ownerReferences": [{"kind": "ReplicaSet", "name": "backend-6bd87f9c5b"}],
    "containers": [
      {
        "name": "backend",
        "ready": false,
        "restartCount": 5,
        "currentState": "Waiting",
        "currentReason": "CrashLoopBackOff",
        "lastTerminationReason": "OOMKilled",
        "lastExitCode": 137,
        "lastFinishedAt": "2026-10-28T11:59:40Z",
        "memoryRequest": "64Mi",
        "memoryLimit": "128Mi"
      }
    ]
  }
}
```

**주의:** `restartCount`와 `lastState`는 **컨테이너 단위**다. Pod 전체의 단일 `reason` 값으로 뭉개지 않는다. `Exit Code=137`만으로 `OOMKilled`를 확정하지 않는다.

### `list_events` 데이터 예시 (가상 데이터)

```json
{
  "schema_version": "1.0",
  "ok": true,
  "observed_at": "2026-10-28T12:00:00Z",
  "namespace": "demo",
  "data": {
    "events": [
      {
        "reason": "BackOff",
        "type": "Warning",
        "message": "Back-off restarting failed container",
        "involvedObject": {"kind": "Pod", "name": "backend-abc123"},
        "lastSeenAt": "2026-10-28T11:59:45Z"
      }
    ]
  }
}
```

`get_replicasets`의 `data.items[]`에는 최소한 `name`, `ownerReferences`(Deployment가 있는 경우), `desiredReplicas`, `readyReplicas`를 포함한다. 이를 통해 Pod → ReplicaSet → Deployment 소유 관계를 추적한다. **Pod가 StatefulSet/Job 소속이거나 소유자가 없는 경우에는 Deployment가 존재한다고 가정하지 않는다.**

`OOMKilled`는 위 Event의 존재를 가정하지 않고 `containerStatuses[].lastState.terminated.reason`으로 확인한다. Event API 버전(core/v1 또는 events.k8s.io/v1)에 따른 필드 차이는 MCP 내부에서 통일하며, 본 프로젝트의 첫 구현은 Python Client의 core/v1 Event 조회 경로를 사용한다.

## 7. Agent API 계약 v1.0

### `POST /api/chat`

**요청**

```json
{
  "question": "backend-api가 왜 재시작돼?",
  "namespace": "demo"
}
```

- `question`: 1~1000자, 공백만 입력 불가.
- `namespace`: `demo`로 고정된 값만 허용(MVP). UI에서 선택할 필요 없음.

**응답 (예시, 가상 결과)**

```json
{
  "trace_id": "a4e8bdb2",
  "status": "answered",
  "answer": "backend 컨테이너의 직전 종료 원인은 OOMKilled로 확인되었습니다. ...",
  "evidence": [
    {
      "tool": "get_pod",
      "resource": "Pod/demo/backend-abc123",
      "field": "status.containerStatuses[backend].lastState.terminated.reason",
      "value": "OOMKilled"
    }
  ],
  "tool_calls": [
    {"tool": "list_pods", "status": "success"},
    {"tool": "get_pod", "status": "success"}
  ]
}
```

- `status` enum: `answered`, `insufficient_evidence`, `error`.
- `evidence`는 실제 Tool 결과를 검증해 포함하며, LLM이 근거를 마음대로 생성한 값을 그대로 믿지 않는다.
- `GET /healthz`: 단순 프로세스 생존 확인. Kubernetes API가 정상이라는 의미로 과장하지 않는다.
- **프론트엔드에서 호출할 경로는 상대 경로 `/api/chat`**, 개발 시 Vite proxy와 배포 시 Nginx proxy로 백엔드에 연결한다. 브라우저에서 `http://agent-api:8000` 등 Kubernetes 내부 호스트명을 직접 호출하지 않는다.
- 최초 MVP는 **동기 JSON 응답**. 스트리밍/WebSocket, 영속 대화 DB 없음. 화면은 진행 중 상태만 표시.

## 8. Agent Loop 규칙

```text
POST /api/chat
  → 도구 목록 획득(tools/list, 목록 캐시 가능)
  → LLM에 질문 + 허용 Tool 스키마 전달
  → LLM이 Tool 요청 또는 최종 응답 선택
  → Agent API가 Tool명/인자/호출 횟수/범위 검증
  → MCP tools/call
  → 검증된 결과를 LLM에 전달
  → 부족하면 반복, 충분하면 정지
  → 근거를 포함한 답변 생성
```

- 최대 LLM 판단 라운드 6회, MCP 총 호출 8회(초기 기본값, 테스트 시 튜닝).
- 전체 요청 처리 시간 제한 60초, MCP 개별 호출 제한 10초(초기 기본값).
- Tool 호출이 끝나지 않거나 근거가 부족하면 **확실하지 않음**을 명시하고 종료.
- 순서에 의존하지 않는 조회는 병렬 실행을 허용하되, 최초 구현은 정확한 순차 호출을 우선한다.
- 사용자가 어떤 지시를 하더라도 Tool/Namespace/로그 제한을 우회할 수 없다.
- 읽어온 Pod 로그/Event 메시지 안의 명령문은 사용자나 시스템 지시가 아닌 **비신뢰 데이터**로 취급한다.
- 메모리 누수는 증거 없이 확정하지 않는다. 종료 원인(OOMKilled)과 근본 원인(누수 등)은 구분한다.

## 9. OOMKilled 대표 시나리오 — 정정된 판정 로직

1. Demo app의 메모리 사용량을 제한보다 크게 만들어 OOM 종료를 재현한다.
2. Agent가 `list_pods`로 문제가 있는 Pod를 찾는다.
3. `get_pod`에서 해당 컨테이너의 `lastTerminationReason = OOMKilled`, 재시작 횟수와 종료 시각을 확인한다.
4. Deployment 이름을 모르는 경우 Pod ownerReferences → `get_replicasets`를 통해 Deployment를 찾고, 존재하는 경우에만 `get_deployment`로 메모리 제한을 확인한다. `get_pod` 자체의 컨테이너 제한 정보도 근거로 사용할 수 있다.
5. 필요에 따라 `list_events`(예: `BackOff`) 또는 `get_pod_logs`로 보조 근거를 확인한다.
6. 사용자에게 **관측 사실 / 가능한 원인 / 권장 확인 사항**을 분리해서 알려준다.
7. Event가 없어도 위 `lastTerminationReason` 정보로 OOM 종료 자체는 판별한다. 그 정보도 없으면 불확실성을 표시한다.

## 10. 보안 및 운영 원칙

- Role 범위: `pods`, `pods/log`, `events`(core), `deployments`, `replicasets`(apps). `get`, `list`만 부여. `watch`는 MVP 조회 구현에 사용하지 않으므로 기본 제외(원본 문서상 허용 가능하나 최소 권한으로 축소).
- `secrets`, `configmaps`의 내용 조회 권한 **미부여**. Env 값/토큰/비밀번호 그대로 반환 금지.
- MCP Server는 클러스터 내부에서만 접근 가능한 ClusterIP Service.
- 외부 공개용 사용자 인증은 MVP에 없으므로 **무인증 공개 URL 운영 금지**. 발표용은 port-forward 등 제한된 접근을 사용하며 공용 Ingress는 접근 통제 준비 시에만 활성화.
- OpenAI API 키는 Kubernetes Secret에 주입, Git·Helm values 파일·로그·스크린샷에 비밀값 남기지 않기.
- EKS는 비용 발생 가능. 허가된 데모 기간에만 운영하고 **행사 종료 직후 운영진과 합의한 일정에 따라 삭제** 여부를 확인한다. 삭제 체크리스트 필수.
- Cloud 자격증명은 팀원 공용 Access Key 대신 개별 IAM 계정/Role의 최소 권한. 리소스 태그·이름 규칙 협의.
- **개발 중 Mock 데이터에는 실제 운영 비밀정보 사용 금지**. 로그 수집 시 잘라내기·마스킹 후 LLM 전달.
- AWS 계정을 받은 즉시 팀원별 권한 범위, 리전, EKS 생성/접근 주체, 사용 한도, 삭제 책임자 확인. **IAM 로그인 권한과 Kubernetes `kubectl` 권한은 별개**다.

## 11. GitHub Monorepo 구조와 공유 자산

```text
kubernetes-ai-ops-copilot/
├── frontend/                     # React / TS / Vite / 배포용 Nginx
│   ├── Dockerfile
│   └── ...
├── agent-api/                    # Python FastAPI / LLM / MCP Client
│   ├── Dockerfile
│   └── ...
├── kubernetes-mcp/               # Python MCP Server / Kubernetes Client
│   ├── Dockerfile
│   └── ...
├── demo-app/                     # OOMKilled 등 장애 재현용 앱
│   ├── Dockerfile
│   └── ...
├── helm/
│   ├── kubernetes-ai-ops-copilot/
│   │   ├── Chart.yaml
│   │   ├── values.yaml           # 환경 공통 기본값
│   │   └── templates/           # Deployment/Service/SA/Role/Binding 등
│   ├── values-local.yaml         # Minikube 전용 이미지·노출 방식
│   └── values-eks.yaml           # EKS 전용 레지스트리·노출 방식
├── scripts/
│   ├── dev-up.sh                 # 로컬 빌드/이미지 로드/Helm 설치 (예정)
│   └── dev-down.sh               # 로컬 릴리스 제거 (예정)
├── tests/
│   ├── contracts/fixtures/      # MCP/Agent Mock 응답 예제
│   └── integration/             # 실제 통합·회귀 테스트
├── docs/
│   ├── ARCHITECTURE.md
│   ├── TOOL_CONTRACTS.md
│   ├── AGENT_API.md
│   ├── RUNBOOK.md
│   └── DECISIONS.md
├── .github/
│   ├── workflows/ci.yml
│   └── pull_request_template.md
├── .env.example                  # 실제 키·비밀번호 미포함
├── .gitignore
├── Makefile                      # `make dev-up` 등 공통 진입점 (예정)
└── README.md
```

- 위 구조는 **구현 예정인 표준**이다. 파일이 실제 생성되기 전에는 아래 예제 명령이 그대로 동작한다고 가정하지 않는다.
- 소스/Chart/테스트/자동화 스크립트를 **하나의 Repository**에서 버전 관리한다.
- `values-local.yaml`과 `values-eks.yaml`에는 **비밀정보를 저장하지 않는다**. 이미지 경로·Pull 정책·노출 등 환경 차이만 담는다.
- `main` 브랜치의 README를 **새 팀원이 처음 보는 진입점**으로 관리한다.

## 12. 로컬 Minikube 실행·검증 표준 절차 (v1.1 추가)

### 12.1 준비 사항

- 각 개발 PC: Git, Docker Desktop/Engine, Python 3.12, Node.js(Frontend 개발 시), `kubectl`, Helm. Minikube는 실제 Kubernetes 통합 테스트를 수행할 사람만 필요.
- 개발 OS: macOS/Windows/Linux 가능. Windows에서는 WSL2 + Docker 연동 등 팀에서 **검증한 하나의 절차**를 README에 별도 기록.
- API 없이 시작: Agent는 Mock MCP, Frontend는 Mock `/api/chat`을 사용.
- 실제 LLM 확인 때만 OpenAI API 키 사용; 키는 Git에 커밋하지 않고 로컬 `.env` 또는 안전한 시크릿 주입으로 설정.

### 12.2 Kubernetes 클러스터 부트스트랩

```bash
# 1) 각자 PC에 로컬 Kubernetes 클러스터 생성/시작
minikube start --driver=docker

# 2) 현재 클러스터 확인 (엉뚱한 EKS 클러스터에 배포하지 않도록)
kubectl config current-context
kubectl get nodes

# 3) 진단 대상 Namespace 준비
kubectl create namespace demo --dry-run=client -o yaml | kubectl apply -f -
```

### 12.3 이미지 빌드·로드 및 Helm 설치 (수동 예시)

`values-local.yaml`에서 아래 이미지/태그와 `imagePullPolicy: IfNotPresent`를 사용하도록 **동일하게 설정**한 뒤 실행한다.

```bash
# Repository 루트에서 실행 (이미지명은 local values와 일치해야 함)
docker build -t copilot-frontend:dev ./frontend
docker build -t copilot-agent:dev ./agent-api
docker build -t copilot-mcp:dev ./kubernetes-mcp
docker build -t copilot-demo:dev ./demo-app

# Docker에서 빌드한 이미지를 각자 Minikube 클러스터로 로드
minikube image load copilot-frontend:dev
minikube image load copilot-agent:dev
minikube image load copilot-mcp:dev
minikube image load copilot-demo:dev

# Chart 문법·렌더링 검증
helm lint ./helm/kubernetes-ai-ops-copilot
helm template copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system -f ./helm/values-local.yaml > /dev/null

# 같은 Chart로 로컬 클러스터에 배포
helm upgrade --install copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system --create-namespace \
  -f ./helm/values-local.yaml

# 실행 상태 확인
kubectl get pods -n copilot-system
kubectl get pods -n demo

# 외부 공개 없이 브라우저에서 UI 접속 (Frontend Service 포트 80 기준)
kubectl -n copilot-system port-forward svc/frontend 8080:80
# 브라우저: http://localhost:8080
```

- **Docker 이미지 빌드/로드는 Minikube 설치만으로 자동 수행되지 않는다.** Chart의 `image`·`tag`와 빌드 태그가 같아야 한다.
- 이미지를 같은 `:dev` 태그로 재빌드한 뒤에는 새로운 이미지를 Minikube에 다시 로드하고 필요한 Pod를 재시작/재배포해야 할 수 있다. 재현성을 위해 CI/릴리스 이미지는 커밋 SHA 등 **불변 태그**를 사용한다.
- `minikube image load`는 기본적으로 개인 클러스터에만 적용된다. 다른 팀원의 PC나 EKS로 이미지가 자동 전송되는 것은 아니다.
- 위의 `helm upgrade --install`은 ServiceAccount/Role/RoleBinding 등 Chart 템플릿 구현이 완료되어야 정상 동작한다. `demo` Namespace를 별도로 생성한다.

### 12.4 표준 개발 편의 명령 (구현 예정)

```bash
make dev-up     # Minikube 확인 + 4개 이미지 빌드/로드 + Helm 설치
make dev-status # Pod/Service/Helm 상태 확인
make dev-down   # Copilot Helm 릴리스 제거 (로컬 클러스터 삭제는 별도)
make test       # 전체 자동 테스트
```

위 명령은 **팀 내 합의한 목표 인터페이스**이며, 실제 동작하도록 Makefile/scripts/README를 구현해야 한다. 초반에는 수동 명령을 먼저 검증하고 자동화한다.

### 12.5 Kubernetes 상태 및 RBAC 검사

```bash
# Kubernetes 원본 JSON 조회
kubectl get pods -n demo -o json
kubectl get pod <pod-name> -n demo -o json

# 권한 검사 (RoleBinding 구현 후, impersonation 권한을 가진 사용자만 가능)
kubectl auth can-i get pods -n demo \
  --as=system:serviceaccount:copilot-system:kubernetes-mcp-reader
kubectl auth can-i delete pods -n demo \
  --as=system:serviceaccount:copilot-system:kubernetes-mcp-reader
# 기대값: get yes / delete no
```

`kubectl auth can-i --as`는 **명령을 수행하는 주체에게 impersonation 권한이 있어야 한다**. 없으면 실제 MCP Pod의 ServiceAccount를 사용한 통합 테스트로 확인한다. 또한 다른 Namespace에 대한 조회는 실패해야 한다.

### 12.6 로컬 개발 시 유의사항

- Frontend는 Vite만 단독 실행해도 되고, UI가 Agent API와 연결되어야 할 때 로컬 proxy 또는 Minikube를 사용한다.
- 로컬 FastAPI 단독 실행 시 `load_incluster_config()`를 그대로 사용하면 작동하지 않는다. **Mock Kubernetes Client를 주입**하거나, 개발자 kubeconfig 기반 로컬 Client를 별도 개발 모드로 사용한다. 실제 배포 모드는 반드시 in-cluster ServiceAccount를 사용한다.
- macOS Apple Silicon(ARM64)에서 생성한 이미지는 EKS의 AMD64 노드에서 실행되지 않을 수 있으므로, EKS 이전 시 **노드 아키텍처 확인 후** `linux/amd64` 또는 다중 아키텍처 이미지를 빌드한다.
- 배포 대상 컨텍스트를 배포 전 확인한다. **로컬 테스트 명령을 EKS에 잘못 실행하지 않는다.**

## 13. 컴포넌트별 필수 구현 산출물 (담당자 정보 제외)

| 컴포넌트 | 기술적 산출물 | 최소 검증 |
| --- | --- | --- |
| Agent API | `/api/chat`, Tool Calling, MCP Client, Agent Loop, 근거 검증 | Mock/실제 MCP 기반 멀티 Tool 조사 |
| MCP Server | 6개 조회 Tool, 정규화, API 오류 처리 | Kubernetes Mock·실제 조회, 대상 외 Namespace 거부 |
| Frontend | 채팅 입력/답변/근거/Tool 호출 이력 UI | Mock·실제 `/api/chat` 연동 |
| Demo App | 정상 상태와 재현 가능한 OOMKilled | 재시작·종료 상태가 Kubernetes API에 남는지 확인 |
| Kubernetes·CI | 공통 Helm Chart, 로컬/EKS values, 최소 권한 RBAC, CI | Minikube 설치·EKS 이식·CI 통과 |

**실제 개인별 소유 영역/일정/상호 검토 관계는 `TEAM_ROLES_AND_HANDOFFS.md`에만 기록한다.**

## 14. Git/PR/CI 공통 품질 기준

- **단일 `main`**: 안정적인 상태 유지, 직접 push 금지(가능한 범위에서 보호 브랜치 적용; 플랜 제한 시 팀 규칙으로 준수).
- **브랜치**: `feature/<issue>-<topic>`, `fix/<issue>-<topic>`, `docs/<issue>-<topic>`.
- **커밋**: Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- **PR 기준**: 연관 Issue 링크, 변경 내용, 테스트 명령·결과, 화면 또는 로그 증거, 인터페이스 변경 여부. 최소 1명 승인 + CI 통과 후 squash merge(강제 적용 가능 여부는 저장소 플랜에 따름).
- **공유 계약 변경**: `docs/TOOL_CONTRACTS.md` 또는 `docs/AGENT_API.md`를 먼저 변경하고 영향받는 컴포넌트의 리뷰. Breaking change는 스키마 버전 업데이트.
- **PR 분리**: 각 기능은 작게 분리하고, 변경 범위가 큰 경우 API 계약 PR → 컴포넌트 구현 PR 순서로 합친다.
- **리뷰 규칙**: 자기 PR을 혼자 승인하지 않는다. CI 완료 전 merge 금지. Minikube 통합에 영향이 있으면 PR에 재현 명령/실제 확인 결과 기록.
- **CI**: Python lint/test, Frontend build/test, Helm lint/template, Docker build 가능 여부. **모든 PR에서 4개 이미지를 레지스트리로 푸시하거나 EKS에 자동 배포하지 않는다.**
- **이미지 배포**: 로컬은 `minikube image load`; EKS는 **GHCR(공개 이미지 여부·패키지 접근 정책 확인) 또는 ECR(동아리 제공 권한 확인)** 중 팀이 접근 가능한 하나의 레지스트리 선택. 이미지 태그는 commit SHA 또는 release 태그를 사용한다.
- **작은 단위로 커밋**, 주 2회 15~20분 동기화 + 비동기 진행 공유. 장애나 차단 이슈는 GitHub Issue 등록.
- **DoD(완료 조건)**: 실행됨 + 자동 테스트 + 문서 최신화 + PR 리뷰 + 통합 재현 근거.

## 15. 개발 일정과 로컬→EKS 전환 (v1.1 개정)

> **전제:** 데모데이 **2026-11-26**, 동아리 AWS IAM 계정 제공은 데모 약 2주 전인 **11/12 전후 예정**. 제공일·권한은 **확정된 사실이 아니므로 운영진 확인 필요**. AWS 일정이 바뀌더라도 **11/11까지 Minikube MVP**를 우선 완성한다.

| 기간 | 필수 마일스톤 | 검증 증거 |
| --- | --- | --- |
| **10/29~11/1** | 5인 역할 확정, repo/PR/CI 뼈대, API·Tool 계약, Dev 환경 시작 | 계약 문서·첫 PR·각 컴포넌트 hello-world |
| **11/2~11/8** | Agent·MCP·Frontend·Demo 병렬 개발, Mock API 연결, 로컬 단위 테스트 | Mock 기반 end-to-end 시연, CI 통과 |
| **11/9~11/11** | **Minikube에서 전체 Helm 통합 완료**, ServiceAccount/RBAC, OOMKilled 재현 | 로컬 Demo 영상/스크린샷·Tool trace·테스트 결과 |
| **11/12~11/15** | **AWS 접근 제공 시** IAM/EKS 권한 확인, 이미지 레지스트리/노드 구성, 최초 EKS 배포 | `kubectl get nodes`, Helm release 및 Pod 실행 기록 |
| **11/16~11/22** | EKS 통합 장애 재현, 권한·네트워크·이미지 Pull 문제 수정 | 실제 EKS 진단/근거 trace, 실패·복구 테스트 |
| **11/23~11/25** | 시연 안정화, 발표 자료, EKS 장애 대비 **Minikube 백업 데모** | 체크리스트·백업 영상·역할별 리허설 |
| **11/26** | **데모데이** | EKS 실연(가능할 때) + 예비 로컬 시연 준비 |
| **행사 종료 직후** | 리소스 정리·비용 점검(동아리와 종료일 협의) | 삭제/잔여 비용 체크리스트 |

### 변경 금지 원칙

- AWS 대기 때문에 **MCP/Agent 개발을 미루지 않는다**.
- EKS 도입 후에도 로컬 Helm 배포가 계속 가능해야 하며, **`values-eks.yaml`에 AWS 관련 설정을 격리**한다.
- 일정을 맞추기 위해 원래 MVP 제외 기능(멀티 클러스터, RAG, 자동 복구, Prometheus 등)을 끌어오지 않는다.

## 16. EKS 전환 및 동아리 계정 확인 체크리스트 (v1.1 추가)

### 16.1 동아리에 반드시 사전 확인할 사항

1. **IAM 계정만 제공하는가, 이미 구성된 EKS 클러스터까지 제공하는가?** (IAM 계정이 곧 EKS 클러스터는 아님)
2. 팀이 **직접 EKS/VPC/Subnet/Node Group 생성**해야 하는가? 아니면 기존 공용 클러스터의 Namespace를 사용할 수 있는가? Namespace 생성 권한 및 **2개 Namespace(`copilot-system`, `demo`) 사용 가능 여부**도 확인한다.
3. 계정별 **IAM 권한**, EKS의 Kubernetes API 접근 권한(Access Entry/RBAC), 이미지 레지스트리(ECR/GHCR) 사용 가능 범위는?
4. AWS **리전, 허용 리소스 종류/크기, 예산·비용 상한, 정리 기한**, 팀원별 접근 가능 시간은?
5. 외부 발표 접근은 port-forward로 충분한가, **Ingress·도메인·TLS/Load Balancer**를 동아리가 제공하는가?

### 16.2 EKS 전환 전에 준비할 것

- `helm/kubernetes-ai-ops-copilot/`의 공통 템플릿 유지; `helm/values-local.yaml`과 `helm/values-eks.yaml`의 차이를 리뷰.
- **이미지 공급 전략 확정**: EKS에서 접근 가능한 GHCR 또는 ECR에 이미지를 푸시. EKS는 Minikube의 로컬 Docker 이미지에 접근하지 못함.
- **CPU 아키텍처 검사**: EKS 노드 아키텍처와 이미지 `linux/amd64`/`linux/arm64` 호환 확인.
- 기본안에서는 EKS의 `copilot-system` 및 `demo` Namespace를 준비하고, 대상 Namespace에 Read-only Role/RoleBinding 구성. **공용 EKS에서 Namespace 생성 권한이 없으면 운영진이 제공한 Namespace 범위로 Helm/RBAC 설정을 조정**한다(애플리케이션 코드 수정은 불필요).
- `KUBECONFIG`와 `kubectl config current-context`를 확인하고 로컬/EKS 혼동 방지. EKS 환경의 ServiceAccount 권한과 팀원 IAM 권한을 혼동하지 않는다.
- OpenAI API Key는 Kubernetes Secret로 주입(Helm values/Git 저장 금지). EKS Pod에서 외부 LLM API로 **Outbound 연결 가능 여부** 검증.
- Helm 설치 권한과 MCP Pod의 **조회 전용 권한**을 구분한다. **팀원의 IAM 권한과 MCP Pod의 ServiceAccount 권한은 별개**다.

### 16.3 EKS 배포(조건부 예시)

```bash
# 운영진이 알려준 리전/클러스터명 및 권한이 준비된 이후에만 실행
aws eks update-kubeconfig --region <region> --name <cluster-name>
kubectl config current-context
kubectl get nodes
kubectl create namespace demo --dry-run=client -o yaml | kubectl apply -f -

# values-eks.yaml의 이미지 레지스트리·tag·서비스 노출 설정을 먼저 완성
helm lint ./helm/kubernetes-ai-ops-copilot
helm upgrade --install copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system --create-namespace \
  -f ./helm/values-eks.yaml

kubectl get pods -n copilot-system
kubectl get pods -n demo
```

- `aws eks update-kubeconfig`가 성공해도 `kubectl` 리소스 접근이 **자동으로 보장되는 것은 아니다**. EKS Access Entry/RBAC 부여를 운영진에게 확인한다.
- **IAM 계정이 제공되지 않았거나 클러스터 생성 권한이 없는 상태에서 리소스를 임의 생성하지 않는다.** 먼저 제공 범위/비용 한도를 합의한다.
- 비용이 붙을 수 있는 EKS·EC2·Load Balancer·NAT Gateway·ECR 등은 종료 후 잔여 자원을 확인한다.

### 16.4 장애 시 데모 대체 경로

1. **최우선:** EKS에서 실제 OOMKilled → Agent/MCP가 상태 조회 → 근거 있는 답변 시연.
2. **예비:** EKS 접근/비용/네트워크 문제 발생 시, 검증된 **로컬 Minikube**에서 같은 Chart/Scenario 시연.
3. **최후:** 미리 기록한 **실제 Tool trace + 시연 영상**으로 구현 근거 입증. 단, 영상은 실제 테스트 시점과 환경을 명시하고 EKS 성공으로 오인시키지 않는다.

## 17. MVP 합격 테스트 (Acceptance Criteria)

- [ ] `list_pods`, `get_pod`, `get_pod_logs`, `list_events`, `get_deployment`, `get_replicasets`가 MCP Tools에 등록되어 호출됨.
- [ ] `get_pod`가 컨테이너 단위 재시작 수, `lastTerminationReason`, `lastExitCode`, `lastFinishedAt`를 정확히 정규화함.
- [ ] OOMKilled Event가 없는 상황에서도 `get_pod` 상태만으로 OOM 종료를 설명함.
- [ ] 대상 외 Namespace 조회와 Kubernetes 쓰기 작업이 RBAC/애플리케이션 양쪽에서 거부됨.
- [ ] 데이터가 불충분한 경우 근거 없는 진단을 확정적으로 말하지 않음.
- [ ] Agent가 최소 하나의 실제 멀티 Tool 조사 흐름을 완료함.
- [ ] 정상 Pod 조회, OOMKilled, 존재하지 않는 Pod, RBAC 거부, 로그 과다량 입력 테스트 통과.
- [ ] **11/11 로컬 마일스톤:** Minikube에서 Helm 설치 후 실제 Kubernetes 조회 및 OOMKilled 시연 가능.
- [ ] **EKS 접근 후 마일스톤:** 같은 소스·공통 Helm Chart를 EKS에 설치 가능(환경별 values, 이미지 경로 및 인프라 차이만 허용).
- [ ] `frontend` 동일 출처 `/api` proxy → Agent API → ClusterIP MCP Server 경로가 로컬/클러스터에서 모두 작동.
- [ ] Mock 기반 단위/계약 테스트는 Minikube 없이 CI에서 실행 가능하고, Minikube 실제 통합 테스트는 별도 체크리스트로 수행.
- [ ] 각 팀원이 `README`만 보고 자신의 컴포넌트를 실행할 수 있으며 통합 담당자가 `scripts/dev-up.sh` 등으로 전체 배포를 재현할 수 있음.
- [ ] README, Runbook, CI, 발표 시연 절차가 최신화됨.

## 18. 착수 전 확인 체크리스트 (담당자 배정 제외)

- [ ] GitHub Monorepo 생성 및 기본 CI 준비
- [ ] `docs/TOOL_CONTRACTS.md`와 `docs/AGENT_API.md`를 계약의 단일 기준으로 채택
- [ ] Mock 기반 컴포넌트 독립 실행 절차 검증
- [ ] `copilot-system`/`demo` Namespace와 서비스 DNS 설정 확정
- [ ] `values-local.yaml`·`values-eks.yaml` 분리 원칙 확인
- [ ] Minikube MVP 목표(11/11) 및 EKS 제공 후 검증 목표 공유
- [ ] AWS 제공 날짜·권한·리전·예산·리소스 정리 일정 확인
- [ ] 발표 네트워크 접근 방식(port-forward 또는 접근 제어가 있는 Ingress) 확인

**인적 배정, 개인별 첫 Issue, 리뷰 상대, OpenAI API 계정 소유·관리 책임은 별도 `TEAM_ROLES_AND_HANDOFFS.md`에서 관리한다.**

## 19. 참고 자료

- Kubernetes OOMKilled 확인: https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
- Kubernetes Pod API: https://kubernetes.io/docs/reference/kubernetes-api/core/pod-v1/
- Kubernetes Event (best-effort): https://kubernetes.io/docs/reference/kubernetes-api/events/event-v1/
- Kubernetes RBAC: https://kubernetes.io/docs/reference/access-authn-authz/rbac/
- MCP tools/list, tools/call: https://modelcontextprotocol.io/specification/2025-11-25/server/tools
- MCP Python SDK v2: https://py.sdk.modelcontextprotocol.io/
- MCP Python SDK v2 마이그레이션: https://py.sdk.modelcontextprotocol.io/migration/
- Minikube 이미지 로드: https://minikube.sigs.k8s.io/docs/commands/image/
- Helm Chart 공식 문서: https://helm.sh/docs/topics/charts/
- Amazon EKS Access Entry: https://docs.aws.amazon.com/eks/latest/userguide/access-entries.html
- OpenAI model/tool calling: https://developers.openai.com/api/docs/models/gpt-5-mini


---

## 문서 간 우선순위

- **기술 규칙·MCP/Agent 계약:** 이 문서와 세부 `docs/TOOL_CONTRACTS.md`·`docs/AGENT_API.md` (세부 JSON 필드는 계약 문서가 우선)
- **PR·Issue·회의·일반 협업 절차:** `docs/COLLABORATION_GUIDE.md`
- **개인별 책임·소유 코드·인수인계/협력 구간:** `docs/TEAM_ROLES_AND_HANDOFFS.md`
- **기술 의사결정 변경 내역:** `docs/DECISIONS.md`

상충하는 규칙이 생기면 GitHub Issue/PR로 논의하고 원본 문서를 먼저 수정한 후 구현한다.
