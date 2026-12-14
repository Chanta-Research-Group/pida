# Pida CLI 명령어 기준

실행 파일은 `pida`다. 소스에서 빌드한 직후에는 `node dist/cli.js`로 대체할 수 있다.
`pida help`, `pida --help`, `pida -h`로 아래 목록을 확인한다.

[시작 메뉴와 설정 및 운영](OPERATOR-SETTINGS.ko.md)에서 화면별 사용법을 확인한다. `pida menu`의 기본 작업공간은 현재 폴더 아래 `my-agent`다.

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
  pida dual CPU_ID NPU_ID [directory]                     Run a local inference pair from JSON stdin
  pida harness new PROFILE                                Start external analysis from stdin
  pida harness resume PROFILE REF                         Continue external analysis from stdin
  pida init [directory]                                   Create config, private .env and sample tool
  pida menu [directory]                                   Choose Web, TUI, server or diagnostics
  pida setup [directory] [--no-open]                      Initialize and open easy model setup
  pida configure [directory] [--terminal | --no-open]     Configure the model provider
  pida start [directory] [--open]                         Serve web UI and API with saved conversations
  pida shell [directory]                                 Open independent PowerShell panes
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

Windows에서 저장소의 `.\pida-shell.cmd`를 실행하거나 빌드 후 `node dist/cli.js shell ./repo`로 기존 폴더를 연다. 설치형은 `pida shell ./repo`를 쓴다.
첫 PowerShell에 `opencode` 입력 → Ctrl+G 다음 n → 새 PowerShell에 `omp` 입력. 같은 명령도 반복 가능하며 최대 네 패널이 각자 입력을 받는다.
각 패널은 같은 시작 폴더를 사용한다. 파일 충돌을 피하려면 각 셸에서 다른 worktree로 이동한다.
셸은 사용자 권한과 환경을 그대로 사용한다. Pida 서버, 도구 승인, PIX 기록, 세션 간 전달은 거치지 않는다. `exit`로 셸을 종료하고 Ctrl+G 다음 r로 새로 시작한다.
PowerShell 7(pwsh)을 우선 사용하고 Windows에서는 기본 Windows PowerShell도 지원한다.
Windows에서 opencode, omp, pi가 ps1 스크립트로 해석되고 같은 위치에 cmd가 있으면 해당 셸 안에서만 cmd 별칭을 쓴다. 시스템 실행 정책과 프로필 파일은 변경하지 않는다. 외부 도구는 PATH에 별도 설치한다.

```sh
pida tui ./repo --panes
pida tui ./repo --panes --agents opencode,pi,omp
pida tui ./repo --panes --agents pi,pi
```

첫 명령은 선택 메뉴를 연다. LIST는 공백 없이 쉼표로 구분하며 같은 프로그램도 별도 프로세스로 최대 네 개까지 실행한다.
opencode, pi, omp, pida, powershell을 선택할 수 있다. 마지막에 연 패널이 입력을 받는다.
일반 `pida tui`와 달리 외부 CLI만 실행할 때는 서버가 필요 없다. pida 패널은 해당 디렉터리에서 이미 실행 중인 서버에 연결한다.

| 메뉴 키 | 동작 |
| --- | --- |
| n | 독립 PowerShell 추가 |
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

- 실행 파일은 신뢰하는 PATH의 절대 디렉터리에서 찾는다. Pi는 PATH에 없으면 번들된 버전을 사용한다. Windows에서 o, p, m으로 직접 실행할 때는 .exe를 찾는다. .cmd 래퍼는 PowerShell 패널에서 실행한다.
- 각 프로그램은 별도 가상 터미널을 사용하고 동일한 작업 디렉터리, 운영자 환경과 파일 접근 권한을 공유한다. 동시 파일 수정과 저장소 충돌은 운영자가 관리한다.
- 패널을 닫으면 해당 프로세스에 종료를 요청한다. 외부 서비스와 자손 프로세스 종료는 보장하지 않는다. 종료 후 재접속, 자동 승인, 마우스 연동, 그래픽 출력은 지원하지 않는다. 중단된 대화를 복원하려면 각 CLI의 세션 기능을 사용한다.
- 입력과 화면은 Pida 위임 기록에 복사하지 않는다. 각 CLI 자체의 인증과 기록 정책은 적용된다.
- 이 모드는 선택 의존성 node-pty가 필요하다. Linux에서 네이티브 모듈을 빌드하려면 Node 헤더, Python 및 C++ 빌드 도구가 필요할 수 있다. 설치 후 `npm rebuild node-pty`로 다시 빌드한다. 검증 환경은 Linux와 Node 24다.

## CPU와 NPU에 연결한 두 모델 사용

각 모델을 실제 장치에 고정해서 별도 추론 서버로 먼저 실행한다. [세션 모델 설정](SESSION-PROVIDERS.md)의
`agentProviders` 예시에서 `local-a`에 CPU 서버, `local-b`에 NPU 서버의 주소와 실제 모델 ID를 넣는다.
포트는 예시다. 두 포트에 같은 모델을 올리거나 한 서버에서 서로 다른 모델 ID를 제공할 수도 있다.
장치 배치와 가속기에서 CPU로의 대체 실행 여부는 서버에서 확인한다.

