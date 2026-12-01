// CMSTAR's Gaming Hub 서버
// - 지금: 빌드된 정적 파일(dist) 제공 + 헬스체크
// - 나중에: 같은 서버에 WebSocket을 붙여 멀티플레이 (예: /ws)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function sendFile(res, path, cache) {
  const body = await readFile(path);
  res.writeHead(200, {
    'Content-Type': MIME[extname(path)] ?? 'application/octet-stream',
    'Cache-Control': cache ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    // 경로 조작 방지: dist 밖으로 못 나가게
    const path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    if (path.startsWith(ROOT) && (await stat(path).catch(() => null))?.isFile()) {
      await sendFile(res, path, url.pathname.startsWith('/assets/'));
      return;
    }
    // 그 외에는 한 페이지 앱이므로 index.html
    await sendFile(res, join(ROOT, 'index.html'), false);
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('server error');
  }
});

server.listen(PORT, () => console.log(`CMSTAR's Gaming Hub on http://localhost:${PORT}`));
