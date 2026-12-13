# Pida CLI 명령어 기준

실행 파일은 `pida`다. 소스에서 빌드한 직후에는 `node dist/cli.js`로 대체할 수 있다.
`pida help`, `pida --help`, `pida -h`로 아래 목록을 확인한다.

## 문법과 변경 규칙

- 기본 순서는 `pida 명령 [하위명령] 필수인자 [directory] [옵션]`이다. 단일 작업은 동사, 기능 묶음은 명사 뒤에 동사를 쓴다.
- 명령과 긴 옵션은 소문자와 하이픈으로 쓴다. 옵션 값은 공백으로 구분한다. 기존 명령과 같은 동작에는 기존 이름을 재사용한다.
- 실제 입력할 문자열은 소문자, 사용자가 채울 값은 ROOT, FILE, ID처럼 대문자로 적는다. 선택 디렉터리는 항상 [directory]로 표시하며 기본값은 현재 디렉터리다.
- 대괄호는 생략 가능, 꺾쇠 안의 선택지는 필수, 세로줄은 하나만 선택한다는 뜻이다. 괄호 자체는 입력하지 않는다. 공백이 있는 경로는 따옴표로 감싼다.
- 새 명령은 src/cli.ts의 처리 분기와 도움말에 함께 추가한다. 아래 목록을 동일하게 갱신하고 정상 실행과 잘못된 입력을 시험한다.
- 기존 명령의 인자 순서와 기본 동작을 유지한다. 불가피한 변경은 호환 방법과 이전 절차를 먼저 기록한다.
- 빌드 후 `node --test test/cli-contract.test.mjs`로 명령 목록과 도움말의 일치 여부를 확인한다.

## 명령 목록

```text
  pida help                                               Show this guide (--help or -h)
  pida harness new PROFILE                                Start external analysis from stdin
  pida harness resume PROFILE REF                         Continue external analysis from stdin
  pida init [directory]                                   Create config, private .env and sample tool
  pida setup [directory] [--no-open]                      Initialize and open easy model setup
  pida configure [directory] [--terminal | --no-open]     Configure the model provider
  pida start [directory] [--open]                         Serve web UI and API with saved conversations
  pida tui [directory] --panes [--agents LIST]            Open interactive CLI panes
  pida tui [directory] [--main] [--session ID | --new]    Open multi-agent or main workspace UI
  pida open [directory]                                   Open the UI with local authentication
  pida token [directory]                                  Explicitly print the local UI token
  pida programs scan ROOT                                 Discover declared repository programs without execution
  pida programs draft ROOT ID [directory]                 Write a callable proxy contract for a discovered candidate
  pida programs enable ROOT FILE [directory]              Pin a host-trusted program and grant its tool permission
  pida programs disable ID [directory]                    Disable a registered proxy (restart required)
  pida tools [directory]                                  List tool files without importing them
  pida tools enable FILE [directory]                      Approve a module (restart to load)
  pida tools disable FILE [directory]                     Disable a module (restart to unload)
  pida doctor [directory]                                 Validate config, credentials and module paths
  pida runs SESSION [directory]                           List captured run/operation IDs from a running server
  pida export SESSION RUN [directory] [--ocel | --jsonl]  Export OCEL 2.0, bundle or JSONL
  pida recovery SESSION [directory]                       Inspect main-session unknown effects
  pida recovery resolve SESSION EFFECT <applied|not_applied> [directory]  Record an inspected effect outcome
  pida unlock [directory]                                 Clear a lock only if its local process is gone
  pida browser enable [directory]                         Probe Chromium, then enable isolated UI checks
  pida project enable ROOT [directory] [--trusted-host]   Enable Pi project tools (flag enables host shell)
  pida project disable [directory]                        Disable project tools (restart required)
```

## 외부 분석

[프로필 설정 및 실행 예시](SESSION-PROVIDERS.md)를 참고한다. new와 resume 모두 표준 입력에서 요청을 읽는다.

## 여러 CLI를 한 화면에서 조작하기

```sh
pida tui ./repo --panes
pida tui ./repo --panes --agents opencode,pi,omp
pida tui ./repo --panes --agents pi,pi
```

첫 명령은 선택 메뉴를 연다. LIST는 공백 없이 쉼표로 구분하며 같은 프로그램도 별도 프로세스로 최대 네 개까지 실행한다.
opencode, pi, omp, pida를 선택할 수 있다. 마지막에 연 패널이 입력을 받는다.
일반 `pida tui`와 달리 외부 CLI만 실행할 때는 서버가 필요 없다. pida 패널은 해당 디렉터리에서 이미 실행 중인 서버에 연결한다.

| 메뉴 키 | 동작 |
| --- | --- |
| o / p / m / i | OpenCode / Pi / OMP / Pida 패널 추가 |
| 1~4 | 입력할 패널 선택 |
| z | 현재 패널 확대 또는 분할 화면으로 복귀 |
| [ / ] | 현재 패널의 이전 출력 또는 다음 출력 확인 |
| r | 종료되었거나 시작하지 못한 패널에서 프로그램 새로 실행 |
| x → y | 현재 패널 종료 확인 |
| q → y | 모든 패널 종료 확인 |
| Esc | 메뉴 또는 확인 취소 |

CLI 사용 중에는 Ctrl+G를 누르고 위 키를 누른다. Ctrl+G를 두 번 누르면 한 번을 CLI에 전달한다.
Ctrl+C는 현재 CLI로 전달한다. 창이 좁아지면 세로로 배치하고 높이도 부족하면 선택한 패널만 보여 준다.
다시 넓히면 다른 패널을 표시한다. 프로그램이 끝나면 마지막 화면과 종료 상태를 보존한다.

- 실행 파일은 신뢰하는 PATH의 절대 디렉터리에서 찾는다. Pi는 PATH에 없으면 번들된 버전을 사용한다. Windows에서는 외부 .exe를 찾으며 .cmd 래퍼는 지원하지 않는다.
- 각 프로그램은 별도 가상 터미널을 사용하고 동일한 작업 디렉터리, 운영자 환경과 파일 접근 권한을 공유한다. 동시 파일 수정과 저장소 충돌은 운영자가 관리한다.
- 패널을 닫으면 해당 프로세스에 종료를 요청한다. 외부 서비스와 자손 프로세스 종료는 보장하지 않는다. 종료 후 재접속, 자동 승인, 마우스 연동, 그래픽 출력은 지원하지 않는다. 중단된 대화를 복원하려면 각 CLI의 세션 기능을 사용한다.
- 입력과 화면은 Pida 위임 기록에 복사하지 않는다. 각 CLI 자체의 인증과 기록 정책은 적용된다.
- 이 모드는 선택 의존성 node-pty가 필요하다. Linux에서 네이티브 모듈을 빌드하려면 Node 헤더, Python 및 C++ 빌드 도구가 필요할 수 있다. 설치 후 `npm rebuild node-pty`로 다시 빌드한다. 검증 환경은 Linux와 Node 24다.
