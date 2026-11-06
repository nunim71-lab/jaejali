#!/usr/bin/env node
// 터미널에서 바로 게시: node src/cli.js "올릴 글" [--to facebook,naver] [--title 제목] [--link URL] [--image 파일|URL] [--at 시각]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadSettings, publish } from './publish.js';

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };

const USAGE = `사용법:
  node src/cli.js "올릴 글"                         설정된 모든 곳(페이스북, 네이버 카페)에 게시
  node src/cli.js "글" --to facebook                페이스북 페이지에만 게시 (naver: 네이버 카페에만)
  node src/cli.js "글" --title "카페 글 제목"       네이버 카페 제목 지정 (없으면 첫 줄이 제목)
  node src/cli.js "글" --link https://...           링크와 함께 게시
  node src/cli.js "글" --image ./사진.jpg           사진과 함께 게시
  node src/cli.js "글" --at "2026-11-01T09:00"      예약 게시 (페이스북만, 최소 10분 뒤)
  node src/cli.js --check                           연결 상태 확인
  node src/cli.js --scheduled                       페이스북 예약 게시물 목록

네이버 카페는 처음 한 번 재잘이 화면(npm start)에서 [네이버 로그인]을 해야 합니다.
--to naver 는 등록한 게시판 전부에 올립니다.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      to: { type: 'string' },
      title: { type: 'string' },
      link: { type: 'string' },
      image: { type: 'string' },
      at: { type: 'string' },
      check: { type: 'boolean' },
      scheduled: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) return console.log(USAGE);

  const { clients } = loadSettings();
  const { facebook, naver } = clients;
  if (!facebook && !naver) throw new Error('.env 파일에 페이스북이나 네이버 카페 설정이 없습니다. README를 확인하세요.');

  if (values.check) {
    if (facebook) {
      try {
        const page = await facebook.getPage();
        console.log(`페이스북 페이지: 연결됨 (${page.name})`);
      } catch (err) {
        console.log(`페이스북 페이지: 연결 실패 - ${err.message}`);
      }
    }
    if (naver) {
      console.log(`네이버 카페: ${(await naver.isLoggedIn()) ? '로그인됨' : '로그인 필요 (웹 화면에서 [네이버 로그인])'}`);
      for (const b of naver.boards) console.log(`  · ${b.name || '게시판'} (카페 ${b.clubId}, 게시판 ${b.menuId})`);
    }
    return;
  }

  if (values.scheduled) {
    if (!facebook) return console.log('페이스북 설정이 없습니다.');
    const posts = await facebook.listScheduled();
    if (!posts.length) return console.log('예약된 게시물이 없습니다.');
    for (const p of posts) {
      console.log(`${new Date(p.scheduled_publish_time * 1000).toLocaleString()}  [${p.id}]  ${p.message || ''}`);
    }
    return;
  }

  const message = positionals.join(' ');
  if (!message && !values.link && !values.image) return console.log(USAGE);

  const targets = values.to
    ? values.to.split(',').map((t) => t.trim())
    : Object.keys(clients).filter((t) => clients[t]);
  let image;
  if (values.image) {
    image = /^https?:\/\//.test(values.image)
      ? { url: values.image }
      : {
          data: await readFile(values.image),
          filename: path.basename(values.image),
          contentType: MIME[path.extname(values.image).toLowerCase()],
        };
  }

  const results = await publish(clients, {
    targets,
    title: values.title,
    message,
    link: values.link,
    images: image ? [image] : [],
    scheduleAt: values.at,
  });

  let failed = false;
  for (const r of Object.values(results)) {
    if (r.ok) {
      console.log(`${r.name}: ${r.scheduled ? '예약 완료' : '게시 완료'}${r.url ? ` ${r.url}` : ` (ID ${r.id})`}`);
    } else {
      failed = true;
      console.log(`${r.name}: 실패 - ${r.error}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`오류: ${err.message}`);
  process.exit(1);
});
