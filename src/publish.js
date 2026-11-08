// 설정 읽기 + 여러 곳(페이스북 페이지, 네이버 카페)에 한 번에 게시
import { readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FacebookPageClient, loadFacebookConfig } from './facebook.js';
import { NaverCafeClient, boardKey, boardLabel, loadNaverConfig } from './naver.js';
import { ThreadsClient } from './threads.js';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const TARGET_NAMES = { facebook: '페이스북 페이지', naver: '네이버 카페', threads: '스레드' };

// 올릴 곳 이름: 'facebook' 또는 게시판마다 'naver:카페번호:게시판번호'
export function targetName(clients, target) {
  const board = clients.naver?.boards.find((b) => boardKey(b) === target);
  return board ? `네이버 카페 · ${boardLabel(board)}` : TARGET_NAMES[target] || target;
}

const SETTINGS_FILE = path.join(ROOT, 'data', 'settings.json');
const NAVER_TOKEN_FILE = path.join(ROOT, 'data', 'naver-token.json');
const THREADS_TOKEN_FILE = path.join(ROOT, 'data', 'threads-token.json');
// 화면에서 저장할 수 있는 설정 (나머지는 .env 또는 서버 환경변수로). 게시판 목록은 NAVER_BOARDS 에 저장
export const SCREEN_SETTING_KEYS = ['NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET', 'THREADS_APP_SECRET'];

function readSettingsFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

// 화면에서 저장한 설정 위에 .env/환경변수 값을 덮어씀 (값이 있는 것만)
function mergeWithEnv(env, saved) {
  return { ...saved, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v)) };
}

function buildClients(env, publicUrl) {
  const fbConfig = loadFacebookConfig(env);
  const naverConfig = loadNaverConfig(env, { baseUrl: publicUrl, boards: env.NAVER_BOARDS });
  return {
    facebook: fbConfig ? new FacebookPageClient(fbConfig) : null,
    naver: naverConfig ? new NaverCafeClient({ ...naverConfig, tokenFile: NAVER_TOKEN_FILE }) : null,
    // 스레드는 토큰을 화면에서 넣으므로 항상 만들어 두고, 연결 여부는 토큰 파일로 판단
    threads: new ThreadsClient({ tokenFile: THREADS_TOKEN_FILE, appSecret: (env.THREADS_APP_SECRET || '').trim() }),
  };
}

export function loadSettings(env = process.env, { settingsFile = SETTINGS_FILE } = {}) {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    // .env가 없으면 환경변수만 사용
  }
  const port = Number(env.PORT) || 3000;
  // 인터넷 서버(Render 등)에 올렸을 때의 주소. 네이버 로그인 후 돌아올 주소를 만드는 데 씁니다.
  const publicUrl = env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://127.0.0.1:${port}`;

  // 화면에서 입력한 설정을 검사해 저장하고, 새 설정으로 만든 연결을 돌려줌
  async function saveSettings(values) {
    const current = readSettingsFile(settingsFile);
    const next = { ...current };
    for (const key of SCREEN_SETTING_KEYS) {
      const v = String(values[key] ?? '').trim();
      if (v) next[key] = v;
    }
    if (Array.isArray(values.NAVER_BOARDS)) {
      next.NAVER_BOARDS = values.NAVER_BOARDS;
      // 예전 방식(게시판 한 개) 값은 게시판 목록으로 옮겼으니 지움
      delete next.NAVER_CAFE_CLUB_ID;
      delete next.NAVER_CAFE_MENU_ID;
    }
    const clients = buildClients(mergeWithEnv(env, next), publicUrl); // 빠진 값이 있으면 여기서 오류
    await mkdir(path.dirname(settingsFile), { recursive: true });
    await writeFile(settingsFile, JSON.stringify(next, null, 2), { mode: 0o600 });
    // 다른 네이버 앱으로 바꾸면 예전 로그인은 쓸 수 없으니 지움
    if (current.NAVER_CLIENT_ID && current.NAVER_CLIENT_ID !== next.NAVER_CLIENT_ID) {
      await rm(NAVER_TOKEN_FILE, { force: true });
    }
    return clients;
  }

  return {
    host: env.HOST || '127.0.0.1',
    port,
    publicUrl,
    password: env.APP_PASSWORD || '',
    clients: buildClients(mergeWithEnv(env, readSettingsFile(settingsFile)), publicUrl),
    saveSettings,
  };
}

// targets에 적힌 곳마다 게시하고, 곳마다 성공/실패를 따로 돌려줌 (한 곳이 실패해도 나머지는 진행)
// targets: 'facebook', 'naver:카페번호:게시판번호' (게시판 하나), 'naver' (등록한 게시판 전부)
// images: [{ data, filename, contentType }]
export async function publish(clients, { targets, title, message = '', link = '', images = [], scheduleAt }) {
  const boards = clients.naver?.boards || [];
  const wanted = targets?.length ? targets : ['facebook', 'naver'].filter((t) => clients[t]);
  const chosen = [...new Set(wanted.flatMap((t) => (t === 'naver' ? boards.map(boardKey) : [t])))]
    .filter((t) => t in TARGET_NAMES || t.startsWith('naver:'));
  if (!chosen.length) {
    throw new Error(wanted.includes('naver') && !boards.length
      ? '네이버 카페 게시판이 없습니다. [네이버 카페 설정]에서 게시판을 추가하세요.'
      : '올릴 곳을 하나 이상 선택하세요.');
  }

  const results = {};
  await Promise.all(
    chosen.map(async (target) => {
      const name = targetName(clients, target);
      try {
        if (target === 'threads') {
          if (!clients.threads) throw new Error('스레드 설정이 없습니다.');
          if (scheduleAt) throw new Error('스레드는 예약 게시를 지원하지 않습니다.');
          results[target] = await clients.threads.post({ message, link });
          if (images.length) results[target].note = '사진은 빼고 글만 올렸어요 (스레드는 아직 사진을 못 올려요)';
        } else if (target === 'facebook') {
          if (!clients.facebook) throw new Error('페이스북 페이지 설정이 없습니다. .env 파일을 확인하세요.');
          results[target] = images.length
            ? await clients.facebook.postPhoto({ message, image: images[0], scheduleAt })
            : await clients.facebook.postText({ message, link, scheduleAt });
        } else {
          if (!clients.naver) throw new Error('네이버 카페 설정이 없습니다. [네이버 카페 설정]을 확인하세요.');
          const board = boards.find((b) => boardKey(b) === target);
          if (!board) throw new Error('등록되지 않은 게시판입니다. 화면을 새로고침해 주세요.');
          if (scheduleAt) throw new Error('네이버 카페는 예약 게시를 지원하지 않습니다.');
          results[target] = await clients.naver.postArticle({ ...board, title, message, link, images });
        }
        Object.assign(results[target], { ok: true, name });
      } catch (err) {
        results[target] = { ok: false, name, error: err.message };
      }
    }),
  );
  return results;
}
