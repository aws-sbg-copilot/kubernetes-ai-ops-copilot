# 🚀 Kubernetes AI Ops Copilot — 5인 팀 킥오프 & 협업 가이드

> **프로젝트:** AWS SBG 팀플  
> **팀:** 5명 (팀장 1명 + 팀원 4명)  
> **문서 버전:** 2026-10-28, 첫 회의용  
> **목적:** 프로젝트 목표와 역할, 개발 방식, 협업 규칙을 미리 공유하고 바로 개발을 시작하기

---

## 👋 팀원들에게 공유하는 메시지

안녕하세요! 이번 팀플은 **Kubernetes AI Ops Copilot**이라는 프로젝트로 진행하려고 합니다.

Kubernetes에서 문제가 발생했을 때 일일이 `kubectl` 명령어로 Pod, Event, 로그를 조회하지 않아도, **자연어로 질문하면 AI가 실제 클러스터 상태를 조회하고 문제 원인 후보를 설명해주는 서비스**를 만드는 게 목표입니다.

단순히 AI에게 Kubernetes를 물어보는 챗봇이 아니라, **AI Agent ↔ MCP Server ↔ Kubernetes API**를 실제로 연결하는 프로젝트라는 점이 핵심입니다.

기간이 길지 않기 때문에 MVP에 필요한 기능을 명확히 정하고, 각자 맡은 영역은 독립적으로 개발하되 API/Tool 명세와 테스트는 함께 관리하려고 합니다. 문서에 적은 기술 선택과 협업 방식은 첫 회의를 위한 **기본 확정안**으로 준비했습니다. 서로 더 나은 제안이 있거나 실제 환경에서 어려운 부분이 있으면 첫 회의 때 조정하면 됩니다.

---

## 🎯 이번 프로젝트의 목표

**최종 데모:** 의도적으로 문제가 발생한 Kubernetes 애플리케이션을 배포한 뒤, 웹 채팅에 `backend Pod가 왜 재시작돼?`라고 입력하면 AI가 직접 관련 정보를 수집하고 근거를 제시하며 원인을 설명한다.

**포함할 기능**

- 채팅 UI에서 자연어 질문을 입력하고 분석 결과 확인
- LLM이 조사에 필요한 MCP Tool을 스스로 선택하고 필요하면 연속 호출
- Kubernetes Pod / 로그 / Event / Deployment / ReplicaSet 상태 조회
- Kubernetes API의 복잡한 응답을 간단하고 일관된 JSON으로 가공
- Kubernetes에 읽기 권한만 부여하고 특정 Namespace만 접근
- Helm을 사용해 Minikube와 AWS EKS에 배포
- OOMKilled 장애를 재현하고 정확하게 설명

**이번에 하지 않을 기능**

- AI의 Pod 삭제, 설정 변경, 자동 복구
- Prometheus/Grafana/Loki, RAG, Vector DB, Slack, Jira 연동
- 여러 클러스터 동시 연결, 사용자 계정·조직별 권한 관리
- 기능이 많은 종합 관리 대시보드

> **개발 원칙:** 잘 작동하는 핵심 흐름 하나를 완성하는 것이 기능 개수를 늘리는 것보다 중요합니다.

---

## 🏗️ 시스템은 이렇게 연결됩니다

```text
┌────────────────────────────────────┐
│ ① Web UI (React)                   │
│   질문 입력 / 결과 / 조사 중 표시   │
└─────────────────┬──────────────────┘
                  │ HTTP
                  ▼
┌────────────────────────────────────┐
│ ② Agent API (Python FastAPI)       │
│   LLM 연결 / Tool 판단 / Agent Loop │
└─────────────────┬──────────────────┘
                  │ MCP Streamable HTTP
                  ▼
┌────────────────────────────────────┐
│ ③ Kubernetes MCP Server (Python)   │
│   Tool 제공 / 조회 / 응답 정규화     │
└─────────────────┬──────────────────┘
                  │ Kubernetes Client
                  ▼
┌────────────────────────────────────┐
│ ④ Kubernetes API Server            │
│   실제 Pod / Deployment / Log 등    │
└────────────────────────────────────┘
```

- **AI Agent**: 어떤 조회가 필요한지 결정하고 여러 결과를 종합합니다.
- **MCP Server**: AI가 사용할 수 있는 Kubernetes 조회 도구를 제공합니다.
- **Kubernetes API**: 실제 클러스터 상태를 돌려줍니다.
- **특정 앱 전용이 아님**: `demo-app`뿐 아니라 같은 Kubernetes API를 사용하는 다양한 서비스에 적용할 수 있도록 Tool을 일반적으로 만듭니다. MVP는 클러스터 1개와 지정 Namespace 1개에 한정합니다.

