import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FacebookPageClient, FacebookError, loadConfig, toScheduleTimestamp } from '../src/facebook.js';
import { createServer } from '../src/server.js';

function mockFetch(response = { id: '123_456' }, status = 200) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify(response), { status });
  };
  return { calls, fetchImpl };
}

const client = (fetchImpl) =>
  new FacebookPageClient({ pageId: '999', accessToken: 'TOKEN', graphVersion: 'v23.0', fetchImpl });

test('loadConfig reports missing values', () => {
  assert.throws(() => loadConfig({}), /FB_PAGE_ID, FB_PAGE_ACCESS_TOKEN/);
  assert.deepEqual(loadConfig({ FB_PAGE_ID: '1', FB_PAGE_ACCESS_TOKEN: 't' }), {
    pageId: '1', accessToken: 't', graphVersion: 'v23.0',
  });
});

test('postText posts message to page feed', async () => {
  const { calls, fetchImpl } = mockFetch();
  const result = await client(fetchImpl).postText({ message: '안녕하세요' });
  assert.deepEqual(result, { id: '123_456', scheduled: false });
  assert.equal(calls[0].url.href, 'https://graph.facebook.com/v23.0/999/feed');
  assert.equal(calls[0].init.method, 'POST');
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(body.get('message'), '안녕하세요');
  assert.equal(body.get('access_token'), 'TOKEN');
  assert.equal(body.has('published'), false);
});

test('postText schedules when scheduleAt given', async () => {
  const { calls, fetchImpl } = mockFetch();
  const at = new Date(Date.now() + 60 * 60 * 1000);
  const result = await client(fetchImpl).postText({ message: 'later', scheduleAt: at.toISOString() });
  assert.equal(result.scheduled, true);
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(body.get('published'), 'false');
  assert.equal(body.get('scheduled_publish_time'), String(Math.floor(at.getTime() / 1000)));
});

test('schedule must be at least 10 minutes ahead', () => {
  assert.throws(() => toScheduleTimestamp(new Date(Date.now() + 60_000).toISOString()), /10분/);
  assert.throws(() => toScheduleTimestamp('not a date'), /형식/);
  assert.equal(toScheduleTimestamp(''), undefined);
});

test('empty post is rejected without calling the API', async () => {
  const { calls, fetchImpl } = mockFetch();
  await assert.rejects(client(fetchImpl).postText({ message: '   ' }), FacebookError);
  assert.equal(calls.length, 0);
});

test('postPhoto uploads file as multipart', async () => {
  const { calls, fetchImpl } = mockFetch({ id: 'photo1', post_id: '999_1' });
  const result = await client(fetchImpl).postPhoto({
    message: '사진',
    image: { data: Buffer.from([1, 2, 3]), filename: 'a.png', contentType: 'image/png' },
  });
  assert.equal(result.id, '999_1');
  assert.equal(calls[0].url.pathname, '/v23.0/999/photos');
  const form = calls[0].init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get('caption'), '사진');
  assert.equal(form.get('source').type, 'image/png');
});

test('Graph API errors become FacebookError', async () => {
  const { fetchImpl } = mockFetch({ error: { message: 'Invalid OAuth access token.', code: 190 } }, 400);
  await assert.rejects(client(fetchImpl).getPage(), (err) => {
    assert.ok(err instanceof FacebookError);
    assert.equal(err.code, 190);
    assert.match(err.message, /Invalid OAuth/);
    return true;
  });
});

test('deletePost sends token in query string', async () => {
  const { calls, fetchImpl } = mockFetch({ success: true });
  await client(fetchImpl).deletePost('999_1');
  assert.equal(calls[0].init.method, 'DELETE');
  assert.equal(calls[0].url.searchParams.get('access_token'), 'TOKEN');
});

async function withServer(options, fn) {
  const server = createServer(options);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

test('server posts through the client and enforces password', async () => {
  const posted = [];
  const fake = {
    postText: async (args) => { posted.push(args); return { id: '1_2', scheduled: false }; },
    getPage: async () => ({ id: '1', name: '테스트 페이지' }),
  };
  await withServer({ client: fake, password: 'secret' }, async (base) => {
    const denied = await fetch(`${base}/api/posts`, { method: 'POST', body: '{"message":"hi"}' });
    assert.equal(denied.status, 401);
    assert.equal(posted.length, 0);

    const ok = await fetch(`${base}/api/posts`, {
      method: 'POST',
      headers: { 'X-App-Password': 'secret' },
      body: JSON.stringify({ message: 'hi' }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { id: '1_2', scheduled: false });
    assert.equal(posted[0].message, 'hi');

    const page = await fetch(`${base}/`);
    assert.match(await page.text(), /페이스북 게시 도우미/);
  });
});
