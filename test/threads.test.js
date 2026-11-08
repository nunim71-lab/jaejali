import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThreadsClient } from '../src/threads.js';

const DAY = 24 * 60 * 60 * 1000;

async function makeClient(handler, opts = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'threads-'));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const params = init.body ? new URLSearchParams(init.body) : u.searchParams;
    calls.push({ url: u, method: init.method || 'GET', params });
    const [body, status = 200] = handler(u, params, calls.length);
    return new Response(JSON.stringify(body), { status });
  };
  let clock = opts.now ?? 1_000_000;
  const client = new ThreadsClient({
    tokenFile: path.join(dir, 't.json'), appSecret: opts.appSecret || '', fetchImpl,
    wait: async () => {}, now: () => clock,
  });
  return { client, calls, tokenFile: path.join(dir, 't.json'), tick: (ms) => { clock += ms; } };
}

test('connect checks the token and saves the username', async () => {
  const { client, calls, tokenFile } = await makeClient((u) => (u.pathname === '/v1.0/me' ? [{ id: '42', username: 'jaejal' }] : [{}]));
  assert.equal(await client.isConnected(), false);
  assert.deepEqual(await client.connect('  TOKEN  '), { username: 'jaejal' });
  assert.equal(calls[0].params.get('access_token'), 'TOKEN');
  const saved = JSON.parse(await readFile(tokenFile, 'utf8'));
  assert.equal(saved.accessToken, 'TOKEN');
  assert.equal(await client.username(), 'jaejal');
});

test('with an app secret, a short token is exchanged for a long one', async () => {
  const { client, calls } = await makeClient((u) =>
    u.pathname === '/access_token' ? [{ access_token: 'LONG', expires_in: 5184000 }] : [{ id: '1', username: 'me' }], { appSecret: 'SECRET' });
  await client.connect('SHORT');
  assert.equal(calls[0].params.get('grant_type'), 'th_exchange_token');
  assert.equal(calls[0].params.get('client_secret'), 'SECRET');
  assert.equal(calls[1].params.get('access_token'), 'LONG');
});

test('a bad token is reported in Korean', async () => {
  const { client } = await makeClient(() => [{ error: { message: 'Invalid OAuth access token', code: 190 } }, 400]);
  await assert.rejects(client.connect('BAD'), /토큰을 확인하지 못했어요: Invalid OAuth/);
  assert.equal(await client.isConnected(), false);
});

test('post creates a container, publishes it and returns the link', async () => {
  const { client, calls } = await makeClient((u) => {
    if (u.pathname === '/v1.0/me') return [{ id: '1', username: 'me' }];
    if (u.pathname === '/v1.0/me/threads') return [{ id: 'C1' }];
    if (u.pathname === '/v1.0/me/threads_publish') return [{ id: 'P1' }];
    if (u.pathname === '/v1.0/P1') return [{ permalink: 'https://www.threads.net/@me/post/abc' }];
    return [{}];
  });
  await client.connect('TOKEN');
  const r = await client.post({ message: '안녕 재잘이', link: 'https://example.com' });
  assert.deepEqual(r, { id: 'P1', url: 'https://www.threads.net/@me/post/abc' });
  const create = calls.find((c) => c.url.pathname === '/v1.0/me/threads');
  assert.equal(create.method, 'POST');
  assert.equal(create.params.get('media_type'), 'TEXT');
  assert.equal(create.params.get('text'), '안녕 재잘이');
  assert.equal(create.params.get('link_attachment'), 'https://example.com');
  assert.equal(calls.find((c) => c.url.pathname === '/v1.0/me/threads_publish').params.get('creation_id'), 'C1');
});

test('publish is retried while the container is not ready', async () => {
  let tries = 0;
  const { client } = await makeClient((u) => {
    if (u.pathname === '/v1.0/me') return [{ id: '1' }];
    if (u.pathname === '/v1.0/me/threads') return [{ id: 'C1' }];
    if (u.pathname === '/v1.0/me/threads_publish') return ++tries < 3 ? [{ error: { message: 'not ready' } }, 400] : [{ id: 'P1' }];
    return [{}];
  });
  await client.connect('T');
  assert.equal((await client.post({ message: '글' })).id, 'P1');
  assert.equal(tries, 3);
});

test('text over 500 characters and missing login are refused before posting', async () => {
  const { client, calls } = await makeClient(() => [{ id: '1' }]);
  await assert.rejects(client.post({ message: '글' }), /스레드 연결이 필요/);
  await client.connect('T');
  const before = calls.length;
  await assert.rejects(client.post({ message: '가'.repeat(501) }), /500자까지/);
  assert.equal(calls.length, before);
});

test('the long token is refreshed after a week', async () => {
  const { client, calls, tick } = await makeClient((u) => {
    if (u.pathname === '/refresh_access_token') return [{ access_token: 'NEW', expires_in: 5184000 }];
    if (u.pathname === '/v1.0/me/threads') return [{ id: 'C1' }];
    if (u.pathname === '/v1.0/me/threads_publish') return [{ id: 'P1' }];
    return [{ id: '1' }];
  });
  await client.connect('OLD');
  tick(8 * DAY);
  await client.post({ message: '글' });
  const refresh = calls.find((c) => c.url.pathname === '/refresh_access_token');
  assert.equal(refresh.params.get('grant_type'), 'th_refresh_token');
  assert.equal(refresh.params.get('access_token'), 'OLD');
  assert.equal(calls.find((c) => c.url.pathname === '/v1.0/me/threads').params.get('access_token'), 'NEW');
});
