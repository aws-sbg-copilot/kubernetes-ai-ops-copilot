# CELLVERSE — Grow or Crash

FastAPI + WebSocket 서버와 HTML Canvas + JavaScript 화면으로 만든 단일 맵 멀티플레이 게임입니다. Copilot의 React UI와 별개이며, LLM·MCP·Kubernetes API를 호출하지 않습니다.

## 구현 범위

- 닉네임 입장, 공용 맵, PC 마우스/WASD/방향키 및 모바일 드래그 이동
- 일반·슈퍼·초슈퍼 영양분, 성장, 조각별 흡수, 상위 5명 랭킹
- 시작 화면의 게임 이용 방법 버튼과 키보드로 닫을 수 있는 설명 창
- 젤리처럼 움직이는 세포 외곽·핵·광택 표현 (시각 효과만 적용)
- 전체 맵·내 조각·상대·가시·슈퍼 영양분·현재 시야를 표시하는 미니맵
- 작은 세포가 숨을 수 있는 서로 다른 크기로 회전하는 톱니 9개, 큰 세포 분열 및 시간 경과 후 자동 합체
- Safari의 보이는 화면 영역 변화 대응, 16px 닉네임 입력, 작은 화면용 HUD
- 입장·재생성 시 3초 보호, 사망 후 버튼으로 같은 서버에서 부활
- 브라우저에 닉네임 저장, 게임 중 연결 종료 시 자동 재접속 및 같은 닉네임으로 새 게임 입장
- 서버에서 이동·충돌·질량 계산, 입력 검증, 연결·메시지 수 제한
- 설정으로 켜는 플레이어별 실험용 메모리 버퍼, 접속 종료 시 해제 및 할당 관련 로그
- 실제 메모리 사용량·한도·실험 버퍼 표시, 사용률 막대, 연결 종료 시 마지막 관측값 표시

**남은 작업:** Kubernetes에서 실제 OOMKilled 재현·복구 검증, 채택한 게임 배포 구조·경로의 Helm 연동, 공개 HTTPS/WSS, Copilot 통합. Docker 실행 방법은 아래에 있습니다. 실험용 메모리는 기본 비활성화이며, 켰을 때 접속자 수에 비례해 추가 메모리를 점유합니다.

## PC·모바일 함께 테스트하기 (기본 실행 방법)

Python **3.12 이상**을 사용합니다. 현재 검증 환경은 Python 3.13입니다. **아래 명령은 터미널마다 저장소의 `demo-app/` 폴더로 이동한 뒤 실행합니다.** PC와 휴대폰은 같은 사설 Wi-Fi/LAN에 연결합니다.

### 1. 최초 준비 — 이 PC에서 한 번만

