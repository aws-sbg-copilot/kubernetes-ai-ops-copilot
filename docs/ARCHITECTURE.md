# 아키텍처

Frontend → Agent API + LLM → MCP Client → Kubernetes MCP Server → Kubernetes API Server

- Frontend는 `/api/chat`으로 Agent API에 요청합니다.
- Agent API는 LLM Tool Calling 결과를 MCP `tools/call`로 실행합니다.
- MCP Server는 대상 Namespace의 Read-only Kubernetes 정보만 조회·정규화합니다.
- 최종 배포는 Helm으로 로컬 Minikube 및 EKS를 지원하도록 개발할 예정입니다.

자세한 내용은 [MVP 기술·개발 기준서 v1.1](MVP_TECHNICAL_BASELINE.md)를 참고하세요.
