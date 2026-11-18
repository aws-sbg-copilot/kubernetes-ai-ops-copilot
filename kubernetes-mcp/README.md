# Kubot — Kubernetes MCP Server

`kubernetes-mcp/` 독립 실행 컴포넌트. **조회 전용 Tool 6개**. LLM 호출, 앱 배포, 장애 자동 복구를 수행하지 않음.

## 설치와 테스트 (Python 3.12)

```bash
cd kubernetes-mcp
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
python -m pip install -e '.[dev]'
python -m pytest -q
```

Windows PowerShell에서 extras 경로는 `python -m pip install -e ".[dev]"`로 입력할 수 있음.

## 개발용 로컬 실행 (옵션)

로컬 Minikube/개발 클러스터를 연결하려면 먼저 `kubectl config current-context`로 대상 확인 후 실행.

```powershell
$env:TARGET_NAMESPACE="container-1"
$env:K8S_CONFIG_MODE="kubeconfig"
python -m uvicorn mcp_service.server:app --host 127.0.0.1 --port 8000
```

Linux/macOS:

```bash
export TARGET_NAMESPACE=container-1 K8S_CONFIG_MODE=kubeconfig
python -m uvicorn mcp_service.server:app --host 127.0.0.1 --port 8000
```

MCP Client 연결 URI: `http://127.0.0.1:8000/mcp`.

헬스체크: `GET /health` → `200 OK` (본문 `OK`). Kubernetes readiness/liveness probe용이며 MCP 프로토콜과 무관함. `/mcp`는 MCP 요청(POST + JSON-RPC)만 처리하므로 probe 경로로 쓰지 말 것.

클러스터 내부 배포에서는 `K8S_CONFIG_MODE=incluster`(기본) 사용. 목표 배포는 MCP Pod에 `container-1/kubernetes-mcp-reader` ServiceAccount를 연결하고, 같은 `container-1` Namespace에만 `get/list`를 허용하는 Role/RoleBinding이 필요함. `TARGET_NAMESPACE` 값을 Helm에서 Agent와 MCP에 동일하게 주입해야 함.

**주의:** 로컬 `kubeconfig`는 기존 개발자 권한으로 실행될 수 있어 그 자체로 Read-only를 강제하지 않음. 실제 안전성 검증은 최소 권한 ServiceAccount와 RBAC로 실시해야 함. MCP 서버는 외부에 노출하지 말 것.

## 6개 조회 Tool

- `list_pods(namespace, label_selector=None)`
- `get_pod(namespace, pod_name)`
- `get_pod_logs(namespace, pod_name, container=None, tail_lines=100, previous=False)`
- `list_events(namespace, resource_name=None, limit=30)`
- `get_deployment(namespace, deployment_name)`
- `get_replicasets(namespace, deployment_name=None)`

응답: `{schema_version, ok, observed_at, namespace, data|error}`. MCP 프로토콜 측에서는 성공/실패에 따라 `is_error`도 설정함. 오류 코드는 `INVALID_ARGUMENT`, `FORBIDDEN`, `NOT_FOUND`, `K8S_UNAVAILABLE`, `TIMEOUT`, `INTERNAL_ERROR` 중 사용. API 원문 에러(토큰·호스트 주소 등)는 외부로 내보내지 않음.

* `get_pod`는 컨테이너별 `lastTerminationReason`, `restartCount`, `memoryLimit` 및 Pod ownerReferences를 제공.
* `get_replicasets`는 실제 ownerReferences로 필터링하므로 Pod 이름에서 Deployment를 추측하지 않음.
* 로그는 100줄 기본/최대 200줄/16KiB 이하, UTF-8 경계 보존 및 기초 마스킹을 적용. **민감정보를 완벽히 탐지한다고 보장할 수 없으므로**, 실환경 로그를 외부 LLM에 보내기 전 추가 정책 확인이 필요함.
* Event는 보조 단서로만 취급. `OOMKilled` 진단을 Event 또는 exit 137만으로 확정하지 않음.

## 팀 저장소 계약 정합성

이 구현은 팀 저장소의 `docs/contracts.md` §3 MCP Tool 공통 계약에 맞춰 정규화함.

