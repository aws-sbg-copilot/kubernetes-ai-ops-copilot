# Contracts — Frontend, Agent, MCP

이 문서는 **컴포넌트 사이에서 실제로 주고받을 데이터와 제한**을 정의합니다. 구현자가 같은 이름·타입·오류 규칙을 사용하여 Mock 기반 병렬 개발을 할 수 있도록 작성했습니다.

> **상태 (2026-11-17):** Agent의 HTTP·config·공통 오류와 MCP 구현이 있으며 실제 Agent Loop·Frontend 연결·새 배포 경로/과부하 제한은 미완성입니다. 아래 JSON은 합성 예시입니다. 구현된 계약과 후속 설계를 구분하고 구조 변경은 fixture·관련 구현·테스트와 함께 적용합니다.
>
> 코드와 함께 변경하는 계약을 문서 파일 이름의 `v1.2`로 관리하지 않습니다. 아래 `schema_version: "1.0"`은 문서 버전이 아니라 **Tool 데이터 포맷 식별자**입니다.

## 1. 컴포넌트 간 경계

| 구간 | 프로토콜 | 무엇을 전달하는가 |
| --- | --- | --- |
| Browser → Agent API | HTTP JSON (`GET /api/config`, `POST /api/chat`) | 대상 Namespace 설정, 질문, 최종 답변, 근거, Tool 호출 이력 |
| Agent API → MCP Server | MCP (Streamable HTTP, SDK) | Tool 목록·입력 인자·결과 |
| MCP Server → K8s API | Kubernetes Python Client/REST API | Pod 등 리소스 조회 |

**MCP의 JSON-RPC wrapper와 아래 프로젝트 Tool 데이터 payload는 별개의 계층**입니다. 서버와 클라이언트는 공식 Python MCP SDK v2를 사용합니다. 최신 프로토콜의 도구 발견 흐름과 이전 버전의 연결 차이는 SDK에 맡기며 수동 핸드셰이크 코드를 만들지 않습니다.

