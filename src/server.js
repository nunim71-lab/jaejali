#!/usr/bin/env node
// 웹 UI 서버: 브라우저에서 글을 쓰면 페이스북 페이지에 대신 올려줍니다.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FacebookPageClient, FacebookError, loadConfig } from './facebook.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAX_BODY_BYTES = 15 * 1024 * 1024; // 사진 업로드 포함 최대 15MB

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new FacebookError('요청이 너무 큽니다 (최대 15MB).');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new FacebookError('요청 형식이 올바르지 않습니다.');
  }
}

function passwordOk(req, password) {
  if (!password) return true;
  const given = Buffer.from(String(req.headers['x-app-password'] || ''));
  const expected = Buffer.from(password);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function createServer({ client, password = '' }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const html = await readFile(path.join(ROOT, 'public', 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }

      if (!url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: '없는 경로입니다.' });
      if (!passwordOk(req, password)) return sendJson(res, 401, { error: '비밀번호가 필요합니다.', needPassword: true });

      if (req.method === 'GET' && url.pathname === '/api/page') {
        return sendJson(res, 200, { page: await client.getPage() });
      }

      if (req.method === 'GET' && url.pathname === '/api/scheduled') {
        return sendJson(res, 200, { posts: await client.listScheduled() });
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/posts/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/posts/'.length));
        if (!/^[\d_]+$/.test(id)) return sendJson(res, 400, { error: '게시물 ID가 올바르지 않습니다.' });
        await client.deletePost(id);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/posts') {
        const body = await readJson(req);
        const { message = '', link = '', imageUrl = '', image, scheduleAt } = body;
        let result;
        if (image?.base64 || imageUrl) {
          result = await client.postPhoto({
            message,
            scheduleAt,
            image: imageUrl
              ? { url: imageUrl }
              : { data: Buffer.from(image.base64, 'base64'), filename: image.name, contentType: image.type },
          });
        } else {
          result = await client.postText({ message, link, scheduleAt });
        }
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { error: '없는 경로입니다.' });
    } catch (err) {
      if (err instanceof FacebookError) {
        return sendJson(res, err.status && err.status >= 400 ? err.status : 400, { error: err.message, code: err.code });
      }
      console.error(err);
      return sendJson(res, 500, { error: '서버 오류가 발생했습니다.' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    // .env가 없으면 환경변수만 사용
  }
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT) || 3000;
  const server = createServer({ client: new FacebookPageClient(config), password: process.env.APP_PASSWORD || '' });
  server.listen(port, host, () => {
    console.log(`페이스북 게시 앱 실행 중: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}
