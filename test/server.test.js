import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, browserOpener } from '../src/server.js';

async function withServer(options, fn) {
  const server = createServer({ lookupBoardName: async () => '', ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

const BOARDS = [{ clubId: '11', menuId: '1', name: '자유게시판' }, { clubId: '11', menuId: '2', name: '' }];

const fakeClients = (log, { naverFails = false } = {}) => ({
  facebook: {
    postText: async (args) => { log.push(['facebook', args]); return { id: '1_2', scheduled: false }; },
    postPhoto: async (args) => { log.push(['facebook-photo', args]); return { id: '1_3', scheduled: false }; },
    getPage: async () => ({ id: '1', name: '테스트 페이지' }),
  },
  naver: {
    clientId: 'cid',
    clientSecret: 'sec',
    boards: BOARDS,
    postArticle: async (args) => {
      log.push(['naver', args]);
      if (naverFails) throw new Error('네이버 로그인이 필요합니다.');
      return { id: '77', url: `https://cafe.naver.com/x/${args.menuId}` };
    },
    isLoggedIn: async () => false,
    authorizeUrl: (state) => `https://nid.naver.com/oauth2.0/authorize?state=${state}`,
  },
});

const post = (base, body, headers = {}) =>
  fetch(`${base}/api/posts`, { method: 'POST', headers, body: JSON.stringify(body) });

test('posts to every selected target and reports each result', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log, { naverFails: true }), password: 'secret' }, async (base) => {
    const denied = await post(base, { message: 'hi' });
    assert.equal(denied.status, 401);
    assert.equal(log.length, 0);

    const res = await post(base, { targets: ['facebook', 'naver:11:1'], title: '제목', message: 'hi' }, { 'X-App-Password': 'secret' });
    assert.equal(res.status, 200);
    const { results } = await res.json();
    assert.deepEqual(results.facebook, { id: '1_2', scheduled: false, ok: true, name: '페이스북 페이지' });
    assert.deepEqual(results['naver:11:1'], { ok: false, name: '네이버 카페 · 자유게시판', error: '네이버 로그인이 필요합니다.' });
    const naverCall = log.find(([t]) => t === 'naver')[1];
    assert.equal(naverCall.title, '제목');
    assert.equal(naverCall.menuId, '1');
  });
});

test('"naver" posts to every board, with photos', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log) }, async (base) => {
    const images = [{ name: 'a.jpg', type: 'image/jpeg', base64: Buffer.from('xyz').toString('base64') }];
    const { results } = await (await post(base, { targets: ['naver'], message: 'hi', images })).json();
    assert.deepEqual(Object.keys(results).sort(), ['naver:11:1', 'naver:11:2']);
    assert.equal(results['naver:11:2'].name, '네이버 카페 · 게시판 2');
    assert.equal(results['naver:11:2'].url, 'https://cafe.naver.com/x/2');
    for (const [, args] of log) {
      assert.equal(args.images.length, 1);
      assert.equal(args.images[0].data.toString(), 'xyz');
      assert.equal(args.images[0].filename, 'a.jpg');
    }
  });
});

test('too many photos are refused', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log) }, async (base) => {
    const images = Array.from({ length: 11 }, () => ({ name: 'a.jpg', type: 'image/jpeg', base64: 'AA==' }));
    const res = await post(base, { targets: ['naver'], message: 'hi', images });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /10장까지/);
    assert.equal(log.length, 0);
  });
});

test('naver cannot be scheduled', async () => {
  const log = [];
  await withServer({ clients: fakeClients(log) }, async (base) => {
    const res = await post(base, { targets: ['naver:11:1'], message: 'hi', scheduleAt: new Date(Date.now() + 3600e3).toISOString() });
    const { results } = await res.json();
    assert.match(results['naver:11:1'].error, /예약/);
    assert.equal(log.length, 0);
  });
});

test('status and naver login redirect', async () => {
  await withServer({ clients: fakeClients([]), password: 'pw', publicUrl: 'https://my-app.onrender.com/' }, async (base) => {
    const status = await (await fetch(`${base}/api/status`, { headers: { 'X-App-Password': 'pw' } })).json();
    assert.deepEqual(status.facebook, { connected: true, name: '테스트 페이지' });
    assert.deepEqual(status.naver, {
      connected: false,
      boards: [{ id: 'naver:11:1', name: '자유게시판' }, { id: 'naver:11:2', name: '게시판 2' }],
    });
    assert.match(status.build, /^\d+\.\d+$/);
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
    assert.match(await page.text(), /재잘이/);
  });
});

test('board info looks up ids and name from a board address', async () => {
  const lookupBoardName = async (clubId, menuId) => (clubId === '9' && menuId === '2' ? '사진게시판' : '');
  await withServer({ clients: { facebook: null, naver: null }, lookupBoardName }, async (base) => {
    const info = (url) => fetch(`${base}/api/naver/board-info`, { method: 'POST', body: JSON.stringify({ url }) });
    assert.deepEqual(await (await info('https://cafe.naver.com/f-e/cafes/9/menus/2')).json(), { clubId: '9', menuId: '2', name: '사진게시판' });
    const bad = await info('https://cafe.naver.com/mycafe');
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /게시판 주소/);
  });
});

