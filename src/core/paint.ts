/**
 * 칠한 그림. 면 색 위에 덮는 투명한 층이라, 칠하지 않은 곳은 면 색이 그대로 보인다.
 * 타일로 나눠 바뀐 것만 새로 만든다. 그래서 실행 취소가 그림을 통째로 쌓지 않는다
 */
import { faceNormal, hasUv, triangulate, type Elems, type Face, type Mesh, type V3 } from './mesh';
import type { Obj } from './store';
import { unwrap } from './unwrap';

/** 그림 한 변의 픽셀 수 */
export const SIZE = 1024;
export const TILE = 64;
export const PER_ROW = SIZE / TILE;
/** 타일마다 RGBA (sRGB, 알파를 곱해 둔 값). 칠한 적 없으면 null */
export type Paint = readonly (Uint8Array | null)[];
export const BLANK: Paint = Array.from({ length: PER_ROW * PER_ROW }, () => null);

const tileOf = (x: number, y: number): number => Math.floor(y / TILE) * PER_ROW + Math.floor(x / TILE);
const inTile = (x: number, y: number): number => ((y % TILE) * TILE + (x % TILE)) * 4;

/** 조각 밖으로 이만큼(px) 더 칠한다. 화면에서 가장자리가 옆의 빈 픽셀과 섞여 틈으로 보이지 않게 한다 */
const EDGE = 2;

