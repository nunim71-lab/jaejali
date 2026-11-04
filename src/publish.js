// 설정 읽기 + 여러 곳(페이스북 페이지, 네이버 카페)에 한 번에 게시
import { readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FacebookPageClient, loadFacebookConfig } from './facebook.js';
import { NaverCafeClient, loadNaverConfig } from './naver.js';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const TARGET_NAMES = { facebook: '페이스북 페이지', naver: '네이버 카페' };

const SETTINGS_FILE = path.join(ROOT, 'data', 'settings.json');
const NAVER_TOKEN_FILE = path.join(ROOT, 'data', 'naver-token.json');
// 화면에서 저장할 수 있는 설정 (나머지는 .env 또는 서버 환경변수로)
export const SCREEN_SETTING_KEYS = ['NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET', 'NAVER_CAFE_CLUB_ID', 'NAVER_CAFE_MENU_ID'];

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
  const naverConfig = loadNaverConfig(env, { baseUrl: publicUrl });
  return {
    facebook: fbConfig ? new FacebookPageClient(fbConfig) : null,
    naver: naverConfig ? new NaverCafeClient({ ...naverConfig, tokenFile: NAVER_TOKEN_FILE }) : null,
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
export async function publish(clients, { targets, title, message = '', link = '', image, scheduleAt }) {
  const chosen = (targets?.length ? targets : Object.keys(clients)).filter((t) => t in TARGET_NAMES);
  if (!chosen.length) throw new Error('올릴 곳을 하나 이상 선택하세요.');

  const results = {};
  await Promise.all(
    chosen.map(async (target) => {
      const client = clients[target];
      try {
        if (!client) throw new Error(`${TARGET_NAMES[target]} 설정이 없습니다. .env 파일을 확인하세요.`);
        if (target === 'facebook') {
          results.facebook = image
            ? await client.postPhoto({ message, image, scheduleAt })
            : await client.postText({ message, link, scheduleAt });
        } else {
          if (scheduleAt) throw new Error('네이버 카페는 예약 게시를 지원하지 않습니다.');
          if (image) throw new Error('네이버 카페는 아직 사진 첨부를 지원하지 않습니다. 사진 없이 올려주세요.');
          results.naver = await client.postArticle({ title, message, link });
        }
        results[target].ok = true;
      } catch (err) {
        results[target] = { ok: false, error: err.message };
      }
    }),
  );
  return results;
}
