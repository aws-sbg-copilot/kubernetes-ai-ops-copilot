# 🤝 Kubernetes AI Ops Copilot — 팀 협업 가이드

> 버전: **v1.2 · 2026-10-30**  
> 대상: 팀원 전원  
> 목적: 사람/역할 배정과 무관하게 **같은 저장소, 같은 개발 절차, 같은 품질 기준**으로 협업하기  
> 문서 범위: GitHub, Notion, 로컬 개발, PR, 코드 리뷰, 계약 변경, 회의/이슈, 통합/배포 절차  
> **개인별 역할과 책임은 `TEAM_ROLES_AND_HANDOFFS.md`에서만 관리**한다. 이 문서에는 담당자별 업무를 두지 않는다.

---

## 1. 협업 원칙

1. **GitHub는 개발의 기준점:** 소스·API 계약·테스트·Issues·PR·CI는 GitHub에서 관리한다.
2. **Notion은 팀의 공유 공간:** 프로젝트 소개, 회의록, 진행 일정, 결정 요약, 발표 준비를 관리한다.
3. **계약 먼저, 구현은 병렬:** Frontend↔Agent HTTP API와 Agent↔MCP Tool 스키마를 먼저 명시하고 Mock으로 독립 개발한다.
4. **작게 만들고 자주 병합:** 기능을 작은 Issue/PR 단위로 나누어 `main`을 안정적으로 유지한다.
5. **로컬에서 먼저 검증:** Minikube에서 정상 동작하는 MVP를 완성한 후 동일 Helm Chart를 EKS에 적용한다.
6. **안전과 재현성:** 실제 비밀값·kubeconfig·민감 로그는 저장소에 올리지 않는다. 실행 방법과 테스트 결과를 남긴다.
7. **MVP 범위 고정:** Read-only, 단일 클러스터·Namespace, MCP Tool 6개, 동기 `/api/chat`, OOMKilled 데모가 최우선이다.

## 2. 문서의 단일 원본(Source of Truth)

| 정보 | 원본 위치 | Notion 사용 방식 |
| --- | --- | --- |
| MVP 목표·기능 범위 | `docs/MVP_TECHNICAL_BASELINE.md` | 요약 및 링크 |
| 기술적 구현 계약 | `docs/TOOL_CONTRACTS.md`, `docs/AGENT_API.md` | 읽기 쉽게 설명, 원본 링크 |
| 코드·테스트·배포 스크립트 | GitHub Repository | 링크 |
| 개발 작업·버그·완료 여부 | GitHub Issues / PR | 큰 일정만 요약 |
| 공통 협업 규칙 | 이 문서 | Notion에 공유 가능 |
| 개인별 담당·인수인계·상호 협업 | `docs/TEAM_ROLES_AND_HANDOFFS.md` | 별도 '팀 역할 분담' 페이지로 공유 |
| 회의록·시간·확인 사항 | 팀 Notion | 원본 |
| 기술 선택 및 변경 결정 | `docs/DECISIONS.md` | 회의 결정 요약 링크 |

같은 내용을 두 곳에서 따로 수정하지 않는다. 기술 계약이 달라지면 GitHub 원본을 먼저 갱신한다.

## 3. GitHub Monorepo 협업

```text
kubernetes-ai-ops-copilot/
├── frontend/
├── agent-api/
├── kubernetes-mcp/
├── demo-app/
├── helm/
│   ├── kubernetes-ai-ops-copilot/
│   ├── values-local.yaml
│   └── values-eks.yaml
├── scripts/
├── tests/
│   ├── contracts/fixtures/
│   └── integration/
├── docs/
│   ├── MVP_TECHNICAL_BASELINE.md
│   ├── COLLABORATION_GUIDE.md
│   ├── TEAM_ROLES_AND_HANDOFFS.md
│   ├── ARCHITECTURE.md
│   ├── TOOL_CONTRACTS.md
│   ├── AGENT_API.md
│   ├── RUNBOOK.md
│   └── DECISIONS.md
├── .github/
│   ├── ISSUE_TEMPLATE/
│   ├── workflows/
│   └── pull_request_template.md
├── .env.example
├── .gitignore
└── README.md
```

폴더와 파일은 **목표 구조**이며 구현 전 파일이 실제로 존재한다고 가정하지 않는다. 초기에는 `.gitkeep`만 있어도 된다.

### 무엇을 Git에 올릴까?

**커밋:** 코드, Dockerfile, Helm Chart, 비밀값 없는 values, README, API 계약, Mock fixture, 테스트, CI/자동화 스크립트, 예제 `.env.example`.

**커밋 금지:** 실제 `.env`, OpenAI API Key, AWS Access Key, 개인 kubeconfig, Kubernetes Secret 원문, 로컬 Docker/Minikube 실행 상태, 실제 민감 로그, 대용량 캐시.

