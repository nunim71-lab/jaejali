// 페이스북 Graph API 클라이언트 (페이지 게시 전용)
//
// 참고: 2018년 이후 페이스북은 API로 "개인 프로필" 타임라인에 글을 쓰는 기능을
// 막았습니다. API로 게시할 수 있는 곳은 내가 관리하는 "페이지"뿐입니다.

const MIN_SCHEDULE_SECONDS = 10 * 60; // 예약 게시는 최소 10분 뒤부터 가능

export class FacebookError extends Error {
  constructor(message, { status, code, subcode } = {}) {
    super(message);
    this.name = 'FacebookError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
}

// FB_PAGE_ID와 토큰이 둘 다 없으면 페이스북은 사용하지 않는 것으로 보고 null 반환
export function loadFacebookConfig(env = process.env) {
  const config = {
    pageId: (env.FB_PAGE_ID || '').trim(),
    accessToken: (env.FB_PAGE_ACCESS_TOKEN || '').trim(),
    graphVersion: (env.FB_GRAPH_VERSION || 'v23.0').trim(),
  };
  if (!config.pageId && !config.accessToken) return null;
  const missing = [];
  if (!config.pageId) missing.push('FB_PAGE_ID');
  if (!config.accessToken) missing.push('FB_PAGE_ACCESS_TOKEN');
  if (missing.length) {
    throw new Error(`.env 파일에 ${missing.join(', ')} 값이 없습니다. README의 설정 방법을 확인하세요.`);
  }
  return config;
}

// 예약 시각(Date, ISO 문자열, 유닉스 초)을 검증해 유닉스 초로 변환
export function toScheduleTimestamp(when, now = Date.now()) {
  if (when === undefined || when === null || when === '') return undefined;
  const date = typeof when === 'number' ? new Date(when * 1000) : new Date(when);
  if (Number.isNaN(date.getTime())) {
    throw new FacebookError('예약 시각 형식이 올바르지 않습니다.');
  }
  const seconds = Math.floor(date.getTime() / 1000);
  if (seconds - Math.floor(now / 1000) < MIN_SCHEDULE_SECONDS) {
    throw new FacebookError('예약 게시는 지금으로부터 최소 10분 이후여야 합니다.');
  }
  return seconds;
}

export class FacebookPageClient {
  constructor({ pageId, accessToken, graphVersion = 'v23.0', fetchImpl = globalThis.fetch }) {
    this.pageId = pageId;
    this.accessToken = accessToken;
    this.baseUrl = `https://graph.facebook.com/${graphVersion}`;
    this.fetch = fetchImpl;
  }

  async #request(path, { method = 'GET', params = {}, body } = {}) {
    const url = new URL(`${this.baseUrl}/${path}`);
    let init = { method };

    if (method === 'GET' || method === 'DELETE') {
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      url.searchParams.set('access_token', this.accessToken);
    } else if (body instanceof FormData) {
      body.set('access_token', this.accessToken);
      init.body = body;
    } else {
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') form.set(k, String(v));
      }
      form.set('access_token', this.accessToken);
      init.body = form;
    }

    let res;
    try {
      res = await this.fetch(url, init);
    } catch (err) {
      throw new FacebookError(`페이스북 서버에 연결할 수 없습니다: ${err.cause?.code || err.message}`, { status: 502 });
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new FacebookError(`페이스북 응답을 읽을 수 없습니다 (HTTP ${res.status}).`, { status: res.status });
    }
    if (!res.ok || data.error) {
      const err = data.error || {};
      throw new FacebookError(err.message || `페이스북 요청 실패 (HTTP ${res.status})`, {
        status: res.status,
        code: err.code,
        subcode: err.error_subcode,
      });
    }
    return data;
  }

  // 토큰이 유효한지, 어떤 페이지에 연결됐는지 확인
  getPage() {
    return this.#request(this.pageId, { params: { fields: 'id,name,link' } });
  }

  // 텍스트(+선택: 링크) 게시. scheduleAt을 주면 예약 게시
  async postText({ message, link, scheduleAt }) {
    if (!message?.trim() && !link?.trim()) {
      throw new FacebookError('올릴 글 내용이나 링크를 입력하세요.');
    }
    const scheduled = toScheduleTimestamp(scheduleAt);
    const params = { message, link };
    if (scheduled) {
      params.published = 'false';
      params.scheduled_publish_time = scheduled;
    }
    const data = await this.#request(`${this.pageId}/feed`, { method: 'POST', params });
    return { id: data.id, scheduled: Boolean(scheduled) };
  }

  // 사진 게시. image는 { url } 또는 { data: Buffer|Uint8Array, filename, contentType }
  async postPhoto({ message, image, scheduleAt }) {
    if (!image?.url && !image?.data) {
      throw new FacebookError('올릴 사진이 없습니다.');
    }
    const scheduled = toScheduleTimestamp(scheduleAt);
    const form = new FormData();
    if (message) form.set('caption', message);
    if (scheduled) {
      form.set('published', 'false');
      form.set('scheduled_publish_time', String(scheduled));
    }
    if (image.url) {
      form.set('url', image.url);
    } else {
      const blob = new Blob([image.data], { type: image.contentType || 'image/jpeg' });
      form.set('source', blob, image.filename || 'photo.jpg');
    }
    const data = await this.#request(`${this.pageId}/photos`, { method: 'POST', body: form });
    return { id: data.post_id || data.id, scheduled: Boolean(scheduled) };
  }

  // 예약된 게시물 목록
  async listScheduled() {
    const data = await this.#request(`${this.pageId}/scheduled_posts`, {
      params: { fields: 'id,message,scheduled_publish_time,created_time' },
    });
    return data.data || [];
  }

  deletePost(postId) {
    return this.#request(postId, { method: 'DELETE' });
  }
}
