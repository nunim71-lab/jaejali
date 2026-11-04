#!/usr/bin/env node
// 웹 UI 서버: 브라우저에서 글을 쓰면 페이스북 페이지와 네이버 카페에 대신 올려줍니다.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadSettings, publish } from './publish.js';

const MAX_BODY_BYTES = 15 * 1024 * 1024; // 사진 업로드 포함 최대 15MB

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
    if (size > MAX_BODY_BYTES) throw new RequestError('요청이 너무 큽니다 (최대 15MB).', 413);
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

export function createServer({ clients, password = '', publicUrl = 'http://127.0.0.1:3000' }) {
  const { facebook, naver } = clients;
  const naverStates = new Set(); // 네이버 로그인 위조 방지용 state 값
  const loginTickets = new Map(); // 비밀번호 확인 후 발급하는 일회용 로그인 표 (주소에 비밀번호를 넣지 않기 위함)

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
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

      if (req.method === 'POST' && url.pathname === '/api/naver/ticket') {
        const ticket = randomBytes(16).toString('hex');
        loginTickets.set(ticket, Date.now() + TICKET_TTL_MS);
        return sendJson(res, 200, { ticket });
      }

      // 화면에 보여줄 연결 상태 (+ 처음 설정할 때 필요한 주소)
      if (req.method === 'GET' && url.pathname === '/api/status') {
        const base = publicUrl.replace(/\/+$/, '');
        const status = {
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
        if (naver) status.naver = { connected: await naver.isLoggedIn() };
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
        const { targets, title, message, link, imageUrl, image, scheduleAt } = await readJson(req);
        const results = await publish(clients, {
          targets,
          title,
          message,
          link,
          scheduleAt,
          image: imageUrl
            ? { url: imageUrl }
            : image?.base64
              ? { data: Buffer.from(image.base64, 'base64'), filename: image.name, contentType: image.type }
              : undefined,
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let settings;
  try {
    settings = loadSettings();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const { host, port, password, publicUrl, clients } = settings;
  const localOnly = ['127.0.0.1', 'localhost', '::1'].includes(host);
  if (!localOnly && !password) {
    console.error('다른 기기에서 접속할 수 있게(HOST=' + host + ') 하려면 APP_PASSWORD(앱 비밀번호)를 꼭 설정해야 합니다.');
    process.exit(1);
  }
  createServer({ clients, password, publicUrl }).listen(port, host, () => {
    console.log(`게시 도우미 실행 중: http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
    const using = [clients.facebook && '페이스북 페이지', clients.naver && '네이버 카페'].filter(Boolean);
    console.log(using.length ? `사용 중: ${using.join(', ')}` : '아직 설정된 곳이 없습니다. 화면에서 안내를 확인하세요.');
  });
}