### 대표 동작 예시

```text
사용자: "backend-api가 왜 재시작돼?"
  ↓
Agent: list_pods() → 문제 있는 Pod 발견
  ↓
Agent: get_pod() → 직전 컨테이너 종료 원인 OOMKilled 확인
  ↓
Agent: get_deployment() → Memory Limit 확인
  ↓
Agent: 필요하면 list_events()/get_pod_logs()
  ↓
AI 답변: 관찰된 사실 + 근거 + 원인 후보 + 확인할 조치
```

**중요:** `OOMKilled`는 Kubernetes Event에 꼭 등장하는 것이 아닙니다. 직접적인 단서는 Pod의 `status.containerStatuses[].lastState.terminated.reason`입니다. Event는 보조 근거로 사용합니다.

---

## 🧰 이번 프로젝트의 기술 스택 (기본 확정안)

| 영역 | 기술 | 용도 |
| --- | --- | --- |
| Frontend | React + TypeScript + Vite | 채팅 웹 페이지 |
| Agent API | Python 3.12 + FastAPI | 질문 처리, LLM API, Agent Loop |
| LLM | OpenAI Responses API / `gpt-5-mini` | Tool 선택, 결과 해석 (환경변수로 변경 가능) |
| MCP | 공식 Python MCP SDK v2 | MCP Tool 서버·클라이언트 |
| Kubernetes API | 공식 Python Kubernetes Client | Pod/Deployment/Event 조회 |
| Demo App | Python FastAPI | 장애 재현 |
| 로컬 Kubernetes | Minikube + Docker | 빠른 통합 테스트 |
| 최종 배포 | AWS EKS + Helm | 실제 클라우드 시연 |
| 협업 | GitHub Issues + PR + Actions | 이슈·코드 리뷰·CI |
| 문서 | Notion + GitHub `docs/` | 협업 안내·코드 계약/변경 이력 |

> 모델은 우선 비용 효율적인 Tool Calling 지원 모델을 사용합니다. 실제 프로젝트 계정에서 모델 접근 가능 여부·과금 제한을 확인하고 `.env`의 `LLM_MODEL`로 관리합니다.

---

## 👥 5인 역할 분담 제안

이름은 첫 회의에서 채웁니다. **각 영역의 주 담당자 1명**을 두되 통합·리뷰는 함께 합니다.

| 역할 | 담당자 | 주요 책임 | 완료 기준 |
| --- | --- | --- | --- |
| **① 팀장 · AI Agent · 통합** | (팀장) | Agent API, LLM Tool Calling/Loop, 서비스 간 연결, 일정·인터페이스 관리 | 자연어 질문 → MCP 도구 호출 → 근거 포함 응답 |
| **② Kubernetes MCP · API** | (팀원) | 6개 MCP Tool, Kubernetes Client, 응답 정규화, 에러 처리 | Tool 6개 호출 성공, 정확한 상태 JSON |
| **③ Frontend · UX** | (팀원) | React 채팅 화면, API 연결, Tool 진행 상태/근거 표시 | 사용자가 브라우저에서 질문하고 결과 확인 |
| **④ DevOps · Kubernetes 배포** | (팀원) | Docker, Helm, Namespace/ServiceAccount/RBAC, Minikube/EKS, CI | Helm 설치·권한 검증·EKS 실행 |
| **⑤ Demo App · QA · 시연** | (팀원) | 장애 재현용 앱, Mock/계약/통합 테스트, 장애 분석 품질 검증, 시연 시나리오 | OOMKilled 재현/회귀 테스트/발표 재현 절차 |

### 역할 분담의 원칙

1. 주 담당자는 코드를 주도하지만, **다른 사람이 테스트하고 리뷰할 수 있도록** 실행법과 인터페이스를 남깁니다.
2. Agent와 MCP 담당자는 `Tool 입력/출력` 형식을 함께 합의합니다.
3. Frontend와 Agent 담당자는 `/api/chat` 형식을 함께 합의합니다.
4. 인프라 담당자는 혼자 배포를 떠안지 않고, 전체 팀이 Minikube/EKS 최종 통합 테스트에 참여합니다.
5. QA 담당자는 마지막에 테스트만 하는 것이 아니라 **처음부터 Mock 응답과 장애 시나리오를 준비**합니다.

---

## 🗂️ GitHub Repository 구조

한 저장소에서 작업하되 폴더별로 소유 영역을 구분합니다.

