// CMSTAR's Gaming Hub 서버
// - 빌드된 웹페이지(dist) 제공 + 헬스체크(/healthz)
// - /ws: 한반도 전선 멀티플레이 (매칭 대기열 → 방(로비) → 서버가 시뮬레이션 실행)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Lobby } from './lobby';

const ROOT = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const lobby = new Lobby();

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...lobby.stats() }));
      return;
    }
    // 경로 조작 방지: dist 밖으로 못 나가게
    const path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    const file = path.startsWith(ROOT) && (await stat(path).catch(() => null))?.isFile() ? path : join(ROOT, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(body);
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('server error');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', (ws) => lobby.connect(ws));

// 연결 유지 확인 (끊긴 소켓 정리)
setInterval(() => {
  for (const ws of wss.clients) {
    const w = ws as typeof ws & { alive?: boolean };
    if (w.alive === false) { ws.terminate(); continue; }
    w.alive = false;
    ws.ping();
  }
}, 20000);
wss.on('connection', (ws) => {
  (ws as typeof ws & { alive?: boolean }).alive = true;
  ws.on('pong', () => { (ws as typeof ws & { alive?: boolean }).alive = true; });
});

server.listen(PORT, () => console.log(`CMSTAR's Gaming Hub on http://localhost:${PORT}`));