`pida dual local-a local-b ./my-agent`는 첫 번째 ID를 CPU, 두 번째를 NPU로 사용한다.
표준 입력으로 UTF-8 JSON 한 건을 받고 표준 출력으로 JSON 한 건을 돌려준다. 예를 들어
Windows PowerShell에서 다음과 같이 실행한다.

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$task = @{
  mode = 'parallel'
  cpu = '다음 메모를 한 줄로 요약하세요. 오전에 점검했고 필터 교체는 내일 진행합니다.'
  npu = '다음 메모에서 후속 작업과 기한을 추출하세요. 오전에 점검했고 필터 교체는 내일 진행합니다.'
}
$task | ConvertTo-Json -Compress | node dist/cli.js dual local-a local-b ./my-agent
```

두 요청을 함께 시작한다. 각 서버는 자신에게 지정한 입력만 받는다. CLI는 양쪽이 끝난 뒤
`cpu`와 `npu`에 각각 `text`와 `attempt`를 반환한다. 한쪽이 실패해도 다른 쪽의 응답은 유지한다.
CLI 종료 코드 0은 결과를 출력했다는 뜻이다. 성공 여부는 각 `attempt.status`로 판단한다.
`ok`는 응답 형식을 통과했다는 뜻이며 모델이 작성한 내용은 검증이 필요하다.

### 근거를 먼저 선택하는 작업

| mode | 처리 방식 |
|---|---|
| `rules` | 구조화된 행의 문자열 필드가 where 조건을 모두 만족하는 행 ID를 입력 순서로 반환한다. 모델 호출은 없다. |
| `cpu` 또는 `npu` | 지정한 한쪽에만 원문을 보내 근거를 추출한다. |
| `selective` | CPU 결과가 유효하면 끝낸다. 누락, 잘못된 응답, 호출 실패, 검증 거절 시 원문과 질문만 NPU에 한 번 더 보낸다. |

정형 데이터라면 다음 JSON을 표준 입력으로 보낸다. 모든 일치 항목을 돌려주며 중복 ID나 빈 조건은 거절한다.
`rules`에서는 공통 CLI 문법상 ID 두 개를 받지만 설정이나 모델을 읽지 않는다.

```json
{"mode":"rules","where":{"item":"B","event":"stop"},"rows":[{"id":"L1","fields":{"item":"A","event":"stop"}},{"id":"L2","fields":{"item":"B","event":"stop"}}]}
```

서술형 데이터에서는 질문과 ID가 붙은 원문을 보낸다.

```json
{"mode":"selective","question":"B가 멈춘 근거는?","rows":[{"id":"L1","text":"A가 멈췄다."},{"id":"L2","text":"B가 멈췄다."}]}
```

모델 출력은 `{"evidence":[{"id":"L2","quote":"B가 멈췄다."}]}` 형식만 허용한다. 인용문이 해당 행에
실제로 포함되는지, ID가 유효하고 중복되지 않는지 검사한다. 그럴듯한 오선택까지 판별할 수는 없다.
`candidate`는 검증 대상이다. 대상 귀속, 순서, 단위와 분모를 확인하고 원문에서 수치를 다시 읽어
별도의 고정 계산 함수로 처리한다. `abstained` 또는 `cancelled`이면 수치 확정을 보류한다.
`attempts`에서 각 호출의 역할, 등록 ID, 설정 모델, 경과 시간(ms), 상태를 볼 수 있다.
명시적으로 취소하면 재시도하지 않는다. 원격 추론 서버에서 진행 중인 연산의 종료는 서버에 달려 있다.

### SDK에서 전경 응답과 업무 규칙 사용

```js
import { startLocalPair, runLocalPair } from "pida-core";

const routes = { cpu: "local-a", npu: "local-b", timeoutMs: 20000 };
const pending = startLocalPair("./my-agent", routes, {
  cpu: "Summarize the note: Item B stopped.",
  npu: "Extract the item ID from the note: Item B stopped."
});
console.log(await pending.cpu);
console.log(await pending.npu);

const task = {
  mode: "selective", question: "Which item B record mentions a stop?",
  rows: [{ id: "L1", text: "Item A stopped." }, { id: "L2", text: "Item B stopped." }]
};
const records = new Map([["L1", "A"], ["L2", "B"]]);
const result = await runLocalPair("./my-agent", {
  ...routes,
  validateEvidence: items => items.length === 1 && records.get(items[0].id) === "B"
}, task);
console.log(result);
```

`validateEvidence`는 호스트가 제공하는 동기 또는 비동기 함수다. 원문 대조를 통과한 후보의 복사본을 받는다.
명시적으로 true를 반환해야 채택한다. 함수가 예외를 던지면 작업을 중단한다. 이 검증은 SDK의 근거 선택 모드에만 적용된다.
검증 함수의 두 번째 인수는 AbortSignal이다. 검증에도 호출과 같은 길이의 별도 시간 제한이 적용된다. 검증이 지연되면 대기를 종료하며 실제 작업 중단은 검증 함수가 신호를 처리해야 한다.
두 SDK 함수 모두 옵션의 `signal`로 취소할 수 있다.

### 지원 범위

- 독립 실행형 텍스트 요청이다. 기존 에이전트 세션, 메모리, 도구, OCEL 기록을 사용하거나 변경하지 않는다.
  표준 출력에는 입력에서 가져온 내용이 포함될 수 있다.
- 등록된 OpenAI Chat Completions 형식의 비스트리밍 서버만 지원한다. 호스트는 127.0.0.1 또는 [::1]을 쓴다.
  HTTP는 설정의 allowInsecureHttp를 명시해야 한다. 인증은 해당 경로의 apiKeyEnv와 headersEnv에서 읽는다.
  주소 이동은 따르지 않는다. 요청 본문으로 서버나 임의의 실행 코드를 지정할 수 없다.
- 단일 추론은 선택한 경로만 설정하면 된다. parallel과 selective는 두 경로가 필요하다. 같은 주소와 같은 모델 ID의 조합은 거절한다.
  입력은 최대 64 KiB, 응답 본문은 호출별 256 KiB, 행은 512개, 근거는 64개까지다.
  모델별 문맥 길이에 맞게 입력을 준비한다. 시간 제한은 호출당 기본 30초이며 선택적 재시도에는 별도 제한이 적용된다.
