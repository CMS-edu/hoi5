// 부대 그림 (위에서 내려다본 모습). 오른쪽(+x)을 바라보는 그림을 한 번 그려 캐시하고, 회전해서 쓴다.
import { UnitType } from '../sim/constants';

const cache = new Map<string, HTMLCanvasElement>();

/** 화면 픽셀 반지름 r 기준으로 그림이 차지하는 반폭 */
export const SPRITE_EXTENT = 1.5;

function shade([r, g, b]: number[], k: number) {
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
}
function tint([r, g, b]: number[], k: number) {
  return `rgb(${Math.round(r + (255 - r) * k)},${Math.round(g + (255 - g) * k)},${Math.round(b + (255 - b) * k)})`;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/**
 * @param r 화면 픽셀 반지름 (정수로 맞춰 캐시)
 * @param scale devicePixelRatio
 */
export function unitSprite(type: UnitType, color: [number, number, number], r: number, scale: number): HTMLCanvasElement {
  const key = `${type}|${color.join(',')}|${r}|${scale}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const R = r * scale;
  const size = Math.ceil(R * SPRITE_EXTENT * 2) + 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.translate(size / 2, size / 2);
  const col = `rgb(${color.join(',')})`;
  const dark = shade(color, 0.38);
  const light = tint(color, 0.35);
  const lw = Math.max(1, R * 0.14);
  g.lineJoin = 'round';
  g.lineCap = 'round';

  // 그림자
  g.fillStyle = 'rgba(0,0,0,.28)';
  g.beginPath();
  g.ellipse(R * 0.14, R * 0.18, R * (type === UnitType.Infantry ? 0.85 : 1.15), R * 0.85, 0, 0, Math.PI * 2);
  g.fill();

  if (type === UnitType.Infantry) {
    // 소총: 오른쪽 어깨에서 앞으로
    g.strokeStyle = '#2a2622';
    g.lineWidth = Math.max(1, R * 0.17);
    g.beginPath(); g.moveTo(R * 0.05, R * 0.42); g.lineTo(R * 1.25, R * 0.42); g.stroke();
    // 어깨
    g.fillStyle = col; g.strokeStyle = dark; g.lineWidth = lw;
    g.beginPath(); g.ellipse(-R * 0.05, 0, R * 0.52, R * 0.9, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    // 철모
    g.fillStyle = light;
    g.beginPath(); g.arc(R * 0.05, 0, R * 0.44, 0, Math.PI * 2); g.fill(); g.stroke();
  } else if (type === UnitType.Armor) {
    // 궤도
    g.fillStyle = '#2b2b2b';
    roundRect(g, -R * 1.05, -R * 0.82, R * 2.1, R * 0.36, R * 0.15); g.fill();
    roundRect(g, -R * 1.05, R * 0.46, R * 2.1, R * 0.36, R * 0.15); g.fill();
    // 차체
    g.fillStyle = col; g.strokeStyle = dark; g.lineWidth = lw;
    roundRect(g, -R * 0.95, -R * 0.56, R * 1.9, R * 1.12, R * 0.22); g.fill(); g.stroke();
    // 포신
    g.fillStyle = dark;
    roundRect(g, R * 0.2, -R * 0.09, R * 1.25, R * 0.18, R * 0.06); g.fill();
    // 포탑
    g.fillStyle = light;
    g.beginPath(); g.arc(-R * 0.05, 0, R * 0.42, 0, Math.PI * 2); g.fill(); g.stroke();
  } else {
    // 다리(포가)
    g.strokeStyle = dark; g.lineWidth = Math.max(1, R * 0.16);
    g.beginPath();
    g.moveTo(-R * 0.1, -R * 0.18); g.lineTo(-R * 1.05, -R * 0.6);
    g.moveTo(-R * 0.1, R * 0.18); g.lineTo(-R * 1.05, R * 0.6);
    g.stroke();
    // 포신
    g.fillStyle = '#34312d';
    roundRect(g, -R * 0.1, -R * 0.11, R * 1.55, R * 0.22, R * 0.08); g.fill();
    // 바퀴
    g.fillStyle = '#2b2b2b';
    g.beginPath(); g.arc(0, -R * 0.66, R * 0.27, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(0, R * 0.66, R * 0.27, 0, Math.PI * 2); g.fill();
    // 방패
    g.fillStyle = col; g.strokeStyle = dark; g.lineWidth = lw;
    roundRect(g, -R * 0.28, -R * 0.5, R * 0.5, R * 1.0, R * 0.12); g.fill(); g.stroke();
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, c);
  return c;
}

/** 상륙정 (병사 아래에 그림) */
export function boatSprite(r: number, scale: number): HTMLCanvasElement {
  const key = `boat|${r}|${scale}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const R = r * scale;
  const size = Math.ceil(R * SPRITE_EXTENT * 2) + 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.translate(size / 2, size / 2);
  // 물결
  g.strokeStyle = 'rgba(220,240,255,.55)'; g.lineWidth = Math.max(1, R * 0.1);
  g.beginPath(); g.arc(-R * 1.2, 0, R * 0.9, -0.9, 0.9); g.stroke();
  // 선체
  g.fillStyle = '#6b5a44'; g.strokeStyle = '#2d241a'; g.lineWidth = Math.max(1, R * 0.12);
  g.beginPath();
  g.moveTo(-R * 1.25, -R * 0.75); g.lineTo(R * 0.9, -R * 0.75); g.lineTo(R * 1.35, 0); g.lineTo(R * 0.9, R * 0.75); g.lineTo(-R * 1.25, R * 0.75);
  g.closePath(); g.fill(); g.stroke();
  cache.set(key, c);
  return c;
}