## 4. Git 브랜치·커밋·PR

- 기본 브랜치는 `main` 하나. 직접 push하지 않고 PR로 병합한다.
- 브랜치: `feature/<issue>-<topic>`, `fix/<issue>-<topic>`, `docs/<issue>-<topic>`.
- 커밋: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `ci:`, `chore:`.
- 기본 병합 방식: **Squash merge**. PR에 연관 Issue, 변경 내용, 실행 명령, 테스트 결과, 계약 변경 여부를 적는다.
- 기본 리뷰: **최소 1명 승인 + CI 통과**. 자기 PR을 스스로 승인하지 않는다.
- GitHub Free 비공개 Organization 저장소에서는 일부 브랜치 보호 규칙의 강제 적용에 플랜 제한이 있을 수 있으므로, 적용 가능성을 확인하고 나머지는 팀 규칙으로 지킨다.

### 작업 흐름

```bash
git switch main
git pull origin main
git switch -c feature/12-agent-loop
# 코드 수정·테스트
git add .
git commit -m "feat: add agent tool loop"
git push -u origin feature/12-agent-loop
# GitHub에서 PR 생성 → 리뷰/CI → squash merge
```

### PR 템플릿 예시

```markdown
## 변경 목적
- 

## 관련 Issue
- Closes #12

## 변경 내용
- 

## 테스트 및 재현
- [ ] 관련 단위/계약 테스트
- [ ] 통합 테스트 (해당하면)
- 실행 명령 및 결과:

## 외부 인터페이스 영향
- [ ] 변경 없음
- [ ] API/Tool 계약 변경 (문서·fixture 동시 수정)

## 보안 점검
- [ ] Secret/API Key 없음
- [ ] 민감정보/운영 로그 없음
```

## 5. Issue 작성·진행 상태

한 Issue는 독립적으로 검증 가능한 기능 단위로 작성한다. 제목에 범위를 포함한다. 예: `[MCP] get_pod 정규화`, `[Agent] Mock Tool Loop`, `[Infra] Helm RBAC`.

```markdown
## 목표

## 입력/출력 또는 영향을 받는 계약

## 작업 범위
- [ ]

## 완료 조건
- [ ] 코드 또는 문서
- [ ] 테스트
- [ ] README/실행 방법 갱신

## 의존 관계 / Blocker
```

상태: **Todo → In Progress → In Review → Done**. 막힌 이슈는 `blocked` 라벨과 필요한 요청사항을 남긴다. 담당이 지정되지 않은 이슈가 장기간 방치되지 않도록 주간 회의에서 확인한다.

추천 Label: `agent`, `mcp`, `frontend`, `infra`, `demo`, `test`, `documentation`, `bug`, `blocked`.

## 6. 컴포넌트 독립 개발과 Mock

| 컴포넌트 | 혼자 개발할 때 사용하는 대체 대상 | 공유할 계약 |
| --- | --- | --- |
| Frontend | Mock `POST /api/chat` 응답 | `docs/AGENT_API.md` |
| Agent API | Mock MCP Tool 결과, Mock LLM | `docs/TOOL_CONTRACTS.md` |
| MCP Server | Mock Kubernetes Client | Kubernetes → 정규화 JSON 계약 |
| Demo App | 로컬 FastAPI + 장애 재현 테스트 | 재현 조건·확인 절차 |
| Helm/CI | 샘플 이미지, `helm lint`·`helm template` | 이미지 이름·포트·환경변수·RBAC |

- Mock fixture는 `tests/contracts/fixtures/`에 버전 관리하고 단위/계약 테스트에서 재사용한다.
- Mock 데이터는 **실제 운영 정보가 아닌 합성 데이터**만 사용한다.
- API가 완성되지 않아도 계약을 기준으로 별도 PR을 낼 수 있다.
- 계약과 구현이 다르면 코드만 임의로 맞추지 말고 원본 계약을 함께 변경한다.

## 7. 인터페이스 변경 절차

**인터페이스란** 컴포넌트 사이에서 주고받는 요청·응답의 이름, 필드, 타입, 오류, 제한 조건을 뜻한다.

1. 변경 필요성을 Issue에 적고 변경 전후 예시를 제시한다.
2. 영향받는 컴포넌트를 표시한다. 예: `Agent ↔ MCP`, `Frontend ↔ Agent`, `MCP ↔ Infra`.
3. `docs/TOOL_CONTRACTS.md` 또는 `docs/AGENT_API.md`를 먼저 변경한다.
4. JSON fixture, Mock, 구현 및 자동 테스트를 함께 수정한다.
5. 영향을 받는 컴포넌트에서 최소 1명 이상 실질적인 리뷰를 받고 병합한다.
6. 기존 응답을 깨는 변경은 `schema_version` 또는 API 계약 버전을 갱신하고 변경 내용을 기록한다.