test('settings (with several boards) can be saved from the screen', async () => {
  const saved = [];
  const saveSettings = async (values) => {
    if (!values.NAVER_CLIENT_SECRET) throw new Error('.env 파일에 NAVER_CLIENT_SECRET 값이 없습니다. README의 네이버 카페 설정을 확인하세요.');
    saved.push(values);
    return { facebook: null, naver: { clientId: values.NAVER_CLIENT_ID, clientSecret: 's', boards: values.NAVER_BOARDS, isLoggedIn: async () => false } };
  };
  const lookupBoardName = async () => '찾은이름';
  await withServer({ clients: { facebook: null, naver: null }, saveSettings, lookupBoardName }, async (base) => {
    const save = (body) => fetch(`${base}/api/settings`, { method: 'POST', body: JSON.stringify(body) });

    const badUrl = await save({ clientId: 'id', clientSecret: 's', boards: [{ url: 'https://cafe.naver.com/mycafe' }] });
    assert.equal(badUrl.status, 400);
    assert.match((await badUrl.json()).error, /게시판 주소/);

    const none = await save({ clientId: 'id', clientSecret: 's', boards: [] });
    assert.match((await none.json()).error, /하나 이상/);

    const missing = await save({ clientId: 'id', boards: [{ url: 'https://cafe.naver.com/f-e/cafes/9/menus/2' }] });
    assert.equal((await missing.json()).error, 'NAVER_CLIENT_SECRET 값이 없습니다. 빈칸을 채워주세요.');

    const ok = await save({
      clientId: 'id',
      clientSecret: 's',
      boards: [{ url: 'https://cafe.naver.com/f-e/cafes/9/menus/2', name: '자유' }, { clubId: '9', menuId: '5', name: '' }],
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(saved[0].NAVER_BOARDS, [{ clubId: '9', menuId: '2', name: '자유' }, { clubId: '9', menuId: '5', name: '' }]);

    const settings = await (await fetch(`${base}/api/settings`)).json();
    assert.deepEqual(settings, {
      canSave: true,
      naver: { clientId: 'id', hasSecret: true, boards: [{ clubId: '9', menuId: '2', name: '자유' }, { clubId: '9', menuId: '5', name: '찾은이름' }] },
    });
  });
});

test('threads: connect from the screen, then post (photos are left out with a note)', async () => {
  const log = [];
  const clients = fakeClients(log);
  let connected = false;
  clients.threads = {
    isConnected: async () => connected,
    username: async () => (connected ? 'jaejal' : ''),
    connect: async (token) => { if (token !== 'T') throw new Error('토큰을 확인하지 못했어요'); connected = true; return { username: 'jaejal' }; },
    post: async (args) => { log.push(['threads', args]); return { id: 'P1', url: 'https://www.threads.net/@jaejal/post/1' }; },
  };
  await withServer({ clients }, async (base) => {
    const status0 = await (await fetch(`${base}/api/status`)).json();
    assert.deepEqual(status0.threads, { connected: false, username: '' });
    const bad = await fetch(`${base}/api/threads/connect`, { method: 'POST', body: JSON.stringify({ token: 'X' }) });
    assert.equal(bad.status, 400);
    const ok = await (await fetch(`${base}/api/threads/connect`, { method: 'POST', body: JSON.stringify({ token: 'T' }) })).json();
    assert.deepEqual(ok, { username: 'jaejal' });

    const images = [{ name: 'a.jpg', type: 'image/jpeg', base64: 'AA==' }];
    const { results } = await (await post(base, { targets: ['threads', 'naver:11:1'], message: 'hi', link: 'https://x.y', images })).json();
    assert.equal(results.threads.ok, true);
    assert.equal(results.threads.name, '스레드');
    assert.match(results.threads.note, /사진은 빼고/);
    assert.deepEqual(log.find(([t]) => t === 'threads')[1], { message: 'hi', link: 'https://x.y' });
    assert.equal(results['naver:11:1'].ok, true);
  });
});

test('the caw sound is served', async () => {
  await withServer({ clients: { facebook: null, naver: null } }, async (base) => {
    const res = await fetch(`${base}/caw.wav`);
    assert.equal(res.headers.get('content-type'), 'audio/wav');
    assert.equal((await res.arrayBuffer()).byteLength > 1000, true);
  });
});

test('안드로이드 Termux 에서는 termux-open-url 로 화면을 엶', () => {
  const addr = 'http://127.0.0.1:3000';
  assert.deepEqual(browserOpener(addr, { env: { PREFIX: '/data/data/com.termux/files/usr' }, platform: 'android', chrome: undefined }), ['termux-open-url', [addr]]);
  assert.deepEqual(browserOpener(addr, { env: { TERMUX_VERSION: '0.118' }, platform: 'linux', chrome: undefined }), ['termux-open-url', [addr]]);
  assert.deepEqual(browserOpener(addr, { env: {}, platform: 'win32', chrome: 'C:\\chrome.exe' }), ['C:\\chrome.exe', [`--app=${addr}`, '--window-size=1060,780']]);
  assert.deepEqual(browserOpener(addr, { env: {}, platform: 'win32', chrome: undefined }), ['cmd', ['/c', 'start', '', addr]]);
});
