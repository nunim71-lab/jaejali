// 네이버 카페 글쓰기 API 클라이언트
//
// 네이버 카페는 "네이버 아이디로 로그인"으로 받은 토큰으로 글을 씁니다.
// 웹 화면의 [네이버 로그인] 버튼으로 한 번 로그인하면 토큰을 파일에 저장해 두고,
// 만료되면 자동으로 갱신합니다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const AUTH_URL = 'https://nid.naver.com/oauth2.0/authorize';
const TOKEN_URL = 'https://nid.naver.com/oauth2.0/token';
const API_URL = 'https://openapi.naver.com/v1/cafe';

export class NaverError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'NaverError';
    this.status = status;
    this.code = code;
  }
}

// NAVER_CLIENT_ID가 없으면 네이버 카페는 사용하지 않는 것으로 보고 null 반환
export function loadNaverConfig(env = process.env, { baseUrl = 'http://127.0.0.1:3000' } = {}) {
  const config = {
    clientId: (env.NAVER_CLIENT_ID || '').trim(),
    clientSecret: (env.NAVER_CLIENT_SECRET || '').trim(),
    clubId: (env.NAVER_CAFE_CLUB_ID || '').trim(),
    menuId: (env.NAVER_CAFE_MENU_ID || '').trim(),
    redirectUri: (env.NAVER_REDIRECT_URI || `${baseUrl.replace(/\/+$/, '')}/naver/callback`).trim(),
  };
  if (!config.clientId) return null;
  const missing = [];
  if (!config.clientSecret) missing.push('NAVER_CLIENT_SECRET');
  if (!config.clubId) missing.push('NAVER_CAFE_CLUB_ID');
  if (!config.menuId) missing.push('NAVER_CAFE_MENU_ID');
  if (missing.length) {
    throw new Error(`.env 파일에 ${missing.join(', ')} 값이 없습니다. README의 네이버 카페 설정을 확인하세요.`);
  }
  return config;
}

// 카페 게시판 주소에서 카페 번호(clubid)와 게시판 번호(menuid)를 찾음
// 예: https://cafe.naver.com/f-e/cafes/12345678/menus/3
//     https://cafe.naver.com/ArticleList.nhn?search.clubid=12345678&search.menuid=3
export function parseCafeBoardUrl(text = '') {
  const s = decodeURIComponent(String(text));
  const modern = s.match(/cafes\/(\d+)\/menus\/(\d+)/);
  if (modern) return { clubId: modern[1], menuId: modern[2] };
  const clubId = s.match(/clubid=(\d+)/i)?.[1];
  const menuId = s.match(/menuid=(\d+)/i)?.[1];
  return clubId && menuId ? { clubId, menuId } : null;
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// 일반 글(줄바꿈 포함)을 카페 본문용 HTML로 변환
export function toCafeHtml(message = '', link = '') {
  let html = escapeHtml(message).replace(/\r?\n/g, '<br>');
  if (link) {
    const safe = escapeHtml(link);
    html += `${html ? '<br><br>' : ''}<a href="${safe}">${safe}</a>`;
  }
  return html;
}

// 제목이 없으면 본문 첫 줄로 제목을 만듦
export function makeSubject(title, message = '') {
  const subject = (title || '').trim() || message.trim().split(/\r?\n/)[0] || '';
  return subject.length > 60 ? `${subject.slice(0, 57)}...` : subject;
}

export class NaverCafeClient {
  constructor({ clientId, clientSecret, clubId, menuId, redirectUri, tokenFile, fetchImpl = globalThis.fetch }) {
    Object.assign(this, { clientId, clientSecret, clubId, menuId, redirectUri, tokenFile });
    this.fetch = fetchImpl;
    this.token = null;
  }

  authorizeUrl(state) {
    const url = new URL(AUTH_URL);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('state', state);
    return url.href;
  }

  async #tokenRequest(params) {
    const url = new URL(TOKEN_URL);
    for (const [k, v] of Object.entries({ client_id: this.clientId, client_secret: this.clientSecret, ...params })) {
      url.searchParams.set(k, v);
    }
    let data;
    try {
      const res = await this.fetch(url, { method: 'POST' });
      data = await res.json();
    } catch (err) {
      throw new NaverError(`네이버 서버에 연결할 수 없습니다: ${err.cause?.code || err.message}`, { status: 502 });
    }
    if (data.error || !data.access_token) {
      throw new NaverError(`네이버 로그인 실패: ${data.error_description || data.error || '알 수 없는 오류'}`, { status: 401 });
    }
    return data;
  }

  async #saveToken(data) {
    this.token = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || this.token?.refreshToken,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    };
    if (this.tokenFile) {
      await mkdir(path.dirname(this.tokenFile), { recursive: true });
      await writeFile(this.tokenFile, JSON.stringify(this.token, null, 2), { mode: 0o600 });
    }
  }

  async #loadToken() {
    if (this.token || !this.tokenFile) return this.token;
    try {
      this.token = JSON.parse(await readFile(this.tokenFile, 'utf8'));
    } catch {
      this.token = null;
    }
    return this.token;
  }

  // 로그인 후 네이버가 돌려준 code로 토큰 발급
  async handleCallback(code, state) {
    await this.#saveToken(await this.#tokenRequest({ grant_type: 'authorization_code', code, state }));
  }

  async isLoggedIn() {
    return Boolean((await this.#loadToken())?.refreshToken);
  }

  async #accessToken() {
    const token = await this.#loadToken();
    if (!token?.refreshToken) {
      throw new NaverError('네이버 로그인이 필요합니다. 화면의 [네이버 로그인] 버튼을 눌러주세요.', { status: 401 });
    }
    if (Date.now() > token.expiresAt - 60_000) {
      await this.#saveToken(await this.#tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken }));
    }
    return this.token.accessToken;
  }

  async postArticle({ title, message = '', link = '' }) {
    const subject = makeSubject(title, message);
    const content = toCafeHtml(message, link);
    if (!subject || !content) throw new NaverError('카페에 올릴 제목과 내용을 입력하세요.');

    // 네이버 카페 API는 한글이 깨지지 않도록 제목/본문을 한 번 더 URL 인코딩해서 보내야 합니다.
    const body = new URLSearchParams({
      subject: encodeURIComponent(subject),
      content: encodeURIComponent(content),
    });
    const accessToken = await this.#accessToken();
    let res, data;
    try {
      res = await this.fetch(`${API_URL}/${this.clubId}/menu/${this.menuId}/articles`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body,
      });
      data = await res.json();
    } catch (err) {
      throw new NaverError(`네이버 서버에 연결할 수 없습니다: ${err.cause?.code || err.message}`, { status: 502 });
    }
    const result = data?.message?.result;
    if (!res.ok || !result) {
      const err = data?.message?.error || {};
      throw new NaverError(`네이버 카페 글쓰기 실패: ${err.msg || data?.errorMessage || `HTTP ${res.status}`}`, {
        status: res.status >= 400 ? res.status : 400,
        code: err.code || data?.errorCode,
      });
    }
    return { id: String(result.articleId ?? ''), url: result.articleUrl };
  }
}