```text
kubernetes-ai-ops-copilot/
├── frontend/          # ③ 프론트엔드
├── agent-api/         # ① Agent API
├── kubernetes-mcp/    # ② MCP Tool 서버
├── demo-app/          # ⑤ 장애 재현 서버
├── helm/              # ④ K8s 매니페스트/Helm
├── tests/             # ⑤ 중심으로 전원 참여
├── docs/              # API 계약·아키텍처·운영 가이드
├── .github/workflows/ # ④ 중심으로 CI
└── README.md
```

**개발할 때 중요한 약속:**
- 컴포넌트를 서로 직접 호출하는 임의 코드를 추가하지 않고, 정해진 API/MCP 경계를 지킵니다.
- 먼저 **Mock 데이터를 만들어 독립 개발**하고, 이후 실제 MCP/Kubernetes로 교체합니다.
- 테스트와 실행 방법이 없는 코드는 완료로 취급하지 않습니다.

---

## 🤝 Git 협업 규칙

**브랜치 / PR**

- `main`은 보호합니다. 직접 push하지 않고 항상 Pull Request로 합칩니다.
- 브랜치 예: `feature/12-agent-loop`, `feature/18-mcp-get-pod`, `fix/31-oom-reason`.
- PR에는 **연결된 Issue, 변경 내용, 실행 방법, 테스트 결과, 스크린샷/로그(가능하면), 계약 변경 여부**를 적습니다.
- **최소 팀원 1명 승인 + CI 통과** 후 squash merge합니다.
- 커밋은 `feat:`, `fix:`, `docs:`, `test:`, `chore:` 등을 붙입니다.

**문서 / 소통**

- `Notion`: 전체 일정, 회의록, 담당·진행 상황, 결정 사항.
- `GitHub Issues`: 해야 할 일, 담당자, 완료 기준, 문제 상황.
- `GitHub PR`: 실제 코드 변경의 검토·합의.
- `docs/TOOL_CONTRACTS.md`: MCP 입력/출력 명세의 단일 기준. API 계약을 바꿀 때 Agent/MCP 양측 리뷰 필수.
- 짧은 진행 공유: **주 2회, 15~20분**. 시간은 첫 회의에서 확정.

**Issue 템플릿**

```text
제목: [MCP] get_pod 응답 정규화
목표: 컨테이너별 종료 상태와 memoryLimit을 JSON으로 반환
작업:
- Kubernetes Pod API 연결
- 응답 스키마 구현
- 404 / 권한 오류 처리
완료 조건:
- Mock 테스트 통과
- Minikube Pod로 실제 호출 확인
담당자: @...
```

**PR 체크리스트**

- [ ] 이 Issue와 연결되어 있나요?
- [ ] 로컬 테스트를 통과했나요?
- [ ] 공용 Tool/API 형식을 변경했다면 문서를 수정했나요?
- [ ] 키·비밀번호·민감한 Pod 로그가 커밋에 없는지 확인했나요?
- [ ] 다른 팀원이 README만 보고 재현 가능한가요?

---

## 🔌 첫 주에 확정해 사용할 API / MCP 약속

### Agent API

```http
POST /api/chat
Content-Type: application/json

{
  "question": "backend-api가 왜 재시작돼?",
  "namespace": "demo"
}
```

최소 응답 필드는 `trace_id`, `status`, `answer`, `evidence`, `tool_calls`입니다. `status`는 `answered` / `insufficient_evidence` / `error`입니다.

### MCP Tool 6개

| Tool | 하는 일 |
| --- | --- |
| `list_pods(namespace, label_selector?)` | Pod 목록/간단 상태 |
| `get_pod(namespace, pod_name)` | Pod 상세·직전 종료 원인 |
| `get_pod_logs(namespace, pod_name, ...)` | 최근 일부 로그 |
| `list_events(namespace, ...)` | 최근 Kubernetes Event |
| `get_deployment(namespace, deployment_name)` | Deployment 상태·리소스 설정 |
| `get_replicasets(namespace, ...)` | ReplicaSet 상태 |

**처음부터 지킬 제약**
- 대상 Namespace: `demo` 한 곳만. 변경하려면 설정·RBAC도 함께 변경.
- 로그: 기본 최근 100줄 / 최대 200줄 / 반환 최대 16KiB.
- Agent Loop: 최대 LLM 판단 6회 / Tool 호출 8회 / 전체 60초(초기값).
- 서버가 접근하면 안 되는 정보(Secret 값 등)는 처음부터 조회하지 않도록 설계.
- Pod의 `Running`, `CrashLoopBackOff`, `OOMKilled`는 서로 다른 필드의 상태이므로 구분.

세부 JSON 스키마 및 오류 코드는 **기술 기준서**를 기준으로 합니다.