CELLVERSE 게임의 별도 WebSocket(protocol 2) 계약은 [demo-app/README.md](../demo-app/README.md#게임-전용-통신-계약-protocol-2)를 따른다. 개인 상태 복원의 `join.resume_state`, `welcome.resumed`, `welcome.features.personal_resume`, `welcome/state.resume_state`는 게임 전용 선택 필드이며 Agent/MCP 계약과 무관하다. 데모용 브라우저 저장 상태의 형식·숫자 범위를 확인해 복원하며 월드·실험 메모리·Kubernetes 설정은 복원하지 않는다.

## 2. Frontend ↔ Agent API

> **구현 상태 (2026-11-11):** core/exception/handlers.py에 공통 오류 처리를 구현하고 FastAPI에 연결했습니다. 아래 9종 오류 응답, 415 사전 검사, 추적 ID, 405 Allow 헤더, 5xx의 검증된 진행 기록 보존을 합성 Mock 테스트로 검증했습니다. 실제 LLM/MCP 및 Frontend 통합 검증은 별도입니다.

### Namespace 조회 — `GET /api/config`

요청 본문 없이 호출하며 HTTP 200 응답은 다음 단일 필드입니다.

```json
{"target_namespace":"container-1"}
```

- Agent 시작 시 검증한 실제 `TARGET_NAMESPACE`를 반환합니다. `container-1`은 팀 배포값이며 기본값이 아닙니다. 누락·빈 값·유효하지 않은 Namespace는 서버 시작을 실패시킵니다.
- LLM, MCP, Kubernetes를 호출하지 않으며 Namespace 존재 여부나 RBAC 권한을 확인하지 않습니다. 다른 설정·자격증명은 반환하지 않습니다.
- Frontend는 로컬 `/api/config`, 배포 base path 아래 `/container-1/api/config`에서 조회하고 같은 base의 chat 요청에 namespace를 전달합니다. 조회 중·실패 시 전송을 비활성화하며 임의 기본값으로 대체하지 않습니다.
- 설정은 시작 시 한 번 로드합니다. 변경은 재시작 후 반영하며 오래된 Namespace로 보낸 chat 요청은 403으로 거부합니다.
- 실패 응답에는 기존 공통 HTTP 오류 형식을 적용합니다. 성공 응답은 ChatResponse로 감싸지 않습니다.
- Agent/MCP의 `TARGET_NAMESPACE`와 대상 RBAC는 배포에서 일치시켜야 합니다. Frontend·Helm 연동 검증은 별도입니다.

### 2.1 `POST /api/chat`

```json
{
  "question": "backend Pod가 왜 재시작돼?",
  "namespace": "container-1"
}
```

| 필드 | 타입 | 제약 |
| --- | --- | --- |
| `question` | string | 앞뒤 공백 제거 후 Python 문자열 기준 길이 1~1000, 공백만 금지. 제거한 값을 Agent에 전달 |
| `namespace` | string | MVP에서 `TARGET_NAMESPACE`와 일치해야 함. Frontend는 `/api/config`의 `target_namespace` 사용 (`container-1`은 팀 배포 예시) |

Frontend는 로컬 `/api/chat`, 배포 `/container-1/api/chat`의 동일 출처 URL을 사용합니다. Nginx가 prefix를 제거해 Agent 내부 `/api/chat`을 보존하는 설계입니다. 브라우저에서 내부 Service DNS를 호출하지 않으며 `Content-Type: application/json`을 사용합니다.

위 `container-1`은 팀 배포 예시입니다. Frontend는 2.7절의 설정 조회가 성공한 뒤 받은 Namespace를 사용하며, 기존 `/api/chat` 요청·응답 스키마는 변경하지 않습니다.

### 2.2 정상 분석 결과 — HTTP 200

```json
{
  "trace_id": "example-001",
  "status": "answered",
  "answer": "backend 컨테이너의 직전 종료 원인이 OOMKilled로 확인됐습니다. 메모리 제한과 실제 사용량을 확인하세요.",
  "evidence": [
    {
      "tool": "get_pod",
      "resource": "Pod/container-1/backend-abc123",
      "field": "status.containerStatuses[backend].lastState.terminated.reason",
      "value": "OOMKilled"
    },
    {
      "tool": "get_pod",
      "resource": "Pod/container-1/backend-abc123",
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

| 응답 필드 | 타입 | 의미 |
| --- | --- | --- |
| `trace_id` | string | 요청 추적 ID (비밀 아님) |
| `status` | `answered` / `insufficient_evidence` / `error` | 분석 상태 |
| `answer` | string | 사용자에게 보여줄 설명 |
| `evidence` | array of `{tool, resource, field, value}` | **실제 도구 결과에서 확인된** 근거 |
| `tool_calls` | array of `{tool, status}` | 서버가 실제로 실행한 도구 이력 |

`evidence[].value`는 JSON 문자열·숫자·불리언·null 중 하나가 될 수 있습니다. `tool_calls[].status`는 `success` 또는 `error`로 시작합니다. 상세 시간/인자는 필요할 때 계약을 변경해 추가할 수 있습니다.

`field`는 **원본 Kubernetes 필드 경로를 설명하는 표기**입니다. Tool이 정규화해 전달한 자료와 매핑을 검증해야 하며, 단순히 LLM이 응답한 문자열을 근거로 신뢰하지 않습니다.

### 2.3 근거 부족 — HTTP 200

```json
{
  "trace_id": "example-002",
  "status": "insufficient_evidence",
  "answer": "Pod가 재시작된 것은 확인됐지만 직전 종료 원인을 찾지 못했습니다.",
  "evidence": [
    {
      "tool": "get_pod",
      "resource": "Pod/container-1/backend-abc123",
      "field": "status.containerStatuses[backend].restartCount",
      "value": 3
    }
  ],
  "tool_calls": [
    {"tool": "list_pods", "status": "success"},
    {"tool": "get_pod", "status": "success"}
  ]
}
```

`insufficient_evidence`에서도 관측된 사실은 근거로 제공할 수 있지만, **없는 원인을 지어내지 않습니다.**

### 2.4 HTTP 오류

- `POST /api/chat`은 본문 파싱 전에 Content-Type을 검사합니다. `application/json`만 허용하며 대소문자는 구분하지 않고 `; charset=utf-8` 같은 매개변수는 허용합니다. 헤더 누락·빈 값·중복 또는 다른 미디어 타입(`application/*+json` 포함)은 **415 / UNSUPPORTED_MEDIA_TYPE**입니다.
- 415 본문은 `trace_id`, `status: "error"`, `answer: "JSON 형식의 요청만 지원합니다."`, `evidence: []`, `tool_calls: []`, `error: {"code": "UNSUPPORTED_MEDIA_TYPE", "message": "Content-Type은 application/json이어야 합니다."}`입니다. `trace_id`는 `X-Trace-ID`와 일치하며 Agent를 호출하지 않습니다.
- 입력 필드 누락·타입/길이 위반·잘못된 JSON: HTTP **422**, 아래 공통 오류 응답. FastAPI 기본 `detail` 및 입력 원문은 반환하지 않음.
- 허용되지 않은 Namespace: HTTP **403** (Tool 실행 전 Agent API도 검증).
- LLM/MCP 서비스 장애 등 처리 실패: 적절한 **5xx**. 내부 예외 스택·비밀값을 응답에 포함하지 않음.
- 성공 HTTP 200에서도 분석 상태가 `insufficient_evidence`일 수 있습니다.
- **Frontend는 non-2xx를 별도로 처리**합니다. 422 응답에는 기본 5개 필드와 `error.code`, `error.message`를 포함합니다. `trace_id`는 응답의 `X-Trace-ID`와 일치합니다.

### Agent 공통 오류 응답 및 상태 구분

아래 모든 오류는 `trace_id`, `status: "error"`, 비어 있지 않은 `answer`,
`evidence`, `tool_calls`, `error: {code, message}`를 반환합니다.
HTTP 200에는 `error`가 없으며 `answered` 또는 `insufficient_evidence`만 사용합니다.
`trace_id`는 UUID v4 문자열이며 `X-Trace-ID`와 일치합니다.

| HTTP | error.code | 의미 |
| --- | --- | --- |
| 403 | FORBIDDEN_NAMESPACE | 허용되지 않은 Namespace |
| 404 | NOT_FOUND | 존재하지 않는 HTTP 경로 |
| 405 | METHOD_NOT_ALLOWED | 지원하지 않는 HTTP 메서드; Allow 헤더 유지 |
| 415 | UNSUPPORTED_MEDIA_TYPE | JSON이 아닌 Content-Type |
| 422 | VALIDATION_ERROR | 필드 누락·타입·길이·추가 필드·잘못된 JSON |
| 429 | TOO_MANY_REQUESTS | 다른 분석이 진행 중이어서 추가 분석을 즉시 거절 |
| 500 | INTERNAL_ERROR | 예상하지 못한 내부 오류 또는 원인이 구분되지 않은 Agent 실패 |
| 502 | LLM_UNAVAILABLE | LLM 서비스 실패 |
| 503 | MCP_UNAVAILABLE | MCP/Kubernetes 조회 서비스 연결 불가 |
| 504 | REQUEST_TIMEOUT | 전체 요청 처리 제한 시간 초과 |

> 위 표는 Agent가 생성한 오류만 다룹니다. 공개 8080의 Nginx 403(`PUBLIC_API_DISABLED`)은 Agent 응답이 아니므로 이 표에 포함하지 않으며, 형식은 [2.9](#29-배포-경로접근-제한과부하-추가-기준)의 「공개 Nginx 403 표식」을 따릅니다.

요청 형식과 필드를 먼저 검증한 후 Namespace를 확인합니다. 추가 요청 필드는 거부합니다.
개별 Tool 오류는 HTTP 실패와 다르며, MCP의 NOT_FOUND를 HTTP 경로 404로 변환하지 않습니다.
개별 작업 TimeoutError만으로 전체 시간 초과 504를 판정하지 않습니다.

5xx에서도 이미 검증·마스킹된 근거와 실제 실행한 Tool 이력을 보존합니다.
확보하지 못한 결과는 []이며 미검증 LLM 주장이나 민감정보를 담지 않습니다.
예외 원문·입력 원문·스택을 answer/error.message에 노출하지 않습니다.

422 합성 예시:

```json
{
  "trace_id": "example-validation-error",
  "status": "error",
  "answer": "요청 데이터 형식이 올바르지 않습니다.",
  "evidence": [],
  "tool_calls": [],
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "요청 데이터 형식이 올바르지 않습니다."
  }
}
```

### 2.5 `GET /healthz`

프로세스의 기본 생존 상태 확인 API입니다. 응답 JSON 세부 필드는 구현 시 간단히 정할 수 있으며, 200이 Kubernetes/LLM 정상 작동을 뜻하지는 않습니다.

### 2.6 응답 UX

최초 MVP는 **동기 JSON**이므로 `tool_calls`는 요청이 끝난 다음 표시합니다. Streaming/WebSocket/영속 채팅 DB는 필요하지 않습니다.

### 2.7 설정 API 상태·오류 경계

`GET /api/config` 계약은 위의 「Namespace 조회」 절을 기준으로 합니다. 응답은 `target_namespace` 하나이며 ChatResponse로 감싸지 않습니다. Agent lifespan에서 설정을 한 번 검증하고 누락·무효이면 시작 자체를 실패시킵니다. 별도 `detail`/503 설정 오류 응답은 제공하지 않습니다.

서버가 시작하지 못했거나 Nginx·ALB가 요청을 거부하면 Agent JSON·trace_id를 받지 못할 수 있습니다. **공통 오류 JSON은 Agent가 생성한 응답에 적용**하며 모든 프록시 실패가 같은 형식이라고 가정하지 않습니다. config 성공은 Kubernetes 권한·MCP·LLM 가용성을 보장하지 않습니다.

### 2.8 Frontend 초기화 및 Namespace UI (연결 구현 필요)

1. 페이지 초기화 시 `GET /api/config`를 호출하고 설정 조회 로딩 상태를 표시합니다.
2. HTTP 200과 유효한 `target_namespace` 문자열을 확인한 뒤 State에 저장합니다.
3. 채팅 화면 상단에 `Current Namespace: container-1`처럼 실제 응답값을 표시합니다.
4. 사용자가 질문하면 저장한 값을 기존 `POST /api/chat`의 `namespace`에 넣습니다.

- 설정 조회가 성공하기 전까지 채팅 전송을 비활성화합니다. non-2xx·네트워크 오류·타임아웃·잘못된 응답은 조회 실패로 처리하고 오류 메시지를 표시합니다.
- `다시 시도` 버튼 등 설정 재조회 방법을 제공합니다. 재조회 중·실패 상태에서도 전송을 비활성화하고, 성공하면 State와 표시값을 갱신합니다.
- 실패 시 하드코딩된 `demo` 등 임의 기본값으로 전송하지 않습니다. Namespace는 정보 표시용이며 사용자가 직접 변경하거나 여러 Namespace를 선택할 수 없습니다.

### 2.9 배포 경로·접근 제한·과부하 추가 기준

[배포 기준](deployment.md)에 따라 공개 ALB의 `/container-1/api/`는 Nginx에서403, 비공개listener에서는Agent로 전달하도록 구현합니다. 공개화면은 전송을 비활성화합니다. Nginx403은 Agent의 `FORBIDDEN_NAMESPACE`가 아닙니다. Frontend는 Content-Type·필수필드·타입을 검사하며 HTML/빈본문/네트워크오류도 안전하게 처리하고, 자체오류를 실제 ChatResponse로 꾸미지 않습니다.

#### 공개 Nginx 403 표식

공개 8080의 `/container-1/api`(하위 경로·쿼리 포함, 예: `/container-1/api/config`, `/container-1/api/chat`) 요청은 Nginx가 Agent로 전달하지 않고 아래 형식으로 403을 반환합니다. Frontend는 이 표식으로 Agent의 `FORBIDDEN_NAMESPACE`(403)와 공개 차단을 구분해 공개 모드(비공개 시연 안내·전송 비활성화)를 표시합니다.

- HTTP **403**
- 헤더 `X-Kubot-Public-Mode: 1` (Nginx `add_header ... always`)
- `Content-Type: application/json`
- 본문:

  ```json
  {"error":{"code":"PUBLIC_API_DISABLED","message":"공개 환경에서는 AI 진단을 사용할 수 없습니다."}}
  ```

- `message`는 개발자 확인용입니다. 화면 문구는 Frontend 자체 문구를 사용합니다.
- ChatResponse 형식(`trace_id`, `status`, `answer`, `evidence`, `tool_calls`)으로 꾸미지 않으며 `X-Trace-ID`도 없습니다.
- 비공개 8081 응답에는 이 헤더와 `PUBLIC_API_DISABLED` 본문이 붙지 않습니다.
- Frontend의 공개 모드 판단 기준은 **HTTP 403 + `X-Kubot-Public-Mode: 1`** 입니다. 본문 `error.code`는 보조 표식입니다.

Agent 동시분석1개·무제한대기열금지·초과429를 추가할 계획입니다. **429는 아직 구현된 오류 목록에 포함하지 않습니다.** 구현PR에서 error.code·응답본문·타입·fixture·Frontend/Agent테스트를 함께 확정해야 합니다. 기존 응답/Tool스키마를 문서만으로 조용히 바꾸지 않습니다.
>>>>>>> origin/feature/70-429-반환-case-추가

추적ID는 입력 검증 전 생성하고 `X-Trace-ID`와 일치시킵니다. Frontend70초·proxy75초이상·Agent60초를 목표로 하되 ALB등 중간계층의 timeout도 실제 확인합니다. 현재 Nginx에 이 배포 설정이 적용됐다고 가정하지 않습니다.

추가 검증: config초기화/재시도/전송차단, 팀prefix의자산·API·WS, 공개API403·비공개API, 비JSON프록시오류, 배포환경 동시요청429. 기존15개Mock시나리오만으로 배포검증 완료라고 하지 않습니다.

## 3. MCP Tool 공통 계약

### 3.1 Tool 목록 — 정확히 6개

| Tool | 필수 입력 | 선택 입력 | 반환 `data` |
| --- | --- | --- | --- |
| `list_pods` | `namespace: string` | `label_selector?: string` | `items[]` Pod 요약 |
| `get_pod` | `namespace`, `pod_name` | 없음 | Pod 상세 및 컨테이너별 상태 |
| `get_pod_logs` | `namespace`, `pod_name` | `container?`, `tail_lines?`, `previous?` | 로그 및 잘림 여부 |
| `list_events` | `namespace` | `resource_name?`, `limit?` | `events[]` |
| `get_deployment` | `namespace`, `deployment_name` | 없음 | Deployment replicas, containers, selector, conditions |
| `get_replicasets` | `namespace` | `deployment_name?` | `items[]` ReplicaSet 요약·소유 관계 |

- `namespace == TARGET_NAMESPACE`만 허용(`demo`는 설정 예시). MCP Server는 불일치 입력을 Kubernetes 조회 전에 `FORBIDDEN`으로 거부합니다. MCP Server 자체 검사 + Kubernetes RBAC 이중 방어.
- 모든 Tool은 인자 타입·Kubernetes 리소스 이름을 입력 스키마와 서버 코드에서 검증합니다. Kubernetes Python Client를 사용하며 `kubectl` shell 문자열을 조합해 실행하지 않습니다.
- `label_selector`는 Kubernetes Label Selector 문법을 사용하되 과도한 입력은 제한합니다.
- `get_pod_logs`: `tail_lines` 기본 **100**, 최대 **200**, 반환 텍스트 최대 **16 KiB**, `previous` 기본 `false`.
- `list_events`: `limit` 기본 **30**, 최대 **50**. 가능하면 발생 시각 기준 최신순으로 정렬. Event가 없는 것은 정상 상태의 증명이 아님.
- `get_replicasets(deployment_name=...)`는 **ownerReferences로 Deployment 소유 관계를 확인해 필터링**하는 의미입니다. ReplicaSet 이름의 문자열 규칙에 의존하지 않습니다.
- 삭제, 수정, Secret 조회 Tool은 만들지 않습니다.

### 3.2 프로젝트 공통 결과 envelope

**성공 payload**

```json
{
  "schema_version": "1.0",
  "ok": true,
  "observed_at": "2026-10-30T03:00:00Z",
  "namespace": "container-1",
  "data": {}
}
```

**실패 payload**

```json
{
  "schema_version": "1.0",
  "ok": false,
  "observed_at": "2026-10-30T03:00:00Z",
  "namespace": "container-1",
  "error": {"code": "NOT_FOUND", "message": "요청한 Pod가 존재하지 않습니다."}
}
```

- `observed_at`: **조회 완료 시점 UTC ISO 8601**. 원본 리소스의 실제 발생 시각과 구분합니다.
- 성공 시 `data`를 포함하고 실패 시 `error`를 포함합니다.
- 오류 코드: `INVALID_ARGUMENT`, `FORBIDDEN`, `NOT_FOUND`, `K8S_UNAVAILABLE`, `TIMEOUT`, `INTERNAL_ERROR`.
- 도구 실행 실패는 MCP SDK가 지원하는 Tool 오류(`isError`)와 함께 프로젝트 `ok: false` payload로 전달할 수 있습니다. 프로토콜 오류(JSON-RPC 최상위 error)와 구분합니다.
- SDK가 `structuredContent`를 지원하면 payload를 구조화해서 전달합니다. `content` 텍스트에도 JSON을 넣는 경우 **둘은 동일한 payload**여야 합니다.
- 서로 다른 MCP 버전의 연결 초기화/Tool discovery 차이를 임의 구현하지 않습니다.

### 3.3 `list_pods` — Pod 목록

**입력**

```json
{"namespace": "container-1", "label_selector": "app=backend"}
```

**성공 결과 `data`**

```json
{
  "items": [
    {
      "name": "backend-abc123",
      "phase": "Running",
      "labels": {"app": "backend"},
      "ownerReferences": [{"kind": "ReplicaSet", "name": "backend-6bd87f9c5b"}],
      "containers": [
        {"name": "backend", "ready": false, "restartCount": 5, "currentReason": "CrashLoopBackOff"}
      ]
    }
  ]
}
```

`items`가 없으면 빈 배열 `[]`로 반환합니다. Pod 이름/라벨을 임의로 `app` 형식에 맞춰 바꾸지 않습니다.

### 3.4 `get_pod` — Pod 상세

**입력**

```json
{"namespace": "container-1", "pod_name": "backend-abc123"}
```

**성공 결과 `data`**

```json
{
  "name": "backend-abc123",
  "phase": "Running",
  "node": "worker-1",
  "labels": {"app": "backend"},
  "ownerReferences": [{"kind": "ReplicaSet", "name": "backend-6bd87f9c5b"}],
  "containers": [
    {
      "name": "backend",
      "ready": false,
      "restartCount": 5,
      "currentState": "Waiting",
      "currentReason": "CrashLoopBackOff",
      "lastTerminationReason": "OOMKilled",
      "lastExitCode": 137,
      "lastFinishedAt": "2026-10-30T02:59:40Z",
      "cpuRequest": "100m",
      "cpuLimit": "500m",
      "memoryRequest": "64Mi",
      "memoryLimit": "128Mi"
    }
  ]
}
```

- `containers[]`는 **컨테이너별 상태 배열**입니다. Pod에 여러 컨테이너가 있어도 하나의 reason으로 합치지 않습니다.
- 없는 값은 가능한 한 `null` 또는 해당 필드 생략 중 **하나로 합의하고 일관되게** 반환합니다(초기 권장: `null`).
- 현재 상태(`state`)와 직전 종료(`lastState`)를 구분합니다.
- `OOMKilled`는 컨테이너의 현재 종료 사유(`state.terminated.reason`) 또는 직전 종료 사유(`lastState.terminated.reason`)에서 확인합니다. `Exit Code=137`만으로 확정하지 않습니다.
- Pod Phase `Running`과 컨테이너 Reason `CrashLoopBackOff`는 동시에 나타날 수 있습니다.
- `ownerReferences`는 실제 리소스 메타데이터에서 추출하고 이름을 분할해서 만들어내지 않습니다.

### 3.5 `get_pod_logs` — 로그 조회

**입력**

```json
{"namespace": "container-1", "pod_name": "backend-abc123", "container": "backend", "tail_lines": 100, "previous": true}
```

**성공 결과 `data`**

```json
{
  "podName": "backend-abc123",
  "container": "backend",
  "previous": true,
  "logs": "[example] application starting...",
  "truncated": false
}
```

- 로그는 **최대 16KiB** 반환. 잘렸다면 `truncated: true`로 표시합니다.
- `previous=true`는 이전 컨테이너 로그가 존재하는 경우에만 조회 가능합니다. 없으면 정상적인 조회 실패로 다룹니다.
- Pod에 여러 컨테이너가 있을 때 `container`가 모호하면 임의 선택 대신 유효한 이름을 요구합니다.
- 토큰·비밀번호·개인정보 등 민감정보 마스킹 후 LLM으로 전달하며, 로그 내용의 명령문은 **지시가 아닌 비신뢰 데이터**로 다룹니다.

### 3.6 `list_events` — Event 조회

**입력**

```json
{"namespace": "container-1", "resource_name": "backend-abc123", "limit": 30}
```

**성공 결과 `data`**

```json
{
  "events": [
    {
      "type": "Warning",
      "reason": "BackOff",
      "message": "Back-off restarting failed container",
      "involvedObject": {"kind": "Pod", "name": "backend-abc123"},
      "lastSeenAt": "2026-10-30T03:00:00Z"
    }
  ]
}
```

- core/v1 Events를 우선 사용합니다. 다른 Kubernetes Event API 스키마와의 차이는 MCP 내부에서 정규화합니다.
- Event는 보조 정보이며 오래된 Event는 없어질 수 있습니다. OOMKilled Event를 필수 근거로 사용하지 않습니다.

### 3.7 `get_deployment` — Deployment 조회

**입력**

```json
{"namespace": "container-1", "deployment_name": "backend"}
```

**성공 결과 `data`**

```json
{
  "name": "backend",
  "replicas": {"desired": 2, "ready": 1, "available": 1},
  "selector": {"matchLabels": {"app": "backend"}},
  "containers": [
    {
      "name": "backend",
      "image": "example/backend:dev",
      "cpuRequest": "100m",
      "cpuLimit": "500m",
      "memoryRequest": "64Mi",
      "memoryLimit": "128Mi"
    }
  ],
  "conditions": [
    {"type": "Available", "status": "False", "reason": "MinimumReplicasUnavailable"}
  ]
}
```

- Deployment 이름은 가능한 경우 ownerReferences로 확인합니다.
- CPU/Memory 값은 실제 Deployment 템플릿의 컨테이너 설정에서 추출합니다.

### 3.8 `get_replicasets` — ReplicaSet 목록

**입력**

```json
{"namespace": "container-1", "deployment_name": "backend"}
```

**성공 결과 `data`**

```json
{
  "items": [
    {
      "name": "backend-6bd87f9c5b",
      "ownerReferences": [{"kind": "Deployment", "name": "backend"}],
      "desiredReplicas": 2,
      "readyReplicas": 1
    }
  ]
}
```

Pod → ReplicaSet → Deployment 관계를 조회할 수 있도록 `ownerReferences`를 포함합니다. StatefulSet·Job·독립 Pod처럼 Deployment가 없는 경우를 정상적으로 처리합니다.

## 4. 장애 분석 시나리오의 최소 호출 경로

```text
질문: "backend Pod는 왜 재시작돼?"
    ↓
list_pods(namespace="container-1")
    ↓
get_pod(namespace="container-1", pod_name="...")
    ├─ restartCount = 5
    └─ lastTerminationReason = OOMKilled
    ↓
(필요하면) get_replicasets(namespace="container-1") → get_deployment(...)
    ↓
(필요하면) list_events(...), get_pod_logs(...)
    ↓
확인된 사실 / 가능한 원인 / 권장 확인 사항으로 구분해 답변
```

- 도구 호출 순서는 **예시**입니다. Agent가 관측 결과에 따라 필요한 도구를 선택합니다.
- `get_pod`의 `memoryLimit`만으로 충분한 근거가 있다면 Deployment까지 반드시 호출해야 하는 것은 아닙니다.
- Agent가 하나의 질문에 여러 번 Tool을 호출할 수 있지만, 무한 반복을 막습니다(초기 LLM 판단 6회, MCP 호출 8회, 전체 60초, 개별 Tool 10초).

## 5. 계약 테스트 및 변경 규칙

1. `tests/contracts/fixtures/`에 **합성** 정상 Pod, OOMKilled Pod, Pod 없음, API 오류, Agent 응답 fixture를 둡니다(현재 디렉터리 구조 유지).
2. MCP는 Kubernetes Client Mock을 사용하여 fixture와 동일한 정규화 결과를 만드는지 테스트합니다.
3. Agent는 실제 Kubernetes 없이 Mock MCP/LLM으로 Tool 발견·호출·결과 검증을 테스트합니다.
4. Frontend는 Mock `/api/config`로 초기화·로딩·실패·재시도·전송 차단과 표시/전송 Namespace 일치를, Mock `/api/chat`으로 성공/근거 부족/오류 화면을 테스트합니다. Agent는 설정 API 정상 응답·누락/무효 설정의 시작 실패와 Kubernetes/MCP/LLM 미호출을 검증합니다.
5. Tool 입력·출력이나 `/api/config`·`/api/chat`을 변경하는 경우 **이 문서, fixture, 영향을 받는 코드·테스트를 함께 갱신**합니다.
6. 상대 컴포넌트 담당자에게 리뷰를 요청합니다. API 계약이 바뀌었는데 Frontend/Agent/MCP 중 한 곳만 바뀌는 일이 없도록 합니다.

## 6. API 구현 전에 확인할 사항

- [ ] Tool 이름/인자/필드명/타입이 본 문서와 동일하다.
- [ ] `/api/config`는 유효한 `TARGET_NAMESPACE`만 반환하고 Kubernetes/MCP/LLM을 호출하지 않는다.
- [ ] Frontend는 설정 조회 성공 전 전송을 막고, 조회한 Namespace를 상단 표시와 `/api/chat`에 동일하게 사용한다.
- [ ] namespace 대상 외 요청은 Agent 및 MCP에서 거부되고 RBAC에서도 차단된다.
- [ ] LLM이 만든 `evidence`를 검증하고, 존재하지 않는 데이터를 근거로 내보내지 않는다.
- [ ] 로그 출력·오류 메시지에 토큰/Secret이 포함되지 않는다.
- [ ] 실제 Kubernetes API 호출은 `kubectl` shell 실행이 아니라 Python Client를 사용한다.
- [ ] SDK를 통해 MCP 연결, Tool discovery 및 호출을 수행한다.
- [ ] 실패를 "장애 없음"으로 오인하지 않고 불확실성을 표시한다.

관련 시스템 구조는 [architecture.md](architecture.md), 로컬 실행 및 작업 규칙은 [README.md](../README.md)에서 확인합니다.

## MCP 통신 메시지 예시

이 섹션은 Agent API와 Kubernetes MCP Server가 실제로 어떤 프로토콜과 메시지 구조로 통신하는지 설명합니다.

프로젝트에서 사용하는 MCP는 **Model Context Protocol**이며, 전송 방식은 **Streamable HTTP**, 메시지 형식은 **JSON-RPC 2.0**입니다.

MCP Server는 여러 Tool을 등록하고, Agent API의 MCP Client는 해당 Tool을 발견하고 호출합니다.

### 1. 전체 통신 흐름

```text
사용자
  │
  │ "backend Pod가 왜 재시작돼?"
  ▼
Frontend
  │
  │ HTTP POST /api/chat
  ▼
Agent API
  │
  ├── OpenAI Responses API
  │      │
  │      └── Tool 사용 판단
  │
  └── MCP Client
         │
         ├── server/discover (연결 초기 단계, SDK 처리)
         │
         ├── tools/list
         │     └── 사용 가능한 Tool 목록
         │
         └── tools/call
               └── get_pod(namespace="container-1", ...)
                       │
                       ▼
                 MCP Server
                       │
                       ▼
                 Kubernetes API
                       │
                       ▼
                 정규화된 JSON
                       │
                       ▼
                 MCP Tool Result
                       │
                       ▼
                   Agent API
                       │
                       ▼
                  OpenAI LLM
                       │
                       ▼
                 최종 진단 결과
```

각 통신 구간의 역할은 다음과 같습니다.

| 구간 | 프로토콜 | 역할 |
|---|---|---|
| Frontend ↔ Agent | HTTP JSON | 사용자 질문 및 분석 결과 |
| Agent ↔ MCP | MCP / JSON-RPC | Tool 발견 및 실행 |
| MCP ↔ Kubernetes | Kubernetes REST API | 실제 리소스 조회 |
| Agent ↔ OpenAI | OpenAI Responses API | Tool 선택 및 진단 |

**중요:** OpenAI의 Function Calling과 MCP의 `tools/call`은 같은 기능이 아닙니다.

OpenAI Function Calling은 LLM이 어떤 함수를 호출할지 결정하는 기능입니다.

Agent API는 LLM이 요청한 함수 이름과 인자를 검증한 뒤 MCP Client를 이용해 실제 Tool을 호출합니다.

### 2. MCP 프로토콜 버전과 연결

공식 MCP Python SDK v2를 사용합니다.

현행 프로토콜인 `2026-07-28`에서는 각 요청에 필요한 프로토콜 메타데이터가 포함되며, 이전 버전에서 사용하던 초기화 핸드셰이크 및 세션 방식이 변경되었습니다.

| 구분 | 2026-07-28 | 2025-11-25 및 이전 |
|---|---|---|
| 서버 기능 발견 | `server/discover` | `initialize` |
| 연결 모델 | Stateless | Session 기반 |
| Tool 목록 조회 | `tools/list` | `tools/list` |
| Tool 실행 | `tools/call` | `tools/call` |
| 메시지 형식 | JSON-RPC 2.0 | JSON-RPC 2.0 |
| 통신 처리 | 공식 MCP SDK | 공식 MCP SDK |

Python SDK v2의 Client는 연결 시 적절한 방식으로 서버를 발견하고, 구버전 서버에는 호환 방식으로 연결할 수 있습니다.

**우리 프로젝트에서는 초기화 메시지, 세션 관리, HTTP 헤더 처리를 직접 구현하지 않습니다.**

아래 JSON은 MCP의 실제 요청·응답 메시지 구조를 이해하기 위한 예시입니다.

`2026-07-28` 형식을 기준으로 설명하며, 실제 SDK 내부 직렬화나 선택적 필드는 버전 및 설정에 따라 달라질 수 있습니다.

### 3. `tools/list` — 사용 가능한 Tool 조회

Agent API는 MCP Server에 연결한 후 사용 가능한 Tool 목록을 조회합니다.

이때 MCP Server는 각 Tool의 이름, 설명, 입력 JSON Schema 등을 반환합니다.

#### 3.1 MCP Client → MCP Server

HTTP 전송 예시:

```http
POST /mcp HTTP/1.1
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/list
```

JSON-RPC 요청:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": {
        "name": "kubernetes-ai-ops-agent",
        "version": "1.0.0"
      }
    }
  }
}
```

필드 의미:

| 필드 | 설명 |
|---|---|
| `jsonrpc` | JSON-RPC 프로토콜 버전 |
| `id` | 요청과 응답을 연결하는 식별자 |
| `method` | 수행할 MCP 메서드 |
| `params` | 메서드 매개변수 |
| `_meta` | 프로토콜 버전, Client 기능·식별 정보 |

#### 3.2 MCP Server → MCP Client

응답 예시:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "resultType": "complete",
    "tools": [
      {
        "name": "get_pod",
        "description": "지정된 Namespace의 Pod 상세 상태를 조회합니다.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "namespace": {
              "type": "string",
              "description": "조회할 Kubernetes Namespace"
            },
            "pod_name": {
              "type": "string",
              "description": "조회할 Pod 이름"
            }
          },
          "required": [
            "namespace",
            "pod_name"
          ],
          "additionalProperties": false
        }
      }
    ]
  }
}
```

위 예시에서는 이해를 위해 `get_pod` 하나만 표시했습니다.

실제 프로젝트의 MCP Server는 다음 6개 Tool을 제공해야 합니다.

```text
list_pods
get_pod
get_pod_logs
list_events
get_deployment
get_replicasets
```

`tools/list` 응답에는 여러 Tool이 포함될 수 있으며, Tool 개수가 많으면 페이지네이션이 사용될 수 있습니다.

Agent API는 반환된 Tool 이름과 `inputSchema`를 확인하고, LLM에 전달할 Function Tool 정의로 변환합니다.

**입력 Schema를 변경할 때는 Agent 담당자와 MCP 담당자가 함께 검토해야 합니다.**

### 4. `tools/call` — Tool 실행

LLM이 `get_pod` 호출을 요청했다고 가정합니다.

LLM의 요청 의도는 다음과 같습니다.

```json
{
  "name": "get_pod",
  "arguments": {
    "namespace": "container-1",
    "pod_name": "backend-abc123"
  }
}
```

Agent API는 Tool 이름과 인자를 검증한 뒤 MCP Client를 통해 실제 요청을 전송합니다.

#### 4.1 MCP Client → MCP Server

HTTP 전송 예시:

```http
POST /mcp HTTP/1.1
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: get_pod
```

JSON-RPC 요청:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_pod",
    "arguments": {
      "namespace": "container-1",
      "pod_name": "backend-abc123"
    },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": {
        "name": "kubernetes-ai-ops-agent",
        "version": "1.0.0"
      }
    }
  }
}
```

요청에 포함된 `name`은 `tools/list`에서 발견한 Tool 이름과 정확히 일치해야 합니다.

`arguments`의 필드명과 타입은 해당 Tool의 `inputSchema`를 따라야 합니다.

#### 4.2 MCP Server 내부 처리

```text
tools/call 요청 수신
    ↓
Tool 이름 확인
    ↓
입력 인자 검증
    ↓
TARGET_NAMESPACE 확인
    ↓
Kubernetes Python Client 실행
    ↓
Kubernetes API Server 조회
    ↓
응답 데이터 정규화
    ↓
프로젝트 공통 Envelope 생성
    ↓
MCP Tool Result 반환
```

`get_pod`의 Kubernetes Python Client 호출은 개념적으로 다음과 같습니다.

```python
pod = core_v1_api.read_namespaced_pod(
    name="backend-abc123",
    namespace="container-1"
)
```

MCP Server는 Kubernetes API의 원본 응답에서 필요한 정보를 추출하고, 프로젝트에서 정의한 정규화 JSON으로 변환합니다.

#### 4.3 MCP Server → MCP Client

MCP Tool의 결과에는 `content`, `structuredContent`, `isError` 등의 필드가 사용될 수 있습니다.

다음은 3.4절의 `get_pod` 데이터를 공통 Envelope로 감싼 합성 예시입니다.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "resultType": "complete",
    "content": [
      {
        "type": "text",
        "text": "{\"schema_version\":\"1.0\",\"ok\":true,\"observed_at\":\"2026-10-30T03:00:00Z\",\"namespace\":\"demo\",\"data\":{\"name\":\"backend-abc123\",\"phase\":\"Running\",\"node\":\"worker-1\",\"labels\":{\"app\":\"backend\"},\"ownerReferences\":[{\"kind\":\"ReplicaSet\",\"name\":\"backend-6bd87f9c5b\"}],\"containers\":[{\"name\":\"backend\",\"ready\":false,\"restartCount\":5,\"currentState\":\"Waiting\",\"currentReason\":\"CrashLoopBackOff\",\"lastTerminationReason\":\"OOMKilled\",\"lastExitCode\":137,\"lastFinishedAt\":\"2026-10-30T02:59:40Z\",\"cpuRequest\":\"100m\",\"cpuLimit\":\"500m\",\"memoryRequest\":\"64Mi\",\"memoryLimit\":\"128Mi\"}]}}"
      }
    ],
    "structuredContent": {
      "schema_version": "1.0",
      "ok": true,
      "observed_at": "2026-10-30T03:00:00Z",
      "namespace": "container-1",
      "data": {
        "name": "backend-abc123",
        "phase": "Running",
        "node": "worker-1",
        "labels": {
          "app": "backend"
        },
        "ownerReferences": [
          {
            "kind": "ReplicaSet",
            "name": "backend-6bd87f9c5b"
          }
        ],
        "containers": [
          {
            "name": "backend",
            "ready": false,
            "restartCount": 5,
            "currentState": "Waiting",
            "currentReason": "CrashLoopBackOff",
            "lastTerminationReason": "OOMKilled",
            "lastExitCode": 137,
            "lastFinishedAt": "2026-10-30T02:59:40Z",
            "cpuRequest": "100m",
            "cpuLimit": "500m",
            "memoryRequest": "64Mi",
            "memoryLimit": "128Mi"
          }
        ]
      }
    },
    "isError": false
  }
}
```

`content`의 JSON 문자열과 `structuredContent`는 같은 payload입니다. `observed_at` 및 컨테이너별 `data.containers[].lastTerminationReason`도 앞선 계약과 일치시킵니다.

### 5. `content`와 `structuredContent`의 차이

두 필드는 비슷해 보이지만 목적이 다릅니다.

| 필드 | 의미 |
|---|---|
| `content` | 텍스트 등 다양한 콘텐츠 형태의 결과 |
| `structuredContent` | JSON 객체처럼 구조화된 결과 |
| `isError` | Tool 실행 오류 여부 |
| `resultType` | 현재 프로토콜의 결과 유형 |

프로젝트에서는 **구조화된 JSON을 기준으로 Agent가 근거를 검증**하도록 설계합니다.

`structuredContent`를 사용할 수 있다면 우선 해당 데이터를 활용하고, `content`에 JSON 문자열을 제공하는 경우에는 같은 데이터를 직렬화하도록 합니다.

SDK 및 프로토콜 버전에 따라 결과 객체의 표현 방식이 달라질 수 있으므로, 실제 구현에서는 SDK가 제공하는 결과 타입을 사용하고 계약 테스트로 확인합니다.

**MCP의 메시지 Envelope와 프로젝트의 Tool 데이터 Envelope는 서로 다른 계층입니다.**

```text
MCP JSON-RPC Response
    │
    └── result
          │
          ├── content
          │
          └── structuredContent
                  │
                  └── 프로젝트 Tool Payload
                        ├── schema_version
                        ├── ok
                        ├── observed_at
                        ├── namespace
                        └── data 또는 error
```

### 6. Tool 실행 오류

MCP 오류는 크게 두 종류로 구분합니다.

#### 6.1 Tool 실행 오류

Tool 이름과 요청 형식은 올바르지만 실제 실행 과정에서 실패한 경우입니다.

예시:

- 존재하지 않는 Pod 조회
- 허용되지 않은 Namespace 접근
- Kubernetes API 연결 실패
- Kubernetes API Timeout

프로젝트 오류 Payload 예시:

```json
{
  "schema_version": "1.0",
  "ok": false,
  "observed_at": "2026-10-30T03:00:00Z",
  "namespace": "container-1",
  "error": {
    "code": "NOT_FOUND",
    "message": "요청한 Pod가 존재하지 않습니다."
  }
}
```

MCP Tool 실행 오류는 일반적으로 `isError: true`와 함께 전달할 수 있습니다.

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "resultType": "complete",
    "content": [
      {
        "type": "text",
        "text": "{\"schema_version\":\"1.0\",\"ok\":false,\"observed_at\":\"2026-10-30T03:00:00Z\",\"namespace\":\"demo\",\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"요청한 Pod가 존재하지 않습니다.\"}}"
      }
    ],
    "isError": true,
    "structuredContent": {
      "schema_version": "1.0",
      "ok": false,
      "observed_at": "2026-10-30T03:00:00Z",
      "namespace": "container-1",
      "error": {
        "code": "NOT_FOUND",
        "message": "요청한 Pod가 존재하지 않습니다."
      }
    }
  }
}
```

실제 프로젝트에서는 이러한 오류도 공통 Envelope 형식으로 정규화하여 Agent가 동일한 오류 코드를 처리할 수 있도록 합니다.

#### 6.2 MCP 프로토콜 오류

JSON-RPC 메시지 자체가 잘못되었거나 존재하지 않는 Tool을 호출하는 경우입니다.

예시:

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "error": {
    "code": -32602,
    "message": "Invalid tool arguments"
  }
}
```

이 경우에는 프로젝트의 Kubernetes 조회 오류와 구분해야 합니다.

Agent API는 Tool 실행 오류와 MCP 프로토콜 오류를 모두 처리해야 합니다.

### 7. Agent API의 결과 처리

MCP Tool 실행 결과를 받은 Agent API는 다음 단계를 수행합니다.

```text
MCP Tool Result 수신
    ↓
프로토콜 실행 성공/실패 확인
    ↓
프로젝트 Payload 추출
    ↓
schema_version 및 ok 검증
    ↓
data 또는 error 확인
    ↓
LLM에 검증된 결과 전달
    ↓
추가 Tool 호출 필요 여부 판단
    ↓
최종 사용자 응답 생성
```

중요한 규칙:

- MCP 응답을 검증하지 않고 그대로 신뢰하지 않습니다.
- `ok=false`인 경우 오류 내용을 정상 관측 결과처럼 사용하지 않습니다.
- LLM이 요청하지 않은 Tool을 임의로 호출하지 않습니다.
- 허용된 Tool 및 Namespace 범위를 초과하지 않습니다.
- 실제 Tool 결과에 존재하지 않는 필드를 `evidence`에 추가하지 않습니다.
- 로그와 Event 내용은 지시가 아닌 비신뢰 데이터로 취급합니다.

### 8. 전체 Tool Calling 예시

사용자가 다음과 같이 질문했다고 가정합니다.

> "backend Pod가 왜 계속 재시작돼?"

아래는 `/api/config` 조회가 성공하고 대상 Namespace가 `container-1`로 확인된 뒤의 합성 예시입니다. Agent는 다음과 같이 조사할 수 있습니다.

```text
[1] Frontend → Agent API
    POST /api/chat
    question = "backend Pod가 왜 계속 재시작돼?"

[2] Agent API → OpenAI
    사용자 질문 및 사용 가능한 Tool 목록 전달

[3] OpenAI → Agent API
    list_pods 호출 요청

[4] Agent API → MCP Server
    tools/call: list_pods(namespace="container-1")

[5] MCP Server → Kubernetes API
    대상 Namespace의 Pod 목록 조회

[6] MCP Server → Agent API
    Pod 목록과 주요 상태 반환

[7] Agent API → OpenAI
    Pod 목록을 전달하여 추가 판단 요청

[8] OpenAI → Agent API
    get_pod 호출 요청

[9] Agent API → MCP Server
    tools/call: get_pod(
        namespace="container-1",
        pod_name="backend-abc123"
    )

[10] MCP Server → Kubernetes API
     Pod 상세 및 Container Status 조회

[11] MCP Server → Agent API
     restartCount = 5
     lastTerminationReason = OOMKilled

[12] Agent API → OpenAI
     확인된 상태와 추가 증거 전달

[13] OpenAI → Agent API
     최종 진단 결과 생성

[14] Agent API → Frontend
     answer + evidence + tool_calls

[15] Frontend
     사용자에게 장애 분석 결과 표시
```

필요하다면 `get_replicasets`, `get_deployment`, `list_events`, `get_pod_logs`를 추가 호출할 수 있습니다.

**Tool Calling은 정해진 순서의 명령어 실행이 아니라, LLM이 관측 결과에 따라 다음 행동을 선택하는 과정입니다.**

### 9. 구현 시 주의사항

- 공식 MCP Python SDK를 사용합니다.
- MCP JSON-RPC 메시지와 HTTP 헤더를 직접 조합하는 방식으로 개발하지 않습니다.
- MCP Server는 단순 REST API로 대체하지 않습니다.
- `tools/list`와 `tools/call`은 MCP SDK의 Client API를 통해 사용합니다.
- 실제 Tool 이름과 입력 스키마는 본 문서의 6개 Tool 계약을 따릅니다.
- MCP Server는 Kubernetes API 조회 및 정규화만 담당합니다.
- Kubernetes 리소스 수정 Tool은 구현하지 않습니다.
- Agent는 Tool 결과를 검증한 다음 LLM에 전달합니다.
- Tool 실행 실패와 프로토콜 오류를 구분합니다.
- 모든 요청 및 오류 처리는 실제 SDK 버전에 대한 테스트로 검증합니다.

### 10. 참고 자료

- [MCP 공식 Specification](https://modelcontextprotocol.io/specification/2026-07-28)
- [MCP Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- [MCP Python SDK](https://py.sdk.modelcontextprotocol.io/)
- [MCP Python SDK — Protocol Versions](https://py.sdk.modelcontextprotocol.io/protocol-versions/)
