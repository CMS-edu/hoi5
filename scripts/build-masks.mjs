// 지도 마스크 생성기 (Natural Earth 1:10m, 퍼블릭 도메인 → world-atlas 패키지)
// 실행: npm run map
// 출력: src/games/frontline/map/data/<지도>-x1.ts (게임 계산용), <지도>-x3.ts (화면 표시용 3배 해상도)
//   값: 0=바다, 1=플레이 가능한 땅, 2=외국 땅(통행 불가) — RLE + base64
import { readFileSync, writeFileSync } from 'node:fs';
import { feature } from 'topojson-client';

const BOUNDS = JSON.parse(readFileSync('src/games/frontline/map/map-bounds.json', 'utf8'));
const topo = JSON.parse(readFileSync('node_modules/world-atlas/countries-10m.json', 'utf8'));
const countries = feature(topo, topo.objects.countries).features;
const only = process.argv[2];

function build(id, b, K) {
  const W = b.W * K, H = b.H * K;
  const toX = (lon) => ((lon - b.lon0) / (b.lon1 - b.lon0)) * W;
  const toY = (lat) => ((b.lat1 - lat) / (b.lat1 - b.lat0)) * H;
  const grid = new Uint8Array(W * H);
  // 날짜변경선(±180°)을 넘는 고리는 경도를 이어 붙인다 (+180 → -180 점프 제거)
  const unwrap = (ring) => {
    const out = [[ring[0][0], ring[0][1]]];
    for (let i = 1; i < ring.length; i++) {
      let lon = ring[i][0];
      const prev = out[i - 1][0];
      while (lon - prev > 180) lon -= 360;
      while (lon - prev < -180) lon += 360;
      out.push([lon, ring[i][1]]);
    }
    return out;
  };
  const fill = (rawRings, value) => {
    const unwrapped = rawRings.map(unwrap);
    for (const off of [-360, 0, 360]) {
      const rings = unwrapped.map((r) => r.map(([lon, lat]) => [lon + off, lat]));
      if (!rings[0].some(([lon]) => lon > b.lon0 - 1 && lon < b.lon1 + 1)) continue;
      fillOnce(rings, value);
    }
  };
  const fillOnce = (rings, value) => {
    const edges = [];
    let minY = Infinity, maxY = -Infinity;
    for (const ring of rings) {
      for (let i = 0; i < ring.length - 1; i++) {
        const x1 = toX(ring[i][0]), y1 = toY(ring[i][1]), x2 = toX(ring[i + 1][0]), y2 = toY(ring[i + 1][1]);
        if (y1 !== y2) { edges.push([x1, y1, x2, y2]); minY = Math.min(minY, y1, y2); maxY = Math.max(maxY, y1, y2); }
      }
    }
    for (let row = Math.max(0, Math.floor(minY)); row < Math.min(H, Math.ceil(maxY) + 1); row++) {
      const y = row + 0.5;
      const xs = [];
      for (const [x1, y1, x2, y2] of edges) {
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(xs[k] - 0.5)), e = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
        for (let col = a; col <= e; col++) grid[row * W + col] = value;
      }
    }
  };
  const isPlayable = (name) => b.playable === 'all' || b.playable.includes(name);
  // 외국 땅 먼저, 플레이 가능한 땅을 나중에 칠해 겹치면 플레이 가능 우선
  for (const pass of [false, true]) {
    for (const f of countries) {
      const g = f.geometry;
      if (!g || isPlayable(f.properties.name) !== pass) continue;
      if (f.properties.name === 'Antarctica') continue;
      for (const rings of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
        if (!rings[0].some(([, lat]) => lat > b.lat0 - 5 && lat < b.lat1 + 5)) continue;
        fill(rings, pass ? 1 : 2);
      }
    }
  }
  const out = [];
  for (let i = 0; i < grid.length;) {
    const v = grid[i];
    let n = 1;
    while (i + n < grid.length && grid[i + n] === v && n < 255) n++;
    out.push(v, n);
    i += n;
  }
  const b64 = Buffer.from(out).toString('base64');
  writeFileSync(`src/games/frontline/map/data/${id}-x${K}.ts`,
    `// 자동 생성 파일 — scripts/build-masks.mjs (원본: Natural Earth 1:10m, public domain)\n` +
    `export const MASK_W = ${W};\nexport const MASK_H = ${H};\n` +
    `export const MASK_RLE_B64 =\n  '${b64.match(/.{1,100}/g).join("' +\n  '")}';\n`);
  const land = grid.reduce((a, v) => a + (v === 1 ? 1 : 0), 0);
  console.log(`${id} x${K}: ${W}x${H} land=${land} bytes=${b64.length}`);
}

for (const [id, b] of Object.entries(BOUNDS)) {
  if (only && only !== id) continue;
  build(id, b, 1);
  build(id, b, 3);
}
