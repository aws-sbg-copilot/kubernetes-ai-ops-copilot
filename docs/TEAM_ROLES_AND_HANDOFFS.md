# 👥 Kubernetes AI Ops Copilot — 5인 역할 분담 및 협업·인수인계 명세서

> 버전: **v1.0 · 2026-10-30**  
> 상태: **첫 회의에서 채택할 팀장 제안안**. 팀원 4명의 실명 배정은 첫 회의에서 확정한다.  
> 목적: 각자가 무엇을 만들고, **다른 컴포넌트와 어떤 요청·응답을 주고받으며**, 무엇을 검증하고 어디까지 완성해야 하는지 합의한다.  
> 문서 분리: **기술 규격은 `MVP_TECHNICAL_BASELINE.md`, 공통 Git/회의 규칙은 `COLLABORATION_GUIDE.md`, 역할·협업 관계는 이 문서에서만 관리한다.**  
> 주의: 아래 JSON 및 요청/응답은 **구현을 위한 팀 합의 계약 예시**이며, 현재 서버가 이미 반환하고 있는 실제 응답이 아니다.

---

## 0. 먼저 보는 결론

**팀장에게 모든 핵심 코드를 몰아주지 않는다.** 나머지 4명에게 각각 하나의 실행 컴포넌트를 맡기고, 팀장은 Demo/QA와 전체 계약·보안·통합·시연을 책임진다.

| 구분 | 직책·역할 | 주 소유 디렉터리 | 완료해야 할 결과 |
| --- | --- | --- | --- |
| **① 팀장** | Tech Lead · 시스템 통합 · Demo/QA · OpenAI 운영 | `demo-app/`, `tests/integration/`, `docs/` 총괄 | 재현 가능한 OOMKilled 데모, 전체 통합 테스트, 시연 절차·품질 기준 |
| **② 팀원 A** | AI Agent / Backend | `agent-api/` | `/api/chat`, LLM Tool Calling, MCP Client, Agent Loop, 근거 기반 답변 |
| **③ 팀원 B** | MCP Server / Kubernetes API | `kubernetes-mcp/` | 조회 Tool 6개, Kubernetes API 호출, 정규화, 오류·입력 제한 |
| **④ 팀원 C** | Frontend / UX | `frontend/` | 자연어 채팅, 분석 응답·근거·Tool 이력·오류 UI |
| **⑤ 팀원 D** | DevOps / Infra | `helm/`, `scripts/`, `.github/workflows/` | Docker/Helm/Minikube/CI, EKS 이식, RBAC 및 내부 통신 |

### 첫 회의에서 실명 채우기

| 역할 | 이름 | GitHub ID | 로컬 OS | 첫 Issue |
| --- | --- | --- | --- | --- |
| ① 팀장 | (팀장) | 작성 | 작성 | 작성 |
| ② AI Agent | 미정 | 미정 | 미정 | 미정 |
| ③ MCP | 미정 | 미정 | 미정 | 미정 |
| ④ Frontend | 미정 | 미정 | 미정 | 미정 |
| ⑤ DevOps | 미정 | 미정 | 미정 | 미정 |

### 왜 이렇게 나눴는가?

- Agent와 MCP는 모두 난도가 높고 다른 구성요소에 영향을 준다. **서로 다른 사람이 전담**해야 병렬 개발이 가능하다.
- Frontend는 HTTP API 계약만 알면 Kubernetes 클러스터 없이 개발할 수 있다.
- DevOps는 배포·권한·CI에 집중한다. 각 서비스의 Dockerfile 기본 유지보수는 **해당 서비스 담당자와 공동 수행**한다.
- 팀장은 OpenAI API Key·비용, 설계 결정, 의존성 조정, 최종 통합을 관리하므로 Agent API 개발까지 전담하면 병목이 될 수 있다. 대신 **Demo App·실제 장애 검증이라는 명확한 코드 기여**를 맡는다.
- QA는 팀장만의 일이 아니다. **각 팀원은 자기 변경의 테스트와 PR 리뷰에 책임이 있다.**

---

## 1. 전체 데이터 흐름과 의존 관계

```text
[사용자 브라우저]
    │ HTTP JSON POST /api/chat
    ▼
[④ Frontend: React + Vite]
    │  (Vite/Nginx 프록시)
    ▼
[② Agent API: FastAPI] ─────────────► [OpenAI Responses API]
    │                                       │
    │                             function tool call 결정
    │◄──────────────────────────────────────┘
    │ MCP Client: initialize / tools/list / tools/call
    │ Streamable HTTP, JSON-RPC 2.0
    ▼
[③ Kubernetes MCP Server]
    │ Kubernetes Python Client + ServiceAccount
    ▼
[Kubernetes API Server]
    │ namespace=demo, read-only
    ├── Pods / Pod logs / Events
    └── Deployments / ReplicaSets
    ▲
    │ 정규화한 JSON Tool 결과
    └────── MCP Server → Agent → LLM → Agent → Frontend

[⑤ DevOps] : 모든 서버의 이미지·Helm·내부 DNS·RBAC·CI 담당
[① 팀장]  : demo-app에 장애 재현, 실제 관측값과 AI 답변 비교, 통합/시연 책임
```

**중요한 구분 3개**

1. **Frontend ↔ Agent**는 우리 팀이 정한 일반적인 **HTTP REST 스타일 JSON API**이다.
2. **Agent ↔ MCP**는 MCP의 **Streamable HTTP 전송 + JSON-RPC 2.0 메시지**이다. `tools/list`, `tools/call`을 쓰며 단순히 `/get_pod` 같은 REST 경로를 만들지 않는다.
3. **MCP ↔ Kubernetes**는 Kubernetes Python Client를 통한 **Kubernetes REST API**이다. LLM이 Kubernetes에 직접 접근하지 않는다.

실제 MCP SDK가 초기화 핸드셰이크, 세션, 헤더, 스트림 처리 등을 책임진다. 아래 JSON은 **메시지의 의미를 이해하기 위한 예시**이며 `curl`로 그대로 보내는 완전한 MCP 세션 실행 절차는 아니다.

---

## 2. ① 팀장 — Tech Lead / 통합 / Demo / QA / 운영

### A. 왜 존재하는 역할인가?

