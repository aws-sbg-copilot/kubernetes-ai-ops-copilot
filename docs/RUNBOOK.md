# 로컬 개발 / 운영 Runbook

## 현재 상태

초기 Repository 구조만 존재합니다. `make dev-up`, Helm Chart, Dockerfile, CI Workflow는 아직 구현되지 않았습니다.

## 예정 작업

- Minikube 클러스터 시작/정지 절차
- 이미지 빌드 및 `minikube image load`
- Helm 기반 설치/삭제 및 상태 확인
- RBAC 테스트와 OOMKilled 재현 절차
- EKS 배포·삭제와 비용 점검 절차
