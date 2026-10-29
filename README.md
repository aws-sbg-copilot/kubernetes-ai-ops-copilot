# Kubernetes AI Ops Copilot

**프로젝트 상태: 초기 협업 환경(Scaffold) / 기능 미구현**

Kubernetes 운영 데이터를 Read-only MCP Tools로 조회하고, LLM Agent가 진단 근거와 원인 후보를 설명하는 서비스.

## 구성

- `frontend/`: React + TypeScript + Vite (미구현)
- `agent-api/`: Python FastAPI, LLM Agent, MCP Client (미구현)
- `kubernetes-mcp/`: MCP Server 및 Kubernetes Client (미구현)
- `demo-app/`: 장애 재현용 앱 (미구현)
- `helm/`: Kubernetes / Minikube / EKS 배포용 공통 Helm Chart (미구현)
- `scripts/`: 로컬 개발 환경 자동화 (미구현)
- `tests/`: 계약 및 통합 테스트 (미구현)
- `docs/`: 기술 기준과 합의 사항

## 개발 기준

- [MVP 기술·개발 기준서 v1.1](docs/MVP_TECHNICAL_BASELINE.md)
- [팀 킥오프·협업 가이드](docs/TEAM_KICKOFF_GUIDE.md)
- [기술 결정 기록](docs/DECISIONS.md)

## Git 작업 방식

1. GitHub Issue 생성 또는 할당
2. `main`에서 `feature/<issue>-<topic>` 브랜치 생성
3. 코드/테스트/문서 수정 후 PR 생성
4. 리뷰 최소 1명 및 CI 검증 후 squash merge (가능한 범위에서 적용)

> 아직 `make dev-up`, Helm 설치, API 실행은 구현되지 않았습니다. 담당 팀원이 기능을 완성하면서 각 디렉터리의 실행 방법을 채웁니다.

## 안전 규칙

- API Key, `.env`, kubeconfig, AWS Credential, 실제 Pod 로그 등을 Git에 커밋하지 마세요.
- MCP Server는 Kubernetes 지정 Namespace의 Read-only 권한만 사용합니다.
- EKS 사용 가능 시점 이전에는 로컬 Minikube 통합 검증을 우선합니다.