각 컴포넌트가 개별적으로 동작해도 실제 사용자의 질문이 정상적으로 답변되리라는 보장은 없다. 팀장은 **문제 재현 → 데이터 수집 → LLM 판단 → 근거 포함 최종 응답**이 끝까지 연결되는지 책임진다.

### B. 직접 구현할 작업

**`demo-app/`**

- Python FastAPI 기반 최소 웹 서비스 및 `GET /healthz` 구현.
- 정상 Pod 상황과 **의도된 OOMKilled** 상황 재현 방법 마련(테스트용 메모리 제한과 재현 절차).
- 같은 앱이 Minikube와 EKS에서 동일한 테스트 시나리오를 실행할 수 있도록 환경변수/설정 준비.
- 실수로 실제 사용자 워크로드에 부하를 주지 않도록 데모 전용 Namespace와 명확한 실행 절차 사용.

**`tests/integration/` 및 시연 테스트**

- 실제 Kubernetes API 상태와 Copilot 결과를 비교하는 엔드투엔드 테스트.
- OOMKilled Event가 없어도 Pod `lastState.terminated.reason`으로 답하는지 검증.
- 0회 재시작·존재하지 않는 Pod·권한 거부·툴 타임아웃 등 실패 경로 검증.
- 시연 성공/실패 로그, 화면, 실제 Tool trace 등 근거 보관(키/민감로그 제외).

**프로젝트 운영**

- 개발 일정·우선순위와 기술 의사결정, API 계약 충돌 조정.
- OpenAI 프로젝트/키 소유 및 사용량·비용·모델 변경 승인.
- AWS 계정 제공 형태·예산·정리 기한을 동아리와 확인.
- 장애 분석 프롬프트 정책: **관측 사실 / 원인 후보 / 추가 확인 / 권장 조치** 구분.
- 최종 시연 순서, 대체 Minikube 시연, 발표 리허설 조율.

### C. 다른 역할과의 연결

| 상대 | 전달할 것 | 받아서 검증할 것 |
| --- | --- | --- |
| Agent | 질문 시나리오, 모의 LLM 응답, 품질 평가 기준, 키 사용 정책 | `/api/chat` 결과, Tool 실행 이력, 증거 검증 로직 |
| MCP | 예상 Kubernetes 상태, 진단에 필요한 필드·테스트 케이스 | `get_pod`의 종료 상태·시간·소유 관계 |
| Frontend | 사용자 질문 예시, 시연 화면 요구사항 | 결과/근거 표시, 오류·로딩 UX |
| DevOps | 데모 리소스 요구사항, AWS 제약, 환경별 검증 조건 | Helm 배포·RBAC·로그·Minikube/EKS 접근 경로 |

### D. 작업 순서

1. 1주 차: 샘플 Demo App과 장애 재현 테스트 계획, API·MCP 계약 체크리스트 마련.
2. 2주 차: Pod OOMKilled 실험 → `kubectl get pod -o json`으로 관측 상태 검증.
3. 로컬 통합: Browser → Agent → MCP → K8s 흐름과 Tool trace 확인.
4. EKS 접근 후: 실제 워크로드·권한·이미지·비용 검증 및 데모 리허설.

### E. 결과물 / 완료 기준

- [ ] `demo-app/` 소스·Dockerfile·실행법·테스트
- [ ] 정상/OOMKilled 재현 스크립트 및 문서
- [ ] `tests/integration/` 핵심 E2E 검증
- [ ] 근거 없는 진단과 근거 있는 진단을 구분하는 품질 체크리스트
- [ ] OpenAI 키를 Git에 올리지 않고 실제 LLM 연동 테스트 수행
- [ ] 최종 Minikube/EKS 시연 Runbook과 백업 영상

---

## 3. ② 팀원 A — AI Agent / Backend

### A. 역할의 목적

사용자 질문을 **LLM의 Tool 호출 요청 → MCP 실행 → 결과 재입력 → 답변**으로 바꾸는 실행 엔진을 만든다. LLM이 Kubernetes API를 직접 호출하지 못하도록 Agent API가 통신과 안전 검증을 책임진다.

### B. 담당 구현

**`agent-api/`**

- Python 3.12 + FastAPI + Pydantic 기반 API 서버.
- `POST /api/chat`과 `GET /healthz`.
- OpenAI Responses API 연동. `LLM_MODEL` 환경변수로 모델 교체 가능.
- 공식 MCP Client 연결, Tool 목록 조회(`tools/list`), 호출(`tools/call`).
- MCP Tool 정의를 LLM에 제공하는 **어댑터**: MCP의 `inputSchema` → 모델 Function Tool 정의, 모델이 요청한 함수명/인자 → MCP `tools/call`.
- Agent Loop(최대 LLM 판단 6회·MCP 호출 8회·요청 60초·개별 MCP 10초, 초기값).
- Tool 응답의 `schema_version`·`ok`·필드·한도 검사, 실패/타임아웃 처리.
- Tool 결과에 **실제로 존재한 필드만** `evidence`에 넣도록 검증.
- 프롬프트 인젝션 방어: Pod Log/Event 내용은 비신뢰 데이터로 처리.
- Mock MCP, Mock LLM 기반 단위 테스트 및 오류 테스트.

### C. 입력/출력 계약

**사용자 입력:** Frontend에서 `POST /api/chat` JSON 요청.

**MCP 요청:** MCP Client가 `tools/list`로 발견한 허용 Tool만 `tools/call`로 실행.

**사용자 출력:** JSON `trace_id`, `status`, `answer`, `evidence`, `tool_calls`.

API 예시는 문서 **8절**, MCP 메시지는 **9절** 참고.

### D. 다른 역할과 협업

- **MCP:** 사용 가능한 Tool 이름/스키마, 에러 코드, 정규화 JSON 구조를 `docs/TOOL_CONTRACTS.md`로 합의한다. Mock fixture를 받아 LLM 호출 루프를 먼저 개발한다.
- **Frontend:** `/api/chat` 스키마·HTTP 상태 코드·에러 메시지를 `docs/AGENT_API.md`로 합의한다. Mock 응답이 실제 응답과 같도록 계약 테스트를 유지한다.
- **팀장:** 테스트 시나리오, 모델 선택·Prompt 정책, 실제 OpenAI 사용량/비용을 함께 검토한다. 키 소유권을 위해 키를 PR이나 DM으로 전달받는 것을 기본 방식으로 삼지 않는다.
- **DevOps:** MCP 내부 Service URL, 환경변수, 컨테이너 포트, Nginx/Vite Proxy, LLM API의 네트워크 Outbound를 확인한다.

