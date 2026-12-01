// 작은 유틸리티: 시드 RNG, 최소 힙, 한국어 조사.

export class Rng {
  constructor(private s: number) {}
  next(): number {
    // mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(n: number) { return Math.floor(this.next() * n); }
  pick<T>(arr: readonly T[]): T { return arr[this.int(arr.length)]; }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

/** (우선순위, 값) 최소 힙 */
export class MinHeap {
  private pri: number[] = [];
  private val: number[] = [];
  get size() { return this.pri.length; }
  push(p: number, v: number) {
    const pri = this.pri, val = this.val;
    let i = pri.length;
    pri.push(p); val.push(v);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pri[parent] <= p) break;
      pri[i] = pri[parent]; val[i] = val[parent];
      i = parent;
    }
    pri[i] = p; val[i] = v;
  }
  /** 최소값을 꺼낸다. 꺼낸 우선순위는 lastPri */
  lastPri = 0;
  pop(): number {
    const pri = this.pri, val = this.val;
    const top = val[0];
    this.lastPri = pri[0];
    const p = pri.pop()!, v = val.pop()!;
    const n = pri.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && pri[c + 1] < pri[c]) c++;
        if (pri[c] >= p) break;
        pri[i] = pri[c]; val[i] = val[c];
        i = c;
      }
      pri[i] = p; val[i] = v;
    }
    return top;
  }
}

/** 받침 여부에 따라 조사 선택: josa('평양', '이', '가') → '평양이' */
export function josa(word: string, withBatchim: string, without: string): string {
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return word + without;
  return word + ((code - 0xac00) % 28 ? withBatchim : without);
}

/** 해시 기반 값 노이즈 (지형 생성용) */
export function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const h = (a: number, b: number) => {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 2147483647);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(xf), v = s(yf);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
