# 배포 기준 — Minikube / 동아리 EKS

갱신일: 2026-11-23. 3·4주차 워크북과 팀의 후속 설계 결정을 반영한다.
**채택한 구현 기준이며 배포 성공 보고서가 아니다.** 현재 Helm에는 전체 컴포넌트 템플릿과 demo-api 한 Pod·두 컨테이너 구성이 있다. 실제 적용값과 검증 결과는 9절(Minikube, #34)·10절(EKS, #35)에 별도로 기록한다. EKS의 MCP RBAC는 운영진이 적용했고(2026-11-23), 비공개 8081 경로의 AI 진단까지 확인했다(10절).

## 1. 이전 설계에서 변경한 것

| 항목 | 초기안 | 현재 기준 |
| --- | --- | --- |
| Namespace | copilot-system + demo | 실습은 container-1 하나 |
| 데모 Deployment | 예시 이름 | demo-api |
| EKS 접속 | IAM·AWS CLI 전제 | 운영진 제공 팀 kubeconfig |
| 이미지 | GHCR/ECR 선택 | 공개 GHCR, linux/amd64, 불변 새 태그 |
| 외부 경로 | 루트 /api | /container-1 아래, Nginx에서 내부 경로로 변환 |
| 노출 | port-forward 중심 | 공개 게임 + 비공개 AI 시연 |
| quota | 제공 조건 미정 | 아래의 4주차 한도, EKS에서 수정 금지 |
| 릴리스 | copilot 예시 | app 통일·동시 배포 금지 |

## 2. 배치와 내부 포트

Namespace는 `container-1`, Helm 릴리스는 `app`, 차트 경로는 `helm/kubernetes-ai-ops-copilot/`이다.

| Deployment | 컨테이너 | Service → 컨테이너 포트 |
| --- | --- | --- |
| frontend | Nginx | 공개80→8080, 비공개8081→8081 |
| agent-api | FastAPI Agent | 8000→8001 |
| kubernetes-mcp | MCP Server | 8000→8000 |
| demo-api | demo-game + demo-web | 데모 Service의8000→8000, 8080→8080 |

기본 **4 Pod / 5컨테이너 / 4 ClusterIP Service**. 모든 replica는1, 게임·Agent·MCP worker는1을 기준으로 한다. DB·Redis·PVC·별도 gateway Pod를 추가하지 않는다. 데모 Service의 실제 이름은 차트와 Nginx에서 동일하게 맞춘다.

데모의 두 컨테이너는 같은 이미지를 사용한다. 게임은 기본 CMD, 화면은 `python -m cellverse.web --host 0.0.0.0`으로 실행한다. 게임 상태는 프로세스 메모리이며 Pod/worker 간 공유되지 않는다. OOM으로 게임 컨테이너만 재시작하는 경우와 전체 Pod 교체를 구분한다.

Helm `.Release.Namespace`를 공통 helper로 Agent/MCP의 `TARGET_NAMESPACE` 및 RBAC에 일관되게 주입한다. EKS에서 다른 대상 Namespace override는 렌더링 시 거부한다. Frontend는 이 값을 하드코딩하지 않고 `/api/config`에서 받는다.

## 3. 외부 경로와 공개 범위

ALB는 prefix를 제거하지 않는다. 하나의 Ingress가 `/container-1` Prefix를 frontend의 공개 Service80으로 전달하고, Nginx에서만 경로를 변환한다.

| 브라우저 경로 | 처리 |
| --- | --- |
| /container-1/ | 정적 Copilot UI·게임 링크 |
| /container-1/assets/... | Vite base를 반영한 자산 |
| /container-1/game/ | 데모 웹 서버 / |
| /container-1/game/game-config.json | 데모 웹 서버 /game-config.json |
| /container-1/game/ws | 게임 서버 /ws |
| /container-1/health | Nginx 자체200, ALB 상태 확인 |
| /container-1/api/config | 공개8080에서는403, 비공개8081에서는Agent /api/config |
| /container-1/api/chat | 공개8080에서는403, 비공개8081에서는Agent /api/chat |

prefix 끝의 `/`가 없으면 canonical 경로로 redirect한다. API·WS·health를 SPA fallback과 분리한다. Vite `base=/container-1/`는 빌드 인자 `BASE_PATH`로 반영하며 컨테이너 env만으로 기존 번들이 바뀌지 않는다. 게임 자산/config는 game 경로 기준 상대 URL, WS는 현재 origin의 팀 경로를 사용한다. Nginx에 HTTP1.1·Upgrade/Connection·유휴 timeout을 설정한다. Origin 허용값은 경로 없는 scheme/host/port다.

### 공개 HTTP와 유료 AI 분리

현재 제공 ALB는 HTTP이므로 공개 listener에서 `/api/`를 우회 경로까지 포함해 차단한다. 공개 Copilot UI는 비공개 시연 안내·전송 비활성화, 게임과 health만 제공한다. 비밀번호를 HTTP Basic Auth나 URL 토큰으로 전송하지 않는다. Agent/MCP·진단 데이터를 공개하지 않는다.

비공개8081은 Ingress에 연결하지 않고 로컬 전용 port-forward로만 접근한다. **다음은 해당 Service/listener 구현 후의 목표 명령이며 현재 동작 보장이 아니다.**

```bash
kubectl -n container-1 port-forward svc/frontend 18081:8081
# http://127.0.0.1:18081/container-1/
```

`--address 0.0.0.0`은 사용하지 않는다. 외부 health200은 Agent/MCP/LLM 전체 정상의 증거가 아니다. 내부 프로브는 각 서비스의 `/healthz` 또는 MCP `/health`를 사용한다.

**평가 절충:** ALB 게임 워크플로우와 비공개 AI E2E 증거를 분리한다. 운영진이 ALB 전체 AI 진단을 요구한다면 TLS·접근보호 제공을 해결해야 하며, 그전에는 공개 AI 전체 E2E 완료라고 하지 않는다.

## 4. 자원·업데이트·OOM

| 한도 | 3주차 원래 로컬 | 4주차 EKS / EKS 재현 로컬 |
| --- | --- | --- |
| CPU requests / limits | 300m / 600m | 300m / 1000m |
| Memory requests / limits | 1Gi / 1Gi | 1Gi / 1280Mi |
| Pod | 4 | 5 |
| Service / PVC / 저장소 | 5 / 2 / 5Gi | 동일 |
| 컨테이너 최대 CPU / Memory | 300m / 512Mi | 동일 |

기본 requests는50m/128Mi, limits는200m/256Mi지만 **모든 컨테이너에 values 기반 값을 명시**한다. 초기 배분은 다음과 같고 실측 최적값이 아니다.

| 컨테이너 | CPU request / limit | Memory request / limit |
| --- | --- | --- |
| frontend | 25m / 100m | 64Mi / 128Mi |
| Agent | 75m / 250m | 128Mi / 384Mi |
| MCP | 50m / 200m | 128Mi / 256Mi |
| demo-game | 50m / 150m | 64Mi / 256Mi |
| demo-web | 10m / 50m | 32Mi / 64Mi |
| 합계 | 210m / 750m | 416Mi / 1088Mi |

이 초기값은 옛 CPU600m 한도를 넘으므로 로컬도 4주차 EKS 재현 quota로 검사한다. Pod 하나의 여러 컨테이너를 모두 합산한다.

Deployment는 replica1·`Recreate`를 채택하고 짧은 중단을 허용한다. 컴포넌트별 변경 단위를 나눠 순차 업데이트한다. 하나의 Helm 변경으로 여러 Deployment가 동시에 갱신될 수 있으므로 Recreate만으로 순차 처리가 보장되지 않는다. rollout·기존 Pod 종료·자원 사용량을 확인하며 강제삭제로 우회하지 않는다.

Helm 기본 배포는 시연 설정을 사용한다. 게임 서버의 동시 접속 상한은 50명, 접속당 실험 메모리는 16MiB, 게임 컨테이너 메모리 한도는 256Mi다. 10명이 접속하면 실험 버퍼 합계는 160MiB이며, 나머지 약 96MiB는 게임 서버가 쓸 수 있다. 10명 이상이 먼저 플레이한 뒤 접속자를 추가해 실제 종료 시점을 확인한다.

`demo-game`에는 컨테이너별 `restartPolicy: Never`를 지정하고 `demo-api` Service에는 `publishNotReadyAddresses: true`를 설정한다. EKS 적용 전 팀 네임스페이스에서 렌더링한 Deployment를 서버 dry-run해 컨테이너별 재시작 정책이 허용되는지 확인한다.

장애 중에는 `demo-game`의 `state.terminated.reason=OOMKilled`와 재시작 0회, `demo-web`의 준비 상태를 확인한다. 기존 탭의 재접속 안내와 새 탭의 게임 화면 로딩을 확인한 뒤 비공개 Kubot에서 진단한다.

운영자는 같은 이미지 태그로 다시 배포하면서 `HELM_ARGS="--set demo.game.resources.limits.memory=384Mi --set demo.game.playerMemoryMiB=0"`를 추가한다. 새 Pod의 게임 메모리 한도를 384Mi로 올리고 실험용 할당을 끈다. 접속자 40명에게 16MiB씩 할당하면 버퍼만 640MiB가 필요하므로 복구 후에는 실험 할당을 끈 상태로 청중을 받는다. 차트 기준 복구 후 팀 메모리 limits 합계는 1216Mi이며 실제 quota를 확인한다. 기존 탭의 재접속과 플레이를 확인하고, 30~40명 동시 플레이는 실제 리허설에서 CPU·메모리와 함께 확인한다. 다음 OOM 시연 전에는 두 인자 없이 다시 배포해 256Mi와 접속당 16MiB로 되돌린다.

개인 플레이 상태 복원은 별도 설정 없이 기본 동작한다. 브라우저 탭에 저장한 개인 상태를 재접속 시 전달하며 서명키·Secret·환경변수·DB·PVC·추가 Pod를 요구하지 않는다. Infra는 새 앱 이미지를 반영하면 된다. 기존 worker 1개·replica 1개와 OOM 실험 방식은 유지한다. 월드·실험 버퍼와 Kubernetes 복구는 별개이며 상세 동작·검증 절차는 `demo-app/README.md`를 따른다.

## 5. 권한·Secret·환경 정책

- EKS Namespace·ResourceQuota·LimitRange는 운영진 관리다. 차트에 Namespace/ClusterRole/ClusterRoleBinding/CRD/PV/StorageClass/IngressClass를 넣지 않는다. privileged/hostNetwork/hostPath 금지.
- MCP SA는 `kubernetes-mcp-reader`, 같은 Namespace의 Role/Binding은 `pods`, `pods/log`, `events`, `deployments`, `replicasets`의 get/list만 허용한다. Secret/ConfigMap 내용·쓰기·watch 권한 미부여.
- 다른 앱은 불필요한 토큰 자동 마운트를 끈다. 팀 배포 계정과 MCP SA 권한은 별개다.
- `rbac.create`·`serviceAccount.create`와 기존 SA 참조를 지원한다. EKS 팀 계정은 Role/RoleBinding을 생성·조회할 수 없으므로(8절) **EKS는 `rbac.create=false`, SA는 차트 생성**으로 하고 Role `copilot-readonly`·RoleBinding `copilot-readonly-binding`은 운영진이 사전 생성한다. 팀 kubeconfig를 MCP Pod에 넣어 우회하지 않는다. 팀 계정에 serviceaccounts impersonate 권한이 있어 `--as`로 MCP SA 권한을 검증할 수 있다.
- 기본 LLM Secret명은 `copilot-llm`, 키는 `OPENAI_API_KEY`. Agent에 필요한 키만 secretKeyRef로 주입하고 실제 비밀값은 Git·values·문서·이미지·캡처에 넣지 않는다.
- Ingress class는alb, 고정 annotation은 group.name=sbg-demo / scheme=internet-facing / target-type=ip 및 팀 경로 healthcheck-path만. host/tls/defaultBackend 금지. Service는 ClusterIP, externalIPs 금지.
- 팀 kubeconfig로 접속하며 AWS 계정·CLI를 기본 전제로 하지 않는다. 접속·버전·한도·권한·정책은 8절에서 실측했다. ALB·공개 경로와 Agent의 OpenAI outbound·AI E2E는 10절에서 확인했다.

## 6. 이미지·자동화

공통 차트와 `helm/values-local.yaml`·`helm/values-eks.yaml`을 유지한다. EKS는 GHCR Public·linux/amd64·불변 Git SHA 태그, 로컬은 build/load다. repository는 `ghcr.io/g4hyun/kubot-{frontend,agent-api,kubernetes-mcp,demo-app}`이다. 조직(`aws-sbg-copilot`) GHCR은 멤버의 public 패키지 권한이 없어 허용된 개인 계정 GHCR로 override했다(#35). 이미지 공개 전 비밀값·로컬 자료 미포함을 확인한다.

Makefile은 **구현할 계약**이다. build/load/lint/deploy/test/clean + push/ENV=eks deploy·test/rollback을 제공한다. local deploy만 quota를 적용하고 EKS는 건너뛴다. ENV는 values 선택이지 Context 전환이 아니다. make test의health smoke와 전체E2E는 별도다. CI의 자동 EKS 배포는 필수 범위가 아니다.

EKS 릴리스는app, 배포는Infra 한명만 수행한다. 실제 Context/Namespace/release를 확인하고 clean은 자기 릴리스만 제거한다. 공유 클러스터·ALB·Namespace를 삭제하지 않는다.

## 7. 검증·인수인계

| 담당 | 반영 책임 |
| --- | --- |
| Frontend | config 초기화·base path·오류·공개전송차단·게임링크 |
| Agent | 내부계약·포트·Loop·근거검증·동시1요청/429·Secret |
| MCP | 도구6개·같은NS최소권한·in-cluster·거부테스트 |
| Demo | demo-api·2서버 실행·경로/WS·정상/OOM 실험·증거 |
| Infra | 전체차트·자원·Recreate·Nginx/Ingress·이미지·Makefile·배포증거 |

3주차 제출: 차트 구조·Makefile·Minikube get all/quota/핵심데모 화면·EKS 유효values/리소스 검토.
4주차 제출: values-eks·Makefile·EKS get all/ingress ADDRESS/quota/helm history(업데이트≥1회)·ALB 주소창이 보이는 데모·실제 트러블슈팅. private AI 근거와 public 게임 증거를 분리한다.

권한·GHCR public pull·amd64 실행·정상자원·실제OOM·전체AI·업데이트/rollback은 실제 검증 후 완료 표시한다. Minikube/영상은 백업이며 EKS 성공으로 소개하지 않는다. 일정표는11/16~22 EKS주간·11/26 데모데이·11/30이후 운영진정리 예정이며 최신 공지를 확인한다.

## 8. EKS 사전 확인 결과 (#33, 2026-11-19 실측)

팀 kubeconfig(context `container-1`, 주체 `system:serviceaccount:container-1:team-deployer`)로 확인한 결과다. 토큰·서버 주소는 기록하지 않는다.

### 접속·한도

| 항목 | 명령 | 결과 | 판단 |
| --- | --- | --- | --- |
| Context | `kubectl config current-context` | `container-1` | ✅ |
| 조회 | `kubectl get pods` | `No resources found` (Forbidden 없음) | ✅ |
| 버전 | `kubectl version` | Server v1.36.5-eks / Client v1.37.2 | ✅ skew 1 이내 |
| ResourceQuota | `kubectl describe resourcequota team-quota` | requests 300m/1Gi, limits 1/1280Mi, pods 5, services 5, PVC 2, storage 5Gi | ✅ 4절과 일치 |
| Service 유형 | 위와 같음 | `services.loadbalancers=0`, `services.nodeports=0` | ClusterIP만 사용 |
| LimitRange | `kubectl get limitrange -o yaml` | default 200m/256Mi, defaultRequest 50m/128Mi, 컨테이너 max 300m/512Mi | ✅ 4절과 일치 |

차트 합계 requests 210m/416Mi, limits 750m/1024Mi, Pod 4, Service 4로 한도 이내다. 메모리 limit 여유는 256Mi이며 Pod 여유는 1개라 `Recreate`를 유지한다.

### 권한 (`kubectl auth can-i`)

| 대상 | 결과 | 의미 |
| --- | --- | --- |
| deployments·services·ingresses·serviceaccounts create | yes | 차트 본체·MCP SA 생성 가능 |
| secrets get/list/create/update/delete | yes | Helm 릴리스 저장·`copilot-llm` 생성 가능 |
| pods/portforward create | yes | 비공개 8081 port-forward 가능 |
| pods·pods/log·events·deployments·replicasets get/list | yes | MCP Role 권한을 팀 계정이 보유 |
| namespaces get | yes | NS 라벨 조회 가능 |
| serviceaccounts impersonate | yes | `--as`로 MCP SA 권한 검증 가능 |
| roles·rolebindings create | **no** | 차트로 RBAC 생성 불가 |

`can-i --list`는 webhook authorizer 때문에 불완전할 수 있다는 경고가 있어 RBAC는 개별 `can-i`와 dry-run으로 확정했다.

### 차트 server dry-run

`helm template app ... -f values.yaml -f values-eks.yaml | kubectl apply --dry-run=server -f -`

| 대상 | 결과 |
| --- | --- |
| Role / RoleBinding | Forbidden: `cannot get resource "roles" in API group "rbac.authorization.k8s.io"` (조회 단계부터 거부) |
| `rbac.create=false` 나머지 전체 (SA·Service 4·Deployment 4·Ingress) | 모두 `created (server dry run)`, PodSecurity 경고 없음 |
| `TARGET_NAMESPACE` (Agent·MCP) | 둘 다 `container-1` |
| Namespace 라벨 | `pod-security.kubernetes.io/enforce=baseline`, `warn=restricted`, `acc.club/team=true` |
| Ingress 정책 거부 형식 (group.name을 일부러 변경) | ValidatingAdmissionPolicy `acc-team-ingress` 거부: annotation은 group.name=sbg-demo, scheme=internet-facing, target-type=ip 여야 함 |

### RBAC 결정

- EKS: `rbac.create=false`(values-eks.yaml), `mcp.serviceAccount.create=true` 유지.
- 운영진 사전 생성 요청: Role `copilot-readonly`(pods·pods/log·events, deployments·replicasets get/list), RoleBinding `copilot-readonly-binding` → SA `kubernetes-mcp-reader`.
- 운영진 생성 요청 완료(2026-11-19), 적용 완료(2026-11-23). 팀 계정은 Role을 조회할 수 없으므로 아래 `--as` 검사로 확인했다. 결과는 10절 "MCP RBAC 적용·AI 진단".

```bash
kubectl auth can-i list pods --as=system:serviceaccount:container-1:kubernetes-mcp-reader        # yes
kubectl auth can-i get pods/log --as=system:serviceaccount:container-1:kubernetes-mcp-reader     # yes
kubectl auth can-i get secrets --as=system:serviceaccount:container-1:kubernetes-mcp-reader      # no
```

운영진이 생성할 수 없으면 EKS에서는 MCP 조회가 403이 되어 AI 진단이 불가하다. 이 경우 AI 진단 증거는 Minikube로 분리하고 알려진 제한으로 기록한다.


## 9. Minikube 통합 검증 결과 (#34, 2026-11-20 실측)

조건: Minikube(docker driver), NS `container-1`(PSA `enforce=baseline`), `helm/quota-local.yaml`(4주차 EKS 재현 quota) 적용, 이미지 TAG `29dcf3f`. 로컬 결과이며 EKS 성공으로 기록하지 않는다.

### 배포·경로

| 항목 | 결과 |
| --- | --- |
| `make build load deploy test` | 4 Pod Running, `/container-1/health` 200 |
| quota Used (정상 설정) | req 210m / 416Mi, lim 750m / 1Gi, Pod 4, Svc 4 → 한도 이내 |
| 공개 8080 `/container-1/api/config` | 403 |
| 비공개 8081 `/container-1/api/config` | 200 `{"target_namespace":"container-1"}` |
| 공개 게임 | 화면·`game-config.json` 200·WS 입장 정상 (로컬 Origin `http://127.0.0.1:18080` 추가 후) |
| 업데이트·rollback | `helm upgrade`·`helm rollback` 각각 성공, history 기록 |
| Recreate | 옛 demo-api Pod 종료 완료 후 새 Pod 생성. 공백 약 30초 |

### OOM 실험

| 구분 | 설정 | 관측 |
| --- | --- | --- |
| 정상 | `playerMemoryMiB=0`, demo-game limit 192Mi | 정상 동작 |
| 장애 | `playerMemoryMiB=32`, limit 192Mi, 접속자 단계 증가 | demo-game `OOMKilled`, exit 137, restartCount 1. Pod는 유지되고 컨테이너만 재시작 |
| 조치 | `playerMemoryMiB=32`, limit 384Mi | 5명 접속 196.6MiB(51%) 정상, 재접속·개인 상태 복원 확인. quota lim memory 1216Mi / 1280Mi |
| 원복 | `make deploy` (기본 values) | quota lim memory 1Gi로 복귀 |

당시 실행 방법: `make deploy HELM_ARGS="--set demo.game.playerMemoryMiB=32"` → 탭 여러 개로 입장 → `kubectl -n container-1 describe pod -l app.kubernetes.io/name=demo-api`의 `Last State`로 판정. 한도 상향은 `--set demo.game.resources.limits.memory=384Mi`를 추가한다.

### AI 진단 (비공개 8081, 실제 OpenAI·MCP)

| 질문 | 결과 |
| --- | --- |
| "demo-api가 왜 재시작됐어?" (OOM 직후) | `answered`. `list_pods`·`get_pod` 호출, demo-game OOMKilled·exit 137·restartCount 1·limit 192Mi를 근거로 진단. 한도 수정은 하지 않고 조치만 제안 |
| "container-1의 pod 목록이랑 상태 알려줘" | `insufficient_evidence`. `list_pods` 성공·evidence 26개였으나 직전 종료 원인 질문으로 해석 (trace `2dd688fc-47df-49ad-a197-807fd589501e`) |

### 알려진 제한

- demo-game이 SIGTERM에 바로 종료되지 않아 terminationGracePeriod(30초) 후 강제 종료(`Error`)된다. Recreate 중단 시간이 약 30초로 늘어난다.
- 상태 조회형 질문에서 Agent가 `insufficient_evidence`를 반환하는 경우가 있다.
- 로컬 port-forward 18080/18081을 다른 프로세스(로컬 `docker run` 컨테이너 등)가 점유하면 클러스터가 아닌 응답이 온다. `lsof -nP -iTCP:18080 -sTCP:LISTEN`으로 확인한다.
- 커밋하면 TAG(Git SHA)가 바뀐다. 이미지를 다시 적재하지 않았으면 `TAG=<적재한 SHA>`를 지정한다. 없는 태그는 `ErrImagePull`로 멈춘다.


## 10. EKS 배포 검증 결과 (#35, 2026-11-21 실측)

조건: 팀 kubeconfig(context `container-1`, cluster `sbg-eks`, 주체 `team-deployer`), 릴리스 `app`, 이미지 `ghcr.io/g4hyun/kubot-*:ba60ac1`(Public·linux/amd64). EKS 결과이며 토큰·kubeconfig·Secret 값은 기록하지 않는다.

### 이미지 (GHCR)

| 항목 | 결과 |
| --- | --- |
| 레지스트리 | 조직 GHCR은 멤버 public 패키지 권한이 없어 개인 계정 `ghcr.io/g4hyun`으로 override |
| 공개 전 정리 | agent `uv:latest` → `uv:0.13.9` 고정, MCP `.dockerignore` 추가, `__pycache__`·`.env`·키 패턴을 하위 경로(`**/`)까지 제외 (MCP 이미지에 로컬 `__pycache__`가 들어간 것을 확인 후 수정) |
| `make push` | 4개 이미지 `ba60ac1` push 성공 |
| 공개·아키텍처 | `docker logout` 상태에서 `docker manifest inspect` 4개 모두 성공, `architecture: amd64` |

### 배포·경로

| 항목 | 결과 |
| --- | --- |
| Secret | `copilot-llm` 수동 생성(배포 전이라 `make secret`의 rollout restart 생략) |
| `make lint ENV=eks` → `make deploy ENV=eks TAG=ba60ac1` | 4 Pod / 5컨테이너 Running, RESTARTS 0 |
| Ingress | ADDRESS = 공용 ALB `k8s-sbgdemo-efa2aa8cf7-2001705629.ap-northeast-2.elb.amazonaws.com` |
| `make test ENV=eks` | `http://<ALB>/container-1/health` → 200 |
| 공개 ALB `/container-1/api/chat`(POST)·`/container-1/api/config` | 둘 다 403 (공개 listener `/api/` 차단) |
| 공개 게임 | Origin 추가 후 ALB 주소에서 입장·플레이 성공, `ws` 101 |

### 트러블슈팅: 공개 게임 WebSocket 연결 실패

| 단계 | 내용 |
| --- | --- |
| 증상 | ALB `/container-1/game/`에서 PLAY 시 "연결 실패". 브라우저 `ws` 요청은 응답 헤더 없음(Provisional headers) |
| 원인 | demo-game 로그 `"WebSocket /ws" 403`, `connection rejected (403 Forbidden)`. 요청은 Nginx를 거쳐 게임 서버까지 도달했으나 `CELLVERSE_ALLOWED_ORIGINS`에 ALB Origin이 없어 거부 |
| 조치 | `values-eks.yaml`의 `demo.allowedOrigins`에 `http://<ALB DNS>`(경로 없음) 추가 → `make deploy ENV=eks TAG=ba60ac1` (helm revision 2) |
| 재검증 | Pod env에 ALB Origin 반영 확인, 같은 주소에서 `ws` 101·"서버 연결됨" |
| 참고 | upgrade 직후 Recreate 공백(약 30초) 동안 접속하면 계속 실패로 보인다. 새 Pod Ready 후 재시도한다 |

### OOM 실험

| 구분 | 설정 | 관측 |
| --- | --- | --- |
| 장애 | `HELM_ARGS="--set demo.game.playerMemoryMiB=32"`, demo-game limit 192Mi, 접속자 단계 증가 (revision 3) | demo-game `OOMKilled` 관측 (당시 발생 인원·exit code는 기록하지 못함. 2026-11-23 리허설로 대체) |
| 원복 | `make deploy ENV=eks TAG=ba60ac1` (revision 4) | `Player당 0 MiB`, 4명 접속 36MiB / 192MiB(19%) |

당시에는 RBAC 미적용으로 Copilot 진단 단계를 보류했다. RBAC 적용 후 #68 시연 설정으로 재현·진단·복구를 한 흐름으로 확인했다(아래 "OOM 시연 리허설").

### helm history

| revision | 내용 |
| --- | --- |
| 1 | 최초 설치 (`ba60ac1`) |
| 2 | 공용 ALB Origin 추가 |
| 3 | OOM 실험 on (`playerMemoryMiB=32`) |
| 4 | 실험 off 복구 |
| 5 | 새 태그 `7c572e5`로 업데이트 (`make push` → `make deploy ENV=eks`), 4개 Deployment 교체 |
| 6 | `make rollback ENV=eks` → `Rollback to 4`, 이미지 4개 `ba60ac1` 복귀 확인 |
| 7 | `b02af34`(#68) 배포 **failed**: demo-api 필드 충돌(아래 트러블슈팅). 다른 3개 Deployment만 교체됨 |
| 8 | `make deploy ENV=eks HELM_ARGS="--force-conflicts"` → 시연 설정(256Mi·16MiB·`restartPolicy: Never`) 반영 |
| 9 | 리허설 복구: `--set demo.game.resources.limits.memory=384Mi --set demo.game.playerMemoryMiB=0` |

업데이트·롤백 모두 Recreate로 demo-api에 약 30초 공백이 생겼고, 옛 demo-api Pod은 grace period 후 `Error`로 종료됐다(9절 알려진 제한과 동일).

### 트러블슈팅: Helm 배포 필드 충돌 (2026-11-23)

| 항목 | 내용 |
| --- | --- |
| 증상 | `make deploy ENV=eks`(revision 7)가 `conflict occurred while applying object container-1/demo-api ... conflicts with "kubectl-patch" / "kubectl-set"`로 실패. `make test`는 200이었지만 demo-api Pod만 이전 버전(AGE 18h)으로 남음 |
| 원인 | 11/22 실험 중 `kubectl patch`(demo-game memory limit 384Mi)와 `kubectl set env`(`CELLVERSE_PLAYER_MEMORY_MIB=32`)로 Deployment를 직접 수정. 서버 측 적용에서 두 필드의 소유자(field manager)가 Helm이 아니게 되어 Helm이 덮어쓰기를 거부 |
| 확인 | `kubectl -n container-1 get deploy demo-api --show-managed-fields -o yaml`에서 `manager: kubectl-patch`·`kubectl-set`과 수정 시각 확인 |
| 조치 | 팀 확인 후 `make deploy ENV=eks HELM_ARGS="--force-conflicts"`(revision 8)로 필드 소유권을 Helm으로 회수 |
| 재검증 | demo-api 새 Pod, demo-game `b02af34`·256Mi·`restartPolicy: Never` 확인 |
| 재발 방지 | 클러스터 값은 `kubectl`로 직접 바꾸지 않고 `make deploy ... HELM_ARGS="--set ..."`로만 변경한다. 배포 후에는 `make test`뿐 아니라 Pod AGE·이미지 태그까지 확인한다 |

### OOM 시연 리허설 (2026-11-23 실측, #68 설정)

설정: demo-game limit 256Mi, 접속당 실험 할당 16MiB, 동시 접속 상한 50명, demo-game 컨테이너 `restartPolicy: Never`. 배포 전 server dry-run 결과에 컨테이너 `restartPolicy: Never`가 남아 있음을 확인했다(EKS v1.36, ContainerRestartRules 기본 활성).

| 단계 | 결과 |
| --- | --- |
| 장애 | 공용 ALB `/container-1/game/`로 접속자를 늘려 **14번째 접속에서** demo-game `OOMKilled`. Pod `1/2`, RESTARTS 0으로 재시작 없이 종료 상태 유지, demo-web은 동작 |
| 진단 | 비공개 8081 Kubot: "demo-api-6b5698bf6c-7w4lg Pod의 demo-game 컨테이너가 왜 종료됐어?" → `answered`, 31.7s, `get_pod` 1회·evidence 24개. `state.terminated.reason=OOMKilled`, restartCount 0, limits.memory 256Mi를 근거로 진단하고 근본 원인 확정은 추가 조회가 필요하다고 한계를 명시 |
| 복구 | `make deploy ENV=eks HELM_ARGS="--set demo.game.resources.limits.memory=384Mi --set demo.game.playerMemoryMiB=0"`(revision 9) → 새 Pod `2/2 Running`, 설정 `384Mi`·`0` 확인. 기존 게임 탭이 자동 재접속해 플레이 재개 |

추가 관찰:

- "…Pod의 이벤트 보여줘"는 정상 시작 이벤트만 반환했다. OOMKilled는 Pod 상태에만 기록되고, 재시작이 없으므로 BackOff 이벤트도 생기지 않는다. 시연 증거는 `get_pod` 결과로 충분하다.
- 로그·이벤트를 한 번에 분석하라는 질문은 tool call 5회 후 `REQUEST_TIMEOUT`(Agent 전체 60초)이었다. 그중 `get_pod_logs` 1회는 재시작이 없는데 이전 실행 로그를 요청해 실패한 것으로 보인다. 시연 질문은 짧게 나눈다.
- 데모 전에는 인자 없이 `make deploy ENV=eks`로 시연 설정(256Mi·16MiB)으로 되돌린다.

### MCP RBAC 적용·AI 진단 (2026-11-23 실측)

운영진이 Role `copilot-readonly`·RoleBinding `copilot-readonly-binding`(→ SA `kubernetes-mcp-reader`)을 `container-1`에 적용했다. 차트는 `rbac.create=false`로 SA만 만들며, 이름·권한이 차트의 `role.yaml`과 같아 차트 수정은 없다. RBAC는 요청마다 검사하므로 MCP Pod 재시작 없이 반영됐다.

팀 kubeconfig에서 `SA=system:serviceaccount:container-1:kubernetes-mcp-reader`로 확인했다.

| 검사 | 결과 | 의미 |
| --- | --- | --- |
| `list pods`, `get pods/log` (운영진 확인) | yes | Pod 목록·로그 조회 |
| `list events`, `get deployments.apps`, `list replicasets.apps` | yes | MCP 도구 6개가 쓰는 API 모두 허용 |
| `get secrets` | no | Secret 미허용 |
| `delete pods` | no | 쓰기 미허용 |
| `list pods -n default` | no | 다른 Namespace 미허용 |

AI 진단(비공개 8081, `kubectl -n container-1 port-forward svc/frontend 18081:8081` → `http://127.0.0.1:18081/container-1/`):

| 질문 | 결과 |
| --- | --- |
| "container-1에서 demo-api Pod 상태 알려줘" | `answered`, HTTP 200, 37.6s, tool call 2개·evidence 26개. `get_pod`은 이름을 `demo-api`로 호출해 실패(해당 이름의 Pod 없음), 이어서 `list_pods` 성공으로 `demo-api-588c7485f5-62zvq` Running, demo-game·demo-web Ready·restartCount 0을 근거로 답변 |

같은 시간대 MCP 로그는 `POST /mcp` 200만 있고 Forbidden은 없었다. Frontend → Agent → MCP → Kubernetes API 경로와 Agent의 OpenAI outbound가 EKS에서 동작함을 확인했다.

### 알려진 제한 (EKS)

- ~~MCP RBAC 미적용으로 EKS AI 진단 불가~~ → 2026-11-23 해결(위 "MCP RBAC 적용·AI 진단").
- Pod 이름을 정확히 주지 않으면 Agent가 `get_pod`을 Deployment 이름으로 먼저 호출해 한 번 실패한 뒤 `list_pods`로 찾는다. 답변은 정상이며, 시연 질문에는 정확한 Pod 이름을 넣으면 깔끔하다.
- EKS에 metrics-server(Metrics API)가 없어 `kubectl top`으로 메모리·CPU를 볼 수 없다. 복구 후 30~40명 동시 플레이 시 CPU(limit 150m) 여유는 아직 확인하지 않았다.
- Agent 전체 제한 시간이 60초이고 Helm 값으로 조정할 수 없다. 여러 Tool과 긴 로그가 필요한 질문은 시간 초과될 수 있다.
- restartCount가 0인데도 Agent가 `previous=true` 로그를 요청해 한 번 실패하는 경우가 있다.