### E. 작업 순서

1. Mock JSON으로 `/api/chat` 고정 응답 구현 → UI 개발 가능하도록 공유.
2. Mock `tools/list`/`tools/call`로 2회 이상 호출하는 Agent Loop 구현.
3. 실제 MCP Server와 연결, 정상/오류 결과 처리.
4. OpenAI 실서비스 통합 후 답변 근거 및 타임아웃 검증.
5. Minikube/EKS에서 Service DNS 및 LLM Outbound 검증.

### F. 완료 기준

- [ ] `POST /api/chat`·`GET /healthz` 문서화 및 테스트
- [ ] 허용된 6개 MCP Tool을 발견하고 실행할 수 있음
- [ ] 최소 1개 질문에서 2회 이상 Tool 호출 후 응답 생성
- [ ] LLM이 근거를 임의로 만들어도 `evidence`에는 실제 확인된 필드만 포함
- [ ] MCP 오류·권한 거부·타임아웃에서 안전하게 종료
- [ ] Mock 환경과 실제 환경이 동일 계약을 따름

---

## 4. ③ 팀원 B — MCP Server / Kubernetes API

### A. 역할의 목적

Kubernetes API의 복잡하고 환경마다 일부 차이 나는 응답을 **일관되고 안전한 6개 조회 Tool**로 제공한다. 이 서버는 LLM 추론을 수행하지 않는다.

### B. 담당 구현

**`kubernetes-mcp/`**

- 공식 Python MCP SDK v2를 이용한 독립 MCP Server.
- Streamable HTTP 엔드포인트 `http://kubernetes-mcp:8000/mcp`.
- `list_pods`, `get_pod`, `get_pod_logs`, `list_events`, `get_deployment`, `get_replicasets`.
- Python Kubernetes Client를 통한 API 조회. 컨테이너 내부에서는 `load_incluster_config()`.
- 조회 결과 정규화: 컨테이너별 상태/재시작/직전 종료 상태, Resource Limits, labels, ownerReferences, Event 시간 등.
- Tool 출력 공통 envelope: `schema_version`, `ok`, `observed_at`, `namespace`, `data` 또는 `error`.
- `TARGET_NAMESPACE` 외 입력은 `FORBIDDEN` 반환 및 RBAC 차단 확인.
- 로그: 기본 최근 100줄/최대 200줄/최대 16KiB, `truncated` 반환.
- Event: 기본 30/최대 50개, best-effort 보조 근거. Secret/ConfigMap 내용 조회 금지.
- 404/403/네트워크 타임아웃 등을 팀 공통 에러 코드로 변환.
- Kubernetes Client Mock 기반 단위 테스트·MCP Tool 계약 테스트.

### C. 핵심: Pod → ReplicaSet → Deployment 탐색

**Pod 이름을 잘라 Deployment 이름을 추측하지 않는다.** Pod 자체의 `metadata.ownerReferences`를 읽어 ReplicaSet 이름을 얻고, ReplicaSet의 `metadata.ownerReferences`에서 Deployment를 찾는다.

```text
get_pod(namespace="demo", pod_name="backend-6bd87f9c5b-abc12")
     │
     └─ ownerReferences: ReplicaSet/backend-6bd87f9c5b
                             │
get_replicasets(namespace="demo")
     └─ backend-6bd87f9c5b.ownerReferences:
                          Deployment/backend
                             │
get_deployment(namespace="demo", deployment_name="backend")
```

StatefulSet/Job 소속 Pod에는 Deployment가 없을 수 있으므로 가정하지 않는다. `get_pod` 자체의 `memoryLimit`로 OOM 종료 관련 판단이 가능하다는 점도 유지한다.

### D. 다른 역할과 협업

- **Agent:** MCP Tool 목록·inputSchema·결과 envelope·에러 코드에 대해 협의. `TOOL_CONTRACTS.md`와 JSON fixture를 구현과 함께 갱신한다.
- **DevOps:** Namespace 간 ServiceAccount 접근/RoleBinding, Service DNS, Deployment 환경변수·Port, 실제 Pod에서 in-cluster 인증이 가능한지 확인한다.
- **팀장:** 실제 Demo Pod의 `lastTerminationReason`, 재시작 횟수, 메모리 제한을 확인하는 fixture를 상호 검증한다.
- **Frontend:** 직접 통신하지 않는다. 화면에서 필요한 데이터는 Agent API 계약을 경유한다.

### E. 작업 순서

1. `list_pods` Tool을 Mock Kubernetes API 기반으로 등록·호출.
2. `get_pod`에서 종료 상태와 소유 관계, 자원 한도 정규화.
3. 오류 envelope 및 Namespace 제한 테스트.
4. 나머지 Tool 4개 구현·계약 테스트.
5. Minikube Pod 내부 실제 API 조회 및 RBAC 거부 확인.

### F. 완료 기준

- [ ] Tool 6개가 `tools/list`에 정확한 설명과 입력 스키마로 노출됨
- [ ] 6개 모두 `tools/call` 성공·오류 응답 테스트
- [ ] OOMKilled를 Event 없이도 Pod 상태에서 판별할 근거 반환
- [ ] 여러 컨테이너 / null 필드 / 권한 거부 / 로그 잘라내기 처리
- [ ] ReplicaSet 소유 관계로 Deployment 탐색 가능한 정보 제공
- [ ] 대상 Namespace 밖 조회·쓰기 권한이 없음

---

## 5. ④ 팀원 C — Frontend / UX

### A. 역할의 목적

전문가용 `kubectl` 명령 대신 자연어 질문을 입력하고, **최종 답변과 확인된 근거**를 쉽게 읽을 수 있는 화면으로 만든다.

### B. 담당 구현

**`frontend/`**

