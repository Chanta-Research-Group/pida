# pida-core 0.8.19-standalone.1

[시작 메뉴와 API 연결 설정](docs/OPERATOR-SETTINGS.ko.md) · Windows에서 `pida-menu.cmd` 실행 → Web UI 또는 TUI 선택 → **설정 및 운영** (Ctrl+K)

Pi 기반의 독립형 에이전트 실행 환경입니다. 기본 설정은 모의 모델과 pida의 로컬 메모리를 사용합니다. 세션, HTTP API, CLI, 웹 UI, 워크벤치, 권한 검사, 실행 이력과 명시적으로 등록한 도구를 지원합니다.

[CLI 명령어와 문법](docs/COMMANDS.md)

## 외부 CLI 패널

Windows에서 `.\pida-shell.cmd` 실행 → `opencode` 입력 → Ctrl+G 다음 n → `omp` 입력. 최대 네 개의 독립 PowerShell을 연다. 외부 도구는 PATH에 설치해야 한다. 다른 폴더는 빌드 후 `node dist/cli.js shell D:\repo`로 연다.

`pida tui ./repo --panes --agents opencode,pi,omp`로 세 프로그램을 한 화면에 연다.
Ctrl+G 다음에 숫자를 눌러 전환하고 z로 확대한다. [설치와 단축키](docs/COMMANDS.md)를 참고한다.

## 출처와 범위

[공개 pida 소스](https://github.com/Chanta-Research-Group/pida/tree/604a0e47501db42052374e359dc40eebae604b58)에서 필요한 파일을 선별해 새 Git 이력으로 구성했습니다. 이 버전은 사내 검토를 위한 독립 빌드이며 원본 프로젝트의 공식 릴리스와 구분됩니다. npm 공개 배포를 방지하도록 private 값을 true로 지정했습니다.

- 외부 기억 서비스 전용 Python 어댑터, 자동 탐색, 전용 OCEL 해석기와 스키마, 샘플 데이터, 관련 API 및 관리형 패키징을 제외했습니다. 초기화할 때 PC에 설치된 외부 기억 서비스를 자동으로 선택하지 않습니다.
- 기존 개인 작업공간의 상태와 인증정보를 복사하지 마세요. 새 디렉터리에서 초기화합니다. 이전 서비스에 연결된 에이전트와 세션은 이 버전으로 자동 이전되지 않습니다.
- 별도의 메모리 구현은 호스트가 명시적으로 제공하는 personaProvider 또는 personaSources로 연결할 수 있습니다. 별도 구현을 도입할 때는 그 구현의 권한과 라이선스를 다시 확인합니다.
- Schumpeter 관련 예제는 pida에 공개된 호스트 예제와 합성 테스트입니다. 선택적인 PIX 분석은 사용자가 별도로 준비한 엔진이 필요합니다. 두 프로젝트의 실행 엔진이나 모델 가중치는 포함하지 않습니다.
- 모델 제공자와 외부 도구를 설정할 수 있습니다. 네트워크 차단 정책이 필요하면 실행 환경에서 적용합니다. 이 빌드가 외부 통신을 일괄 차단하지는 않습니다.

## 가져오기와 확인

Git 번들을 받은 경우 파일이 있는 디렉터리에서 다음 명령으로 새 저장소를 만듭니다. 번들 복제 후 origin은 로컬 파일을 가리킵니다. 원격을 제거한 뒤 사내에 생성한 빈 저장소를 연결할 수 있습니다. ZIP으로 받은 경우 압축을 풀고 소스 루트에서 시작합니다.

```powershell
git clone ./pida-0.8.19-standalone.1.bundle pida-standalone
cd pida-standalone
git remote remove origin
git rev-list --all --count
```

최초 커밋 수는 1입니다. 원본 Git 이력과 CI 설정은 따라오지 않습니다. 업데이트도 같은 방식으로 검토한 변경만 가져옵니다.

Node.js 22.19 이상과 npm을 사용합니다. npm 의존성은 별도 설치합니다. 사내 레지스트리를 사용하는 경우 먼저 npm 설정과 잠금 파일의 기본 레지스트리 경로 처리 방식을 확인합니다. 다른 프로젝트의 의존성으로 설치하면 하위 버전이 달라질 수 있습니다. 여기서는 이 저장소 루트에서 npm ci로 설치한 조합을 사용합니다. 네트워크가 차단된 환경에서는 필요한 패키지가 미리 캐시되어 있어야 합니다. TypeScript의 플랫폼별 바이너리가 필요하므로 선택적 의존성을 일괄 제외하지 마세요.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run verify:standalone
npm run smoke:standalone
npm test
node dist/cli.js init ./my-agent
node dist/cli.js doctor ./my-agent
node dist/cli.js start ./my-agent --open
```

테스트는 임시 저장소, 로컬 포트 및 자식 프로세스를 사용합니다. Git과 Python 3을 준비합니다. 실제 PIX 통합 테스트는 별도 설정이 필요합니다. 실행 중인 서버를 종료하고 빌드하세요. 빌드와 테스트는 이전 dist 디렉터리를 지우고 다시 컴파일합니다.

초기 화면에서 LOT-001을 입력하면 모의 모델과 예제 도구를 확인할 수 있습니다. 실제 모델 연결은 [엔드포인트 설정](docs/COMPANY-ENDPOINTS.md)을 참고하세요. 모델 라이선스와 CPU 및 NPU 추론 서버는 별도 검토 대상입니다. 토큰, .env, 작업공간, 회사 데이터는 커밋하지 않습니다.

## 라이선스와 구성품

- [LICENSE](LICENSE)는 pida 본체의 MIT 라이선스입니다. 저작권과 허가 문구를 보존합니다.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)는 Pi, QuickJS, DeepSeek에서 가져온 출력 처리 코드, Superpowers 지침과 PIX 합성 자료의 출처를 기록합니다. [Superpowers MIT](packs/licenses/superpowers.txt) 및 [PIX Apache 2.0](licenses/PIX.txt) 원문을 동봉합니다.
- [npm 의존성 목록](docs/COMPONENTS.csv)과 [CycloneDX 1.5 SBOM](docs/npm.cdx.json)은 개발용 및 플랫폼별 선택 패키지를 포함한 npm 잠금 파일 기준입니다. 직접 포함된 코드와 예제의 출처는 고지 문서를 함께 확인합니다.
- node_modules, 브라우저, Git, Node.js, Python, 모델 파일은 배포물에서 제외했습니다. 설치된 의존성이나 바이너리를 묶어 배포할 경우 실제로 포함하는 구성품의 라이선스와 고지 의무를 다시 확인합니다.
- 검증 명령은 제거한 연결의 재유입, 필수 고지와 PIX 예제 해시, 잠금 파일과 SBOM 및 설치 패키지의 버전과 선언 라이선스를 검사합니다. 라이선스 분류는 공개된 메타데이터에 근거합니다. 사내 반입 승인은 조직의 별도 절차에 따릅니다.

[검증 결과와 미실행 항목](docs/VERIFICATION.ko.md)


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
