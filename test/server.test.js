import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

async function withServer(options, fn) {
  const server = createServer(options);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

const fakeClients = (log) => ({
  facebook: {
    postText: async (args) => { log.push(['facebook', args]); return { id: '1_2', scheduled: false }; },
    getPage: async () => ({ id: '1', name: '테스트 페이지' }),
  },
  naver: {
    postArticle: async (args) => { log.push(['naver', args]); throw new Error('네이버 로그인이 필요합니다.'); },
    isLoggedIn: async () => false,
    authorizeUrl: (state) => `https://nid.naver.com/oauth2.0/authorize?state=${state}`,
  },
});

test('posts to every selected target and reports each result', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log), password: 'secret' }, async (base) => {
    const denied = await fetch(`${base}/api/posts`, { method: 'POST', body: '{"message":"hi"}' });
    assert.equal(denied.status, 401);
    assert.equal(log.length, 0);

    const res = await fetch(`${base}/api/posts`, {
      method: 'POST',
      headers: { 'X-App-Password': 'secret' },
      body: JSON.stringify({ targets: ['facebook', 'naver'], title: '제목', message: 'hi' }),
    });
    assert.equal(res.status, 200);
    const { results } = await res.json();
    assert.deepEqual(results.facebook, { id: '1_2', scheduled: false, ok: true });
    assert.deepEqual(results.naver, { ok: false, error: '네이버 로그인이 필요합니다.' });
    assert.deepEqual(log.map(([t]) => t).sort(), ['facebook', 'naver']);
    assert.equal(log.find(([t]) => t === 'naver')[1].title, '제목');
  });
});

test('naver cannot be scheduled', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log) }, async (base) => {
    const res = await fetch(`${base}/api/posts`, {
      method: 'POST',
      body: JSON.stringify({ targets: ['naver'], message: 'hi', scheduleAt: new Date(Date.now() + 3600e3).toISOString() }),
    });
    const { results } = await res.json();
    assert.match(results.naver.error, /예약/);
    assert.equal(log.length, 0);
  });
});

test('status and naver login redirect', async () => {
  await withServer({ clients: fakeClients([]), password: 'pw', publicUrl: 'https://my-app.onrender.com/' }, async (base) => {
    const status = await (await fetch(`${base}/api/status`, { headers: { 'X-App-Password': 'pw' } })).json();
    assert.deepEqual(status.facebook, { connected: true, name: '테스트 페이지' });
    assert.deepEqual(status.naver, { connected: false });
    assert.equal(typeof status.build, 'number');
    assert.equal(status.setup.naverCallbackUrl, 'https://my-app.onrender.com/naver/callback');

    const bad = await fetch(`${base}/naver/login?ticket=wrong`, { redirect: 'manual' });
    assert.equal(bad.headers.get('location'), '/?naver=password');
    const noPw = await fetch(`${base}/api/naver/ticket`, { method: 'POST' });
    assert.equal(noPw.status, 401);
    const { ticket } = await (await fetch(`${base}/api/naver/ticket`, { method: 'POST', headers: { 'X-App-Password': 'pw' } })).json();
    const good = await fetch(`${base}/naver/login?ticket=${ticket}`, { redirect: 'manual' });
    assert.match(good.headers.get('location'), /^https:\/\/nid\.naver\.com\/.*state=[0-9a-f]{32}$/);
    const reused = await fetch(`${base}/naver/login?ticket=${ticket}`, { redirect: 'manual' });
    assert.equal(reused.headers.get('location'), '/?naver=password');

    const forged = await fetch(`${base}/naver/callback?code=x&state=forged`, { redirect: 'manual' });
    assert.equal(forged.headers.get('location'), '/?naver=failed');

    const page = await fetch(`${base}/`);
    assert.match(await page.text(), /게시 도우미/);
  });
});

test('settings can be saved from the screen', async () => {
  const saved = [];
  const saveSettings = async (values) => {
    if (!values.NAVER_CLIENT_SECRET) throw new Error('.env 파일에 NAVER_CLIENT_SECRET 값이 없습니다. README의 네이버 카페 설정을 확인하세요.');
    saved.push(values);
    return { facebook: null, naver: { clientId: values.NAVER_CLIENT_ID, clientSecret: 's', clubId: values.NAVER_CAFE_CLUB_ID, menuId: values.NAVER_CAFE_MENU_ID, isLoggedIn: async () => false } };
  };
  await withServer({ clients: { facebook: null, naver: null }, saveSettings }, async (base) => {
    const post = (body) => fetch(`${base}/api/settings`, { method: 'POST', body: JSON.stringify(body) });

    const badUrl = await post({ clientId: 'id', clientSecret: 's', cafeUrl: 'https://cafe.naver.com/mycafe' });
    assert.equal(badUrl.status, 400);
    assert.match((await badUrl.json()).error, /게시판 주소/);

    const missing = await post({ clientId: 'id', cafeUrl: 'https://cafe.naver.com/f-e/cafes/9/menus/2' });
    assert.equal((await missing.json()).error, 'NAVER_CLIENT_SECRET 값이 없습니다. 빈칸을 채워주세요.');

    const ok = await post({ clientId: 'id', clientSecret: 's', cafeUrl: 'https://cafe.naver.com/f-e/cafes/9/menus/2' });
    assert.equal(ok.status, 200);
    assert.deepEqual(saved[0], { NAVER_CLIENT_ID: 'id', NAVER_CLIENT_SECRET: 's', NAVER_CAFE_CLUB_ID: '9', NAVER_CAFE_MENU_ID: '2' });

    const settings = await (await fetch(`${base}/api/settings`)).json();
    assert.deepEqual(settings, { canSave: true, naver: { clientId: 'id', clubId: '9', menuId: '2', hasSecret: true } });
    const status = await (await fetch(`${base}/api/status`)).json();
    assert.deepEqual(status.naver, { connected: false });
  });
});