- React + TypeScript + Vite 기본 프로젝트.
- 질문 입력, 제출 버튼, 제출 중 중복 클릭 방지.
- 분석 중 로딩/대기 UI(현재 MVP는 동기 JSON 응답, 실시간 Tool 이벤트 스트리밍은 제외).
- 진단 결과/불확실성/오류 표시.
- `evidence` 카드: 근거 리소스·필드·값.
- `tool_calls` 이력: 어떤 Tool을 사용했는지(응답 도착 후 표시).
- 사용자가 신뢰하기 어려운 오류·보안·네트워크 메시지를 이해 가능한 형태로 안내.
- Vitest UI 테스트, Mock Agent API 연결 및 실제 통합 테스트.

### C. API 호출 방식

**Frontend는 MCP/Kubernetes에 직접 연결하지 않는다.** 브라우저에서 아래처럼 요청한다.

```ts
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ question, namespace: 'demo' }),
});
const result = await response.json();
```

- 로컬 Vite Proxy: `/api` → 로컬 Agent API.
- Kubernetes Nginx: `/api` → `agent-api:8000` ClusterIP Service.
- `http://agent-api:8000` 등 Pod 내부 이름을 브라우저에서 직접 호출하지 않는다.

### D. 다른 역할과 협업

- **Agent:** `/api/chat`의 성공/실패 JSON, 필드 누락 정책, HTTP 오류를 사전에 합의. Agent 완성 전에는 Mock `answered` / `insufficient_evidence` / `error` 응답으로 화면 개발.
- **팀장:** OOMKilled 시연 질문·결과 카드의 필드 우선순위, 발표 UX 검토.
- **DevOps:** Vite/Nginx Proxy, Frontend Dockerfile, Service 포트, port-forward와 브라우저 진입점 검증.
- **MCP:** 직접 API 연결 불필요. 결과 필드 변경이 있다면 Agent 계약을 통해 전파받는다.

### E. 작업 순서

1. Mock 고정 데이터를 이용한 질문→결과 화면.
2. 로딩/오류/근거 카드/Tool 이력 구현.
3. 실제 Agent `/api/chat` 연동 및 HTTP 오류 처리.
4. Nginx 컨테이너·Minikube 서비스 연결 및 데모 반응성 점검.

### F. 완료 기준

- [ ] 사용자가 웹에서 질문을 입력하고 분석 결과 확인
- [ ] 근거 없는 경우 불확실성 명확히 표시
- [ ] 요청 성공·오류·타임아웃·빈 결과 화면 처리
- [ ] 최소 `trace_id`, `answer`, `evidence`, `tool_calls`를 표시·활용 가능
- [ ] Chrome에서 로컬과 Helm 배포 환경 모두 접근 가능

---

## 6. ⑤ 팀원 D — DevOps / Infra

### A. 역할의 목적

개별 코드가 실제 Kubernetes 안에서 **같은 방법으로 설치되고, 서로 통신하고, 최소 권한으로 동작**하도록 인프라를 만든다.

### B. 담당 구현

**`helm/`, `scripts/`, `.github/workflows/`, `Makefile`**

- Docker 이미지 이름/태그 규칙과 빌드 방법 통일. 컴포넌트 코드·기본 Dockerfile은 각 소유자와 공동 수정.
- Minikube에서 `copilot-system`, `demo` Namespace 준비.
- Helm Chart: Frontend/Agent/MCP/Demo의 Deployment/Service 및 ServiceAccount/Role/RoleBinding.
- MCP 서비스는 `ClusterIP`로만 공개; `/mcp` 외부 노출 금지.
- Vite 개발 Proxy 및 Nginx `/api` Reverse Proxy 배포 지원.
- Helm `values.yaml` 공통, `values-local.yaml`/`values-eks.yaml` 환경 분리.
- Secret 주입 경로 제공(실제 값을 Git/Helm values에 두지 않음).
- GitHub Actions PR 테스트(빌드·lint·pytest·Vitest·Helm).
- 로컬 이미지 빌드 → Minikube 이미지 로드 → Helm 설치/진단/삭제 스크립트.
- EKS 제공 후 레지스트리(ECR 또는 GHCR), 노드 CPU 아키텍처·IAM/EKS Access Entry·Outbound 연결 점검.

### C. Kubernetes 내부 연결 계약

```text
Namespace copilot-system
  frontend Service      : 80
  agent-api Service     : 8000
  kubernetes-mcp Service: 8000 (ClusterIP only)

Frontend Nginx: /api/*  → http://agent-api:8000/api/*
Agent environment: MCP_SERVER_URL=http://kubernetes-mcp:8000/mcp

Namespace demo
  demo-app Deployment/Service
  Role+RoleBinding → ServiceAccount(copilot-system/kubernetes-mcp-reader)
```

**RBAC 최소 권한:** `pods`, `pods/log`, `events`, `deployments`, `replicasets`에 대해 `get`, `list`만 허용. Secret·ConfigMap 내용 접근이나 쓰기 권한은 주지 않는다.

### D. 다른 역할과 협업

- **Agent:** Agent 포트/환경변수/헬스체크/LLM outbound, MCP Server DNS 연결 확인.
- **MCP:** Kubernetes Client in-cluster 인증·RBAC 거부 테스트, 서버 Port 및 Streamable HTTP 세션 연결.
- **Frontend:** Nginx Proxy·이미지 빌드·외부 브라우저 접근 경로(port-forward 우선).
- **팀장:** Demo 메모리 제한과 실제 장애 재현 설정, AWS 비용/예산·권한·정리 기한 협의.

### E. 작업 순서

1. Minikube/Helm 템플릿·샘플 Pod 설치에 성공.
2. 네 서비스의 이미지 빌드/배포/내부 DNS 설정.
3. ServiceAccount+Role+RoleBinding 확인, 쓰기·타 Namespace 거부 테스트.
4. `make dev-up`, `make dev-status`, `make dev-down`, `make test` 자동화.
5. AWS 접근 제공 후 이미지 Push, Helm EKS values로 이식·검증.

### F. 완료 기준

- [ ] 4개 컴포넌트가 Minikube에서 Helm 설치 후 Ready
- [ ] 동일 서비스 경로로 HTTP/MCP 통신 성공
- [ ] RBAC 대상 Namespace get/list 허용, 다른 Namespace 및 쓰기 거부
- [ ] CI와 실행 자동화 스크립트·Runbook 존재
- [ ] 운영진 제공 범위 내 EKS 설치/시연(제공 조건 충족 시)
- [ ] 행사 종료 후 잔여 AWS 리소스 점검 방법 문서화