/** 그림 위의 삼각형에 드는 픽셀마다 부른다. w 는 세 꼭짓점의 몫, out 은 삼각형 밖으로 벗어난 거리 */
export function eachPixel(t: ArrayLike<number>, at: number, f: (x: number, y: number, w0: number, w1: number, w2: number, out: number) => void): void {
  const [ax, ay, bx, by, cx, cy] = [t[at], t[at + 1], t[at + 2], t[at + 3], t[at + 4], t[at + 5]];
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area) < 1e-9) return;
  const x1 = Math.min(SIZE - 1, Math.ceil(Math.max(ax, bx, cx) + EDGE - 0.5));
  const y1 = Math.min(SIZE - 1, Math.ceil(Math.max(ay, by, cy) + EDGE - 0.5));
  for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy) - EDGE - 0.5)); y <= y1; y++)
    for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx) - EDGE - 0.5)); x <= x1; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      let w1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
      let w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
      let out = 0;
      if (w1 < 0 || w2 < 0 || w1 + w2 > 1) {
        // 밖이면 가장 가까운 변 위의 자리로 본다
        out = Infinity;
        const near = (sx: number, sy: number, ex: number, ey: number, side: number): void => {
          const [dx, dy] = [ex - sx, ey - sy];
          const k = Math.min(1, Math.max(0, ((px - sx) * dx + (py - sy) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(sx + dx * k - px, sy + dy * k - py);
          if (d >= out) return;
          out = d;
          [w1, w2] = side === 0 ? [k, 0] : side === 1 ? [1 - k, k] : [0, 1 - k];
        };
        near(ax, ay, bx, by, 0);
        near(bx, by, cx, cy, 1);
        near(cx, cy, ax, ay, 2);
        if (out > EDGE) continue;
      }
      f(x, y, 1 - w1 - w2, w1, w2, out);
    }
}

/** 면을 이루는 삼각형들의 꼭짓점이 면에서 몇 번째인지 */
const corners = (m: Mesh, f: Face): number[][] => triangulate(m, f).map((t) => t.map((i) => f.v.indexOf(i)));
const uvPx = (f: Face, tri: number[]): number[] => tri.flatMap((c) => [f.uv![c * 2] * SIZE, f.uv![c * 2 + 1] * SIZE]);

/** 그림에서 (x, y) px 자리의 색. 이웃 픽셀과 섞는다 */
export function sample(paint: Paint, x: number, y: number): [number, number, number, number] {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  const [fx, fy] = [x - 0.5, y - 0.5].map((n) => Math.min(SIZE - 1, Math.max(0, n)));
  const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
  for (const [ix, iy, w] of [[x0, y0, (1 - fx + x0) * (1 - fy + y0)], [x0 + 1, y0, (fx - x0) * (1 - fy + y0)], [x0, y0 + 1, (1 - fx + x0) * (fy - y0)], [x0 + 1, y0 + 1, (fx - x0) * (fy - y0)]]) {
    const t = w > 0 ? paint[tileOf(ix, iy)] : null;
    if (!t) continue;
    const k = inTile(ix, iy);
    for (let c = 0; c < 4; c++) out[c] += t[k + c] * w;
  }
  return out;
}
/** 면 색 위에 칠한 색을 덮은 것 */
export const over = (base: number, p: ArrayLike<number>): number =>
  [16, 8, 0].reduce((s, shift, c) => s | (Math.min(255, Math.round(((base >> shift) & 255) * (1 - p[3] / 255) + p[c])) << shift), 0);

/** 새로 펼치고, 전에 칠한 것이 있으면 새 자리로 옮긴다. 면마다 다른 그림에서 가져올 수 있다 */
export function relayout(m: Mesh, scale: V3, from: (face: number) => Paint | undefined): { mesh: Mesh; paint: Paint } {
  const mesh: Mesh = { verts: m.verts, faces: unwrap(m, scale, SIZE) };
  const tiles = [...BLANK];
  if (m.faces.some((f, i) => hasUv(f) && from(i)?.some((t) => t))) {
    const best = new Float32Array(SIZE * SIZE).fill(Infinity);
    m.faces.forEach((f, i) => {
      const old = hasUv(f) ? from(i) : undefined;
      if (!old || !hasUv(mesh.faces[i])) return;
      for (const tri of corners(m, f)) {
        const s = uvPx(f, tri);
        eachPixel(uvPx(mesh.faces[i], tri), 0, (x, y, w0, w1, w2, out) => {
          if (out >= best[y * SIZE + x]) return;
          best[y * SIZE + x] = out;
          const c = sample(old, s[0] * w0 + s[2] * w1 + s[4] * w2, s[1] * w0 + s[3] * w1 + s[5] * w2);
          const n = tileOf(x, y);
          if (!c[3] && !tiles[n]) return;
          (tiles[n] ??= new Uint8Array(TILE * TILE * 4)).set(c.map(Math.round), inTile(x, y));
        });
      }
    });
  }
  return { mesh, paint: tiles };
}

/** 칠할 자리가 없는 면(새로 생긴 면)이 있으면 다시 펼친다 */
export const ready = (o: Obj): { mesh: Mesh; paint: Paint } => (o.paint && o.mesh.faces.every(hasUv) ? { mesh: o.mesh, paint: o.paint } : relayout(o.mesh, o.scale, () => o.paint));

export interface Under {
  /** 면 색만 칠한 도면. 조각 밖은 투명하다 */
  rgba: Uint8ClampedArray<ArrayBuffer>;
  /** 픽셀마다 조각의 번호. 밖은 0 */
  island: Int32Array;
}
const unders = new WeakMap<Face[], Under>();
export function under(m: Mesh): Under {
  const had = unders.get(m.faces);
  if (had) return had;
  // 변을 나눠 쓰고 그림에서도 붙어 있는 면끼리 한 조각이다
  const root = m.faces.map((_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const edges = new Map<string, number>();
  m.faces.forEach(({ v, uv }, i) => {
    if (!uv) return;
    v.forEach((a, k) => {
      const j = (k + 1) % v.length;
      const [p, q] = [`${a} ${uv[k * 2]} ${uv[k * 2 + 1]}`, `${v[j]} ${uv[j * 2]} ${uv[j * 2 + 1]}`];
      const key = p < q ? `${p} ${q}` : `${q} ${p}`;
      const other = edges.get(key);
      if (other === undefined) edges.set(key, i);
      else root[find(i)] = find(other);
    });
  });
  const u: Under = { rgba: new Uint8ClampedArray(SIZE * SIZE * 4), island: new Int32Array(SIZE * SIZE) };
  const best = new Float32Array(SIZE * SIZE).fill(Infinity);
  m.faces.forEach((f, i) => {
    if (!hasUv(f)) return;
    const rgba = [f.color >> 16, (f.color >> 8) & 255, f.color & 255, 255];
    const id = find(i) + 1;
    for (const tri of corners(m, f))
      eachPixel(uvPx(f, tri), 0, (x, y, _0, _1, _2, out) => {
        const k = y * SIZE + x;
        if (out >= best[k]) return;
        best[k] = out;
        u.island[k] = id;
        u.rgba.set(rgba, k * 4);
      });
  });
  unders.set(m.faces, u);
  return u;
}

/** 면 색과 칠한 것을 한 장으로 합친다. 내보낼 때와 도면을 그릴 때 쓴다. only 를 주면 그 타일만 */
export function flatten(m: Mesh, paint: Paint, out: Uint8ClampedArray, only?: Iterable<number>): void {
  const { rgba } = under(m);
  for (const n of only ?? paint.keys()) {
    const t = paint[n];
    const [tx, ty] = [(n % PER_ROW) * TILE, Math.floor(n / PER_ROW) * TILE];
    for (let y = 0; y < TILE; y++) {
      const k = ((ty + y) * SIZE + tx) * 4;
      out.set(rgba.subarray(k, k + TILE * 4), k);
      if (!t) continue;
      for (let x = 0; x < TILE; x++) {
        const [s, d] = [(y * TILE + x) * 4, k + x * 4];
        const a = t[s + 3];
        if (!a || !rgba[d + 3]) continue;
        for (let c = 0; c < 3; c++) out[d + c] = t[s + c] + (rgba[d + c] * (255 - a)) / 255;
      }
    }
  }
}

export const painted = (o: Obj): o is Obj & { paint: Paint } => !!o.paint?.some((t) => t);

/** 다른 프로그램에 줄 그림. 조각 밖은 평균 색으로 채운다. 비워 두면 멀리서 볼 때 가장자리에 섞여 든다 */
export function bake(m: Mesh, paint: Paint): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  flatten(m, paint, out);
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < out.length; i += 4) if (out[i + 3]) for (let c = 0; c < 4; c++) sum[c] += out[i + c];
  const mean = sum.map((n) => (n * 255) / (sum[3] || 1));
  mean[3] = 255;
  for (let i = 0; i < out.length; i += 4) if (!out[i + 3]) out.set(mean, i);
  return out;
}

/** 고른 면 위에 칠한 것을 지운다. 면 색을 새로 정하면 그 색이 보여야 한다 */
export function clearFaces(paint: Paint, m: Mesh, picked: Elems): Paint {
  if (!paint.some((t) => t)) return paint;
  const wipe = new Set<number>();
  const keep = new Set<number>();
  m.faces.forEach((f, i) => {
    if (!hasUv(f)) return;
    const mine = picked.has(String(i));
    for (const tri of corners(m, f)) eachPixel(uvPx(f, tri), 0, (x, y, _0, _1, _2, out) => void ((mine || !out) && (mine ? wipe : keep).add(y * SIZE + x)));
  });
  const tiles = [...paint];
  for (const k of wipe) {
    if (keep.has(k)) continue;
    const [x, y] = [k % SIZE, Math.floor(k / SIZE)];
    const n = tileOf(x, y);
    if (!tiles[n]) continue;
    if (tiles[n] === paint[n]) tiles[n] = tiles[n].slice();
    tiles[n].fill(0, inTile(x, y), inTile(x, y) + 4);
  }
  return tiles;
}

// ── 모양을 고친 뒤 ─────────────────────────────────────────

const kept = new WeakMap<Face[], Face[]>();
/**
 * 칠한 뒤 모양을 고치면 새로 생긴 면에는 그림의 자리가 없다. 원래 면 위에 그대로 놓인 것(선 넣기, 나누기, 베벨의 안쪽)은
 * 그 자리를 물려받고, 나머지는 가까운 곳에 칠한 색을 면 색으로 받는다
 */
export function keepUv(old: Mesh, m: Mesh, paint: Paint): Mesh {
  if (m.faces === old.faces || m.faces.every(hasUv)) return m;
  let faces = kept.get(m.faces);
  if (!faces) kept.set(m.faces, (faces = inherit(old, m, paint)));
  return { verts: m.verts, faces };
}

function inherit(old: Mesh, m: Mesh, paint: Paint): Face[] {
  const from = old.faces.filter(hasUv);
  const box = new Float64Array(from.length * 6);
  const mid = new Float64Array(from.length * 3);
  from.forEach((f, i) => {
    for (let c = 0; c < 3; c++) {
      const n = f.v.map((k) => old.verts[k][c]);
      box[i * 6 + c] = Math.min(...n);
      box[i * 6 + 3 + c] = Math.max(...n);
      mid[i * 3 + c] = n.reduce((a, b) => a + b, 0) / n.length;
    }
  });
  const size = Math.max(1e-6, ...[0, 1, 2].map((c) => old.verts.reduce((a, v) => Math.max(a, Math.abs(v[c])), 0)));
  const eps = size * 1e-5;
  const missing = m.faces.reduce((n, f) => n + (hasUv(f) ? 0 : 1), 0);
  // shortcut: 하나하나 견준다. 면이 많은 모델을 통째로 줄이면 너무 오래 걸려서 칠한 색을 물려주지 않는다. 필요해지면 칸으로 나눠 찾는다
  const nearby = missing * from.length < 4e7;
  return m.faces.map((f) => {
    if (hasUv(f)) return f;
    const p = f.v.map((i) => m.verts[i]);
    const q = [0, 1, 2].map((c) => p.reduce((s, v) => s + v[c], 0) / p.length);
    const n = faceNormal(m, f);
    let closest = -1;
    let least = Infinity;
    for (let i = 0; nearby && i < from.length; i++) {
      let inside = true;
      for (let c = 0; inside && c < 3; c++) inside = p.every((v) => v[c] >= box[i * 6 + c] - eps && v[c] <= box[i * 6 + 3 + c] + eps);
      if (inside && faceNormal(old, from[i]).dot(n) > 0.5) {
        const uv = p.map((v) => uvAt(old, from[i], v, eps));
        if (uv.every((x) => x)) return { ...f, uv: uv.flatMap((x) => x!) };
      }
      const d = (q[0] - mid[i * 3]) ** 2 + (q[1] - mid[i * 3 + 1]) ** 2 + (q[2] - mid[i * 3 + 2]) ** 2;
      if (d < least) [least, closest] = [d, i];
    }
    const bare: Face = { v: f.v, color: f.color };
    if (closest < 0) return bare;
    const { uv } = from[closest];
    const center = [0, 1].map((c) => (uv!.reduce((s, x, k) => s + (k % 2 === c ? x : 0), 0) / (uv!.length / 2)) * SIZE);
    const c = sample(paint, center[0], center[1]);
    return c[3] ? { ...bare, color: over(f.color, c) } : bare;
  });
}

/** 면 f 위의 점 p 가 그림의 어디인지. 면을 벗어났으면 null */
function uvAt(m: Mesh, f: Face, p: V3, eps: number): [number, number] | null {
  for (const tri of corners(m, f)) {
    const [a, b, c] = tri.map((k) => m.verts[f.v[k]]);
    const sub = (x: V3, y: V3): V3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    const dot = (x: V3, y: V3): number => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const [u, w, r] = [sub(b, a), sub(c, a), sub(p, a)];
    const [uu, uw, ww, ru, rw] = [dot(u, u), dot(u, w), dot(w, w), dot(r, u), dot(r, w)];
    const det = uu * ww - uw * uw;
    if (det <= 0) continue;
    const [w1, w2] = [(ru * ww - rw * uw) / det, (rw * uu - ru * uw) / det];
    if (w1 < -1e-4 || w2 < -1e-4 || w1 + w2 > 1.0001) continue;
    if (Math.hypot(...[0, 1, 2].map((k) => r[k] - u[k] * w1 - w[k] * w2)) > eps) continue;
    return [0, 1].map((k) => f.uv![tri[0] * 2 + k] * (1 - w1 - w2) + f.uv![tri[1] * 2 + k] * w1 + f.uv![tri[2] * 2 + k] * w2) as [number, number];
  }
  return null;
}

export const keepPaint = (before: Obj[], objects: Obj[]): Obj[] => {
  if (objects === before || !objects.some((o) => o.paint)) return objects;
  let changed = false;
  const out = objects.map((o) => {
    const old = o.paint && before.find((b) => b.id === o.id);
    const mesh = old ? keepUv(old.mesh, o.mesh, o.paint!) : o.mesh;
    if (mesh === o.mesh) return o;
    changed = true;
    return { ...o, mesh };
  });
  return changed ? out : objects;
};

// ── 획 ────────────────────────────────────────────────────

/** 한 획. 같은 곳을 여러 번 지나가도 가장자리가 진해지지 않게, 늘 원래 그림에 한 번만 덮는다 */
export class Stroke {
  private readonly cover = new Map<number, Uint8Array>();
  private readonly dirty = new Set<number>();
  private now: Paint;

  /** color 가 null 이면 지운다 */
  constructor(private readonly base: Paint, private readonly color: number | null) {
    this.now = base;
  }

  /** (x, y) 를 k (0~1) 만큼 덮는다 */
  put(x: number, y: number, k: number): void {
    if (k <= 0) return;
    const n = tileOf(x, y);
    let t = this.cover.get(n);
    if (!t) this.cover.set(n, (t = new Uint8Array(TILE * TILE)));
    const i = (y % TILE) * TILE + (x % TILE);
    const v = Math.min(255, Math.round(k * 255));
    if (v <= t[i]) return;
    t[i] = v;
    this.dirty.add(n);
  }

  get touched(): boolean {
    return this.cover.size > 0;
  }

  paint(): Paint {
    if (!this.dirty.size) return this.now;
    const tiles = [...this.now];
    const rgba = this.color === null ? [0, 0, 0, 0] : [this.color >> 16, (this.color >> 8) & 255, this.color & 255, 255];
    for (const n of this.dirty) {
      const [old, cover] = [this.base[n], this.cover.get(n)!];
      if (!old && this.color === null) continue;
      const t = old ? old.slice() : new Uint8Array(TILE * TILE * 4);
      for (let i = 0; i < cover.length; i++) {
        const k = cover[i] / 255;
        if (k) for (let c = 0; c < 4; c++) t[i * 4 + c] = Math.round(t[i * 4 + c] * (1 - k) + rgba[c] * k);
      }
      tiles[n] = t;
    }
    this.dirty.clear();
    return (this.now = tiles);
  }
}

/** 모델 위에서 칠할 때 쓰는 삼각형 표. 자리는 크기만 곱하고 돌리거나 옮기지 않은 값이다 */
export class Surface {
  private readonly pos: Float64Array;
  private readonly uv: Float64Array;
  /** 삼각형마다 둘러싼 공 [x, y, z, 반지름], 법선, 픽셀 하나의 크기 */
  private readonly ball: Float64Array;
  private readonly normal: Float64Array;
  private readonly texel: Float64Array;

  constructor(m: Mesh, scale: V3) {
    const tris = m.faces.flatMap((f) => (hasUv(f) ? corners(m, f).map((t) => ({ f, t })) : []));
    this.pos = new Float64Array(tris.length * 9);
    this.uv = new Float64Array(tris.length * 6);
    this.ball = new Float64Array(tris.length * 4);
    this.normal = new Float64Array(tris.length * 3);
    this.texel = new Float64Array(tris.length);
    const turned = Math.sign(scale[0] * scale[1] * scale[2]);
    tris.forEach(({ f, t }, i) => {
      const p = t.map((k) => m.verts[f.v[k]].map((n, c) => n * scale[c]));
      const mid = [0, 1, 2].map((c) => (p[0][c] + p[1][c] + p[2][c]) / 3);
      const [u, w] = [p[1], p[2]].map((q) => q.map((n, c) => n - p[0][c]));
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]].map((x) => x * turned);
      const px = uvPx(f, t);
      this.pos.set(p.flat(), i * 9);
      this.uv.set(px, i * 6);
      this.ball.set([...mid, Math.max(...p.map((q) => Math.hypot(...q.map((x, c) => x - mid[c]))))], i * 4);
      this.normal.set(n, i * 3);
      const flat = Math.abs((px[2] - px[0]) * (px[5] - px[1]) - (px[4] - px[0]) * (px[3] - px[1]));
      this.texel[i] = Math.sqrt(Math.hypot(...n) / (flat || 1));
    });
  }

  /** 삼각형 i 의 안쪽을 보고 있는가 */
  isBack(i: number, eye: V3): boolean {
    return [0, 1, 2].reduce((s, c) => s + this.normal[i * 3 + c] * (eye[c] - this.ball[i * 4 + c]), 0) <= 0;
  }

  /** a 에서 b 까지 반지름 r 로 문지른다. eye 에서 보이는 쪽을 보는 면에만 묻는다. back 이면 뒤집힌 면 */
  rub(s: Stroke, a: V3, b: V3, r: number, eye: V3, back: boolean): void {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
    const far = (x: number, y: number, z: number): number => {
      const k = Math.min(1, Math.max(0, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / len));
      return Math.hypot(a[0] + d[0] * k - x, a[1] + d[1] * k - y, a[2] + d[2] * k - z);
    };
    const { pos, ball } = this;
    for (let i = 0; i < this.texel.length; i++) {
      const [bx, by, bz] = [ball[i * 4], ball[i * 4 + 1], ball[i * 4 + 2]];
      const soft = this.texel[i];
      if (far(bx, by, bz) > ball[i * 4 + 3] + r + soft) continue;
      if (this.isBack(i, eye) !== back) continue;
      const p = i * 9;
      eachPixel(this.uv, i * 6, (x, y, w0, w1, w2) => {
        const at = far(pos[p] * w0 + pos[p + 3] * w1 + pos[p + 6] * w2, pos[p + 1] * w0 + pos[p + 4] * w1 + pos[p + 7] * w2, pos[p + 2] * w0 + pos[p + 5] * w1 + pos[p + 8] * w2);
        s.put(x, y, (r - at) / soft + 0.5);
      });
    }
  }
}

/** 도면 위에서 a 부터 b 까지 반지름 r(px) 로 문지른다. 옆의 다른 조각에는 묻지 않는다 */
export function rubSheet(s: Stroke, u: Under, island: number, a: [number, number], b: [number, number], r: number): void {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len = dx * dx + dy * dy || 1;
  const clamp = (n: number): number => Math.min(SIZE - 1, Math.max(0, Math.floor(n)));
  for (let y = clamp(Math.min(a[1], b[1]) - r - 1); y <= clamp(Math.max(a[1], b[1]) + r + 1); y++)
    for (let x = clamp(Math.min(a[0], b[0]) - r - 1); x <= clamp(Math.max(a[0], b[0]) + r + 1); x++) {
      if (u.island[y * SIZE + x] !== island) continue;
      const k = Math.min(1, Math.max(0, ((x + 0.5 - a[0]) * dx + (y + 0.5 - a[1]) * dy) / len));
      s.put(x, y, r - Math.hypot(a[0] + dx * k - x - 0.5, a[1] + dy * k - y - 0.5) + 0.5);
    }
}
