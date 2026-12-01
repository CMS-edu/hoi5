// 한반도 지도 마스크 생성기 (Natural Earth 10m, 퍼블릭 도메인 → world-atlas 패키지)
// 실행: node scripts/build-korea-mask.mjs
// 출력: src/games/frontline/map/korea-mask.ts  (0=바다, 1=한반도 육지, 2=외국 육지, RLE + base64)
import { readFileSync, writeFileSync } from 'node:fs';
import { feature } from 'topojson-client';

// 반드시 src/games/frontline/map/geo.ts 의 값과 같아야 한다.
// K=1: 게임 계산용 격자, K=3: 화면 표시용 고해상도 해안선
const K = Number(process.env.MASK_K ?? 1);
const W = 420 * K, H = 780 * K;
const LON0 = 124.0, LON1 = 131.0, LAT0 = 33.0, LAT1 = 43.1;

const topo = JSON.parse(readFileSync('node_modules/world-atlas/countries-10m.json', 'utf8'));
const countries = feature(topo, topo.objects.countries).features;
const KOREA = new Set(['South Korea', 'North Korea']);

const grid = new Uint8Array(W * H);
const toX = (lon) => ((lon - LON0) / (LON1 - LON0)) * W;
const toY = (lat) => ((LAT1 - lat) / (LAT1 - LAT0)) * H;

function fillPolygon(rings, value) {
  // even-odd 스캔라인 채우기 (구멍 포함)
  const edges = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x1, y1] = [toX(ring[i][0]), toY(ring[i][1])];
      const [x2, y2] = [toX(ring[i + 1][0]), toY(ring[i + 1][1])];
      if (y1 !== y2) edges.push([x1, y1, x2, y2]);
    }
  }
  for (let row = 0; row < H; row++) {
    const y = row + 0.5;
    const xs = [];
    for (const [x1, y1, x2, y2] of edges) {
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let col = a; col <= b; col++) grid[row * W + col] = value;
    }
  }
}

let found = 0;
for (const f of countries) {
  const g = f.geometry;
  if (!g) continue;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const isKorea = KOREA.has(f.properties.name);
  if (isKorea) found++;
  for (const rings of polys) {
    // 대략적인 bbox 체크로 먼 나라는 건너뜀
    const r = rings[0];
    if (!r.some(([lon, lat]) => lon > LON0 - 3 && lon < LON1 + 3 && lat > LAT0 - 3 && lat < LAT1 + 3)) continue;
    fillPolygon(rings, isKorea ? 1 : 2);
  }
}
if (found !== 2) throw new Error('South/North Korea not found: ' + found);
// 한국 영토를 나중에 다시 칠해 국경 겹침 시 한국 우선
for (const f of countries) {
  if (!KOREA.has(f.properties.name)) continue;
  const g = f.geometry;
  for (const rings of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) fillPolygon(rings, 1);
}

// RLE: (value, runLength) 쌍, runLength는 1..255
const out = [];
for (let i = 0; i < grid.length; ) {
  const v = grid[i];
  let n = 1;
  while (i + n < grid.length && grid[i + n] === v && n < 255) n++;
  out.push(v, n);
  i += n;
}
const b64 = Buffer.from(out).toString('base64');
const counts = [0, 0, 0];
for (const v of grid) counts[v]++;
const file = K === 1 ? 'src/games/frontline/map/korea-mask.ts' : `src/games/frontline/map/korea-mask-x${K}.ts`;
writeFileSync(file,
  `// 자동 생성 파일 — scripts/build-korea-mask.mjs${K === 1 ? '' : ` (MASK_K=${K}, 화면 표시용)`}\n// 원본: Natural Earth 1:10m (public domain), via world-atlas\n` +
  `export const MASK_W = ${W};\nexport const MASK_H = ${H};\n` +
  `export const MASK_RLE_B64 =\n  '${b64.match(/.{1,100}/g).join("' +\n  '")}';\n`);
console.log({ W, H, sea: counts[0], korea: counts[1], foreign: counts[2], bytes: b64.length });

// 미리보기(PGM)
if (process.argv[2]) {
  const pgm = Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), Buffer.from(grid.map((v) => [20, 200, 110][v]))]);
  writeFileSync(process.argv[2], pgm);
}