---

## 7. 팀원 간 공동 소유·리뷰 경계

| 경계/작업 | 주 구현 담당 | 반드시 협의할 사람 | 무엇을 합의하나? |
| --- | --- | --- | --- |
| 사용자 질문 ↔ `/api/chat` | Agent | Frontend, 팀장 | HTTP body, 결과 스키마, 오류, UX |
| LLM Function Tool ↔ MCP Tool | Agent | MCP, 팀장 | Tool 이름·스키마·제한·결과 검증 |
| MCP Tool ↔ Kubernetes API | MCP | DevOps, 팀장 | 읽기 전용 권한, Namespace, 원본/정규화 필드 |
| Pod/RS/Deployment 소유 관계 | MCP | Agent, 팀장 | ownerReferences 추적, 존재하지 않는 owner 처리 |
| OOMKilled 진단 시나리오 | 팀장 | Agent, MCP, DevOps | 재현 조건, 근거 필드, 실제 조회 기록 |
| Helm 이미지·Service 연결 | DevOps | 컴포넌트별 구현자 | 포트, 환경변수, readiness/healthz |
| Frontend Docker/Nginx | Frontend + DevOps | Agent | 브라우저 `/api` 경로와 Proxy |
| LLM API 키·모델·비용 | 팀장 | Agent, DevOps | Key 주입, 허용 모델·사용량·로그 마스킹 |
| 테스트 및 품질 | 각 컴포넌트 구현자 | 팀장 | Unit/Contract/Integration 및 PR 증거 |
| 데모데이 EKS 검증 | DevOps + 팀장 | 전원 | 접근 권한·실제 장애 재현·백업 경로 |

**리뷰 규칙:** 영향받는 경계의 구현 담당자가 리뷰에 참여한다. 예를 들어 MCP 스키마 변경 PR은 Agent 구현자의 확인 없이 병합하지 않는다. 단순 서식 변경 등 비기능 변경은 예외로 할 수 있다.

---

## 8. Frontend ↔ Agent: HTTP 요청·응답 계약

이 경계는 **일반 HTTP JSON API**이다. MCP 프로토콜이 아니다.

### 8.1 요청

```http
POST /api/chat HTTP/1.1
Content-Type: application/json
```

```json
{
  "question": "backend-api가 왜 재시작돼?",
  "namespace": "demo"
}
```

| 필드 | 타입/제약 | 의미 |
| --- | --- | --- |
| `question` | string, 1~1000자, 공백만 금지 | 사용자 질문 |
| `namespace` | string, MVP에서는 `demo`만 허용 | 진단 대상 Namespace |

프론트엔드는 Namespace 선택 UI를 제공할 필요가 없다. `demo`를 넣어 요청한다.

### 8.2 정상 분석 응답

```json
{
  "trace_id": "a4e8bdb2",
  "status": "answered",
  "answer": "backend 컨테이너의 직전 종료 원인은 OOMKilled입니다. 메모리 제한 설정을 확인하세요.",
  "evidence": [
    {
      "tool": "get_pod",
      "resource": "Pod/demo/backend-abc123",
      "field": "status.containerStatuses[backend].lastState.terminated.reason",
      "value": "OOMKilled"
    },
    {
      "tool": "get_pod",
      "resource": "Pod/demo/backend-abc123",
      "field": "spec.containers[backend].resources.limits.memory",
      "value": "128Mi"
    }
  ],
  "tool_calls": [
    {"tool": "list_pods", "status": "success"},
    {"tool": "get_pod", "status": "success"}
  ]
}
```

- `status`는 `answered` / `insufficient_evidence` / `error` 중 하나.
- `evidence`는 실제 Tool 결과에서 추적 가능한 내용만 포함한다. 사용자가 보낸 문장이나 LLM 추측을 증거로 넣지 않는다.
- `tool_calls`는 서버가 실제로 실행한 호출 이력을 기반으로 구성한다. **현재 MVP는 동기 응답**이므로 이 정보는 응답 완료 후 표시한다.
- 정상 HTTP 200 응답에도 `insufficient_evidence`가 올 수 있으며, 이때 빈 근거를 근거가 있는 것처럼 보여주면 안 된다.
- 요청 JSON 불량/필드 위반은 HTTP 400/422 계열, 서버 장애는 5xx 계열로 처리한다. 프레임워크 기본 422 형식을 그대로 UI에 노출하지 않고 화면용 오류 문구로 변환한다. 세부 오류 형태는 `docs/AGENT_API.md`에 고정한다.

### 8.3 근거 부족 응답 예시

```json
{
  "trace_id": "b9f44aa1",
  "status": "insufficient_evidence",
  "answer": "Pod의 재시작은 확인되지만 직전 종료 원인을 조회할 수 없어 정확한 원인을 확정할 수 없습니다.",
  "evidence": [
    {"tool": "get_pod", "resource": "Pod/demo/backend-abc123", "field": "restartCount", "value": 3}
  ],
  "tool_calls": [
    {"tool": "list_pods", "status": "success"},
    {"tool": "get_pod", "status": "success"}
  ]
}
```

### 8.4 인수인계 순서

1. Agent 구현자가 `docs/AGENT_API.md`에 스키마와 Fixture를 작성한다.
2. Frontend 구현자는 동일 Fixture로 Mock 화면을 만든다.
3. Agent가 실제 API를 구현한다.
4. Contract Test 통과 후 Vite Proxy로 실제 호출을 확인한다.
5. Minikube에서 Nginx Proxy 경로로 동일하게 호출한다.

---

## 9. Agent ↔ MCP: 정확한 프로토콜·메시지 계약

### 9.1 MCP와 OpenAI Function Calling의 차이

```text
OpenAI Responses API Function Calling
  └─ LLM이 "get_pod를 이 인자로 호출해 달라"는 결정을 표현

Agent API의 어댑터
  └─ LLM Function Call을 검증하고 MCP Client 요청으로 변환

MCP Client ↔ MCP Server
  └─ JSON-RPC 2.0의 tools/list 및 tools/call 등으로 통신
```

**LLM이 MCP Server의 Python 함수를 직접 실행하는 것은 아니다.** Agent API가 중간에서 함수명, 입력, 한도, 결과를 검증한다.

