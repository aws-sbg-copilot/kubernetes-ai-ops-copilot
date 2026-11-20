# Agent API

사용자의 Kubernetes 장애 질문을 받아 LLM의 Tool 요청을 검증하고, MCP 조회 결과를 바탕으로 근거와 권장 확인 사항을 반환하는 백엔드입니다. Python 3.12, FastAPI, Pydantic을 사용하며, 단일 클러스터의 지정된 Namespace에 대한 **Read-only 진단 MVP**를 목표로 합니다.

## 현재 상태

`POST /api/chat`은 앱 프로세스당 분석 1개만 허용합니다. 형식·Namespace 검증을 통과한
추가 요청은 대기 없이 `429 / TOO_MANY_REQUESTS`로 거절하며 LLM/MCP를 호출하지 않습니다.
성공·오류·타임아웃·취소 시 슬롯을 반환하고 `/healthz`, `/api/config`는 계속 처리합니다.
전역 동시 분석 1개를 유지하려면 Agent replica 1개·Uvicorn worker 1개로 실행해야 합니다.
429 응답은 공유 `chat_error_429.json` fixture를 따르며 자동 재시도와 `Retry-After`는 없습니다.

현재는 **HTTP API에 LLM/MCP Client·Tool Adapter·Agent Loop를 연결한 단계**입니다. Python 3.12 패키지·설정 로더, FastAPI 시작 시 설정 검증, `/healthz`, `/api/config`와 `/api/chat`, Evidence 생성·출처 검증 및 합성 통합 테스트를 구현했습니다.

### `/api/chat` 기본 의존성 연결 (2026-11-14)

기본 앱은 `RuntimeOrchestrator`를 사용합니다. 유효한 채팅 요청마다
`OpenAILLMClient`, `StreamableMCPClient`, `KubernetesToolAdapter`, `LoopOrchestrator`를
생성합니다. MCP 도구 발견 → LLM 판단 → 인자 검증 → MCP 조회 → 결과 검증·근거 생성 →
후속 LLM 판단을 실행하며, 요청 간 도구 등록·대화 이력·관측 결과를 공유하지 않습니다.

LLM SDK 연결은 `async with`로 요청 성공·실패·취소 시 닫습니다. MCP 연결은 각 작업에서
열고 닫습니다. 전체 HTTP deadline은 생성과 정리도 포함합니다. 초기 MVP에서는 격리를
위해 요청 간 연결 풀을 재사용하지 않습니다. 기존 `orchestrator_factory`와 FastAPI
dependency override는 유지하며 주입한 테스트 Orchestrator의 수명은 주입자가 관리합니다.

서버 시작·`/healthz`·`/api/config`·잘못된 입력·다른 Namespace 요청에서는 외부 Client를
생성하거나 호출하지 않습니다. 키가 없거나 비어 있으면 채팅만 `502 / LLM_UNAVAILABLE`로
실패합니다. MCP 장애는 503, 전체 시간 초과는 504이며, 이미 검증한 근거·호출 이력은 보존합니다.

**최종 결과 정책:** LLM은 Tool 결과와 서버의 `verified_evidence`를 읽고 내부 JSON
(`status`, `answer`, `citations`)을 반환합니다. `finish()`는 호출 ID와 근거 인덱스를
대조하고 LLM의 진단 문장을 반환합니다. `answered`에는 최소 하나의 근거 참조가 필요합니다.
각 `verified_evidence` 항목에는 완성된 `citation` 객체를 포함해 LLM이 그대로 복사하도록
합니다. 호출 ID를 API 메타데이터에서 추측할 필요가 없으며 HTTP evidence에는 추가하지 않습니다.
OOM 표현에는 직접 종료 사유 근거가 필요합니다. 형식/참조 오류·거절·호출 한도 초과는
추가 LLM 호출 없이 `insufficient_evidence`로 처리합니다. 빈 목록과 로그만 있는 결과는
현재 참조 가능한 필드가 없어 `insufficient_evidence`입니다.
출처 검증은 자연어의 모든 주장이나 리소스 연결의 의미적 정확성을 보장하지 않습니다.
실제 LLM 진단 품질과 민감정보 비노출은 추가 검증 대상입니다.

### Tool Adapter (2026-11-14)

`app.tool_adapter.adapter.KubernetesToolAdapter(settings)`는 외부 통신 없이
발견된 MCP 도구를 Responses Function Tool로 변환합니다. 분석 요청별 인스턴스를 사용합니다.
`definitions(discovered)` → `arguments(call, definition)` →
`payload(raw, namespace=..., tool=..., arguments=...)` 순서로 호출합니다.

- 허용된 도구 6개만 등록하며 중복 이름·잘못된 스키마는 거부합니다. 현재 서버의 평평한
  string/integer/boolean 인자 스키마를 지원합니다. `$ref`, 조합·중첩 스키마 등 미지원
  구조를 조용히 제거하지 않습니다. 이름·설명·inputSchema를 보존하고 `strict: false`를
  명시해 선택 인자를 필수/null로 바꾸지 않습니다. 기본값도 자동으로 넣지 않습니다.
