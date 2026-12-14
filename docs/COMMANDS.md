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
  pida terminal list [--json]                             List native programs without starting them
  pida terminal <opencode|codex|claude|grok|dsh> [directory]  Start a native CLI here
  pida init [directory]                                   Create config, private .env and sample tool
  pida menu [directory]                                   Choose Web, TUI, server or diagnostics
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

## 외부 CLI 설치 확인

`pida terminal list`는 PATH의 절대 경로에서 실행 파일을 찾는다. Windows에서는 .exe만 조회한다.
`pida terminal list --json`은 터미널 없이도 호출할 수 있다. 응답은 version 1과 terminals 배열이며
각 항목은 command, adapterId, available을 가진다. SDK의 listCodingTerminals()는 같은 배열을 반환한다.
available은 실행 파일 발견 여부만 나타낸다. 인증, 모델 연결과 위임 허가는 별도로 확인한다.

## 외부 CLI 직접 실행

```sh
pida terminal codex ./repo
pida terminal claude ./repo
pida terminal grok ./repo
pida terminal dsh ./repo
pida terminal opencode ./repo
```

현재 터미널을 설치된 프로그램에 넘긴다. 로그인, 승인, 대화 이력은 해당 프로그램이 관리한다.
운영자의 PATH와 환경 변수를 그대로 사용하므로 신뢰하는 설치 환경과 작업 디렉터리에서만 실행한다.
여러 개를 동시에 사용하려면 터미널 창이나 탭을 따로 연다. Pida는 화면을 읽거나 승인 입력을 대신하지 않는다.
에이전트가 분석을 위임할 때는 [별도 SDK 경로](ANALYSIS-DELEGATION.md)를 사용한다.

## Managed project commands

Trusted-host projects have `project_command_start`, `project_command_read`, `project_command_wait`, `project_command_cancel`, and `project_command_list`. Existing `project_shell` remains available for bounded foreground commands. The new commands reuse the installed Pi `createLocalBashOperations` / `createLocalPowerShellOperations` driver; no second model loop or replacement shell engine is introduced.

`start` returns a command ID after persisting admission. This is not a completion claim. The command owns its execution lifetime independently of an individual model turn or HTTP wait. A `waitTimeoutMs` only ends that wait; `deadlineMs` is a separate execution deadline that requests cancellation. Start requests can carry a host request ID to recover the same handle without executing again. Start the command in the foreground inside its managed shell; do not add `&`, daemonize it, or start an untracked server.

`read` returns `{ command, output }` with a caller-supplied byte offset and `nextOffset`. Every reader has its own cursor: UI polling does not consume model output. The default Pi driver combines stdout/stderr, so the result explicitly says `outputStream: combined`. Live tails are bounded, UTF-8 character boundaries are preserved, and completed large output can use the private output store. `lossy` reports missing observed bytes. Returned output is not automatically a verification result.

`cancel` returns `requested` and `stopping` while Pi is still settling. The final status distinguishes completion, nonzero exit, cancellation, execution deadline, interrupted host ownership, and unknown cleanup. `close()` requests cancellation of owned active commands and waits for settlement. If the driver fails to settle within the cleanup bound, the handle becomes `unknown`; this does not prove the process stopped. An individual wait's AbortSignal cancels only that wait.

Commands require `project:execute` to start/cancel and `project:read` to inspect. Every handle is bound to a principal and session. Model arguments cannot change the workspace, environment, executable backend, or command state directory. Provider/OAuth environment variables and shell startup injection variables are excluded from the inherited command environment. This is a trusted-host execution policy, not a filesystem sandbox.

Project file writes and foreground shell execution are blocked while a managed command is active or requires recovery. Host applications must apply the same guard to other mutators of the shared project, such as approved program proxies or project Git operations. They must also coordinate starting a command with their existing active-run lease; the command manager itself cannot discover unrelated host writers.