**규칙:** 필드명을 조용히 바꾸거나, Pod 이름에서 Deployment 이름을 문자열 규칙으로 추측하는 구현을 추가하지 않는다.

## 8. 로컬 개발 → Minikube → EKS

### A. 독립 개발

각 컴포넌트는 로컬 프로세스와 Mock으로 실행한다. **모든 사람이 매일 Minikube를 실행할 필요는 없다.** Python 3.12, Node.js, Docker 등 자신에게 필요한 도구를 사용한다.

### B. Minikube 통합

```bash
minikube start --driver=docker
kubectl config current-context
kubectl get nodes
kubectl create namespace demo --dry-run=client -o yaml | kubectl apply -f -

# Helm Chart 구현 후의 목표 명령
helm lint ./helm/kubernetes-ai-ops-copilot
helm upgrade --install copilot ./helm/kubernetes-ai-ops-copilot \
  -n copilot-system --create-namespace \
  -f ./helm/values-local.yaml
```

- 배포 전에 현재 `kubectl` 컨텍스트를 반드시 확인한다.
- Docker 이미지는 각 로컬 Minikube로 빌드·로드해야 하며, GitHub에서 자동으로 공유되지 않는다.
- `make dev-up`, `make dev-status`, `make dev-down`, `make test`는 구현 예정인 편의 명령이다. 구현 완료 후 README에 실제 사용법을 기록한다.
- `copilot-system`: Copilot 컴포넌트, `demo`: 조회 대상 앱 및 RBAC를 둔다.

### C. EKS 통합

AWS 접근이 제공되면 **같은 코드·Chart**를 사용하고 `values-eks.yaml`, 이미지 레지스트리·네트워크/권한 등만 환경에 맞게 조정한다.

- IAM 인증과 EKS의 Kubernetes API 권한은 다르다.
- 허가된 리전·예산·리소스 범위만 사용한다.
- AWS 권한·비용·접속 정보 및 Secret은 GitHub/Notion에 평문으로 기록하지 않는다.
- 클라우드 통합이 막히더라도 로컬 Minikube 시연은 유지한다.

## 9. CI와 완료 기준(DoD)

**PR 자동 검증 목표:** Python lint/pytest, Frontend build/Vitest, Helm lint/template, Docker build 가능 여부. 실제 EKS 자동 배포는 초기 MVP에서 제외한다.

### 모든 PR의 완료 조건

- [ ] 기능 또는 설정이 의도대로 동작한다.
- [ ] 관련 단위/계약 테스트가 있다.
- [ ] CI가 통과한다.
- [ ] 인터페이스 변경 시 계약과 fixture를 동시에 갱신했다.
- [ ] 실행/검증 절차를 README 또는 PR에 남겼다.
- [ ] 최소 1명 코드 리뷰를 받았다.
- [ ] 비밀정보와 개인정보를 업로드하지 않았다.

**Kubernetes에 영향을 주는 PR**은 필요시 Minikube 설치·RBAC 조회/차단·Pod/Service 상태를 실제로 확인하고 결과를 첨부한다.

## 10. 커뮤니케이션과 회의

- **주 2회 15~20분** 짧은 진행 공유를 기본안으로 한다. 실제 시간은 회의에서 정한다.
- 각자 다음 형식으로 공유한다: **완료한 것 / 다음에 할 것 / 막힌 것**.
- API/Tool 스키마 변화, 클러스터 접근 오류, Secret·비용 문제는 바로 공유한다.
- 기술적 결정은 `docs/DECISIONS.md`, 회의록과 개인별 액션은 Notion에 기록한다.
- 이슈가 막혔을 때는 **실패 명령/입력·기대 결과·실제 결과·재현 환경**을 함께 전달한다.

## 11. 첫 회의 체크리스트

- [ ] 프로젝트 소개와 MVP 제외 범위 확인
- [ ] GitHub/Notion 접근 테스트
- [ ] 공통 API/MCP Tool 계약 확인
- [ ] 실제 팀원의 로컬 OS·개발 환경 확인
- [ ] 역할 분담 문서 링크 공유 및 인수인계 규칙 합의
- [ ] 첫 주 Issue·회의 시간 확정
- [ ] AWS 제공 범위와 OpenAI 사용 정책 확인

---

## 관련 문서

- 기술 기준: `MVP_TECHNICAL_BASELINE.md`
- 역할·구체 업무·상호 통신 명세: `TEAM_ROLES_AND_HANDOFFS.md`
- 상세 Tool 계약: `TOOL_CONTRACTS.md`
- Frontend ↔ Agent API 계약: `AGENT_API.md`
- 설치/테스트/배포: `RUNBOOK.md`
