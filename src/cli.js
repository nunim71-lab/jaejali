#!/usr/bin/env node
// 터미널에서 바로 게시: node src/cli.js "올릴 글" [--link URL] [--image 파일|URL] [--at "2026-11-01 09:00"]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FacebookPageClient, loadConfig } from './facebook.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };

const USAGE = `사용법:
  node src/cli.js "올릴 글"                         글 게시
  node src/cli.js "글" --link https://...           링크와 함께 게시
  node src/cli.js "글" --image ./사진.jpg           사진과 함께 게시 (파일 또는 URL)
  node src/cli.js "글" --at "2026-11-01T09:00"      예약 게시 (최소 10분 뒤)
  node src/cli.js --check                           토큰/페이지 연결 확인
  node src/cli.js --scheduled                       예약된 게시물 목록`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      link: { type: 'string' },
      image: { type: 'string' },
      at: { type: 'string' },
      check: { type: 'boolean' },
      scheduled: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) return console.log(USAGE);

  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    // .env가 없으면 환경변수만 사용
  }
  const client = new FacebookPageClient(loadConfig());

  if (values.check) {
    const page = await client.getPage();
    return console.log(`연결됨: ${page.name} (ID ${page.id})`);
  }

  if (values.scheduled) {
    const posts = await client.listScheduled();
    if (!posts.length) return console.log('예약된 게시물이 없습니다.');
    for (const p of posts) {
      console.log(`${new Date(p.scheduled_publish_time * 1000).toLocaleString()}  [${p.id}]  ${p.message || ''}`);
    }
    return;
  }

  const message = positionals.join(' ');
  if (!message && !values.link && !values.image) return console.log(USAGE);

  let result;
  if (values.image) {
    const image = /^https?:\/\//.test(values.image)
      ? { url: values.image }
      : {
          data: await readFile(values.image),
          filename: path.basename(values.image),
          contentType: MIME[path.extname(values.image).toLowerCase()],
        };
    result = await client.postPhoto({ message, image, scheduleAt: values.at });
  } else {
    result = await client.postText({ message, link: values.link, scheduleAt: values.at });
  }
  console.log(result.scheduled ? `예약 완료! 게시물 ID: ${result.id}` : `게시 완료! 게시물 ID: ${result.id}`);
}

main().catch((err) => {
  console.error(`오류: ${err.message}`);
  process.exit(1);
});
