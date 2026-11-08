// 쓰레드(Threads) 글쓰기 API 클라이언트
//
// 메타 개발자 사이트에서 받은 쓰레드 액세스 토큰을 화면의 설정에 붙여넣으면 저장해 두고,
// 긴 토큰(60일짜리)은 오래되기 전에 자동으로 갱신합니다. 사진은 공개 인터넷 주소로만 받아서
// (이 앱은 내 컴퓨터 안에서만 돌아가므로) 지금은 글과 링크만 올립니다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://graph.threads.net';
const VERSION = 'v1.0';
export const MAX_TEXT = 500;            // 쓰레드 글 최대 글자 수
const DAY = 24 * 60 * 60 * 1000;
const REFRESH_AFTER = 7 * DAY;          // 마지막 갱신 후 일주일 지나면 갱신 (최소 하루 지나야 갱신 가능)

export class ThreadsError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'ThreadsError';
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ThreadsClient {
  constructor({ tokenFile, appSecret = '', fetchImpl = globalThis.fetch, wait = sleep, now = () => Date.now() }) {
    Object.assign(this, { tokenFile, appSecret, wait, now });
    this.fetch = fetchImpl;
    this.token = null;
  }

  async #call(pathname, { method = 'GET', params = {}, token } = {}) {
    const url = new URL(pathname.startsWith('/') ? `${API}${pathname}` : `${API}/${VERSION}/${pathname}`);
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, access_token: token })) {
      if (v === undefined || v === null || v === '') continue;
      if (method === 'GET') url.searchParams.set(k, v); else body.set(k, String(v));
    }
    let res, data;
    try {
      res = await this.fetch(url, method === 'GET' ? {} : { method, body });
      data = await res.json();
    } catch (err) {
      throw new ThreadsError(`쓰레드 서버에 연결할 수 없습니다: ${err.cause?.code || err.message}`, { status: 502 });
    }
    if (!res.ok || data?.error) {
      const e = data?.error || {};
      throw new ThreadsError(e.message || `쓰레드 요청 실패 (HTTP ${res.status})`, { status: res.status >= 400 ? res.status : 400, code: e.code });
    }
    return data;
  }

  async #load() {
    if (this.token || !this.tokenFile) return this.token;
    try {
      this.token = JSON.parse(await readFile(this.tokenFile, 'utf8'));
    } catch {
      this.token = null;
    }
    return this.token;
  }

  async #save(token) {
    this.token = token;
    if (!this.tokenFile) return;
    await mkdir(path.dirname(this.tokenFile), { recursive: true });
    await writeFile(this.tokenFile, JSON.stringify(token, null, 2), { mode: 0o600 });
  }

  async isConnected() {
    return Boolean((await this.#load())?.accessToken);
  }

  async username() {
    return (await this.#load())?.username || '';
  }

  // 화면에서 붙여넣은 토큰을 확인하고 저장. 앱 시크릿이 있으면 짧은 토큰(1시간)을 긴 토큰(60일)으로 바꿔 둠
  async connect(rawToken) {
    let accessToken = String(rawToken || '').trim();
    if (!accessToken) throw new ThreadsError('쓰레드 액세스 토큰을 붙여넣어 주세요.');
    let longLived = false;
    if (this.appSecret) {
      try {
        const ex = await this.#call('/access_token', { params: { grant_type: 'th_exchange_token', client_secret: this.appSecret }, token: accessToken });
        if (ex.access_token) { accessToken = ex.access_token; longLived = true; }
      } catch {
        // 이미 긴 토큰이면 바꿀 수 없다는 오류가 나므로 그대로 씀
      }
    }
    let me;
    try {
      me = await this.#call('me', { params: { fields: 'id,username' }, token: accessToken });
    } catch (err) {
      throw new ThreadsError(`토큰을 확인하지 못했어요: ${err.message}`, { status: 400 });
    }
    await this.#save({ accessToken, userId: me.id, username: me.username || '', savedAt: this.now(), refreshedAt: this.now(), longLived });
    return { username: me.username || '' };
  }

  async disconnect() {
    await this.#save(null);
  }

  // 긴 토큰은 60일이 지나면 끊기므로, 쓸 때마다 확인해서 일주일이 지났으면 갱신 (실패해도 일단 지금 토큰으로 진행)
  async #accessToken() {
    const token = await this.#load();
    if (!token?.accessToken) throw new ThreadsError('쓰레드 연결이 필요합니다. ⚙️ 설정에서 쓰레드 토큰을 넣어주세요.', { status: 401 });
    if (this.now() - (token.refreshedAt || 0) > REFRESH_AFTER) {
      try {
        const r = await this.#call('/refresh_access_token', { params: { grant_type: 'th_refresh_token' }, token: token.accessToken });
        if (r.access_token) await this.#save({ ...token, accessToken: r.access_token, refreshedAt: this.now(), longLived: true });
      } catch {
        // 갱신 실패(짧은 토큰 등) → 지금 토큰으로 시도하고, 그것도 안 되면 아래에서 오류
      }
    }
    return this.token.accessToken;
  }

  // 글 올리기: 컨테이너 만들기 → 게시. 게시 준비가 덜 됐으면 잠깐 기다렸다 다시 시도
  async post({ message = '', link = '' }) {
    const text = (message.trim() ? message : link).trim();
    if (!text) throw new ThreadsError('쓰레드에 올릴 글을 입력하세요.');
    if ([...text].length > MAX_TEXT) throw new ThreadsError(`쓰레드는 ${MAX_TEXT}자까지만 올릴 수 있어요. (지금 ${[...text].length}자)`);
    const token = await this.#accessToken();
    const container = await this.#call('me/threads', {
      method: 'POST',
      token,
      params: { media_type: 'TEXT', text, link_attachment: link && message.trim() ? link : undefined },
    });
    let published, lastErr;
    for (let i = 0; i < 5; i++) {
      try {
        published = await this.#call('me/threads_publish', { method: 'POST', token, params: { creation_id: container.id } });
        break;
      } catch (err) {
        lastErr = err;
        await this.wait(2000 * (i + 1));
      }
    }
    if (!published) throw new ThreadsError(`쓰레드 게시 실패: ${lastErr?.message}`, { status: lastErr?.status });
    let url;
    try {
      url = (await this.#call(published.id, { params: { fields: 'permalink' }, token })).permalink;
    } catch {
      // 주소를 못 가져와도 글은 올라감
    }
    return { id: published.id, url };
  }
}
