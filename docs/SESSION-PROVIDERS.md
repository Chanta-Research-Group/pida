# 에이전트 세션별 모델 선택

Web의 **설정 및 운영** 또는 TUI의 **Ctrl+K → API 연결 추가 → 에이전트 연결로 저장**을 사용한다. 저장 후 새 에이전트에서 바로 선택할 수 있다. [사용 순서와 권한](OPERATOR-SETTINGS.ko.md)을 참고한다.

## 호스트가 사전 등록하는 경우

호스트가 직접 관리하려면 작업공간의 pida.config.json에 agentProviders를 추가한 뒤 서버를 재시작한다.
아래는 로컬에 두 OpenAI 호환 서버가 별도로 실행 중일 때의 설정 예시다. 실제 포트와 모델 ID로 바꿔야 한다.

```json
{
  "agentProviders": [
    {
      "id": "local-a",
      "provider": {
        "kind": "endpoint", "api": "openai-completions",
        "baseUrl": "http://127.0.0.1:1234/v1", "modelId": "model-a",
        "apiKeyEnv": "LOCAL_A_KEY", "authMode": "none", "allowInsecureHttp": true,
        "contextWindow": 8192, "maxTokens": 1024
      }
    },
    {
      "id": "local-b",
      "provider": {
        "kind": "endpoint", "api": "openai-completions",
        "baseUrl": "http://127.0.0.1:1235/v1", "modelId": "model-b",
        "apiKeyEnv": "LOCAL_B_KEY", "authMode": "none", "allowInsecureHttp": true,
        "contextWindow": 8192, "maxTokens": 1024
      }
    }
  ]
}
```

1. 멀티 TUI의 F3에서 새 에이전트를 만들고 이름과 기억 출처를 선택한다.
2. 세션 모델 선택 메뉴에서 작업공간 기본 모델 또는 등록한 ID를 고른다.
3. 다른 패널에 두 번째 에이전트를 연결한다. 같은 에이전트를 두 패널에서 열면 같은 모델을 쓴다.

SDK에서는 client.getAgentOverview()의 providerRoutes에서 ID와 모델명을 조회하고
client.createAgent({name: "분석", providerRef: "local-a"})로 선택한다. 모델 연결 주소나 인증 값을 생성 요청에서 받지 않는다.

- 등록 시 선택을 고정한다. 기존 에이전트와 기본 모델을 선택한 에이전트는 기존 작업공간 설정을 따른다.
- 등록한 ID의 대상이 사라지거나 설정이 변경되면 해당 에이전트의 새 실행을 차단한다.
  기존 설정을 복구하거나 새 에이전트를 만든다. 기존 세션을 다른 서버로 자동 전송하지 않는다.
- 인증이 필요하면 authMode를 api-key로 바꾸고 서로 다른 apiKeyEnv 변수를 환경 또는 비공개 .env에 설정한다.
  전역 UI에서 저장한 키는 이 목록에 주입하지 않는다. 네트워크 대상에는 HTTPS를 사용한다.
- 최대 32개 endpoint를 지원한다. providerConnector를 설정한 작업공간에는 목록을 함께 설정할 수 없다.
  이 기능은 서버를 기동하거나 장치를 자동 배정하지 않는다.

## 외부 코딩 에이전트 직접 실행

터미널에서 운영자가 분석 요청을 한 번씩 보낸다. F3 모델 목록과 별도로 동작한다.
OpenCode, Pi, Oh My Pi(omp) 중 사용할 CLI를 설치하고 전용 홈에서 인증과 모델 설정을 마친다.
아래처럼 체크아웃 외부의 개인 디렉터리에 프로필을 만든다. 경로는 절대 경로를 사용한다.

```json
{
  "kind": "opencode",
  "executable": "/opt/tools/opencode",
  "checkout": "/work/snapshot",
  "home": "/private/cli-home",
  "envKeys": ["OPENAI_API_KEY"]
}
```

```sh
printf '%s' '파서의 오류 처리 흐름을 분석해 주세요.' | pida harness new /private/profile.json
printf '%s' '앞서 찾은 경로의 테스트를 찾아 주세요.' | pida harness resume /private/profile.json "$REF"
```

첫 응답의 sessionRef 값을 REF에 넣는다. 이후에도 같은 값을 사용한다.
kind를 pi 또는 omp로 바꿀 때 해당 실행 파일도 지정한다. 선택 사항인 model에는
provider/model 형식으로 입력한다. 기본 환경은 HOME과 PATH다. 나머지는 envKeys에 명시한
변수만 전달한다. 키 값은 프로필에 넣지 않는다. 경로, 환경이나 설정을 바꾸면 새 세션을 사용한다.

- OpenCode는 plan과 명시적 세션 ID를 사용한다. Pi와 OMP는 세션마다 별도 디렉터리와 UUID를 쓰고 재개 전 이력 파일을 검사한다.
- 프로필 옆의 .sessions 접미사가 붙은 디렉터리와 전용 홈에는 민감한 대화와 실행 기록이 남을 수 있다. 운영자만 접근할 수 있게 관리한다.
- 사용자 입력은 최대 8,000자, 결과는 최대 12,000자다. 90초 초과, 불완전한 응답, 실행 중단 등으로 결과가 불명확하면 잠금을 유지한다. 해당 세션의 실제 실행 상태를 확인한다. 자동 재시도는 없다.
- 신뢰하는 프로필, 실행 파일, PATH와 고정된 읽기 전용 체크아웃을 사용한다. 파일 접근과 네트워크는 호스트에서 격리한다. CLI의 도구 옵션만으로 격리가 보장되지 않는다. 보고서는 검증 대기 상태로 반환한다.
- Linux에서 OpenCode 1.19.6, Pi 1.2.0, OMP 19.6.0을 대상으로 한다. 다른 버전이나 Windows용 실행 래퍼는 별도 검증이 필요하다.
- 빌드 후 OPENCODE_TEST_BIN, PI_TEST_BIN, OMP_TEST_BIN에 절대 경로를 지정하고
  `node --test scripts/check-harness.mjs`로 로컬 모의 모델과 실제 CLI의 두 턴을 시험한다.
  지정하지 않은 CLI는 건너뛴다. OMP의 스크립트 배포판은 PATH에 Bun이 필요하다.
