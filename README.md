# pida

[시작 메뉴와 API 연결 설정](docs/OPERATOR-SETTINGS.ko.md) · Windows에서 `pida-menu.cmd` 실행 → Web UI 또는 TUI 선택 → **설정 및 운영** (Ctrl+K)

An agent harness with persistent workspaces, tool execution and model connections.

[Korean user guide](docs/USER-GUIDE.ko.md) | [CLI commands](docs/COMMANDS.md) | [Architecture](docs/ARCHITECTURE.md)

[Design proposal · Persona-led organization and external agent delegation (한국어)](docs/PERSONA-LED-DELEGATION.md)

## PersonaSubstrate

When PersonaSubstrate is installed in a Python environment on the host PATH, pida initializes a member store on each agent’s first run. To select a particular installation, set `PIDA_PERSONA_SUBSTRATE_PYTHON` to its absolute Python executable before starting pida. Each workspace, principal, agent and source gets its own persistent member identity. The model receives the member identifier and current control state. Goals and stored artifacts stay in the member store.

Without that installation, a standalone workspace uses local agent memory with an initially empty persona. An embedding host can supply a provider or a catalogue through the workspace API.
To connect an existing member store, an embedding host can return `createSubstratePersona(python, root, context, sourceId, { store, ownerId })` from its authorized provider factory. Supply an absolute store path and its registered owner UUID. A missing store or mismatched owner stops the run.


## PIX 0.5.2 integration

Batch, OCEL and profile workers require [this exact PIX snapshot](https://github.com/Chanta-Research-Group/PIX/commit/4d2ce87e78ae10e9bd9206d65a07961249162498).
Use a separate clean checkout with original line endings (Windows: clone with
`git -c core.autocrlf=false clone --no-checkout`, then check out that commit
with the same option). Keep Python caches outside it. Select the same commit
and source digest `eb6df524cb4cd42f8729a5ddfe84a59d4e5084f83006e8a914155c2065f806dd` in the host.
Run `PIDA_TEST_PIX_SOURCE=/absolute/path/to/PIX node --test test/pix-ocel-native.test.mjs`
after building. For exported runtime OCEL, use PIX
`OCDFGSpec(("Task",), tie_policy="source_sequence")` for equal point timestamps.
Run-local counters cannot order two simultaneous runs.
