import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NaverCafeClient, loadNaverConfig, makeSubject, toCafeHtml } from '../src/naver.js';

function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ url: u, init });
    const [body, status = 200] = handler(u, init);
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
}

const tokenResponse = { access_token: 'AT', refresh_token: 'RT', token_type: 'bearer', expires_in: '3600' };
const articleResponse = {
  message: { status: '200', result: { msg: 'Success', articleId: 77, articleUrl: 'https://cafe.naver.com/x/77' } },
};

async function makeClient(handler) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'naver-'));
  const { calls, fetchImpl } = mockFetch(handler);
  const client = new NaverCafeClient({
    clientId: 'CID', clientSecret: 'SEC', clubId: '123', menuId: '4',
    redirectUri: 'http://127.0.0.1:3000/naver/callback', tokenFile: path.join(dir, 'token.json'), fetchImpl,
  });
  return { client, calls, tokenFile: path.join(dir, 'token.json') };
}

test('loadNaverConfig is optional but complete when set', () => {
  assert.equal(loadNaverConfig({}), null);
  assert.throws(() => loadNaverConfig({ NAVER_CLIENT_ID: 'a' }), /NAVER_CLIENT_SECRET, NAVER_CAFE_CLUB_ID, NAVER_CAFE_MENU_ID/);
  const cfg = loadNaverConfig({ NAVER_CLIENT_ID: 'a', NAVER_CLIENT_SECRET: 'b', NAVER_CAFE_CLUB_ID: '1', NAVER_CAFE_MENU_ID: '2' }, { baseUrl: 'https://x.onrender.com/' });
  assert.equal(cfg.redirectUri, 'https://x.onrender.com/naver/callback');
});

test('subject falls back to first line; content becomes safe HTML', () => {
  assert.equal(makeSubject('', '첫 줄\n둘째 줄'), '첫 줄');
  assert.equal(makeSubject('제목', '본문'), '제목');
  assert.equal(toCafeHtml('a<b>\n줄', 'https://x.com/?a=1&b=2'),
    'a&lt;b&gt;<br>줄<br><br><a href="https://x.com/?a=1&amp;b=2">https://x.com/?a=1&amp;b=2</a>');
});

test('posting requires login first', async () => {
  const { client, calls } = await makeClient(() => [{}]);
  assert.equal(await client.isLoggedIn(), false);
  await assert.rejects(client.postArticle({ message: '안녕' }), /네이버 로그인이 필요/);
  assert.equal(calls.length, 0);
});

test('login saves token, then posts with double-encoded Korean', async () => {
  const { client, calls, tokenFile } = await makeClient((u) =>
    u.hostname === 'nid.naver.com' ? [tokenResponse] : [articleResponse]);
  await client.handleCallback('CODE', 'STATE');
  assert.equal(calls[0].url.searchParams.get('grant_type'), 'authorization_code');
  assert.equal(calls[0].url.searchParams.get('code'), 'CODE');
  assert.equal(JSON.parse(await readFile(tokenFile, 'utf8')).refreshToken, 'RT');

  const result = await client.postArticle({ title: '공지', message: '안녕하세요' });
  assert.deepEqual(result, { id: '77', url: 'https://cafe.naver.com/x/77' });
  const post = calls[1];
  assert.equal(post.url.href, 'https://openapi.naver.com/v1/cafe/123/menu/4/articles');
  assert.equal(post.init.headers.Authorization, 'Bearer AT');
  const body = new URLSearchParams(post.init.body);
  assert.equal(decodeURIComponent(body.get('subject')), '공지');
  assert.equal(decodeURIComponent(body.get('content')), '안녕하세요');
});

test('expired token is refreshed automatically', async () => {
  const { client, calls } = await makeClient((u) =>
    u.hostname === 'nid.naver.com' ? [{ ...tokenResponse, access_token: 'NEW', expires_in: '-100' }] : [articleResponse]);
  await client.handleCallback('CODE', 'S'); // 이미 만료된 토큰
  await client.postArticle({ message: '글' });
  assert.equal(calls[1].url.searchParams.get('grant_type'), 'refresh_token');
  assert.equal(calls[1].url.searchParams.get('refresh_token'), 'RT');
});

test('cafe API errors are reported in Korean', async () => {
  const { client } = await makeClient((u) =>
    u.hostname === 'nid.naver.com'
      ? [tokenResponse]
      : [{ message: { status: '403', error: { code: '999', msg: 'No permission' } } }, 403]);
  await client.handleCallback('C', 'S');
  await assert.rejects(client.postArticle({ message: '글' }), /네이버 카페 글쓰기 실패: No permission/);
});

test('board URL parsing (new and old cafe addresses)', async () => {
  const { parseCafeBoardUrl } = await import('../src/naver.js');
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/f-e/cafes/12345678/menus/3?viewType=L'), { clubId: '12345678', menuId: '3' });
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/ArticleList.nhn?search.clubid=111&search.menuid=22&search.boardtype=L'), { clubId: '111', menuId: '22' });
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/mycafe?iframe_url=/ArticleList.nhn%3Fsearch.clubid=5%26search.menuid=6'), { clubId: '5', menuId: '6' });
  assert.equal(parseCafeBoardUrl('https://cafe.naver.com/mycafe'), null);
});