The bundled workspace connects those guards before effect admission for all changing tools, including extension/MCP/program tools. A later request in the same owned session can inspect or cancel its running command; other sessions cannot acquire the project run lease. Unknown command state blocks subsequent runs until explicit command recovery. Deletion and compaction/handoff of a session with active or unreconciled commands are rejected. Cancelling a workspace run also requests cancellation of its same-session commands when the principal has execution permission. Commands may outlive a normally completed model run, so inspect the command panel rather than inferring completion from the chat response.

The main workspace, Studio and agent job views include an owned command panel with independent output cursors. Authenticated HTTP/SDK methods list, read, cancel and acknowledge inspected command recovery. There is deliberately no HTTP start endpoint: launch stays in the existing authorized Pi tool/run path. A command recovery acknowledgment does not resolve an unrelated effect-ledger receipt.

On restart, an unfinished saved handle becomes `interrupted` with `COMMAND_PROCESS_LOST`, `directExited: unknown`, and `rangeExited: unknown`. It is never automatically re-executed, reattached by PID, or treated as completed. Cancellation/deadline/unknown outcomes require inspection before further managed project writes. After inspecting actual files and processes, the host recovery API can call `acknowledgeRecovery`; it requires `pida:recover` plus ownership and project execution permission and is not registered as a model tool. Acknowledgment does not change the recorded outcome or claim process termination.

## Actual executor capabilities

| Capability | Pi local backend |
| --- | --- |
| Bash / PowerShell command execution | Uses the installed Pi operations; PowerShell requires Windows and an installed executable |
| Direct command outcome | Exit code or explicit failure; never equated with independent verification |
| POSIX cancellation | Pi process-group kill, best effort; ordinary descendant cancellation is tested on Linux |
| Windows cancellation | Pi System32 `taskkill /F /T`, best effort; not runtime-tested here |
| Managed range exit proof | Unavailable; `rangeExited` remains `unknown` |
| PTY / interactive stdin / resize | Unsupported by this manager release; PTY requests are rejected before launch |
| Filesystem/network sandbox | Default is `none`; requested unsupported policies are rejected before launch |
| Resume running OS process after server restart | Unsupported; saved handle reports interrupted ownership |

Escaped process groups, detached descendants, or descendants retaining inherited pipes can exceed Pi's cleanup guarantees. The package does not claim Windows Job Objects, Linux cgroup ownership, native PTY isolation, or network confinement. A host-owned `ProcessExecutor` can implement an additional sandbox policy; Pida passes the policy to that selected adapter and never silently downgrades it. No optional native executor is installed by this patch. PTY remains rejected until a complete interactive handle contract is implemented even if a supplied adapter has an underlying PTY facility.

## Host integration

`createProjectTools(config, { commandStateDirectory, commandExecutor? })` returns `commands` alongside `tools` and `prompt` for trusted-host projects. Select a private directory under the workspace state root, register the returned tools for both main and agent runtimes, expose owner-checked command operations through the existing authenticated transport, and await `commands.close()` on workspace shutdown. Protect the command state directory from project file tools.

`createWorkspace()` performs this wiring automatically and exposes `commands` for trusted host embedding. A supplied `createWorkspace(directory, {commandExecutor})` selects the optional host adapter without changing the agent loop. A default project still uses Pi's local backend. Private command state stays under the selected workspace's state directory, including when the project is elsewhere.

The manager's host methods are `start`, `read`, `wait`, `cancel`, `list`, `acknowledgeRecovery`, `capabilities`, `hasActive`, `hasRecoveryRequired`, `assertCanMutate`, and `close`. `capabilities()` describes the selected backend and the manager's actual exposed functionality. The in-process adapter is selected by trusted host code; no model-supplied module import is supported.

Focused tests use real Node commands through Pi for long execution, wait/deadline separation, owner and permission checks, provider-environment exclusion, UTF-8 output, ordinary POSIX descendant cancellation, shutdown, actual host SIGKILL and interrupted restoration, plus a scripted Pi model flow that calls start/wait/read. Native Windows execution, escaped-descendant containment, PTY, and sandbox enforcement are not validated by those tests.
