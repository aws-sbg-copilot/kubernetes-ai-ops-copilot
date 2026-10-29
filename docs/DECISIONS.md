# 기술 결정 기록 (Decision Log)

> 초기 팀장 제안. 첫 회의에서 채택 여부 및 담당자 확정.

- 단일 GitHub Organization + Monorepo.
- React/TypeScript/Vite, Python 3.12/FastAPI, Python MCP SDK, Kubernetes Python Client.
- 로컬 Docker + Minikube에서 개발·통합 검증한 뒤 AWS EKS로 이전.
- 공통 Helm Chart, 환경별 `values-local.yaml`/`values-eks.yaml` 활용.
- 단일 클러스터·지정 Namespace·Read-only MVP.
- 6개 MCP Tool 및 Agent API 계약 v1.0 준수.
- `main` 직접 Push 금지, Issue → Feature Branch → PR → 리뷰.

## 추후 확정

- 5명 담당자 이름과 정기 회의 시간
- Organization 실제 이름 / 팀원 GitHub 사용자명
- OpenAI API 요금 및 자격증명 관리자
- AWS 계정 제공 범위와 EKS 생성/비용/삭제 담당
- 이미지 레지스트리 GHCR/ECR 선택
