# 페이스북 게시 도우미

내가 쓰라는 대로 **페이스북 페이지**에 글을 대신 올려주는 앱입니다.
페이스북 공식 Graph API를 사용하며, 외부 라이브러리 없이 Node.js만으로 동작합니다.

- 웹 화면에서 글 작성 → 바로 게시 또는 예약 게시
- 링크, 사진(파일 업로드 또는 이미지 URL) 첨부
- 예약된 게시물 목록 보기 / 취소
- 터미널(CLI)에서 한 줄로 게시

> ⚠️ **개인 프로필에는 올릴 수 없습니다.**
> 페이스북은 2018년부터 API로 개인 타임라인에 글을 쓰는 기능(`publish_actions`)을 없앴습니다.
> 공식적으로 자동 게시가 가능한 곳은 **내가 관리하는 페이지**뿐입니다.
> 아이디/비밀번호로 로그인해 브라우저를 자동 조작하는 방식은 페이스북 약관 위반이라 계정이 정지될 수 있어 지원하지 않습니다.
> 개인 프로필처럼 쓰고 싶다면 내 이름으로 페이지(“공개 프로필”)를 하나 만드는 방법을 권장합니다.

## 1. 준비물

- Node.js 20.12 이상
- 글을 올릴 페이스북 **페이지** (내가 관리자여야 함)

## 2. 페이스북 앱 만들고 토큰 받기

1. <https://developers.facebook.com/apps> 에서 **앱 만들기** → 사용 사례로 “페이지 관리(Manage everything on your Page)”를 선택합니다.
2. [Graph API 탐색기](https://developers.facebook.com/tools/explorer/)를 엽니다.
   - 오른쪽 위에서 방금 만든 앱을 선택
   - 권한에 `pages_manage_posts`, `pages_read_engagement`, `pages_show_list` 추가
   - **Generate Access Token** → 페이스북 로그인 후 게시할 페이지에 권한 허용
3. 탐색기에서 `me/accounts` 를 조회하면 내 페이지 목록이 나옵니다.
   원하는 페이지의 `id` 가 **FB_PAGE_ID**, `access_token` 이 **FB_PAGE_ACCESS_TOKEN** 입니다.

### 만료되지 않는 토큰 만들기 (권장)

탐색기에서 받은 토큰은 1~2시간 뒤 만료됩니다. 오래 쓰려면:

1. [액세스 토큰 디버거](https://developers.facebook.com/tools/debug/accesstoken/)에 **사용자 토큰**을 붙여넣고 **Extend Access Token** → 60일짜리 사용자 토큰을 받습니다.
2. 그 토큰으로 다시 `me/accounts` 를 조회하면 나오는 **페이지 토큰은 만료되지 않습니다.** 이 값을 사용하세요.

> 토큰은 비밀번호와 같습니다. `.env` 파일은 깃에 올라가지 않도록 `.gitignore` 에 등록되어 있습니다.

## 3. 설정

```bash
cp .env.example .env
# .env 를 열어 FB_PAGE_ID, FB_PAGE_ACCESS_TOKEN 을 채웁니다
node src/cli.js --check     # "연결됨: 내 페이지 이름" 이 나오면 성공
```

## 4. 사용하기

### 웹 화면

```bash
npm start
# 브라우저에서 http://127.0.0.1:3000 접속
```

글을 쓰고 **게시하기**를 누르면 확인 후 페이지에 올라갑니다. **예약 게시**를 체크하면 원하는 시각(최소 10분 뒤)에 자동으로 올라갑니다.

기본적으로 내 컴퓨터에서만 접속됩니다. 휴대폰 등 다른 기기에서 쓰려면 `.env` 에서 `HOST=0.0.0.0` 으로 바꾸고 **반드시 `APP_PASSWORD` 를 설정**하세요.

### 터미널

```bash
node src/cli.js "오늘의 소식입니다!"
node src/cli.js "새 글 보러 오세요" --link https://example.com
node src/cli.js "오늘 찍은 사진" --image ./photo.jpg
node src/cli.js "내일 아침 공지" --at "2026-11-01T09:00"
node src/cli.js --scheduled
```

## 테스트

```bash
npm test
```

## 자주 나는 오류

| 메시지 | 원인 / 해결 |
| --- | --- |
| `Invalid OAuth access token` / `Session has expired` | 토큰 만료. 위의 “만료되지 않는 토큰 만들기”로 다시 발급 |
| `(#200) ... pages_manage_posts` | 권한 누락. 탐색기에서 권한을 추가하고 토큰 재발급 |
| `(#200) ... publish to this page` | 사용자 토큰을 넣었을 때. `me/accounts` 의 **페이지** 토큰을 사용 |
| 예약 시각 오류 | 예약은 지금으로부터 10분 이후여야 함 |

앱이 “개발 모드”여도 내가 관리하는 페이지에는 게시할 수 있습니다. 다른 사람의 페이지까지 관리하려면 Meta 앱 검수가 필요합니다.
