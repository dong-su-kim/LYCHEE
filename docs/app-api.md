# 리치 앱 API (1판)

리치 앱 같은 앱이 비밀번호 없이, 사용자가 허락한 권한만으로 리치(GitHub판) 사이트를 쓰는 방법입니다. 마스토돈 앱의 OAuth 흐름에 PKCE를 더한 모양입니다. 리치 lite는 지원하지 않습니다.

## 1. 연결 흐름

1. 앱이 `apiAppInfo`로 이 사이트가 앱 연결을 지원하는지 봅니다.
2. 앱이 검증값(verifier, 43~128자)을 만들고, 그 SHA-256을 Base64url로 바꾼 값(challenge, 43자)을 준비합니다.
3. 앱이 브라우저로 연결 화면을 엽니다.

   ```
   https://사이트/app/authorize?client=리치%20앱&scope=read+write:posts+push
       &redirect_uri=lychee://auth&state=임의값&code_challenge=…&code_challenge_method=S256
   ```

4. 사용자가 로그인(이미 했으면 건너뜀)하고 [허용]을 누르면 `redirect_uri?state=…&code=…`로 돌아옵니다. [거절]이면 `error=access_denied`입니다.
5. 앱이 5분 안에 `apiAppToken({ code, verifier, device })`를 부르면 앱 토큰(`la_…`)을 받습니다. 코드는 한 번만 쓸 수 있습니다.
6. 이후 모든 요청은 사이트 화면과 같은 `POST /api` `{"fn": "...", "args": [앱 토큰, ...]}`입니다.

돌아갈 주소는 앱 주소(`lychee://…` 같은 것)나 `https://`만 됩니다.

## 2. 권한

| 권한 | 허용하는 일 | 부를 수 있는 기능 |
| --- | --- | --- |
| `read` | 글, 타래, 알림, 프로필, 구분 읽기 | `apiBootstrap` `apiTimeline` `apiPoll` `apiThread` `apiNotifications` `apiUserPosts` `apiUnanswered` `apiBookmarks` `apiSavedThreads` `apiSavedIndex` `apiSavedCopy` `apiGetBot` `apiScheduled` `apiSearch` `apiGetNotify` `apiMediaInfo` `apiImportCount` `apiPlugins` |
| `write:posts` | 글 쓰기·고치기·지우기, 마음, 북마크, 타래 보관 | `apiCreatePost` `apiEditPost` `apiDeletePost` `apiLike` `apiBookmark` `apiSaveThread` `apiSaveThreadNote` `apiPinPost` `apiHideNotification` `apiClearNotifications` `apiMentionDone` `apiMentionDoneAll` `apiSchedulePost` `apiEditScheduled` `apiCancelScheduled` `apiPublishScheduled` `apiMediaTickets` `apiMediaRegister` `apiHelperTicket` `apiSetThreadAu` `apiSetPostEvent` `apiPluginCall` |
| `write:profile` | 프로필, 구분별 프로필, 내 꾸미기 고치기 | `apiUpdateProfile` `apiSaveAuProfile` `apiSaveMyTheme` |
| `push` | 이 기기로 알림 받기 | `apiSavePush` `apiDeletePush` `apiSavePushPrefs` `apiTestNotify` |

위에 없는 기능(비밀번호, 암호화 키, 사이트 관리, 플러그인 설치, 가져오기, 백업, 관리 계정)은 앱 토큰으로 부를 수 없습니다. 허락하지 않은 권한의 기능을 부르면 오류가 납니다. 각 기능의 인자와 돌려주는 값은 사이트 화면과 같습니다.

실시간 연결(`/ws`)도 앱 토큰으로 됩니다.

## 3. 연결 관리

- 사용자는 `https://사이트/app/connected`에서 연결된 앱을 보고 끊을 수 있습니다.
- 앱은 `apiAppRevoke(앱 토큰, 'self')`로 스스로 연결을 끊습니다(로그아웃).
- 비밀번호를 바꾸면 다른 기기의 로그인과 함께 앱 연결도 모두 끊깁니다.
- 앱 토큰은 10년 동안 유효하고, 사이트에는 해시만 저장합니다.

## 4. 기능 목록(새로 생긴 것)

| 기능 | 로그인 | 설명 |
| --- | --- | --- |
| `apiAppInfo()` | 없음 | `{ api: 1, scopes, authorize }` |
| `apiAppConsent(로그인 토큰, req)` | 사이트 | 연결 화면용. 요청 확인과 로그인한 사람 |
| `apiAppAuthorize(로그인 토큰, req)` | 사이트 | [허용]. `{ code, redirect }` |
| `apiAppToken({ code, verifier, device })` | 없음 | `{ token, scopes, user: { id, handle }, api }` |
| `apiApps(로그인 토큰)` | 사이트 | 연결된 앱 목록 |
| `apiAppRevoke(토큰, id 또는 'self')` | 사이트 또는 앱 | 연결 끊기 |

`req`는 `{ client, scope, redirect, challenge }`입니다.