- `list_pods`: `data.items` (각 Pod 요약)
- `get_replicasets`: `data.items`
- `get_deployment`: `data.replicas.{desired,ready,available}`, `data.selector.matchLabels`, 컨테이너별 `cpuRequest`, `cpuLimit`, `memoryRequest`, `memoryLimit`
- `get_pod`: 상세 정보, `list_events`: `data.events`, `get_pod_logs`: `logs` / `truncated`

Agent 담당자에게 이 계약 사용 여부를 확인받고, 최신 `docs/contracts.md`에 변경 사항이 없는지 확인해야 함.

## 인수인계/검증
1. Mock pytest 통과 후 Minikube에서 `tools/list` 정확히 6개 및 `tools/call` 실제 호출 검증.
2. `TARGET_NAMESPACE` 불일치 오류(`FORBIDDEN`)와 ServiceAccount RBAC 타 Namespace/쓰기 거부를 확인.
3. OOMKilled 재현 Pod의 `lastState.terminated.reason`이 정규화 응답의 `lastTerminationReason`에 나타나는지 확인.
4. 팀 저장소 기존 코드와 비교해 중복 파일을 만들지 말고 소규모 PR로 통합.

**구현 상태 표기:** 서버·테스트·MCP용 Helm 파일은 저장소에 있습니다. 실제 Minikube/EKS의 권한·Tool 호출 성공은 별도 검증해야 합니다.

## 최신 배포 기준

[공유 배포 기준](../docs/deployment.md)을 따릅니다. 기존 차트의 `demo` 기본값은 후속 수정 대상입니다. release Namespace에서 Agent/MCP/RBAC를 일치시킵니다.

팀 자격증명의 RBAC 생성 권한이 부족하면 운영진이 사전 생성한 최소 권한 SA/Role/Binding을 참조합니다. kubeconfig를 Pod에 넣거나 권한을 확대하지 않습니다. `/mcp`와 `/health`는 내부 경로를 유지하며 ALB에 노출하지 않습니다.

## HTTP Transport 보안 및 Service DNS 설정

MCP Server는 DNS Rebinding 방어 기능을 활성화하고, 허용된 Host 및 Origin을 통해서만 MCP 요청을 처리한다.

### Namespace 기반 Host Allowlist

Kubernetes 내부에서는 ServiceAccount의 Namespace 파일을 읽어 MCP Server가 실제 배포된 Namespace를 확인한다.

- Namespace 파일: `/var/run/secrets/kubernetes.io/serviceaccount/namespace`
- 조회 대상 Namespace: `TARGET_NAMESPACE` 환경변수
- MCP Service 이름: `kubernetes-mcp`
- MCP Service 포트: `8000`

MCP Server가 `container-1` Namespace에 배포되면 다음 Host가 허용된다.

- `kubernetes-mcp:8000`
- `kubernetes-mcp.container-1:8000`
- `kubernetes-mcp.container-1.svc:8000`
- `kubernetes-mcp.container-1.svc.cluster.local:8000`

Namespace를 하드코딩하지 않으므로 다른 Namespace에도 동일한 코드를 배포할 수 있다. FQDN은 기본 Kubernetes DNS 도메인인 `cluster.local`을 기준으로 한다.

### 보안 정책

- 기존 localhost 및 Port Forwarding 접속 허용 유지
- DNS Rebinding 방어 기능 활성화 유지
- 허용되지 않은 Host 요청은 HTTP 421 반환
- 허용되지 않은 Origin 요청은 HTTP 403 반환
- MCP Tool 호출 시 TARGET_NAMESPACE 접근 제한 유지
- Kubernetes ServiceAccount 및 RBAC 조회 권한 제한 유지

Host 검증은 Kubernetes 접근 권한을 대신하지 않으며, 실제 리소스 접근은 Namespace 검증 및 RBAC를 통해 제한한다.

### 회귀 테스트

`python -m pytest -v`

- 로컬 및 Kubernetes Namespace별 Host Allowlist 검증
- 잘못된 Namespace 설정 검증
- 비인가 Host 및 Origin 차단 검증
- MCP Tool 6개에 대한 대상 Namespace 접근 제한 검증