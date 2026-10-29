# 기술 결정 기록 (Decision Log)

- 단일 GitHub Organization + Monorepo.
- React/TypeScript/Vite, Python 3.12/FastAPI, Python MCP SDK, Kubernetes Python Client.
- 로컬 Docker + Minikube에서 개발·통합 검증한 뒤 AWS EKS로 이전.
- 공통 Helm Chart, 환경별 `values-local.yaml`/`values-eks.yaml` 활용.
- 단일 클러스터·지정 Namespace·Read-only MVP.
- 6개 MCP Tool 및 Agent API 계약 v1.0 준수.
- `main` 직접 Push 금지, Issue → Feature Branch → PR → 리뷰.