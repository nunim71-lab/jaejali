import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NaverCafeClient, fetchBoardName, loadNaverConfig, makeSubject, toCafeHtml } from '../src/naver.js';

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
    clientId: 'CID', clientSecret: 'SEC', boards: [{ clubId: '123', menuId: '4', name: '자유게시판' }],
    redirectUri: 'http://127.0.0.1:3000/naver/callback', tokenFile: path.join(dir, 'token.json'), fetchImpl,
  });
  return { client, calls, tokenFile: path.join(dir, 'token.json') };
}

test('loadNaverConfig is optional, needs a secret, and supports several boards', () => {
  assert.equal(loadNaverConfig({}), null);
  assert.throws(() => loadNaverConfig({ NAVER_CLIENT_ID: 'a' }), /NAVER_CLIENT_SECRET/);
  const env = { NAVER_CLIENT_ID: 'a', NAVER_CLIENT_SECRET: 'b' };
  const cfg = loadNaverConfig(env, { baseUrl: 'https://x.onrender.com/' });
  assert.equal(cfg.redirectUri, 'https://x.onrender.com/naver/callback');
  assert.deepEqual(cfg.boards, []);
  // 예전 방식(게시판 한 개)도 게시판 목록으로 읽음
  assert.deepEqual(loadNaverConfig({ ...env, NAVER_CAFE_CLUB_ID: '1', NAVER_CAFE_MENU_ID: '2' }).boards, [{ clubId: '1', menuId: '2', name: '' }]);
  // 여러 게시판: 잘못된 번호와 중복은 빠짐
  const boards = [{ clubId: '1', menuId: '2', name: ' 자유 ' }, { clubId: '1', menuId: '3' }, { clubId: '1', menuId: '2' }, { clubId: 'x', menuId: '9' }];
  assert.deepEqual(loadNaverConfig(env, { boards }).boards, [{ clubId: '1', menuId: '2', name: '자유' }, { clubId: '1', menuId: '3', name: '' }]);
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
  await assert.rejects(client.postArticle({ clubId: '123', menuId: '4', message: '안녕' }), /네이버 로그인이 필요/);
  await assert.rejects(client.postArticle({ message: '안녕' }), /게시판이 없습니다/);
  assert.equal(calls.length, 0);
});

test('login saves token, then posts with double-encoded Korean', async () => {
  const { client, calls, tokenFile } = await makeClient((u) =>
    u.hostname === 'nid.naver.com' ? [tokenResponse] : [articleResponse]);
  await client.handleCallback('CODE', 'STATE');
  assert.equal(calls[0].url.searchParams.get('grant_type'), 'authorization_code');
  assert.equal(calls[0].url.searchParams.get('code'), 'CODE');
  assert.equal(JSON.parse(await readFile(tokenFile, 'utf8')).refreshToken, 'RT');

  const result = await client.postArticle({ clubId: '123', menuId: '4', title: '공지', message: '안녕하세요' });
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
  await client.postArticle({ clubId: '123', menuId: '4', message: '글' });
  assert.equal(calls[1].url.searchParams.get('grant_type'), 'refresh_token');
  assert.equal(calls[1].url.searchParams.get('refresh_token'), 'RT');
});

test('cafe API errors are reported in Korean', async () => {
  const { client } = await makeClient((u) =>
    u.hostname === 'nid.naver.com'
      ? [tokenResponse]
      : [{ message: { status: '403', error: { code: '999', msg: 'No permission' } } }, 403]);
  await client.handleCallback('C', 'S');
  await assert.rejects(client.postArticle({ clubId: '123', menuId: '4', message: '글' }), /네이버 카페 글쓰기 실패: No permission/);
});

test('board URL parsing (new and old cafe addresses)', async () => {
  const { parseCafeBoardUrl } = await import('../src/naver.js');
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/f-e/cafes/12345678/menus/3?viewType=L'), { clubId: '12345678', menuId: '3' });
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/ArticleList.nhn?search.clubid=111&search.menuid=22&search.boardtype=L'), { clubId: '111', menuId: '22' });
  assert.deepEqual(parseCafeBoardUrl('https://cafe.naver.com/mycafe?iframe_url=/ArticleList.nhn%3Fsearch.clubid=5%26search.menuid=6'), { clubId: '5', menuId: '6' });
  assert.equal(parseCafeBoardUrl('https://cafe.naver.com/mycafe'), null);
});

test('photos are sent as multipart with repeated image fields', async () => {
  const { client, calls } = await makeClient((u) =>
    u.hostname === 'nid.naver.com' ? [tokenResponse] : [articleResponse]);
  await client.handleCallback('C', 'S');
  const images = [
    { data: Buffer.from([1, 2]), filename: 'a.jpg', contentType: 'image/jpeg' },
    { data: Buffer.from([3]), filename: 'b.png', contentType: 'image/png' },
  ];
  await client.postArticle({ clubId: '123', menuId: '9', title: '사진', message: '오늘 사진', images });
  const post = calls[1];
  assert.equal(post.url.pathname, '/v1/cafe/123/menu/9/articles');
  assert.ok(post.init.body instanceof FormData);
  // multipart 에서는 1번만 인코딩
  assert.equal(decodeURIComponent(post.init.body.get('subject')), '사진');
  assert.equal(decodeURIComponent(post.init.body.get('content')), '오늘 사진');
  const files = post.init.body.getAll('image');
  assert.deepEqual(files.map((f) => [f.name, f.type, f.size]), [['a.jpg', 'image/jpeg', 2], ['b.png', 'image/png', 1]]);
});

test('too many photos are refused before calling the API', async () => {
  const { client, calls } = await makeClient(() => [tokenResponse]);
  await client.handleCallback('C', 'S');
  const images = Array.from({ length: 11 }, () => ({ data: Buffer.from([1]) }));
  await assert.rejects(client.postArticle({ clubId: '1', menuId: '2', message: '글', images }), /10장까지/);
  assert.equal(calls.length, 1); // 로그인만
});

test('board name lookup reads the cafe side menu and fails quietly', async () => {
  const menus = { message: { result: { menus: [{ menuId: 3, menuName: '자유게시판' }, { menuId: 7, menuName: '사진 &amp; 일상' }] } } };
  const ok = async (url) => {
    assert.match(String(url), /cafeId=123/);
    return new Response(JSON.stringify(menus));
  };
  assert.equal(await fetchBoardName('123', '3', ok), '자유게시판');
  assert.equal(await fetchBoardName('123', '7', ok), '사진 & 일상');
  assert.equal(await fetchBoardName('123', '99', ok), '');
  assert.equal(await fetchBoardName('123', '3', async () => { throw new Error('offline'); }), '');
  assert.equal(await fetchBoardName('123', '3', async () => new Response('nope', { status: 403 })), '');
});
