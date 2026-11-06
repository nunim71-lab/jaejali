import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSettings } from '../src/publish.js';

test('settings saved by build 1.3 (one board) carry over and can be upgraded to several boards', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jaejal-'));
  const settingsFile = path.join(dir, 'settings.json');
  await writeFile(settingsFile, JSON.stringify({
    NAVER_CLIENT_ID: 'cid', NAVER_CLIENT_SECRET: 'sec', NAVER_CAFE_CLUB_ID: '123', NAVER_CAFE_MENU_ID: '4',
  }));

  const settings = loadSettings({}, { settingsFile });
  assert.deepEqual(settings.clients.naver.boards, [{ clubId: '123', menuId: '4', name: '' }]);

  const clients = await settings.saveSettings({
    NAVER_CLIENT_ID: '', NAVER_CLIENT_SECRET: '', // 빈칸이면 예전 값 유지
    NAVER_BOARDS: [{ clubId: '123', menuId: '4', name: '자유게시판' }, { clubId: '123', menuId: '8', name: '사진' }],
  });
  assert.equal(clients.naver.clientSecret, 'sec');
  assert.deepEqual(clients.naver.boards.map((b) => b.name), ['자유게시판', '사진']);
  const saved = JSON.parse(await readFile(settingsFile, 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['NAVER_BOARDS', 'NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET']);
  assert.equal(loadSettings({}, { settingsFile }).clients.naver.boards.length, 2);
});
