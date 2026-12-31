#!/usr/bin/env node
// 재잘이 웹 UI 서버: 브라우저에서 글을 쓰면 네이버 카페(와 페이스북 페이지)에 대신 올려줍니다.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_IMAGES, boardKey, boardLabel, fetchBoardName, parseCafeBoardUrl } from './naver.js';
import { ROOT, loadSettings, publish } from './publish.js';

// 빌드 번호: 업데이트할 때마다 package.json 의 build 끝자리를 1씩 올림 (1.3 → 1.4)
export const BUILD = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build;

const MAX_BODY_BYTES = 60 * 1024 * 1024; // 사진 업로드 포함 최대 60MB

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError('사진이 너무 커요 (모두 합쳐 최대 60MB). 사진 수를 줄여주세요.', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new RequestError('요청 형식이 올바르지 않습니다.');
  }
}

function passwordMatches(given, password) {
  if (!password) return true;
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(password);
  return a.length === b.length && timingSafeEqual(a, b);
}

const TICKET_TTL_MS = 2 * 60 * 1000;

export function createServer({ clients: initialClients, password = '', publicUrl = 'http://127.0.0.1:3000', saveSettings, lookupBoardName = fetchBoardName }) {
  let clients = initialClients; // 화면에서 설정을 저장하면 바뀜
  // 게시판 이름 찾기는 느릴 수 있어서 한 번 찾은 결과(못 찾은 것도)를 기억해 둠
  const boardNames = new Map();
  const boardName = async (clubId, menuId) => {
    const key = `${clubId}:${menuId}`;
    if (!boardNames.has(key)) boardNames.set(key, await lookupBoardName(clubId, menuId));
    return boardNames.get(key);
  };
  const naverStates = new Set(); // 네이버 로그인 위조 방지용 state 값
  const loginTickets = new Map(); // 비밀번호 확인 후 발급하는 일회용 로그인 표 (주소에 비밀번호를 넣지 않기 위함)

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const { facebook, naver } = clients;
    try {
      if (req.method === 'GET' && url.pathname === '/caw.wav') {
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-cache' });
        return res.end(await readFile(path.join(ROOT, 'public', 'caw.wav')));
      }

      if (req.method === 'GET' && url.pathname === '/icon.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' }); // 업데이트하면 바로가기 아이콘과 같은 새 그림이 보이게
        return res.end(await readFile(path.join(ROOT, 'public', 'icon.png')));
      }

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const html = await readFile(path.join(ROOT, 'public', 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }

      // 네이버 로그인: 브라우저가 직접 이동하는 주소라 /api/naver/ticket 에서 받은 일회용 표로 확인
      if (req.method === 'GET' && url.pathname === '/naver/login') {
        if (!naver) return redirect(res, '/?naver=not-configured');
        const expires = loginTickets.get(url.searchParams.get('ticket'));
        loginTickets.delete(url.searchParams.get('ticket'));
        if (!expires || expires < Date.now()) return redirect(res, '/?naver=password');
        const state = randomBytes(16).toString('hex');
        naverStates.add(state);
        return redirect(res, naver.authorizeUrl(state));
      }

      if (req.method === 'GET' && url.pathname === '/naver/callback') {
        const state = url.searchParams.get('state');
        const code = url.searchParams.get('code');
        if (!naver || !state || !naverStates.delete(state) || !code) return redirect(res, '/?naver=failed');
        try {
          await naver.handleCallback(code, state);
          return redirect(res, '/?naver=ok');
        } catch (err) {
          console.error(err.message);
          return redirect(res, '/?naver=failed');
        }
      }

      if (!url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: '없는 경로입니다.' });
      if (!passwordMatches(req.headers['x-app-password'], password)) {
        return sendJson(res, 401, { error: '비밀번호가 필요합니다.', needPassword: true });
      }

      // 화면에서 하는 네이버 카페 설정 (Client Secret은 화면에 다시 보여주지 않음)
      if (req.method === 'GET' && url.pathname === '/api/settings') {
        // 이름이 비어 있는 게시판(예전 버전에서 옮겨온 것 등)은 이름을 찾아서 채워 보여줌
        const boards = naver
          ? await Promise.all(naver.boards.map(async (b) => ({ ...b, name: b.name || (await boardName(b.clubId, b.menuId)) })))
          : [];
        return sendJson(res, 200, {
          canSave: Boolean(saveSettings),
          naver: naver ? { clientId: naver.clientId, hasSecret: Boolean(naver.clientSecret), boards } : null,
        });
      }

      // 게시판 주소를 넣으면 카페 번호·게시판 번호·게시판 이름을 알려줌
      if (req.method === 'POST' && url.pathname === '/api/naver/board-info') {
        const { url: boardUrl } = await readJson(req);
        const board = parseCafeBoardUrl(boardUrl);
        if (!board) throw new RequestError('게시판 주소에서 카페 번호와 게시판 번호를 찾지 못했어요. 카페에서 게시판을 클릭한 뒤 주소를 다시 복사해 주세요.');
        return sendJson(res, 200, { ...board, name: await boardName(board.clubId, board.menuId) });
      }

      if (req.method === 'POST' && url.pathname === '/api/settings') {
        if (!saveSettings) throw new RequestError('이 서버에서는 화면에서 설정을 바꿀 수 없습니다.');
        const body = await readJson(req);
        let boards;
        if (Array.isArray(body.boards)) {
          boards = body.boards.map((b) => {
            const parsed = b.url ? parseCafeBoardUrl(b.url) : { clubId: b.clubId, menuId: b.menuId };
            if (!parsed?.clubId || !parsed?.menuId) {
              throw new RequestError(`게시판 주소를 확인해 주세요: ${b.url || '(빈칸)'}`);
            }
            return { clubId: String(parsed.clubId), menuId: String(parsed.menuId), name: String(b.name || '').trim() };
          });
          if (!boards.length) throw new RequestError('게시판을 하나 이상 넣어주세요.');
        }
        try {
          clients = await saveSettings({
            NAVER_CLIENT_ID: body.clientId,
            NAVER_CLIENT_SECRET: body.clientSecret,
            NAVER_BOARDS: boards,
          });
        } catch (err) {
          throw new RequestError(err.message.replace('.env 파일에 ', '').replace(' README의 네이버 카페 설정을 확인하세요.', ' 빈칸을 채워주세요.'));
        }
        return sendJson(res, 200, { ok: true });
      }

      // 스레드: 화면에서 붙여넣은 토큰으로 연결 (앱 시크릿은 선택, 넣으면 짧은 토큰을 60일짜리로 바꿈)
      if (req.method === 'POST' && url.pathname === '/api/threads/connect') {
        const { token, appSecret } = await readJson(req);
        if (appSecret && saveSettings) clients = await saveSettings({ THREADS_APP_SECRET: appSecret });
        if (!clients.threads) throw new RequestError('스레드를 쓸 수 없습니다.');
        return sendJson(res, 200, await clients.threads.connect(token));
      }

      if (req.method === 'POST' && url.pathname === '/api/threads/disconnect') {
        await clients.threads?.disconnect();
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/naver/ticket') {
        const ticket = randomBytes(16).toString('hex');
        loginTickets.set(ticket, Date.now() + TICKET_TTL_MS);
        return sendJson(res, 200, { ticket });
      }

      // 화면에 보여줄 연결 상태 (+ 처음 설정할 때 필요한 주소)
      if (req.method === 'GET' && url.pathname === '/api/status') {
        const base = publicUrl.replace(/\/+$/, '');
        const status = {
          build: BUILD,
          facebook: null,
          naver: null,
          setup: { serviceUrl: base, naverCallbackUrl: naver?.redirectUri || `${base}/naver/callback` },
        };
        if (facebook) {
          try {
            const page = await facebook.getPage();
            status.facebook = { connected: true, name: page.name };
          } catch (err) {
            status.facebook = { connected: false, error: err.message };
          }
        }
        if (clients.threads) {
          status.threads = { connected: await clients.threads.isConnected(), username: await clients.threads.username() };
        }
        if (naver) {
          status.naver = {
            connected: await naver.isLoggedIn(),
            boards: naver.boards.map((b) => ({ id: boardKey(b), name: boardLabel(b) })),
          };
        }
        return sendJson(res, 200, status);
      }

      if (req.method === 'GET' && url.pathname === '/api/scheduled') {
        if (!facebook) return sendJson(res, 200, { posts: [] });
        return sendJson(res, 200, { posts: await facebook.listScheduled() });
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/posts/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/posts/'.length));
        if (!facebook || !/^[\d_]+$/.test(id)) throw new RequestError('게시물 ID가 올바르지 않습니다.');
        await facebook.deletePost(id);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/posts') {
        const { targets, title, message, link, imageUrl, image, images = [], scheduleAt } = await readJson(req);
        const uploaded = (image?.base64 ? [image, ...images] : images).filter((img) => img?.base64);
        if (uploaded.length > MAX_IMAGES) throw new RequestError(`사진은 한 번에 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
        const results = await publish(clients, {
          targets,
          title,
          message,
          link,
          scheduleAt,
          images: imageUrl
            ? [{ url: imageUrl }]
            : uploaded.map((img) => ({ data: Buffer.from(img.base64, 'base64'), filename: img.name, contentType: img.type })),
        });
        return sendJson(res, 200, { results });
      }

      return sendJson(res, 404, { error: '없는 경로입니다.' });
    } catch (err) {
      const status = err.status >= 400 && err.status < 600 ? err.status : 400;
      if (!err.status) console.error(err);
      return sendJson(res, status, { error: err.message || '서버 오류가 발생했습니다.' });
    }
  });
}

// start.bat / start-android.sh 로 켰을 때만 브라우저를 자동으로 열어줌 (크롬이 있으면 크롬으로)
function openBrowser(address) {
  if (process.env.OPEN_BROWSER !== '1') return;
  const [cmd, args] = browserOpener(address);
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

// 이 기기에서 화면을 여는 명령: [프로그램, [인자들]]
export function browserOpener(address, { env = process.env, platform = process.platform, chrome = findChrome() } = {}) {
  // 안드로이드 폰의 Termux 앱: 폰의 기본 브라우저(크롬)로 엶
  if (env.TERMUX_VERSION || (env.PREFIX || '').includes('com.termux')) return ['termux-open-url', [address]];
  // 탭·주소창 없는 앱 창으로, 휴대폰 2대를 나란히 놓은 정도의 크기로 엶
  if (chrome) return [chrome, [`--app=${address}`, '--window-size=1060,780']];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', address]];
  if (platform === 'darwin') return ['open', [address]];
  return ['xdg-open', [address]];
}

function findChrome() {
  const dirs = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = process.platform === 'win32'
    ? [
        ...dirs.map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
        ...dirs.map((dir) => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')), // 크롬이 없으면 엣지
      ]
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : [];
  return candidates.find((file) => existsSync(file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let settings;
  try {
    settings = loadSettings();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const { host, port, password, publicUrl, clients, saveSettings } = settings;
  const localOnly = ['127.0.0.1', 'localhost', '::1'].includes(host);
  if (!localOnly && !password) {
    console.error('다른 기기에서 접속할 수 있게(HOST=' + host + ') 하려면 APP_PASSWORD(앱 비밀번호)를 꼭 설정해야 합니다.');
    process.exit(1);
  }
  const address = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
  const server = createServer({ clients, password, publicUrl, saveSettings });
  server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE') throw err;
    // 바로가기를 한 번 더 눌렀을 때: 이미 켜져 있으니 화면만 열어줌
    console.log(`재잘이가 이미 켜져 있어요. ${address} 을(를) 엽니다.`);
    openBrowser(address);
    process.exit(0);
  });
  server.listen(port, host, () => {
    console.log(`재잘이 (빌드 ${BUILD}) 실행 중: ${address}`);
    console.log('이 창을 닫으면 재잘이도 꺼집니다.');
    openBrowser(address);
    const using = [clients.facebook && '페이스북 페이지', clients.naver && '네이버 카페'].filter(Boolean);
    console.log(using.length ? `사용 중: ${using.join(', ')}` : '아직 설정된 곳이 없습니다. 화면에서 안내를 확인하세요.');
  });
}