**처음 프로젝트를 준비할 때만 가상환경을 만들고 패키지를 설치합니다. 매번 서버를 실행할 때 반복하지 않습니다.** 이미 이 작업을 했다면 2번부터 진행하세요.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt -c constraints.txt
```

`.venv`는 이 프로젝트 전용 Python과 라이브러리를 관리하는 폴더입니다. 터미널이나 서버를 종료해도 남아 있습니다.

- 새 PC·새 저장소 경로에서 준비하거나 `.venv`를 삭제했다면 위 준비 작업을 다시 합니다.
- 의존성 파일(`requirements*.txt`, `constraints.txt`)이 변경됐다면 기존 가상환경을 활성화한 뒤 **패키지 설치 명령만** 다시 실행합니다. 가상환경을 새로 만들 필요는 없습니다.

**두 번째 이후 테스트에서는**, `deactivate`로 나왔거나 새 터미널을 열었더라도 기존 `.venv`를 그대로 사용합니다. `demo-app/`에서 아래 명령으로 **다시 활성화만 하면 됩니다.** 가상환경 생성과 패키지 설치는 위 예외에 해당하지 않으면 반복하지 않습니다.

```bash
source .venv/bin/activate
```

이 명령만으로 서버가 실행되는 것은 아닙니다. **이어서 3·4번의 서버 실행 명령을 각 터미널에서 실행**하고 5번 주소로 접속하세요. 3·4번에 포함된 `source .venv/bin/activate`를 실행했다면 별도로 한 번 더 입력할 필요는 없습니다.

### 2. PC의 LAN IP 확인

macOS의 Wi-Fi 연결에서는 다음 명령으로 확인할 수 있습니다.

```bash
ipconfig getifaddr en0
```

아무것도 나오지 않으면 **시스템 설정 → 네트워크 → 연결 중인 Wi-Fi/이더넷 → 세부사항 → TCP/IP → IP 주소**에서 확인합니다.

아래 명령과 접속 주소의 **`<PC의 LAN IP>`를 꺾쇠(`<`, `>`)까지 포함해 자신의 PC에서 확인한 LAN IP로 바꿔 입력하세요.** Wi-Fi나 네트워크가 바뀌면 IP도 달라질 수 있습니다.

### 3. 매번 실행 — 터미널 1: 게임 서버

**가상환경 활성화 → 허용 주소 설정 → 게임 서버 실행** 순서입니다. `export`는 반드시 게임 서버를 실행할 **같은 터미널**에서 입력합니다. 이미 서버가 실행 중이면 `Ctrl+C`로 종료한 뒤 다시 실행하세요.

```bash
source .venv/bin/activate
export CELLVERSE_ALLOWED_ORIGINS='http://localhost:8080,http://127.0.0.1:8080,http://<PC의 LAN IP>:8080'
python -m uvicorn cellverse.server:app --host 0.0.0.0 --port 8000 --workers 1 --ws-max-size 512 --ws-max-queue 8
```

### 4. 매번 실행 — 터미널 2: 게임 화면

새 터미널도 `demo-app/` 폴더로 이동한 뒤 실행합니다. **가상환경 활성화는 터미널마다 필요하지만, 생성·패키지 설치는 반복하지 않습니다.**

```bash
source .venv/bin/activate
python -m cellverse.web --host 0.0.0.0
```

`--host 0.0.0.0`은 다른 기기의 접속도 받도록 서버를 실행하는 옵션입니다. **브라우저에 입력하는 접속 주소는 `0.0.0.0`이 아니라 PC의 LAN IP입니다.** 두 서버 모두 이 옵션이 필요합니다. `CELLVERSE_ALLOWED_ORIGINS`는 해당 주소에서 열린 게임 화면의 WebSocket 연결을 허용합니다.

### 5. PC·휴대폰에서 접속

- **휴대폰:** PC와 같은 Wi-Fi에서 `http://<PC의 LAN IP>:8080`으로 접속합니다. `<PC의 LAN IP>`는 꺾쇠까지 실제 PC의 LAN IP로 바꿉니다.
- **PC:** 휴대폰과 같은 LAN IP 주소 또는 [http://127.0.0.1:8080](http://127.0.0.1:8080)으로 접속합니다.

서로 다른 닉네임으로 입장하면 같은 게임을 플레이합니다. PC는 화면 중앙에서 마우스 커서 방향으로 이동하며, 중앙에 가까울수록 느려집니다. WASD/방향키도 지원합니다. 모바일은 화면을 누른 지점에서 드래그해 이동하고, 손을 떼면 멈춥니다.

기본 연결 설정은 현재 페이지의 호스트와 게임 포트 8000을 사용합니다. 휴대폰에서 PC의 LAN IP로 화면을 열면 게임 서버도 그 PC로 연결합니다. 접속되지 않으면 현재 IP·같은 Wi-Fi 연결·두 서버의 실행 상태·OS 방화벽·공유기의 기기 간 통신 제한을 확인합니다. 실제 iOS/Android 터치 조작은 기기에서 별도 검증해야 합니다.

게임 서버만 종료해도 이미 열린 화면과 별도로 실행 중인 정적 서버는 유지됩니다. 게임 중 연결이 끊기면 자동 재접속 안내가 나타나며, 게임 서버가 돌아오면 같은 닉네임으로 새 게임에 입장합니다. **입장 화면으로** 버튼을 누르면 재접속을 중단합니다. 닉네임은 입장 성공 시 이 브라우저의 `localStorage`에 저장되며, 페이지를 새로 열면 입력란만 채웁니다(자동 입장하지 않음). 브라우저가 저장을 차단해도 현재 페이지의 재접속은 동작합니다.

### 6. 테스트 종료

**터미널 1과 2에서 각각 `Ctrl+C`를 누르면 두 서버가 종료됩니다.** 서버에 저장된 게임 상태는 사라지며, 다음 실행 시 새로 시작합니다.

가상환경까지 빠져나오려면 각 터미널에서 실행합니다.

```bash
deactivate
```

`deactivate`는 선택 사항이며 서버 종료 명령이 아닙니다. 가상환경을 활성화한 채 둬도 서버가 계속 실행되거나 추가 자원을 쓰지는 않습니다. 다만 해당 터미널의 `python`·`pip`는 계속 `.venv`를 사용합니다. 터미널 창을 닫아도 가상환경 활성화는 끝납니다. `.venv` 폴더와 설치한 패키지는 유지되므로 다음 테스트에서는 **3~5번만 반복**하면 됩니다(IP가 바뀌었다면 2번도 확인).

정적 서버는 표준 라이브러리 기반 **로컬 개발용**입니다. 공개 배포의 웹 서버·TLS·프록시는 이후 DevOps 연동에서 준비합니다.

## Docker로 실행

이미지 1개로 게임 서버와 정적 서버를 모두 실행한다 (실행 명령만 다름).

```bash
docker build -t copilot-demo:dev .

# 터미널 1: 게임 서버 (기본 CMD, 8000)
docker run --rm --name demo-game -p 8000:8000 copilot-demo:dev

# 터미널 2: 정적 서버 (명령 덮어쓰기, 8080)
docker run --rm --name demo-web -p 8080:8080 copilot-demo:dev \
  python -m cellverse.web --host 0.0.0.0
```

- 정적 서버는 `--host 0.0.0.0`이 없으면 컨테이너 밖에서 접속할 수 없다 (기본값 `127.0.0.1`)
- non-root(UID 10001)로 실행

## 구조와 설계

```text
demo-app/
├── cellverse/game.py      # 순수 게임 규칙 및 메모리 상태
├── cellverse/server.py    # FastAPI, 게임 루프, WebSocket 세션
├── cellverse/memory.py    # 접속자별 유한한 실험 버퍼, 페이지 쓰기 및 해제
├── cellverse/telemetry.py # 자기 cgroup 또는 프로세스 RSS 읽기
├── cellverse/web.py       # 독립 정적 개발 서버 + 연결 설정 JSON
├── web/                  # 빌드·CDN 의존성 없는 HTML/CSS/JS
├── tests/                # 게임 규칙 및 WebSocket 계약 테스트
└── requirements*.txt / constraints.txt
```

브라우저는 방향만 보내고, 서버는 초당 20회 게임을 계산하고 초당 10회 상태를 보냅니다. 화면은 위치를 보간해 그립니다. 보간은 서버가 보낸 두 위치 사이를 부드럽게 표시하는 것이며 점수 판정을 바꾸지 않습니다. 큰 플레이어는 느리게 이동합니다. 분열 조각들은 전체 질량에 따른 같은 목표 이동속도를 공유하지만, 실제 속도에는 짧은 관성이 적용됩니다. 위치를 고정된 원형 슬롯에 강제로 옮기지 않고, 서로 멀어지면 당기고 너무 겹치면 밀어내는 힘과 감쇠로 무리를 유지합니다. 물리 계산은 최대 1/60초 단위로 나누며, 맵 경계에 닿으면 바깥 방향 속도만 없앱니다. 각 조각의 질량이 상대 조각의 1.25배 이상이고 충분히 겹쳐야 흡수하며, 보호 중인 플레이어는 먹거나 먹히지 않습니다. 마지막 조각을 잃으면 게임이 끝납니다. 랭킹은 모든 조각의 질량 합계이며, 플레이어 최대 질량은 40,000입니다.

일반 영양분은 +5, 황금색 슈퍼는 +50, 분홍빛 초슈퍼는 +200입니다. 기본 슬롯 360개 중 8개가 슈퍼(기존 6개에서 소폭 증가), 2개가 초슈퍼, 350개가 일반입니다. 일반·슈퍼는 즉시 새 위치에 생성되며, 초슈퍼는 먹힌 뒤 60초 동안 화면·미니맵·충돌 판정에서 제외됩니다. 이후 각 슬롯이 독립적으로 다시 나타나며, 초슈퍼는 최대 2개까지만 존재합니다. 따라서 초슈퍼 대기 중에는 보이는 영양분이 358~359개입니다. 톱니 아래에는 영양분이 생성되지 않습니다.

톱니는 반지름 24·32·42의 세 크기로 배치됩니다. 같은 크기 이하인 조각은 통과하고, 해당 톱니보다 큰 조각은 새로 접촉할 때 그 조각만 2개로 반분됩니다. 홀수 질량은 한 조각에 1을 더해 총 질량을 보존합니다. 다른 조각의 ID·질량·합체 대기는 그대로입니다. 이미 분열한 조각도 톱니보다 크면 다시 분열할 수 있습니다(전체 개수는 1→2, 한쪽 재분열 시 2→3). 분열 임계 질량은 각각 145·257·442입니다. 회전은 화면 표현이며 서버의 원형 충돌 영역은 변하지 않습니다. 플레이어당 최대 8조각이며 분열은 질량을 보존합니다. 새 조각은 부모 세포 근처에서 생겨 부모 속도와 약한 반대 방향 분열 충격을 이어받으며, 질량·질량 중심·운동량을 보존합니다(벽에 닿으면 경계 제한 적용). 하나는 부모 ID를 유지하고 다른 하나만 새 ID를 가집니다. 가장 늦게 분열한 조각의 30초 대기가 끝나면 서로 끌어당겨져 충분히 가까워진 조각부터 순차적으로 합쳐집니다. 따라서 합체 완료 시점은 30초보다 조금 늦을 수 있습니다. 모으기·합체는 서버가 처리하며, 합체 전에는 각 조각이 따로 먹힐 수 있습니다. 분열 후 시간에 따른 톱니 면역은 없습니다. 조각마다 닿아 있는 톱니 ID를 추적해, 같은 접촉이 유지되는 동안에는 추가 분열을 하지 않습니다. 생성 당시 톱니와 겹친 자식 조각도 벗어났다가 재접촉하면 즉시 다시 분열할 수 있고, 다른 톱니에 새로 닿아도 독립적으로 판정합니다. 따라서 한 번의 접촉이 다음 프레임마다 2→4→8로 연쇄 폭발하지 않습니다. 최대 8조각에 도달하면 추가 분열은 무시하며 조각이나 질량을 삭제하지 않습니다. 입장 보호 중에는 분열도 발생하지 않습니다.

상태는 프로세스 메모리에만 있습니다. **worker 1개·Replica 1개**를 사용해야 합니다. worker/Replica를 늘리면 서로 다른 맵이 됩니다. 서버 재시작 시 모든 게임 상태가 초기화됩니다. 정적 화면과 게임 서버는 별도 프로세스로 분리했으며, 실제 배포의 라우팅과 Pod 교체 방식은 아직 구현하지 않았습니다.

### 자동 재접속

- 한 번 입장한 뒤 연결이 끊기면 약 1→2→4→8초, 이후 최대 10초 간격으로 계속 재시도합니다. 여러 참가자의 동시 재접속을 줄이기 위해 대기 시간에 작은 무작위 차이를 둡니다.
- 설정 조회와 WebSocket 입장은 한 시도당 10초로 제한합니다. 처음 PLAY를 누른 입장 자체가 실패하면 입력 화면에서 오류를 표시하며, 사용자가 다시 PLAY를 누릅니다.
- 브라우저가 오프라인으로 판단하면 재시도를 멈추고 온라인 전환 시 즉시 다시 접속합니다. 페이지를 떠나면 기존 연결을 닫고, 뒤로/앞으로 돌아온 진행 중 게임은 다시 접속합니다. 모바일의 백그라운드 탭은 브라우저가 타이머를 늦출 수 있습니다.
- 정원 초과(1013)도 게임 중 재접속 과정에서는 계속 재시도합니다. 명시적인 프로토콜·입력 거부(1002/1003/1007/1008/1009)는 중단하고 설정 확인을 안내합니다. Origin 거부 등이 브라우저에 일반 연결 실패(1006)로 보일 때는 원인을 구분할 수 없어 계속 재시도할 수 있습니다.
- 재접속은 기존 세션 복원이 아닌 새 플레이어 입장입니다. 닉네임만 유지하고 점수·위치·조각은 초기화됩니다. 늦게 도착한 이전 연결의 메시지는 무시하고, 사용자가 입장 화면으로 돌아가면 예약된 재시도와 진행 중 설정 요청을 취소합니다.

화면은 연결 끊김·재접속 중·다시 연결됨을 표시하고, 끊어진 동안에는 마지막 메모리 관측값을 표시합니다. 연결 종료만으로 OOM이나 Kubernetes 복구를 확정하지 않습니다. 실제 브라우저와 서버 재시작을 통한 동작 확인은 아직 수행하지 않았습니다.

### 플레이어별 실험용 메모리

이 버퍼는 **장애 시연을 위한 의도적인 실험용 오버헤드**입니다. 게임에 필요한 메모리나 자연 발생한 메모리 누수가 아닙니다. 기본값은 `0`(할당 안 함)이며 게임 서버 설정 `CELLVERSE_PLAYER_MEMORY_MIB`로 접속자당 0~64 MiB를 지정합니다. 개발자 성장 메뉴(`CELLVERSE_DEV_MODE`)와는 별개입니다.

게임 서버를 종료한 뒤 `demo-app/`에서 아래와 같이 실행할 수 있습니다. 사용 중인 `CELLVERSE_ALLOWED_ORIGINS` 설정은 유지합니다.

```bash
source .venv/bin/activate
export CELLVERSE_PLAYER_MEMORY_MIB=24
python -m uvicorn cellverse.server:app --host 0.0.0.0 --port 8000 --workers 1 --ws-max-size 512 --ws-max-queue 8
```

`24`는 설정 방법을 보여주는 **예시**이며, 시연용 최종 할당량·Memory Limit·장애 발생 인원은 측정 후 결정합니다. 다시 끄려면 `export CELLVERSE_PLAYER_MEMORY_MIB=0`으로 변경하고 게임 서버를 재시작합니다. Docker 실행 시에는 게임 컨테이너의 `docker run` 옵션에 `-e CELLVERSE_PLAYER_MEMORY_MIB=24`를 추가합니다. 실제 OOM 실험은 메모리가 제한된 게임 컨테이너에서 별도 진행하며, 이번 구현에서는 실행하지 않았습니다.

- 닉네임을 검증한 뒤 `welcome`을 보내기 전에 플레이어별 버퍼를 한 번 할당합니다. 입장 전 대기·거부된 연결에는 할당하지 않습니다.
- [Python `mmap`](https://docs.python.org/3.12/library/mmap.html)의 익명 메모리 영역을 사용하고 모든 페이지에 직접 값을 씁니다. 주소 공간만 예약한 상태로 끝내지 않습니다. macOS·Linux 대상 구현이며 새 패키지는 필요하지 않습니다.
- 버퍼는 해당 WebSocket이 유지되는 동안 보관합니다. 흡수·분열·재생성·개발자 성장으로 추가 할당하지 않습니다. 연결 종료·잘못된 메시지·타임아웃 등의 세션 정리에서 `close()`로 메모리 매핑을 반환하고, 정상 서버 종료에서도 남은 버퍼를 정리합니다. 통신 없이 사라진 연결은 서버가 종료를 감지할 때까지 남을 수 있습니다.
- 재접속은 새 연결에 새 버퍼를 할당하며, 이전 연결은 서버가 종료를 감지한 뒤 정리합니다. 같은 닉네임을 여러 탭에서 쓰면 탭별로 서로 다른 플레이어와 버퍼를 가집니다.
- Python이 `MemoryError`/`OSError`를 반환하면 해당 입장을 close 1013으로 거절하고 플레이어를 정리합니다. 이를 OOMKilled로 표시하지 않습니다. 커널이 실제로 프로세스를 종료하면 Python의 정리 코드·마지막 로그 실행을 보장할 수 없습니다.

Uvicorn 기본 INFO 로그에는 다음 정보를 남깁니다. 닉네임과 버퍼 내용은 기록하지 않습니다.

```text
memory_experiment per_player_mib=24 max_players=32 enabled=True
player_memory_allocating players=2 per_player_mib=24 experiment_bytes=25165824
player_join players=2 experiment_buffers=2 experiment_bytes=50331648
player_leave players=1 experiment_buffers=1 experiment_bytes=25165824
```

위 로그는 **형식 예시**입니다. `player_memory_allocating`은 새 버퍼를 할당하기 전, `player_join`은 할당 성공 후입니다. `experiment_bytes`는 현재 보관한 실험 버퍼의 크기 합계이며, 서버 전체 RSS·컨테이너 사용량·Memory Limit이 아닙니다. 전체 메모리는 기본 서버·게임 상태·런타임 등의 영향을 함께 받으므로, 할당량만으로 정확한 OOM 인원을 예측하지 않습니다.

### 메모리·연결 상태 화면

입장 후 왼쪽 위 **서버 메모리** 패널에서 아래 내용을 표시합니다. 계측은 실험용 버퍼 설정과 별개로 항상 동작하며, 추가 설정이나 패키지 설치가 필요하지 않습니다.

- **사용량 / 한도 / 사용률 막대:** 서버 프로세스가 속한 cgroup에서 읽은 값입니다. Kubernetes에서는 일반적으로 게임 컨테이너의 범위입니다. 캐시와 같은 항목도 포함하므로 프로세스 RSS나 `kubectl top`과 동일한 수치라고 가정하지 않습니다.
- **접속 인원 / 실험 버퍼 / 1인당 할당량:** 실험 설정과 버퍼 합계이며, 위 실제 사용량과 구분합니다. 접속 인원과 버퍼는 계측 시점의 값입니다.
- **상태:** 수신 대기 → 실시간(75% 이상 주의, 90% 이상 높음) → 연결 종료 시 이전 값 → 재접속 후 새 관측값으로 전환합니다. 색상은 UI 기준이며 커널의 OOM 판정 기준이 아닙니다.

서버는 약 1초마다 계측하고, 최신 측정 결과를 기존 게임 `state`의 `telemetry` 필드에 포함합니다. 게임 프레임마다 운영체제 파일을 읽거나 클라이언트별 계측 작업을 만들지 않습니다. 계측은 게임 루프와 분리한 작업에서 수행합니다.

| 실행 환경 | 사용량 출처 | 한도 표시 |
|---|---|---|
| Linux cgroup v2 | `memory.current` | `memory.max` |
| Linux cgroup v1 | `memory.usage_in_bytes` | `memory.limit_in_bytes` |
| cgroup 조회 불가인 Linux | `/proc/self/status`의 현재 `VmRSS` | 확인 불가 |
| macOS 로컬 실행 | `/bin/ps`의 현재 프로세스 RSS, 0.5초 타임아웃 | 확인 불가 |
| 사용량 조회도 불가 | `—`, 측정 불가 | 확인 불가 |

자기 cgroup 경로는 `/proc/self/cgroup`과 `/proc/self/mountinfo`를 함께 읽어 찾습니다. 호스트 전체 cgroup 파일을 임의 대체값으로 사용하지 않습니다. `max` 또는 v1의 무제한 값을 읽으면 **제한 없음**, 읽을 수 없으면 **확인 불가**로 표시하며, 한도를 임의로 만들지 않습니다. RSS만 확인한 경우에는 cgroup 한도와 혼합해 사용률을 계산하지 않습니다. 보이는 cgroup 자체의 제한을 표시하며, 접근 불가한 상위 cgroup이나 노드 전체의 메모리 부족까지 설명하지는 않습니다.

연결 종료 시 패널과 안내창의 수치를 **이전 값 / 현재 값 아님**으로 표시하고 수신 후 경과 시간을 갱신합니다. 연결은 열려 있지만 새로운 측정값이 3.5초 이상 도착하지 않아도 **업데이트 지연**으로 표시합니다. 같은 측정값이 여러 게임 프레임에 반복돼도 최신 값으로 간주하지 않습니다. 재접속 직후에는 이전 값을 지우고 새 서버의 측정값을 기다립니다.

한도가 상향된 서버로 재연결되면 새 한도를 읽어 표시합니다. 다만 짧은 메모리 급증은 1초 계측 사이에 일어날 수 있어 종료 직전 값이나 빨간 표시를 반드시 볼 수 있는 것은 아닙니다. **화면의 연결 복구는 WebSocket 재연결을 뜻하며, OOMKilled 확인·운영자 조치 여부·Kubernetes 전체 정상화를 증명하지 않습니다.** 실제 OOM 진단은 기존 Copilot의 Kubernetes 조회 근거로 수행합니다.

출처: [Linux cgroup v2 메모리 인터페이스](https://docs.kernel.org/admin-guide/cgroup-v2.html), [cgroup v1 메모리 문서](https://docs.kernel.org/admin-guide/cgroup-v1/memory.html), [Apple ps 매뉴얼 원문](https://github.com/apple-oss-distributions/adv_cmds/blob/main/ps/ps.1). v1 문서는 오래된 내용을 포함하며 `usage_in_bytes`는 커널의 근사 계측값입니다. 이번 구현에서는 실제 브라우저·컨테이너 계측·OOM 실험을 실행하지 않았습니다.

## 설정

| 설정 | 기본값 | 적용 대상 |
|---|---|---|
| `CELLVERSE_DEV_MODE` | `0` (`0`/`1`만 허용) | `1`이면 모든 접속자에게 숨겨진 테스트 성장 메뉴 허용 |
| `CELLVERSE_MAX_PLAYERS` | `32` (2~64 허용) | 게임 서버의 연결 수 상한. 입장 전 연결도 포함 |
| `CELLVERSE_PLAYER_MEMORY_MIB` | `0` (0~64 정수) | 게임 서버 접속자당 실험용 메모리. 0이면 비활성화. 변경 후 서버 재시작 |
| `CELLVERSE_ALLOWED_ORIGINS` | `http://localhost:8080,http://127.0.0.1:8080` | 게임 서버가 허용하는 브라우저 Origin. 쉼표로 구분 |
| `CELLVERSE_BASE_PATH` | `/` | 화면 서버의 외부 게임 경로. 배포: `/container-1/game/`. 변경 후 화면 서버 재시작 |
| `CELLVERSE_WS_URL` | 빈 값 | 화면 서버의 설정 JSON에 제공할 WS 주소. 배포: `/container-1/game/ws`. 절대 WS URL도 지원 |
| `--game-port` | `8000` | 루트 로컬 실행에서 WS URL 미지정 시 사용하는 게임 포트. 배포 하위 경로에서는 현재 origin 사용 |
| `--host`, `--port` | `127.0.0.1`, `8080` | 정적 서버 바인딩 |

Origin 검사는 브라우저의 다른 사이트에서 접속하는 것을 제한할 뿐 인증 시스템은 아닙니다. Origin이 없는 테스트 클라이언트는 허용합니다. 닉네임은 1~16자, 제어 문자는 거부하며 DOM에는 `textContent`, Canvas에는 텍스트로만 표시합니다. 최대 메시지 512 bytes, 입장 대기 5초, 입력 없는 연결 30초, 입장 후 초당 최대 60개 메시지입니다. 느린 수신자는 최신 상태 1개만 대기시키고 개별 송신은 2초로 제한하여 다른 플레이어의 게임 루프를 막지 않습니다.

## 게임 전용 통신 계약 (protocol 2)

기존 `docs/contracts.md`의 Copilot HTTP/MCP 계약은 변경하지 않습니다. 아래는 CELLVERSE 전용 계약입니다.

1. `GET /healthz`: `{"status":"ok","players":2}`. 게임 서버의 프로세스 상태이며 Kubernetes 상태를 보장하지 않습니다.
2. `GET /game-config.json`: 정적 서버가 `{"ws_url":"","base_path":"/","game_port":8000}` 반환. `base_path`는 외부 경로이며 기본 루트 동작을 유지하는 추가 필드입니다.
3. `/ws` 연결 후 5초 내 입장 메시지를 전송합니다.

```json
{"type":"join","nickname":"세포"}
```

서버가 `{"type":"welcome","id":"서버가 생성한 ID","protocol":2,"features":{"dev_growth":false}}`를 반환합니다. 일반 모드에서 허용되는 클라이언트 메시지는 아래 두 가지입니다. 개발 모드 전용 성장 메시지는 문서 마지막의 별도 계약을 따릅니다.

```json
{"type":"input","dx":0.5,"dy":-0.2}
{"type":"respawn"}
```

`dx`, `dy`는 -1~1 사이 유한한 숫자이며 대각선 속도도 제한합니다. 클라이언트는 50ms 간격으로 방향을 보내고, 서버는 마지막 입력이 0.4초 이상 오래되면 이동을 멈춥니다. 클라이언트가 위치·질량을 지정할 수 없습니다. 살아 있을 때 `respawn`은 무시해 보호 시간 갱신을 방지합니다.

서버 `state` 필드:

| 필드 | 내용 |
|---|---|
| `type`, `tick` | `state`, 서버 시뮬레이션 순번 |
| `telemetry` | 처음 계측 전 `null`, 이후 아래 메모리 관측 객체. 약 1초마다 새 관측값으로 교체 |
| `world` | `width`, `height` |
| `players[]` | `id`, `name`, `color`, `x`, `y`, `mass`, `radius`, `alive`, `shield`, `eaten_by`, `merge_in`, `cells[]` |
| `cells[]` | 플레이어의 개별 조각: `id`, `x`, `y`, `mass`, `radius`, `origin_id` (부모 ID 또는 null) |
| `food[]` | `id`, `x`, `y`, `color` (색상 인덱스 0~5), `kind` (`normal`/`super`/`ultra`), `mass` |
| `hazards[]` | 가시 구조물: `id`, `x`, `y`, `radius` |
| `leaderboard[]` | 살아 있는 상위 5명의 `id`, `name`, `mass` |

`players[].x/y`는 조각들의 질량 가중 중심, `mass`는 총 질량, `radius`는 총 질량으로 환산한 카메라용 반지름입니다. 충돌·실제 렌더링은 `cells[]`의 개별 크기와 좌표를 사용합니다. `merge_in`은 남은 합체 대기 초(최솟값 0)입니다. 분열 시 한 조각은 기존 ID를 유지하고 다른 조각은 새 ID와 부모 `origin_id`를 가집니다. 합체 시 큰 조각의 ID를 유지하고 나머지는 제거합니다. 클라이언트는 조각 수나 분열·합체 시각을 정할 수 없습니다.

`telemetry` 필드:

| 필드 | 의미 |
|---|---|
| `sample_id`, `observed_at` | 프로세스 내 증가하는 관측 번호, UTC 관측 시각 |
| `source` | `cgroup_v2`, `cgroup_v1`, `process_rss`, `unavailable` |
| `usage_bytes`, `limit_bytes` | 사용량·한도 bytes. 확인 불가인 값은 `null` |
| `limit_status` | `limited`, `unlimited`, `unavailable` |
| `players` | 관측 시점 접속 플레이어 수(흡수된 연결도 포함) |
| `experiment_bytes`, `per_player_bytes` | 관측 시점 실험 버퍼 합계, 플레이어당 설정량 |

`telemetry` 추가는 기존 protocol 2에 선택 필드를 더하는 변경이며 입력 메시지·`welcome`·`/healthz`는 유지합니다. 예전 서버와 연결한 새 화면은 계측 수신 대기로 남고, 새 서버에 연결한 예전 화면은 추가 필드를 무시합니다. Copilot HTTP/MCP 계약에는 영향이 없습니다.

기존 protocol 1 화면과 호환되지 않으므로 게임 서버와 화면을 함께 갱신하고 브라우저를 새로고침합니다. Copilot HTTP/MCP 계약에는 영향이 없습니다.

잘못된 입력·Origin은 close 1008, 연결 정원 초과는 1013, 타임아웃·송신 실패는 1001을 사용합니다. Uvicorn이 프레임 크기를 먼저 차단하면 1009로 종료될 수 있습니다. 연결 종료는 브라우저가 OOMKilled를 확정할 근거가 아닙니다.

실험용 메모리 할당을 Python 수준에서 실패한 입장도 1013으로 종료합니다. 이 경우 `welcome`은 보내지 않습니다. 기존 게임 메시지·`/healthz` 응답과 Copilot HTTP/MCP 계약은 그대로 유지합니다.

## 테스트

```bash
python -m pytest -q
node --check web/app.js
node --check web/connection.mjs
node --check web/telemetry.mjs
# Node.js 18 이상, 추가 패키지 설치 없음
node --test tests/test_connection.mjs
node --test tests/test_telemetry.mjs
```

게임 규칙, 대각선 속도·경계·입력 유효성, 영양분, 보호 시간, 흡수·재생성, 두 WebSocket의 상태 공유·이동·연결 정리, 잘못된 메시지·Origin·정원·전송 빈도를 검증합니다. 실제 Kubernetes/OOM 및 공개 배포 검증은 다음 단계입니다.

`test_connection.mjs`에는 가짜 소켓·타이머를 이용한 재접속 지연, 복구 후 새 입장, 중단·오래된 응답 무시, 오프라인 전환, 설정 조회·입장 타임아웃, 거부 시 중단, 닉네임 저장 테스트를 추가했습니다. 이번 변경에서는 테스트 코드를 실행하지 않았습니다.

`test_memory.py`에는 기본 비활성화·설정 검증, 페이지별 쓰기, 중복 할당 방지, 접속·종료·재접속·재생성·거부 시 버퍼 수명, 할당 실패 및 정상 종료 정리 테스트를 추가했습니다. 가짜 매핑과 합성 오류를 사용하며 실제 OOM을 일으키지 않습니다. 요청에 따라 이 테스트와 실제 게임·메모리 측정은 실행하지 않았습니다.

`test_telemetry.py`에는 합성 cgroup 경로·마운트·한도·RSS fallback·계측 전송을, `test_telemetry.mjs`에는 사용률·임계 색상·한도 미확인·중복 관측·연결 종료·재접속·오래된 값 처리를 검증하는 코드를 추가했습니다. 요청에 따라 테스트는 실행하지 않고 문법 검사만 수행했습니다.

구현 참고: [FastAPI WebSocket 테스트 공식 문서](https://fastapi.tiangolo.com/advanced/testing-websockets/).

## 모바일 화면 검증

화면 루트를 `visualViewport`의 보이는 너비·높이에 맞추고 resize/scroll 변화를 반영합니다. Canvas 픽셀 해상도와 CSS 크기를 분리하며, 키보드가 올라오면 입장 폼 안에서 스크롤할 수 있습니다. 닉네임 입력 글꼴은 16px이며 입장 시 키보드를 닫습니다. 확대 접근성은 차단하지 않습니다. 노치·홈바 여백을 적용하고 미니맵과 점수판을 반대쪽 아래에 배치합니다.

참고: [VisualViewport](https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport), [화면 영역과 키보드](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/CSSOM_view/Viewport_concepts). 실제 iPhone Safari의 키보드·주소창·회전·터치는 기기에서 최종 확인해야 합니다.

이용 방법 창은 표준 `<dialog>`를 사용해 포커스를 창 안에 유지하며 닫기 버튼·Escape로 닫습니다. 참고: [HTML dialog](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog). 시스템의 모션 줄이기 설정에서는 젤리 흔들림과 톱니 회전을 멈춥니다.

게임 구조 참고: [Miniclip Agar.io 공식 가이드](https://support.miniclip.com/hc/en-us/articles/4404685562641-How-to-start-playing-Agar-io). 공식 가이드는 한 세포를 둘로 나누는 분열과 여러 세포 제어를 설명합니다. 본 게임의 톱니 접촉당 2분열·최대 8조각·30초 합체는 프로젝트용 규칙이며 원작의 세부 바이러스 동작을 그대로 복제했다고 주장하지 않습니다.

## 숨겨진 개발자 성장 메뉴

게임 서버를 실행하는 터미널에서, 기존 서버를 Ctrl+C로 종료한 뒤 다음 값을 설정하고 평소 게임 서버 실행 명령을 다시 실행합니다. 웹 화면도 새로고침합니다.

```bash
export CELLVERSE_DEV_MODE=1
```

게임에 입장한 뒤 **내 점수 숫자를 2초 안에 5번 클릭/탭**하면 ‘세포 실험실’이 열립니다. PC·모바일에서 같은 동작을 사용합니다.

- **+1,000 성장:** 내 총 질량에 1000 추가. 가장 큰 조각이 성장합니다.
- **최대 크기:** 내 조각의 총 질량을 상한 40,000까지 증가시킵니다.
- 다른 플레이어·조각 개수·합체 타이머를 직접 바꾸지 않습니다. 성장 후 톱니·흡수 규칙은 평소대로 적용됩니다. 죽은 세포는 부활시키지 않습니다.
- 메뉴가 열린 동안 이동 입력은 0으로 보내며, 닫기 버튼·Escape로 돌아갑니다.

기본값은 꺼짐입니다. 다시 끄려면 `export CELLVERSE_DEV_MODE=0`으로 설정하고 게임 서버를 재시작합니다. 개발 모드를 켠 서버에서는 **접속자 누구나** 이 기능을 쓸 수 있습니다. 개인 관리자 인증 기능이 아니며, 정식 시연에서는 기본 모드를 사용합니다.

게임 전용 통신: `welcome.features.dev_growth`는 서버 설정에 따른 boolean입니다. 켜져 있을 때만 `{"type":"dev_grow","action":"boost"}` 또는 `{"type":"dev_grow","action":"max"}`를 허용합니다. 성장 대상은 항상 발신 연결의 플레이어이며, 클라이언트가 대상 ID·임의 질량을 지정할 수 없습니다. 일반 모드에서는 직접 메시지를 보내도 close 1008로 거부합니다. 기존 메시지 크기·빈도 제한도 적용합니다. Copilot HTTP/MCP 계약에는 영향이 없습니다.

## 움직임 변경: 코드만 반영, 실행 검증 대기

분열·이동을 속도/관성/감쇠 기반으로 바꾸고, 클라이언트 위치·크기 보간과 카메라 응답을 프레임 시간 기준으로 조정했습니다. 새 조각은 `origin_id`를 이용해 부모 화면 위치에서 부드럽게 이어집니다. 관련 회귀 테스트 코드도 갱신했지만 이번 변경에서는 사용자 요청에 따라 게임 서버·브라우저·pytest를 실행하지 않았습니다. 정적 문법 검사만 수행합니다. 이전 테스트 통과 기록은 이 물리 변경의 검증 결과가 아닙니다.

체감 조정 지점은 `cellverse/game.py` 상단의 `MOVE_RESPONSE`·`STOP_RESPONSE`(가속/정지 응답), `COHESION_STRENGTH`·`COHESION_DAMPING`(응집/흔들림 감쇠), `SPLIT_IMPULSE`(분열 벌어짐)입니다. 직접 플레이하면서 정지·방향 전환, 반복 분열, 30초 후 합체, 벽에서의 떨림을 확인합니다.

## 3·4주차 Infra 인수인계 — 채택 설계, 배포 검증 전

[공유 배포 기준](../docs/deployment.md)을 따릅니다. Namespace는 `container-1`, Deployment는 `demo-api`입니다. `demo-app/`은 소스 폴더 이름이며 리소스 이름과 구분합니다.

- 한 Pod에 두 컨테이너: 게임8000은 기본 CMD, 화면8080은 `python -m cellverse.web --host 0.0.0.0`. 같은 이미지를 사용하고 게임 worker/replica는1로 유지합니다.
- 외부 화면 `/container-1/game/`, 설정 JSON은 그 아래 `game-config.json`, WebSocket은 그 아래 `ws`입니다. Nginx가 내부 `/`, `/game-config.json`, `/ws`로 변환합니다. 화면 코드의 경로 지원과 로컬 자동 테스트는 아래 4-1 결과를 참고합니다. 실제 Nginx/ALB 배포 검증은 남아 있습니다.
- 자산·설정 요청은 game base를 반영하고 WS URL은 브라우저에서 접근 가능한 현재 origin의 경로를 사용합니다. Kubernetes 내부 DNS·포트8000을 브라우저 접속 주소로 사용하지 않습니다. Origin 허용값에는 경로를 넣지 않습니다.
- 공개 ALB는 게임만, 실제 유료 AI는 비공개 port-forward로 분리합니다. 외부 health는 Nginx, 내부 게임 생존 확인은 `/healthz`입니다.
- 정상 시작 목표는 max players8·실험 메모리off·개발 메뉴off입니다. 채택한 게임 자원은 request50m/64Mi, limit150m/192Mi, 화면은 request10m/32Mi, limit50m/64Mi입니다. 실측 최적값이 아닙니다.
- 접속자당 실험 메모리32Mi로 실제 OOM을 확인하는 절차는 해당 기능 구현·정상 메모리 측정 후 진행합니다. 과거 main의 기본 게임만으로 OOM 기능이 구현됐다고 가정하지 않습니다. Kubernetes `lastState.terminated.reason=OOMKilled`와 컨테이너별 restartCount를 직접 확인하고 연결 종료·137·재접속만으로 확정하지 않습니다.
- 실행 명령·포트·필수 env·health·자원 관측값·Mock/미검증 항목을 Infra에 전달합니다. 전체 차트·공개 경로·실제 OOM 성공은 아직 완료 항목이 아닙니다.


### 청중용 메모리 안내

메모리 패널에는 사용량·한도·사용률 막대·상태와 ‘N명 접속’, ‘Player당 24 MiB 사용’ 형식의 정보만 간단히 표시합니다. Player당 수치는 시연용 추가 할당량입니다. 설명 문단과 펼치기 버튼은 제거했습니다. 연결 종료·계측 지연 때는 이전 값 표시를 유지합니다. 이번 변경은 정적 검사만 수행하며 실제 화면은 사용자 확인 대상입니다.


## 4-1 배포 경로 지원 — Infra 전달 사항 (2026-11-18)

이번 요청에 따라 자동 테스트와 로컬 HTTP 검증을 수행했습니다. 위 섹션의 ‘테스트 실행 전’ 기록은 이전 작업 당시의 상태이며, 현재 결과는 이 섹션을 기준으로 합니다. 브라우저 직접 플레이·실제 Nginx·컨테이너·EKS·OOM 검증은 별도입니다. Helm과 다른 팀 컴포넌트는 변경하지 않았습니다.

### 경로 설정과 동작

외부 경로는 **화면 컨테이너**의 `CELLVERSE_BASE_PATH` 하나로 지정합니다. 환경변수를 HTML의 `<base>`와 설정 JSON에 반영하며, 자산·설정·홈 링크·WS 기본 주소를 같은 기준으로 만듭니다. `/container-1/game` 입력은 끝의 `/`를 붙여 정규화하며, 빈 값·상대 경로·URL·쿼리·경로 이동(`..`) 등 잘못된 값은 시작 시 거부합니다. 이미지 재빌드 없이 설정 변경과 화면 서버 재시작으로 적용할 수 있습니다.

| 모드 | BASE_PATH | WS_URL | 브라우저 연결 |
|---|---|---|---|
| 기존 로컬 | `/` (기본) | 빈 값 | 현재 호스트의 게임 포트8000, `/ws` |
| Nginx 뒤 배포 | `/container-1/game/` | `/container-1/game/ws` | 현재 origin의 같은 포트, 외부 `/container-1/game/ws` |

배포에서 WS_URL을 생략해도 BASE_PATH 뒤 `ws`를 사용합니다. 명시적인 절대 `ws://`·`wss://` 주소도 유지합니다. HTTP 화면은 WS, HTTPS 화면은 WSS를 사용하며 HTTPS→평문 WS는 거부합니다. 배포 모드에서는 내부 게임 포트8000을 브라우저에 붙이지 않습니다. 재접속도 매번 같은 외부 base 아래에서 설정을 다시 조회하고 새 연결을 만듭니다. 임시 캐시 우회 쿼리는 제거했으며 로컬 화면 서버는 `Cache-Control: no-store`를 유지합니다.

### 로컬 루트 실행 유지

기존 게임 서버 실행 방법은 그대로입니다. 화면 서버 터미널에서, 저장소 루트 기준:

```bash
cd demo-app
source .venv/bin/activate
export CELLVERSE_BASE_PATH=/
unset CELLVERSE_WS_URL
python -m cellverse.web --host 0.0.0.0
```

브라우저는 기존 `http://localhost:8080/` 또는 PC의 LAN IP 주소를 사용합니다. 모바일은 게임 서버의 ALLOWED_ORIGINS에 해당 LAN origin을 넣습니다. 나중에 로컬 실행으로 돌아올 때도 BASE_PATH와 WS_URL을 위처럼 초기화합니다.

### 배포 시 화면 컨테이너 설정·명령

Namespace `container-1`, Deployment `demo-api`의 **demo-web** 컨테이너에 아래 값을 넣습니다. 같은 이미지의 실행 명령만 바꾸며 새 패키지는 필요하지 않습니다.

```bash
export CELLVERSE_BASE_PATH=/container-1/game/
export CELLVERSE_WS_URL=/container-1/game/ws
python -m cellverse.web --host 0.0.0.0 --port 8080
```

**demo-game** 컨테이너는 내부 경로를 바꾸지 않습니다. 정상 실행의 env·명령은 다음과 같습니다. `<ALB호스트>`는 실제 공개 주소로 교체하고 꺾쇠는 제거합니다. Origin에는 경로를 넣지 않습니다. 공개 origin의 scheme/port도 실제 접속 주소와 일치시킵니다.

```bash
export CELLVERSE_ALLOWED_ORIGINS='http://<ALB호스트>,http://localhost:8080,http://127.0.0.1:8080'
export CELLVERSE_MAX_PLAYERS=8
export CELLVERSE_PLAYER_MEMORY_MIB=0
export CELLVERSE_DEV_MODE=0
python -m uvicorn cellverse.server:app --host 0.0.0.0 --port 8000 --workers 1 --ws-max-size 512 --ws-max-queue 8
```

게임 서버와 화면 서버는 동일 Pod의 두 컨테이너이며 게임 replica/worker는1입니다. 내부 게임 생존 확인은 `/healthz`입니다. 정적 화면은 내부 `/`에서 응답합니다. 경로와 무관한 메모리 실험·사용량 설정은 기존 계약을 유지합니다.

### Nginx 연동 조건 — 이번 작업에서 구현하지 않음

| 브라우저 요청 | 전달할 내부 요청 |
|---|---|
| `/container-1/game/` | demo-web:8080 `/` |
| `/container-1/game/style.css`, `app.js`, `*.mjs` | demo-web:8080 `/style.css`, `/app.js`, `/*.mjs` |
| `/container-1/game/game-config.json` | demo-web:8080 `/game-config.json` |
| `/container-1/game/ws` | demo-game:8000 `/ws` |

`/container-1/game`는 끝의 `/`가 있는 외부 주소로 redirect합니다. HTML의 base는 외부 주소이므로, **배포 BASE_PATH를 설정한 상태에서 화면8080에 직접 접속하는 방식은 전체 동작 검증이 아닙니다.** prefix를 제거하는 gateway를 통해 접속해야 합니다. WS Upgrade/Connection 헤더·HTTP1.1·timeout·동일 origin·정적 모듈 MIME·ALB 라우팅은 Infra가 실제 Nginx와 배포 환경에서 확인해야 합니다. 게임 WS 요청을 화면의 SPA fallback으로 보내면 안 됩니다. 공개 API 차단·비공개 AI 분리는 공유 배포 문서를 그대로 따릅니다.

### 검증 결과

위의 “테스트를 실행하지 않음” 문구는 이전 기능별 작업 시점의 기록입니다. 이번 PR 전체 변경의 최종 로컬 검증은 아래 결과를 기준으로 합니다.

`demo-app/`에서 실행했습니다.

```bash
.venv/bin/python -m pytest -q
node --test tests/test_connection.mjs tests/test_telemetry.mjs tests/test_urls.mjs
```

- Python **129개 통과**: 기존 게임·소켓·메모리·계측 회귀 테스트 포함. 루트/배포 prefix의 HTML·CSS·JS·모듈·설정 응답을 127.0.0.1 임시 포트의 HTTP 서버와 테스트용 prefix 제거 프록시로 확인했습니다. 없는 자산은404, 잘못된 경로 설정은 시작 전 거부합니다.
- JavaScript **32개 통과**: HTTP/HTTPS→WS/WSS, LAN·로컬 포트, 배포 prefix·명시적 WS 주소, 설정 실패·취소, 같은 설정 경로를 사용하는 재접속을 검증했습니다. WS와 타이머는 테스트 대역을 사용합니다.
- 첫 제한 환경 실행에서는 loopback 포트 바인딩이 차단됐습니다. 허용된 로컬 테스트 실행으로 재검증했습니다. 기존 서버 포트8000/8080은 건드리지 않았습니다.
- 기존 의존성의 Starlette TestClient 관련 deprecation warning 1개가 있었으며 테스트는 통과했습니다. 이번 작업에서 의존성을 교체하지 않았습니다.
- **미검증:** 실제 Nginx WebSocket 프록시·canonical redirect, 브라우저/휴대폰의 배포 경로 플레이, 이미지 빌드/amd64 실행, 같은 Pod의 두 컨테이너, ALB/EKS 및 실제 OOM/복구. 테스트용 프록시 통과를 실제 배포 성공으로 간주하지 않습니다.

### 최신 main과의 배포 연동 차이

최신 main에는 `demo-game`과 `demo-web`의 별도 Deployment/Service 및 `copilot-demo` 이미지 이름을 사용하는 Helm 템플릿이 추가되어 있습니다. 현재 로컬 커밋은 이 변경을 보존하며 차트를 수정하지 않습니다.

공유 설계의 `demo-api` 한 Pod·두 컨테이너 배치와 외부 game 경로는 **추가 Infra 작업**입니다. 현재 Helm은 CELLVERSE_BASE_PATH·배포 WS URL·실험 메모리 env를 모두 주입하지 않으므로 새 코드만 merge한다고 ALB 경로/OOM 시연까지 자동 완성되지는 않습니다. 앱은 env를 주입하지 않으면 기존 루트 경로와 별도 로컬 게임 포트를 유지합니다.