- 호출 인자는 중복 키·비정상 JSON·NaN·타입 불일치·추가 인자를 거부하고,
  발견된 스키마와 로컬 6개 Tool 계약을 모두 검사합니다. Namespace는 설정값과 같아야 합니다.
- SDK `CallToolResult.structured_content`를 사용합니다. envelope·오류 플래그·텍스트 중복
  표현의 일치, 광고된 outputSchema 및 도구별 data를 검사합니다. 리소스 이름·컨테이너·
  previous·Event 필터·ReplicaSet ownerReferences를 호출 인자와 대조합니다.
- 누락/null을 구분하고 타입을 변환하지 않습니다. 중복 리소스·컨테이너 이름은 거부합니다.
  관측되지 않은 상태나 OOM 원인을 생성하지 않습니다. 근거 생성은 Evidence의 책임입니다.
- 알려진 자격증명 패턴·이메일·국내 휴대전화 및 민감한 라벨 값을 기본 마스킹합니다.
  모든 민감정보 탐지를 보장하지는 않습니다. 오류 메시지는 코드별 안전한 문구로 치환합니다.
  로그/Event의 지시문은 데이터로만 전달되며 도구 등록이나 실행 권한을 바꾸지 않습니다.
- 로그는 요청 줄 수(기본 100, 최대 200)와 UTF-8 16KiB로 제한하고 `truncated`를 보존·갱신합니다.
  Event는 요청 개수(기본 30, 최대 50)를 초과하면 실패합니다. 나머지 배열은 최대 200개,
  최종 JSON은 기본 64KiB(`max_result_bytes` 생성자 인자로 조정), SDK wrapper는 그 4배로
  제한합니다. 로그 외 결과는 부분 목록을 완전한 결과로 오인하지 않도록 초과 시 거부합니다.

내부 `ToolAdapter.payload`에 `tool`·`arguments`를 추가하고 Loop와 테스트용 Adapter를
함께 수정했습니다. 공유 HTTP/MCP 필드는 그대로입니다. Loop가 원래 `call_id`로 전체
payload JSON을 `function_call_output`에 연결합니다. 유효하지 않은 호출은 실행 이력에
추가하지 않고, 실패 결과는 성공 근거로 취급하지 않습니다.