### 9.2 서버 주소와 세션

- 클러스터 내부 URL: `http://kubernetes-mcp:8000/mcp`
- 통신: **MCP Streamable HTTP**, 메시지 형식: **JSON-RPC 2.0**
- MCP Client SDK로 연결·초기화(`initialize`)·Tool 발견·호출·세션 종료 수행.
- MCP는 요청/응답 외에 초기화·세션 및 필요 시 이벤트 스트림도 처리한다. 직접 단순 POST API를 흉내 내는 구현은 지양한다.
- 개발 초기에는 MCP Server를 로컬 실행하고 로컬 주소로 연결할 수 있다. Kubernetes 배포 시 Service DNS를 사용한다.

### 9.3 `tools/list` — 어떤 Tool들이 있는지 발견

아래는 **초기화가 끝난 MCP 세션 안의 JSON-RPC 메시지 예시**다. 6개 Tool 중 1개만 표시했다.

**MCP Client → MCP Server**

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list",
  "params": {}
}
```

**MCP Server → MCP Client**

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "tools": [
      {
        "name": "get_pod",
        "description": "지정된 Namespace의 Pod 상세 상태와 컨테이너별 재시작 및 종료 원인을 조회합니다.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "namespace": {"type": "string"},
            "pod_name": {"type": "string"}
          },
          "required": ["namespace", "pod_name"],
          "additionalProperties": false
        }
      }
    ]
  }
}
```

Agent는 Tool 목록(이름·description·inputSchema)을 OpenAI Function Tool 형식으로 매핑하여 LLM에 제공한다. 실제 응답은 6개 Tool을 제공하고, SDK/프로토콜에 따라 목록 페이지네이션이 있을 수 있다.

### 9.4 `tools/call` — Kubernetes Pod를 조회

**LLM이 요청한 의도(개념적 표현)**

```json
{"name": "get_pod", "arguments": {"namespace": "demo", "pod_name": "backend-abc123"}}
```

**Agent MCP Client → MCP Server (JSON-RPC 요청)**

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_pod",
    "arguments": {
      "namespace": "demo",
      "pod_name": "backend-abc123"
    }
  }
}
```

**MCP Server 내부 처리**

```text
1. Tool 이름과 인자 타입 검사
2. namespace == TARGET_NAMESPACE 인지 확인
3. Kubernetes CoreV1Api.read_namespaced_pod(...) 호출
4. Pod metadata/spec/status 중 필요한 필드 추출
5. 성공 envelope를 생성해 MCP Tool 결과로 반환
```

**MCP Server가 만든 정규화 데이터(프로젝트 레벨 payload)**

```json
{
  "schema_version": "1.0",
  "ok": true,
  "observed_at": "2026-10-30T01:00:00Z",
  "namespace": "demo",
  "data": {
    "name": "backend-abc123",
    "phase": "Running",
    "labels": {"app": "backend"},
    "ownerReferences": [
      {"kind": "ReplicaSet", "name": "backend-6bd87f9c5b"}
    ],
    "containers": [
      {
        "name": "backend",
        "ready": false,
        "restartCount": 5,
        "currentReason": "CrashLoopBackOff",
        "lastTerminationReason": "OOMKilled",
        "lastExitCode": 137,
        "lastFinishedAt": "2026-10-30T00:58:00Z",
        "memoryLimit": "128Mi"
      }
    ]
  }
}
```

**MCP 프로토콜 결과(JSON-RPC)와 위 payload의 관계**

`get_pod`의 **프로젝트 JSON payload**와 **MCP 프로토콜 응답**은 서로 다른 계층이다. 아래 `structuredContent`에 같은 payload를 넣을 수 있고, 하위 호환성을 위해 `content`에도 JSON 직렬화한 문자열을 제공할 수 있다.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"schema_version\":\"1.0\",\"ok\":true,\"namespace\":\"demo\",\"observed_at\":\"2026-10-30T01:00:00Z\",\"data\":{\"name\":\"backend-abc123\",\"containers\":[{\"name\":\"backend\",\"restartCount\":5,\"lastTerminationReason\":\"OOMKilled\"}]}}"
      }
    ],
    "structuredContent": {
      "schema_version": "1.0",
      "ok": true,
      "observed_at": "2026-10-30T01:00:00Z",
      "namespace": "demo",
      "data": {
        "name": "backend-abc123",
        "containers": [
          {"name": "backend", "restartCount": 5, "lastTerminationReason": "OOMKilled"}
        ]
      }
    },
    "isError": false
  }
}
```

※ 이 마지막 예시는 공간을 줄이기 위해 payload의 일부 필드를 생략한 **프로토콜 설명용 예시**이다. 실제 구현은 `structuredContent`와 JSON text의 **전체 필드/값이 일치**하도록 해야 한다. SDK가 지원하는 직렬화 방식에 맞춰 계약 테스트로 검증한다.

### 9.5 Tool 오류 응답 — HTTP 500과 혼동하지 말기

**프로토콜 오류**: 존재하지 않는 Tool 이름, 잘못된 JSON-RPC 구조 등의 오류. JSON-RPC 최상위 `error`로 표현될 수 있다.

**Tool 실행 오류**: 정상적인 `tools/call` 요청을 받았지만 Namespace가 금지되었거나 Pod가 없거나 Kubernetes API가 실패한 경우. 일반적으로 `result.isError=true`와 프로젝트 `ok=false` envelope로 전달한다.

**프로젝트 오류 payload**

```json
{
  "schema_version": "1.0",
  "ok": false,
  "observed_at": "2026-10-30T01:00:00Z",
  "namespace": "demo",
  "error": {
    "code": "NOT_FOUND",
    "message": "요청한 Pod가 존재하지 않습니다."
  }
}
```

**합의된 에러 코드:** `INVALID_ARGUMENT`, `FORBIDDEN`, `NOT_FOUND`, `K8S_UNAVAILABLE`, `TIMEOUT`, `INTERNAL_ERROR`.

Agent는 Tool 오류를 LLM에 전달하되, 민감한 예외 원문·토큰·Kubernetes 인증 정보를 그대로 보내지 않는다. MCP 네트워크가 끊겼다면 SDK/HTTP 연결 오류도 별도로 처리한다.

### 9.6 Tool 6개 입출력 계약 요약

