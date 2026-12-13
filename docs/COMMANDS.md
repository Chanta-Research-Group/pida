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
