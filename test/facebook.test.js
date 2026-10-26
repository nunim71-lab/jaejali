import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FacebookPageClient, FacebookError, loadFacebookConfig, toScheduleTimestamp } from '../src/facebook.js';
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

test('loadFacebookConfig reports missing values', () => {
  assert.equal(loadFacebookConfig({}), null);
  assert.throws(() => loadFacebookConfig({ FB_PAGE_ID: '1' }), /FB_PAGE_ACCESS_TOKEN/);
  assert.deepEqual(loadFacebookConfig({ FB_PAGE_ID: '1', FB_PAGE_ACCESS_TOKEN: 't' }), {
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