| Tool | 입력 | 핵심 반환 정보 |
| --- | --- | --- |
| `list_pods` | `namespace`, `label_selector?` | 이름·labels·phase·컨테이너 ready/restart/currentReason |
| `get_pod` | `namespace`, `pod_name` | labels·ownerReferences·컨테이너별 lastTerminationReason/exitCode/시간·resource 한도 |
| `get_pod_logs` | `namespace`, `pod_name`, `container?`, `tail_lines?`, `previous?` | 로그 텍스트·컨테이너명·`truncated` |
| `list_events` | `namespace`, `resource_name?`, `limit?` | type/reason/message/involvedObject/lastSeenAt |
| `get_deployment` | `namespace`, `deployment_name` | replicas/selector·container 이미지·resource requests/limits·conditions |
| `get_replicasets` | `namespace`, `deployment_name?` | name·ownerReferences·desiredReplicas/readyReplicas |

**인자 제한:** 모든 Tool의 `namespace` 필수, `TARGET_NAMESPACE=demo`만 허용. 로그 기본 100줄·최대 200줄·최대 16KiB. Event 기본 30개·최대 50개.

> `get_pod` 응답의 ownerReferences/labels 및 `get_replicasets`의 ownerReferences는 **Deployment 탐색을 위해 v1.2 기술 기준서에서 추가로 명확히 한 필수 정보**이다. 상세 필드는 `TOOL_CONTRACTS.md`에 구조화한다.

---

## 10. MCP ↔ Kubernetes API: 실제 호출과 정규화 경계

### 원본 Kubernetes API

`kubectl`도 Kubernetes API Server의 클라이언트다. MCP Server는 쉘로 `kubectl`을 조합하지 않고 Kubernetes Python Client를 사용한다.

```text
GET /api/v1/namespaces/demo/pods/backend-abc123
```

원본 Pod는 크게 `metadata`, `spec`, `status`를 포함한다.

| Kubernetes 원본 | 정규화된 Tool 필드 | 이유 |
| --- | --- | --- |
| `metadata.name` | `data.name` | Pod 식별 |
| `metadata.labels` | `data.labels` | 애플리케이션 구분 |
| `metadata.ownerReferences` | `data.ownerReferences` | ReplicaSet/Deployment 관계 추적 |
| `status.phase` | `data.phase` | Pod 전체 단계 |
| `status.containerStatuses[].restartCount` | `data.containers[].restartCount` | 컨테이너별 재시작 |
| `status.containerStatuses[].state.waiting.reason` | `data.containers[].currentReason` | 현재 대기 원인 |
| `status.containerStatuses[].lastState.terminated.reason` | `data.containers[].lastTerminationReason` | 직전 종료 원인 |
| `spec.containers[].resources.limits.memory` | `data.containers[].memoryLimit` | 메모리 제한 |

`OOMKilled`의 직접적인 근거는 **직전 컨테이너 종료 상태**다. Kubernetes Event는 부가 근거이며 없더라도 OOMKilled 판정을 막지 않는다. Exit Code 137만으로 OOMKilled라고 단정하지 않는다.

### Kubernetes 인증 및 권한

- MCP Pod는 `copilot-system` Namespace의 `kubernetes-mcp-reader` ServiceAccount를 사용한다.
- 대상 `demo` Namespace에 Role/RoleBinding으로 `pods`, `pods/log`, `events`, `deployments`, `replicasets`의 `get/list`만 허용한다.
- MCP 서버의 Namespace 입력 검증과 실제 RBAC **양쪽에서** 대상 외 조회를 차단한다.
- 로컬에서 Mock Client를 쓰는 경우와 Pod 내부에서 `load_incluster_config()`를 쓰는 경우를 분리한다.

---

## 11. 계약 기반 협업: 어떻게 인수인계할까?

### 11.1 Agent와 MCP가 함께 작업하는 구체적 순서

1. **계약 PR:** `docs/TOOL_CONTRACTS.md`에 Tool 이름·설명·입력 JSON Schema·성공/오류 payload를 작성한다. 양쪽이 검토한다.
2. **MCP Mock:** Mock Kubernetes Client + `list_pods`, `get_pod`의 실제 MCP Tool 호출 테스트를 먼저 작성한다.
3. **Agent Mock:** 동일 fixture로 `tools/list` → `tools/call` → LLM 결과 재전달을 테스트한다. Kubernetes는 필요 없다.
4. **실제 MCP 통합:** 로컬 혹은 Minikube MCP Server에 Agent Client를 연결해 Tool 목록과 결과가 계약에 맞는지 확인한다.
5. **장애 조사 통합:** `list_pods → get_pod → (필요시 get_replicasets → get_deployment) → 최종 답변` 흐름을 테스트한다.
6. **변경 관리:** 필드명/타입/오류를 바꾸면 계약·fixture·두 구현·테스트를 함께 수정한다.

### 11.2 Frontend와 Agent가 함께 작업하는 구체적 순서

1. `docs/AGENT_API.md`에서 요청/응답 필드 확정.
2. 정상 분석, 근거 부족, 요청 오류 Fixture 3종 작성.
3. Frontend는 Mock 응답으로 UI 구현.
4. Agent는 FastAPI 실제 응답을 Fixture와 일치시키는 계약 테스트 작성.
5. Vite Proxy → Agent API, Nginx Proxy → Agent API를 각각 통합 테스트.

### 11.3 MCP와 DevOps가 함께 작업하는 구체적 순서

1. MCP Server에서 포트 `8000`과 경로 `/mcp` 확정.
2. DevOps는 ClusterIP Service와 ServiceAccount/RBAC 생성.
3. MCP Pod 내부에서 `load_incluster_config()`가 작동하고 Pod를 조회할 수 있는지 확인.
4. 다른 Namespace 조회·Pod 삭제가 거부되는지 확인.
5. 실제 Pod 로그 크기·Event 누락 등 운영 상황 테스트.

### 11.4 팀장과 전체 팀이 함께 작업하는 구체적 순서

1. Demo App 장애 재현 조건 고정.
2. 실제 Pod `status` JSON/Tool 결과를 **비밀 제거된 테스트 fixture**로 기록.
3. Agent가 관측 사실과 가설을 구분하는지 검증.
4. Browser에서 E2E 테스트 후 화면/trace/재현 명령을 Runbook에 기재.
5. 동일 절차를 EKS에서 다시 확인하고, Minikube 예비 시연도 유지.

