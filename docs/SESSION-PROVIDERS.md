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