---

## 📅 전체 일정과 주차별 목표

| 기간 | 목표 | 우리가 보여줄 결과 |
| --- | --- | --- |
| **10/26~11/1** | 주제·설계·레포·컨벤션, 인터페이스 확정 | 구조도, repo, 각 컴포넌트 첫 실행 |
| **11/2~11/8** | 코드 작성, 로직 테스트, 초기 시연 | 로컬 질문→Tool→답변 연결 |
| **11/9~11/15** | Helm, Minikube 테스트 | 실제 Kubernetes API 조회, RBAC 검증 |
| **11/16~11/22** | EKS 배포 및 통합 검증 | EKS 장애 재현과 원인 설명 |
| **11/23~11/26** | 데모데이·발표(11/26 목) | 발표자료, 시연, 백업 영상 |
| **11/30 이후** | AWS 자원 정리 | EKS 등 삭제/비용 확인 |

### 가장 중요한 중간 목표 3개

- **M1:** MCP `get_pod`가 실제 Kubernetes의 `OOMKilled`를 읽어온다.
- **M2:** LLM이 최소 2개의 Tool을 상황에 맞게 사용해 답변한다.
- **M3:** EKS에서 Web UI → Agent → MCP → Kubernetes API 전체 흐름이 성공한다.

---

## ✅ MVP 최종 완료 기준

- [ ] 웹에서 자연어로 질문할 수 있다.
- [ ] Agent가 상황에 맞게 Tool을 선택하고 추가 호출할 수 있다.
- [ ] MCP Tool 6개가 실제 Kubernetes API를 조회한다.
- [ ] Pod 컨테이너의 `lastTerminationReason`을 이용해 OOMKilled를 확인한다.
- [ ] Event가 비어도 없는 사실을 지어내지 않고 답한다.
- [ ] 타 Namespace 조회, Kubernetes 변경 작업은 거부된다.
- [ ] Minikube와 EKS에서 Helm 설치 및 정상 동작을 증빙한다.
- [ ] 시연이 안 될 상황을 대비해 영상과 명령어 재현 절차를 준비한다.
- [ ] 발표 이후 EKS 비용 발생 자원을 정리한다.

---

## 🗓️ 첫 회의 진행안 (약 50분)

| 시간 | 안건 | 회의 결과 |
| --- | --- | --- |
| 0~10분 | 프로젝트 소개·MVP·데모 시나리오 설명 | 우리가 구현할 것/하지 않을 것 이해 |
| 10~20분 | 전체 아키텍처·기술 스택 공유 | 개발 방향 확인 |
| 20~30분 | 5명 역할 분배 | 영역별 담당자 확정 |
| 30~40분 | GitHub/Notion/Issue/PR 협업 규칙 | 저장소·권한·규칙 확정 |
| 40~50분 | 첫 주 작업과 일정·비용·계정 책임 결정 | 각자 첫 Issue 할당 |

### 첫 회의에서 채워야 할 항목

- [ ] 각 역할 담당자 이름
- [ ] GitHub 저장소 URL 및 팀원 초대
- [ ] Notion 홈/회의록/이슈 링크
- [ ] 주 2회 정기 동기화 시간
- [ ] AWS 계정 주 담당·비용 제한·EKS 삭제 책임자
- [ ] LLM API Key 관리자 및 과금 확인
- [ ] 담당자별 첫 Issue와 목표 완료일

### 첫 회의 후 첫 번째 할 일

| 역할 | 첫 번째 작업 |
| --- | --- |
| 팀장/Agent | FastAPI `/api/chat` mock 구현 + LLM Tool Calling 실험 |
| MCP | MCP `get_pod` 한 개를 실제 K8s API와 연결 |
| Frontend | React 채팅 페이지와 mock API 연동 |
| Infra | Minikube/Namespace/RBAC/Helm Skeleton 구축 |
| Demo/QA | OOMKilled 재현 앱과 정상/장애 JSON Fixture 작성 |

---

## 💬 마무리

이번 프로젝트는 한 사람이 전체 코드를 만들기보다, **각자 맡은 컴포넌트를 확실히 만들고 표준 인터페이스로 연결하는 경험**에 초점을 맞추려고 합니다.

처음부터 완벽하게 만들기보다는 `작은 기능 구현 → 테스트 → PR 리뷰 → 통합`을 반복하고, 일단 **자연어 질문에서 실제 Kubernetes 상태를 바탕으로 답변하는 흐름**을 완성합시다.

**기능 추가보다 MVP 완성, 추측보다 근거, 혼자 완성보다 팀 단위 통합.**