---

## 12. 단계별 첫 작업과 공동 마일스톤

| 기간 | 팀장 | Agent | MCP | Frontend | DevOps |
| --- | --- | --- | --- | --- | --- |
| **~11/1** | Demo 시나리오·계약 검토 | `/api/chat` Mock | `list_pods` Hello World | Mock 채팅 화면 | Minikube 샘플 Helm |
| **11/2~11/8** | OOMKilled 재현·Fixture | Tool Loop·MCP Client | 6개 Tool·정규화 | 근거/오류 UI | Helm·RBAC·CI |
| **11/9~11/11** | E2E 검증·시연 Runbook | 실제 MCP 연결 | 실제 K8s 조회·오류 | 실제 API·Nginx | Helm 전체 통합 |
| **11/12~11/22*** | AWS/비용·진단 품질 | EKS LLM Outbound | EKS API/RBAC | EKS 화면 검증 | EKS 배포 주도 |
| **11/23~11/26** | 발표·백업 데모 총괄 | 오류/성능 개선 | Tool 안정화 | UI 최종 정리 | 운영/정리 절차 |

\* AWS 접근은 **11월 12일 전후 예상**이며 운영진 제공 날짜·권한 확인 전까지 확정 일정이 아니다.

### 최단 성공 경로(Critical Path)

`Demo 정상 실행 → Pod 조회 Tool → Agent MCP 호출 → Frontend HTTP 연동 → OOMKilled 재현 → 근거 검증 → Helm 통합 → EKS 검증`

**우선순위:** 6개 Tool은 MVP 목표로 유지하되, 초기에 `list_pods + get_pod`로 실제 OOMKilled를 판정하는 흐름을 먼저 연결한다. 이후 `get_replicasets`, `get_deployment`, `list_events`, `get_pod_logs`를 보강한다.

---

## 13. PR 리뷰·작업 충돌 방지

- 기본 PR 조건: 연관 Issue, 테스트 결과, 코드 리뷰 최소 1명, CI 통과, Secret 점검.
- **계약 변경 PR은 해당 경계의 상대 담당자가 검토**한다. 예: MCP Tool 수정 → Agent 리뷰; `/api/chat` 수정 → Frontend 리뷰; RBAC 수정 → MCP 리뷰.
- 폴더 소유는 **단독 수정 권한**을 의미하지 않는다. 상대의 코드에 수정이 필요할 때 Issue/PR로 제안하고 관련 당사자의 리뷰를 받는다.
- 코드가 완성되기 전에도 명세와 Fixture로 개발을 진행할 수 있다.
- 통합 문제가 발생하면 '누구 탓'을 따지기보다 **실패한 경계**(HTTP/JSON, MCP/JSON-RPC, K8s API, Docker/네트워크, LLM 호출)를 먼저 확인한다.

### 막힌 이슈를 보고할 때

```text
문제: Agent에서 MCP Tool 목록 조회 실패
환경: 로컬 / Minikube / EKS 중 하나
요청: MCP_SERVER_URL / tools/list 등
기대: 6개 Tool 메타데이터 반환
실제: 연결 거부 또는 빈 목록
재현: 실행 명령, 필요한 로그(민감정보 제외)
확인한 것: Pod Ready, Service DNS, Port, SDK 버전
도움 요청: 어느 경계에서 확인이 필요한지
```

---

## 14. 최종 공동 합격 기준(Definition of MVP Done)

### 사용자 경험

- [ ] 브라우저에서 질문을 입력하고 실제 클러스터 결과 기반 답변 확인
- [ ] 답변에 확인된 근거와 Tool 이력이 표시됨
- [ ] 근거 부족/오류를 정상 진단으로 오인시키지 않음

### Agent/MCP

- [ ] MCP Tool 6개 발견/호출 및 오류 응답 검증
- [ ] Agent가 실제 상황에서 2개 이상의 Tool을 연속 호출
- [ ] Pod containerStatuses 기반 OOMKilled 진단
- [ ] Pod → ReplicaSet → Deployment 소유 관계를 추측 없이 추적
- [ ] Timeouts·호출 제한·로그 제한·비신뢰 데이터 처리

### Kubernetes/보안

- [ ] 대상 Namespace Read-only 조회 가능
- [ ] 다른 Namespace 조회 및 쓰기 권한 차단
- [ ] MCP 외부 비공개, 무인증 공개 서비스 금지
- [ ] Secret·kubeconfig·OpenAI Key 저장소 미포함

### 배포·시연

- [ ] 로컬 Minikube 전체 Helm 배포 재현 가능
- [ ] 예정대로 제공된 경우 EKS 동일 기능 시연
- [ ] 장애 복제/복구 확인 절차, Demo Runbook, 예비 시연 준비
- [ ] 각 팀원의 코드는 README와 테스트로 재현 가능

---

## 15. 참고 원본 / 학습 링크

### 팀 원본 문서

- `docs/MVP_TECHNICAL_BASELINE.md`: MVP 스택·아키텍처·기술적 제약
- `docs/COLLABORATION_GUIDE.md`: Git/Notion/PR/회의 공통 규칙
- `docs/TOOL_CONTRACTS.md`: 6개 Tool의 상세 입력/출력(JSON Schema)
- `docs/AGENT_API.md`: `/api/chat` 최종 JSON 및 HTTP 오류 계약
- `docs/RUNBOOK.md`: 실행·배포·재현·복구 단계

### 공식 기술 문서

- [MCP Tools 공식 규격](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [MCP Streamable HTTP 전송](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- [MCP 공식 Python SDK v2](https://py.sdk.modelcontextprotocol.io/)
- [Kubernetes API Reference](https://kubernetes.io/docs/reference/kubernetes-api/)
- [Kubernetes RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)
- [OpenAI Function Calling](https://developers.openai.com/api/docs/guides/function-calling)

> **마지막 원칙:** 이 문서는 역할 배정과 인수인계의 기준이다. 실제 인물 배정은 첫 회의에서만 확정하고, 변경 시 Notion·GitHub의 역할 문서만 갱신한다. 기술 스택·Tool/API 계약은 각각의 기술 기준 문서에서 관리한다.