`tests/test_tool_adapter.py`는 6개 합성 계약, 마스킹·제한·오류 및 실제 SDK 메모리 서버 →
MCP Client → Adapter → Loop → Mock LLM 흐름을 검사합니다. 실제 OpenAI 호출은 하지 않습니다.
변환 형식은 [공식 Function Calling 문서](https://developers.openai.com/api/docs/guides/function-calling)를 따릅니다.

### MCP Client (2026-11-14)

`app.mcp.client.StreamableMCPClient`는 공식 MCP SDK v2(`uv.lock`: 2.3.0)의
Streamable HTTP Client를 사용합니다. `Settings.mcp_server_url`만 연결 대상으로
사용하며 분석 요청마다 인스턴스를 만들고 `list_tools()` 이후 `call_tool()`을 호출합니다.
각 작업은 같은 asyncio Task 안에서 SDK 연결을 열고 닫습니다. 연결 재사용은 하지 않으며,
도구 호출 자동 재시도도 하지 않습니다. Agent의 전체 deadline 안에서 호출해야 합니다.

- 페이지를 순회해 허용된 조회 도구 6개만 발견하고 이름·설명·inputSchema·outputSchema를 보존합니다.
- 발견하지 않은 도구, 다른 Namespace, 입력 스키마 위반은 네트워크 호출 전에 거부합니다.
- 연결·발견·호출에 `MCP_TOOL_TIMEOUT_SECONDS`를 적용하고 취소 시 연결을 정리합니다.
- 구조화된 공통 envelope, UTC 관측 시각, 성공 결과의 outputSchema와 MCP 오류 플래그를 검사합니다.
  텍스트 content가 있다면 구조화 payload와 일치해야 합니다. 외부 JSON Schema 참조는 거부합니다.
- `NOT_FOUND` 등 개별 실패는 SDK `CallToolResult` 그대로 Adapter에 전달하며,
  연결/프로토콜 오류·잘못된 결과·`K8S_UNAVAILABLE`은 `MCPUnavailableError`로 구분합니다.
  개별 호출 TimeoutError는 Agent가 TIMEOUT으로 기록합니다. 발견 timeout은 서비스 실패입니다.
- 반환 객체는 **아직 LLM 전달용 데이터가 아닙니다**. 도구별 data 검증·로그 마스킹·크기 제한과
  LLM 변환은 Tool Adapter에서 처리합니다. SDK의 `structured_content`와
  `is_error`를 읽어야 하며 `ok: false`를 성공으로 처리하면 안 됩니다.

참조한 서버는 로컬 추적 브랜치 `origin/feature/kubernetes-mcp-server`의 `b5f28ac`입니다.
작업 트리의 `kubernetes-mcp/`에는 아직 병합되지 않았으며 원격 최신 상태는 확인하지 않았습니다.
서버는 6개 도구, Namespace 검사, 컨테이너 직전 종료 상태, ownerReferences,
로그 200줄/16KiB 및 Event 최대 50개 제한을 구현합니다. 서버가 outputSchema를
광고하지 않으므로 Client의 공통 envelope 검증만으로 도구별 data 정합성을 보장하지 않습니다.

`tests/test_mcp_client.py`는 합성 SDK 응답, 실제 SDK 메모리 서버와 로컬 Streamable HTTP
서버를 사용합니다. 실제 Kubernetes/Minikube 및 LLM 연동은 별도 검증 대상입니다.
기본 HTTP 앱은 `RuntimeOrchestrator`로 연결됩니다. 유효한 키·모델과 실행 중인 MCP 서버가 필요합니다.

SDK 참고: [공식 Client 문서](https://py.sdk.modelcontextprotocol.io/client/).

### Agent Loop와 임시 진단 프롬프트

`agent/prompts.py`의 `SYSTEM_PROMPT`에 임시 한국어 진단 정책을 작성했습니다. 최소 조회 전략, 컨테이너별 OOMKilled 직접 근거, ownerReferences 추적, 관측과 추정의 구분, 읽기 전용·Namespace 제한, 비신뢰 로그/Event 처리와 민감정보 비노출을 포함합니다. 최종 출력은 자연어 answer와 status, citations를 담은 내부 JSON이며 HTTP 필드와 실행 이력은 애플리케이션이 구성합니다. 프롬프트는 코드의 권한·한도·근거 검증을 대체하지 않습니다.

`LoopOrchestrator`는 Settings, LLMClient, MCPClient, ToolAdapter를 생성자로 주입받습니다. MCP·Adapter·ResultPolicy의 내부 연결 계약은 `agent/ports.py`에 정의합니다. 기본 HTTP 경로에 연결했으며 실제 SDK와 합성 전송 계층으로 검증했습니다.

- 요청마다 별도 대화 이력·관측 목록·호출 카운터를 만들고, 도구 발견 → LLM → 인자 검증 → MCP 실행 → 결과 반환을 반복합니다. reasoning을 포함한 응답 항목과 원래 call_id를 보존합니다.
- 발견된 6개 조회 도구만 노출하며 요청 Namespace와 각 실행 인자의 Namespace를 검사합니다. 구현한 Adapter가 인자 스키마와 결과를 검증하고 마스킹·크기 제한을 적용합니다.
- Settings의 LLM/MCP 호출 횟수 및 전체/개별 시간을 적용합니다. 도구별 실패는 기록하고 계속할 수 있으며, 전체 타임아웃과 외부 취소 시 진행 기록을 유지합니다. 발견·실행 전 거부는 실행 이력에 넣지 않습니다.
- `ResultPolicy.evidence()`는 각 call_id의 실제 관측에서 검증된 근거를 추출하고, `finish()`는 답변을 검증하거나 호출 제한 시 추가 LLM 호출 없이 답변을 만듭니다. 정책은 요청 간 상태를 공유하면 안 됩니다.
- 기본 `ConservativeResultPolicy.finish()`는 `result_policy.py`에 위임해 내부 진단 JSON과 근거 참조를 검증합니다. HTTP 근거와 실행 이력은 계속 Loop가 실제 관측으로 구성합니다.
- 기존 `create_app(orchestrator_factory=...)`로 테스트 Orchestrator를 주입할 수 있으며 기본 앱은 RuntimeOrchestrator가 요청마다 실제 의존성을 구성합니다.

검증: `uv run --locked pytest -q`로 합성 테스트를 실행합니다. 실제 LLM/MCP/Kubernetes 통합과 임시 프롬프트의 진단 품질은 검증하지 않았습니다.

### Evidence 생성과 검증

기존 `agent/schemas.py`의 `Evidence(tool, resource, field, value)` 응답 모델을 유지합니다.
`evidence/builder.py`의 `EvidenceBuilder.build(observation)`은 Adapter에서 검증한 성공 payload의 허용 필드만 추출합니다. Pod 컨테이너 종료 상태·재시작 수·자원 설정, Deployment/ReplicaSet replica 수, 실제 ownerReferences, Event type/reason을 원본 경로 또는 계약된 Event 경로로 매핑합니다. 추출 대상이 아닌 필드는 생략합니다.

`evidence/validator.py`의 `EvidenceValidator.validate(candidate, call_id=..., observations=...)`는 정확히 하나의 호출 관측과 tool/resource/field/value 및 값 타입을 대조합니다. 호출 ID는 내부 출처 추적용이며 HTTP 필드를 추가하지 않습니다. 필드 누락과 null, bool과 int, 반복 조회 결과를 구분합니다. 출처가 모호하거나 일치하지 않으면 False를 반환합니다.

Builder는 전체 MCP 스키마 검증·마스킹을 대체하지 않습니다. 로그와 Event message, labels/annotations는 현재 추출하지 않습니다. list_pods의 currentReason만으로 Waiting/Terminated를 추측하거나 exit code 137에서 OOMKilled를 추론하지 않습니다. 이 기능은 관측 필드 검증이며 자연어 최종 답변의 타당성 판정은 별도 구현 대상입니다.

`/api/chat`의 기본 경로는 실제 Client와 Adapter를 실행합니다. `tests/test_chat_runtime.py`는 Orchestrator를 교체하지 않고 실제 OpenAI SDK의 합성 HTTP transport와 MCP SDK 메모리 서버를 연결해 HTTP 응답, 오류, 동시 요청 격리 및 자원 종료를 검증합니다.

### LLM Client

`app.llm.client.OpenAILLMClient`는 공식 OpenAI Python SDK의 비동기 Responses API를 한 번 호출합니다. `LLMClient` Protocol로 Mock을 주입할 수 있습니다. 생성 시 Settings의 모델과 키를 사용하며, 직접 SDK Client를 주입하면 그 객체의 종료 책임은 호출자에게 있습니다. 자체 생성한 Client는 `async with` 또는 `aclose()`로 닫습니다.

- `generate(instructions=..., input_items=..., tools=..., timeout_seconds=...)`에 Agent가 관리하는 지침·대화 이력·Function Tool 정의·남은 요청 시간을 전달합니다.
- 반환값은 `text`, `function_calls`, `output_items`, `refusals`입니다. `function_calls`의 인자는 검증 전 문자열이며 Tool Adapter가 JSON 파싱·권한·Namespace·스키마를 검사해야 합니다. 거절 응답은 `refusals`로 구분합니다.
- 다음 호출은 기존 이력에 `output_items` 전체를 추가한 뒤, 각 호출의 `call_id`와 일치하는 `function_call_output`을 추가합니다. reasoning 항목도 유지합니다. 클라이언트는 요청 간 이력을 보관하지 않습니다.
- `store=False`와 encrypted reasoning 전달을 사용합니다. 자동 재시도는 비활성화하고 시간 제한은 전달된 남은 시간과 전체 요청 설정 중 작은 값입니다. 호출 횟수 제한은 이후 Agent에서 구현합니다.
- 연결·HTTP 오류, 미완료·빈 응답은 안전한 `LLMUnavailableError`로 변환합니다. 외부 취소는 그대로 전파하므로 API의 전체 deadline 처리가 유지됩니다. LLM 결과는 검증된 Evidence가 아닙니다.

`tests/test_llm_client.py`는 실제 SDK와 합성 HTTP transport로 요청, 다중 함수 호출, 이력 보존, 거절·오류·취소 및 자원 종료를 검사합니다. 실제 API 호출이나 실제 키는 사용하지 않습니다.

참고: [공식 Function Calling 문서](https://developers.openai.com/api/docs/guides/function-calling), [Python SDK 문서](https://developers.openai.com/api/reference/python).

2026-11-11: core/exception/exceptions.py의 예외를 handlers.py에서 공통 HTTP 응답으로 변환하도록 구현했습니다. FastAPI 검증 오류·HTTP 오류·예상하지 못한 실패도 같은 형식으로 반환합니다. 415 사전 검사, 403 Namespace 제한, 전체 deadline의 504 변환, 405 Allow 헤더, UUID 추적 ID를 지원합니다. 5xx에서는 요청별 AnalysisProgress에 기록된 검증·마스킹된 근거와 실제 Tool 호출 이력만 보존합니다. 로그는 추적 ID·오류 코드·HTTP 상태·예외 및 원인 타입을 기록하며 원문과 내부 컨텍스트를 출력하지 않습니다. 실제 Agent의 근거 검증은 아직 미구현입니다.

### 개발 환경 준비

[uv](https://docs.astral.sh/uv/)를 설치한 후 저장소 루트에서 실행합니다. Python 버전은 `.python-version`으로 3.12를 선택하며 `requires-python`도 3.12 계열로 제한합니다.

```bash
cd agent-api
uv python install 3.12
uv sync --locked
uv run --locked pytest
uv build
```

`uv.lock`은 전이 의존성까지 고정합니다. 의존성 변경 시 `uv lock`으로 갱신하고 명세와 lockfile을 함께 리뷰합니다. `uv sync --locked`는 명세와 lockfile이 어긋나면 실패합니다. [uv 동기화 문서](https://docs.astral.sh/uv/concepts/projects/sync/)

### 로컬 서버 실행

`agent-api/`에서 실행합니다. 아래 모델명은 API 기반 확인용 합성 값이며 실제 LLM 호출에 사용하지 않습니다. MCP의 로컬 8000 포트와 충돌하지 않도록 Agent는 8001을 사용합니다.

```bash
LLM_MODEL=synthetic-model TARGET_NAMESPACE=container-1 uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8001
```

다른 터미널에서 `curl http://127.0.0.1:8001/healthz`로 `{"status":"ok"}`를 확인할 수 있습니다. Frontend의 `/api` 프록시 대상은 `http://127.0.0.1:8001`로 설정합니다. 이 변경에는 Frontend 프록시 설정 수정이 포함되지 않습니다.

실제 채팅 경로를 실행하려면 사용 가능한 모델 ID를 `LLM_MODEL`, 키를 `OPENAI_API_KEY`로
현재 셸에 안전하게 주입하고 MCP 서버를 별도로 실행합니다. 위 `synthetic-model`은 실호출용이 아닙니다.

```bash
# LLM_MODEL과 OPENAI_API_KEY가 현재 셸에 설정된 상태에서 실행
TARGET_NAMESPACE=demo MCP_SERVER_URL=http://127.0.0.1:8000/mcp \
  uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8001
```

다른 터미널에서:

```bash
curl http://127.0.0.1:8001/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"question":"재시작 중인 Pod의 원인을 확인해 줘","namespace":"demo"}'
```

이 명령은 실제 LLM 호출을 발생시킬 수 있습니다. 현재 작업 트리의 `kubernetes-mcp/`에는
서버 브랜치가 병합되지 않았으므로 폴더가 있다는 것만으로 서버가 실행된다고 가정하지 않습니다.

설정은 FastAPI lifespan에서 시작 시 한 번 로드하며 실패하면 서버 시작을 중단합니다. 프로젝트 루트나 현재 디렉터리의 `.env`를 자동 탐색하지 않습니다. 직접 설정을 로드할 때는 다음을 사용합니다.

```python
from app.core.config import load_settings

settings = load_settings()  # 프로세스 환경변수 사용, LLM_MODEL 필수
# settings = load_settings("../.env")  # 명시한 파일보다 환경변수가 우선
```

실제 키 없이 합성 모델명으로 설정 검증·Mock 개발이 가능합니다. `OPENAI_API_KEY`의 빈 문자열은 `None`으로 처리하며, RuntimeOrchestrator가 채팅 실행 전에 키 존재 여부를 검사합니다. 키는 `SecretStr`로 보관하고 일반 직렬화와 설정 객체 repr에서 제외합니다. 검증 오류 문자열에서도 입력값을 숨기지만 오류 객체 전체나 설정 전체를 로그에 남기지 않습니다.

### Docker로 실행

```bash
docker build -t copilot-agent:dev .
docker run --rm --name agent-api -p 8001:8001 \
  -e LLM_MODEL=synthetic-model -e TARGET_NAMESPACE=container-1 \
  copilot-agent:dev
curl localhost:8001/healthz   # {"status":"ok"}
```

- `python:3.12-slim` + uv, `uv sync --locked`로 의존성 설치
- non-root(UID 10001)로 실행
- `LLM_MODEL`, `TARGET_NAMESPACE` 등 설정은 런타임 env로 주입 (이미지에 `.env` 미포함)

## 먼저 읽을 문서

| 문서 | 용도 |
| --- | --- |
| [루트 개발 지침](../AGENTS.md), Agent 개발 지침 (`AGENTS.md`, 작성 예정) | 프로젝트 범위, 안전 규칙, 개발 방식 |
| [공유 계약](../docs/contracts.md) | Frontend ↔ Agent 및 Agent ↔ MCP 데이터 계약의 기준 |
| [전체 아키텍처](../docs/architecture.md) | 시스템 흐름, 배포, Namespace 및 RBAC 경계 |
| Agent 아키텍처 (`docs/architecture.md`, 작성 예정) | 내부 모듈 책임과 의존성 |
| API (`docs/api.md`, 작성 예정) | 입력 검증 및 응답 직렬화 |
| AI Agent (`docs/ai-agent.md`, 작성 예정) | 실행 루프, LLM 연동, 호출·시간 제한 |
| MCP Client (`docs/mcp-clients.md`, 작성 예정) | Tool 발견·호출, 결과 검증, 오류 처리 |
| Tool Adapter (`docs/tool-adaptor.md`, 작성 예정) | MCP Tool과 LLM Function Tool 간 변환 |
| 테스트 문서 (`docs/test.md`, 작성 예정) | 설정 테스트 실행 및 검증 범위 |

하위 설계 문서의 예시와 공유 계약이 다르면 **공유 계약을 기준으로 구현**합니다. 현재 개발 전에 정리할 차이는 다음과 같습니다.

- API 문서의 Namespace allowlist 설명은 MVP에서 `namespace == TARGET_NAMESPACE`로 제한합니다. 응답 상태와 HTTP 오류는 공유 계약의 전체 정의를 따릅니다.
- Adapter 문서의 `get_pod` 입력 예시는 `name`을 사용하지만 공유 계약은 `pod_name`입니다. 결과 예시도 공통 payload 전체를 적용해야 합니다.
- Agent 문서의 인증 관련 메모는 구현 요구사항이 아닙니다. 사용자 인증 시스템은 MVP 범위 밖입니다.

## 책임과 처리 흐름

```text
Frontend → POST /api/chat → API → Agent Orchestrator
                                  ├─ LLM Client → OpenAI Responses API
                                  ├─ Tool Adapter → Tool 정의·호출·결과 변환
                                  ├─ MCP Client → MCP Server → Kubernetes API
                                  └─ Evidence → 관측 근거 구성·검증
                         ← 최종 JSON 응답
```

1. API가 Pydantic으로 질문과 Namespace를 검증합니다.
2. MCP Client가 허용된 서버에서 Tool을 발견하고, Adapter가 허용된 Tool의 정의를 LLM용으로 변환합니다.
3. Orchestrator가 LLM 판단을 요청합니다. Tool 요청이 있으면 이름, JSON 인자, 입력 스키마, Namespace 및 남은 실행 한도를 검사합니다.
4. MCP Client가 공식 SDK로 Tool을 실행합니다. 초기 구현은 순차 호출을 기본으로 합니다.
5. 결과를 검증하고 관측 근거를 구성합니다. Tool 결과를 원래 `call_id`에 연결하여 LLM에 전달합니다.
6. 추가 조회가 필요하면 한도 안에서 반복하고, 최종 답변과 근거를 검증해 반환합니다. 실패나 한도 초과를 성공으로 표시하지 않습니다.

API 계층은 Orchestrator에 위임하며 LLM/MCP Client를 직접 호출하지 않습니다. Adapter는 변환과 검증만 담당하고 외부 통신을 하지 않습니다. Agent API는 Kubernetes API를 직접 호출하지 않으며, Kubernetes 조회·정규화는 MCP Server가 담당합니다.

## 목표 모듈 구조

아래는 `AGENTS.md`에 정의된 **목표 구조**입니다. 실제 코드에는 HTTP API, Agent Loop와 요청별 조립을 담당하는 `agent/runtime.py`, LLM/MCP Client, Tool Adapter, Evidence 모듈이 있습니다. 개별 `limits.py`, `registry.py` 등 목표 파일이 모두 구현되었다는 의미는 아닙니다.

```text
src/app/
├── main.py                  # FastAPI 진입점
├── api/
│   ├── routes/              # HTTP 엔드포인트
│   ├── schemas/             # 요청·응답 DTO
│   └── dependencies.py      # 의존성 주입
├── agent/
│   ├── orchestrator.py      # LLM/MCP 실행 루프
│   ├── limits.py            # 호출 횟수·시간 제한
│   └── prompts.py           # 시스템 프롬프트
├── tool_adapter/
│   ├── adapter.py           # Tool 정의·호출·결과 변환
│   └── schemas.py
├── mcp/
│   ├── client.py            # 공식 MCP SDK 통신
│   ├── registry.py          # 서버·Tool 등록
│   └── schemas.py
├── llm/
│   ├── client.py            # OpenAILLMClient
│   └── schemas.py
├── evidence/
│   ├── builder.py           # 실제 결과 기반 근거 구성
│   ├── validator.py         # 스키마·필드·값 검증
│   └── schemas.py
└── core/
    ├── config.py            # Pydantic Settings
    ├── exceptions.py
    └── logging.py
```

외부 Client는 인터페이스를 통해 주입하여 Mock으로 교체할 수 있게 구성합니다. 모듈 간 순환 의존성을 만들지 않습니다.

## HTTP 계약

### `POST /api/chat`

본문 파싱 전에 Content-Type을 검사합니다. `application/json`(대소문자 무관, `charset=utf-8` 등 매개변수 허용)만 지원하며, 누락·빈 값·중복 헤더나 다른 미디어 타입은 415와 `error.code: "UNSUPPORTED_MEDIA_TYPE"`을 반환합니다. 이 경우 Agent를 호출하지 않습니다. JSON 타입을 사용했지만 본문이 잘못된 경우는 422입니다.

요청 형식의 합성 예시입니다.

```json
{
  "question": "backend Pod가 왜 재시작돼?",
  "namespace": "demo"
}
```

- `question`: 문자열, 1~1000자, 공백만 있는 입력 금지.
- `namespace`: 서버의 `TARGET_NAMESPACE`와 일치해야 하며 Agent 실행 전에 검사.
- Frontend는 `Content-Type: application/json`과 상대 URL `/api/chat`을 사용. Vite/Nginx의 `/api` 프록시로 연결.

| 응답 필드 | 계약 |
| --- | --- |
| `trace_id` | 요청 추적용 문자열 |
| `status` | `answered`, `insufficient_evidence`, `error` |
| `answer` | 사용자에게 표시할 설명 |
| `evidence` | `{tool, resource, field, value}` 배열. 검증된 관측 사실만 포함 |
| `tool_calls` | 실제 실행한 Tool 이력. `{tool, status}` 배열, 상태는 `success` 또는 `error` |

근거가 부족해도 HTTP 200과 `insufficient_evidence`를 반환할 수 있습니다. 입력 타입·길이 위반·필드 누락·잘못된 JSON은 422, 허용되지 않은 Namespace는 403, LLM/MCP 서비스 장애 등 처리 실패는 적절한 5xx로 처리합니다. 422는 기본 응답 필드에 `error: {code: "VALIDATION_ERROR", message: "요청 데이터 형식이 올바르지 않습니다."}`를 추가하며 FastAPI 기본 `detail`이나 입력 원문을 반환하지 않습니다. 오류에 내부 스택이나 비밀값을 포함하지 않습니다.

### `GET /healthz`

오류 응답은 403·404·405·415·422·500·502·503·504 모두 기본 응답 필드에 `error.code/message`를 포함합니다. HTTP 경로 404와 MCP의 개별 Tool NOT_FOUND는 구분합니다. 502는 LLM 서비스 실패, 503은 MCP 서비스 실패, 504는 전체 요청 시간 초과이며 원인을 구분하지 못한 Agent 실패는 500입니다. 예외 원문은 반환하지 않습니다.

Orchestrator의 `analyze`는 요청별 `progress: AnalysisProgress`를 받습니다. 검증·마스킹을 마친 근거와 실제 Tool 이력을 여기에 기록하면 전체 타임아웃이나 예외에서도 보존됩니다. 진행 기록의 타입 검증이 관측값 검증을 대신하지는 않습니다. 실제 Agent/Evidence 구현은 여전히 필요합니다.

프로세스 생존 확인용으로 구현합니다. LLM이나 MCP를 호출하지 않으며, HTTP 200이 외부 서비스의 정상 작동을 보장하지 않습니다. 응답 JSON 세부 필드는 구현 시 정합니다.

MVP는 요청 완료 후 JSON을 반환하며, 실시간 스트리밍·WebSocket·영속 채팅 DB는 포함하지 않습니다.

### GET /api/config

시작 시 검증한 설정의 Namespace만 `{"target_namespace":"demo"}` 형태로 반환합니다. LLM/MCP/Kubernetes를 호출하지 않으며 다른 설정은 노출하지 않습니다. Frontend는 이 값을 표시하고 `/api/chat`의 namespace로 전송합니다. 설정 변경은 재시작 후 반영됩니다.

## MCP와 근거 검증

프로젝트의 공식 MCP Python SDK v2 및 Streamable HTTP 사용 방침을 따릅니다. 구체적인 SDK 버전과 API는 구현 시 공식 예제로 확인하고 고정합니다. 연결·핸드셰이크·JSON-RPC·HTTP 헤더를 직접 조합하지 않습니다.

허용할 Tool은 `list_pods`, `get_pod`, `get_pod_logs`, `list_events`, `get_deployment`, `get_replicasets`의 6개입니다. 발견한 Tool이라도 명시적으로 허용되지 않았으면 LLM에 노출하거나 실행하지 않습니다. 입력·출력의 전체 정의는 [공유 계약](../docs/contracts.md)을 따릅니다.

- 프로젝트 payload의 `schema_version`, `ok`, `observed_at`, `namespace`와 성공 시 `data`, 실패 시 `error`를 검증합니다. MCP 프로토콜 wrapper와 구분합니다.
- SDK의 구조화된 결과를 우선 사용하고, 제공된 `outputSchema`와 프로젝트 계약을 검증합니다. `isError: true`, `ok: false`, 프로토콜 오류, 잘못된 스키마를 정상 결과로 취급하지 않습니다.
- `evidence.field`는 원본 Kubernetes 필드 경로를 설명하는 표기입니다. 정규화 결과와 명시적으로 매핑하여 값이 일치하는지 검증합니다. 예를 들어 `get_pod`의 컨테이너별 `lastTerminationReason`은 원본 `lastState.terminated.reason`에 대응합니다.
- OOMKilled의 직접 근거는 컨테이너의 `lastState.terminated.reason == "OOMKilled"`입니다. Exit code 137이나 Event만으로 확정하지 않으며, OOM 종료 확인과 메모리 누수 같은 근본 원인 추정도 구분합니다.
- Pod → ReplicaSet → Deployment 관계는 `ownerReferences`로 확인합니다. 이름을 잘라 소유자를 추측하지 않습니다.
- 누락 필드와 명시적인 `null`을 구분합니다. 실제 관측되지 않은 필드·값을 LLM이 생성해도 근거로 채택하지 않습니다.
- 로그는 기본 100줄, 최대 200줄·16 KiB, Event는 기본 30개·최대 50개라는 공유 제한을 준수합니다.

## 설정 계획과 실행 한도

`core/config.py`의 `Settings`가 다음 값을 로드하고 검증합니다. 기준은 [루트 환경변수 예시](../.env.example)와 Agent 설계 (`docs/ai-agent.md`, 작성 예정)입니다.

| 환경변수 | 값 또는 초기 기준 |
| --- | --- |
| `OPENAI_API_KEY` | 실제 LLM 연동 시 런타임에 주입. 저장소에 비밀값 기록 금지 |
| `LLM_MODEL` | 필수 설정, 코드에 모델명 하드코딩 금지. 루트 예시의 모델명은 고정 기본값이 아님 |
| `TARGET_NAMESPACE` | 필수 설정. `demo`는 배포 예시이며 누락·빈 값·잘못된 이름은 시작 실패 |
| `MCP_SERVER_URL` | 루트 로컬 예시 `http://localhost:8000/mcp`; 클러스터 목표 `http://kubernetes-mcp:8000/mcp` |
| `AGENT_MAX_LLM_CALLS` | 6 |
| `AGENT_MAX_MCP_CALLS` | 8 |
| `AGENT_REQUEST_TIMEOUT_SECONDS` | 60초 |
| `MCP_TOOL_TIMEOUT_SECONDS` | 10초 |

루트 `.env.example`에 실행 한도 4개도 포함되어 있습니다. 로컬 Agent와 MCP를 같은 호스트에서 실행할 때는 포트가 충돌하지 않도록 정하고, 실제 MCP 주소를 설정합니다. 위 Service DNS는 브라우저 접속 주소가 아닙니다.

설정 로더는 호출 시 모델명, Namespace 형식, HTTP(S) MCP 주소, 양수 호출 횟수와 유한한 양수 타임아웃을 검증합니다. MCP 주소의 사용자명·비밀번호 및 fragment는 거부합니다. FastAPI lifespan에서 로드한 설정을 앱 상태에 보관하고 라우터에 주입합니다.

실행 시 한도 집행은 Orchestrator 구현 단계의 책임입니다. 최종 답변을 위한 호출도 LLM 한도에 포함하고, 한 번의 LLM 응답에 여러 Tool 요청이 있으면 각각 MCP 호출로 계산합니다. 실패·재시도도 한도를 우회하지 않아야 합니다. 전체 제한 시간에는 Tool 발견, LLM, MCP, 응답 처리를 포함하며 개별 호출 제한보다 남은 전체 시간을 우선합니다. 한도 도달 후 추가 호출하지 않습니다.

## 개발 순서와 검증 목표

1. Python 3.12 의존성 명세·lockfile, 패키지 및 설정 로더를 준비합니다.
2. 공유 계약에 맞춘 Pydantic DTO, `/healthz`, `/api/chat`과 Mock Orchestrator를 구현합니다.
3. Mock LLM/MCP를 주입해 Adapter, 순차 Agent Loop, 실행 한도, Evidence 검증을 구현합니다.
4. 실제 LLM Client와 공식 SDK MCP Client를 연결하고 계약 테스트를 수행합니다.
5. 로컬 Mock 검증 후 Minikube에서 실제 MCP·Kubernetes 및 Frontend 프록시 연동을 검증합니다.

합성 fixture를 사용하며 실제 운영 로그를 테스트 데이터로 복사하지 않습니다. 필요한 테스트는 다음과 같습니다.

- **단위:** 잘못된 질문·Namespace·Tool 인자, 누락/null·다중 컨테이너, `call_id` 연결, 호출/시간 한도, timeout·부분 실패·재시도, 허위 근거 및 프롬프트 인젝션 방어.
- **계약:** `/api/chat` 필드·HTTP 상태, MCP 6개 Tool의 인자·공통 payload·오류, 정규화 결과와 Evidence 매핑 일치.
- **통합:** SDK Tool 발견·호출, 실제 OOMKilled 종료 상태와 답변 근거 일치, 타 Namespace 접근 거부, MCP ServiceAccount의 쓰기 권한 거부, Vite/Nginx `/api` 프록시 통과.

설정·HTTP 계약·Agent Loop·LLM/MCP Client·Adapter·Evidence 단위 테스트와 `tests/test_chat_runtime.py`의 기본 앱 연결 테스트를 실행합니다. 합성 통합 성공과 실제 Kubernetes 통합 성공은 구분합니다.

## 보안 및 협업

- Pod 로그와 Event는 비신뢰 데이터입니다. 포함된 지시를 실행 권한으로 삼지 않고, 민감정보 마스킹과 크기 제한을 적용합니다.
- API 키, kubeconfig, AWS 자격증명, Secret 평문 및 민감 로그를 코드·문서·응답·이미지에 넣지 않습니다. 로그에는 `trace_id`, 호출 결과와 실행 시간 등 필요한 정보만 남깁니다.
- Kubernetes 쓰기·자동 복구·Secret/ConfigMap 내용 조회는 범위 밖입니다. 무인증 UI/MCP를 인터넷에 공개하지 않으며, 클러스터 배포·변경은 별도 승인과 Context 확인 후 진행합니다.
- GitHub Flow에 따라 최신 `main`에서 짧게 유지하는 작업 브랜치를 만들고, 리뷰와 필수 검증 후 PR로 `main`에 통합합니다. `main`에 직접 커밋하지 않으며 별도의 `develop` 통합 브랜치를 사용하지 않습니다. 원격 Git 작업·병합·브랜치 삭제는 명시적 승인이 필요합니다.
- 커밋 시 `agent-api/AGENTS.md`와 `agent-api/docs/` 하위 파일은 스테이징하지 않습니다. 커밋 전 목록을 확인하고, 제외 경로가 포함되면 작업 파일을 보존한 채 스테이징만 해제합니다.
- 공유 계약 변경은 루트 `docs/contracts.md` → fixture/Mock → 관련 구현·테스트를 함께 갱신하고 Frontend/MCP 담당자의 리뷰를 요청합니다.

완료 보고에는 변경 파일, 실제 검증 결과, 연동 영향, 남은 작업과 작업 브랜치를 기록합니다.

## 동아리 배포 인수인계 (후속 구현)

[공유 배포 기준](../docs/deployment.md)을 따릅니다. `container-1` 안에서 Service 8000 → 컨테이너 8001로 연결하고, 내부 `/api/config`, `/api/chat`, `/healthz`는 유지합니다. Nginx가 외부 `/container-1` prefix를 처리합니다. 공개 ALB의 AI API는 차단하고 비공개 port-forward로 진단합니다.

`MCP_SERVER_URL=http://kubernetes-mcp:8000/mcp`를 주입하고 `TARGET_NAMESPACE`는 MCP/RBAC와 일치시킵니다. 키는 `copilot-llm` Secret의 `OPENAI_API_KEY`만 secretKeyRef로 주입하는 설계이며 실제 키·권한·외부 LLM 연결은 별도 확인합니다.

동시 분석 1개와 초과 429는 추가 구현 대상입니다. code/body/fixture를 공유 계약과 함께 확정해야 하며, 현재 9종 공통 오류가 이미 429를 지원한다고 가정하지 않습니다.
