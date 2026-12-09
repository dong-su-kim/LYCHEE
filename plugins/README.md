# 코드 플러그인 폴더

여기에 코드 플러그인을 하나씩 폴더로 넣습니다(`plugins/<id>/plugin.json`, `server.js`, `client.js`, `style.css`).
배포할 때 `tools/build-plugins.mjs`가 이 폴더의 코드 플러그인을 사이트에 함께 묶습니다.

- 설치: 저장소 → Actions → **플러그인 설치** → 카탈로그 id(예: `poll`)나 플러그인 폴더 주소를 넣고 Run workflow
- 빼기: Actions → **플러그인 지우기** → id
- 설정형 플러그인(봇 명령·테마)은 여기에 넣지 않고 사이트의 설정 → 플러그인에서 설치합니다.

플러그인 만드는 법은 README의 '플러그인' 장을 보세요.
