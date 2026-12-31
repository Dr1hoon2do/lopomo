/**
 * 모델을 종이처럼 펼친다. 앞·뒤·옆·위·아래에서 본 모습대로 잘라 한 장에 늘어놓는다.
 * 늘어남이 가장 적은 방법은 아니지만, 도면에서 얼굴 앞면이 똑바로 선 얼굴 앞면으로 보인다
 */
import { faceNormal, triangulate, type Face, type Mesh, type V3 } from './mesh';

/** 보는 방향마다 화면의 [오른쪽, 아래] 가 되는 축과 부호. X+ X- Y+ Y- Z+ Z- */
const VIEWS: [number, number, number, number][] = [[2, -1, 1, -1], [2, 1, 1, -1], [0, 1, 2, 1], [0, 1, 2, -1], [0, 1, 1, -1], [0, -1, 1, -1]];
const toward = (n: V3, side: number): number => n[side >> 1] * (side % 2 ? -1 : 1);

type P2 = [number, number];
type Tri = [P2, P2, P2];

/** 두 삼각형이 살짝 닿은 정도보다 더 겹치는가 */
function overlap(a: Tri, b: Tri, eps: number): boolean {
  for (const t of [a, b])
    for (let i = 0; i < 3; i++) {
      const [p, q] = [t[i], t[(i + 1) % 3]];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < eps) return false; // 넓이가 없는 삼각형
      const [x, y] = [(q[1] - p[1]) / len, (p[0] - q[0]) / len];
      const [da, db] = [a, b].map((s) => s.map((r) => r[0] * x + r[1] * y));
      if (Math.min(Math.max(...da), Math.max(...db)) - Math.max(Math.min(...da), Math.min(...db)) <= eps) return false;
    }
  return true;
}

interface Chart {
  faces: number[];
  side: number;
  min: P2;
  size: P2;
}

/** 이어진 면끼리 묶는다 */
function islands(ids: Iterable<number>, near: number[][], together: (a: number, b: number) => boolean): number[][] {
  const left = new Set(ids);
  const out: number[][] = [];
  for (const start of left) {
    left.delete(start);
    const group = [start];
    for (const i of group)
      for (const j of near[i])
        if (left.has(j) && together(i, j)) {
          left.delete(j);
          group.push(j);
        }
    out.push(group);
  }
  return out;
}

function cutCharts(m: Mesh): { charts: Chart[]; at: (face: number, side: number) => P2[] } {
  const normals = m.faces.map((f) => faceNormal(m, f).toArray() as V3);
  const area = m.faces.map((f) => triangulate(m, f).reduce((s, t) => s + triArea(t.map((i) => m.verts[i])), 0));
  const near: number[][] = m.faces.map(() => []);
  const edges = new Map<number, number[]>();
  m.faces.forEach(({ v }, i) =>
    v.forEach((a, k) => {
      const b = v[(k + 1) % v.length];
      const key = Math.min(a, b) * m.verts.length + Math.max(a, b);
      const shared = edges.get(key);
      if (!shared) return void edges.set(key, [i]);
      for (const j of shared) near[i].push(j), near[j].push(i);
      shared.push(i);
    }),
  );
  // 45도로 놓인 면이 이웃과 다르게 갈리지 않게 앞뒤, 옆, 위아래 차례로 조금 우대한다
  const side = normals.map((n) => {
    const w = [Math.abs(n[0]) * 1.001, Math.abs(n[1]), Math.abs(n[2]) * 1.002];
    const axis = w.indexOf(Math.max(...w));
    return axis * 2 + (n[axis] < 0 ? 1 : 0);
  });
  // 자투리는 옆의 큰 조각에 붙인다
  for (let round = 0; round < 6; round++) {
    const groups = islands(m.faces.keys(), near, (a, b) => side[a] === side[b]).map((faces) => ({ faces, area: faces.reduce((s, i) => s + area[i], 0) }));
    const owner: number[] = [];
    groups.forEach((g, k) => g.faces.forEach((i) => (owner[i] = k)));
    const changed = new Set<number>();
    for (const [k, g] of [...groups.entries()].sort((a, b) => a[1].area - b[1].area)) {
      const border = new Map<number, number>();
      for (const i of g.faces) for (const j of near[i]) if (owner[j] !== k) border.set(owner[j], (border.get(owner[j]) ?? 0) + 1);
      const to = [...border].sort((a, b) => b[1] - a[1]).find(([o]) => !changed.has(o) && g.area < groups[o].area * 0.25 && g.faces.every((i) => toward(normals[i], side[groups[o].faces[0]]) > 0.35))?.[0];
      if (to === undefined) continue;
      changed.add(k);
      const s = side[groups[to].faces[0]];
      for (const i of g.faces) side[i] = s;
    }
    if (!changed.size) break;
  }

  const at = (face: number, s: number): P2[] => {
    const [x, sx, y, sy] = VIEWS[s];
    return m.faces[face].v.map((i) => [m.verts[i][x] * sx, m.verts[i][y] * sy]);
  };
  const charts: Chart[] = [];
  const queue = islands(m.faces.keys(), near, (a, b) => side[a] === side[b]);
  // 앞에서 볼 때 서로 가리는 면은 겹치지 않게 다른 조각으로 뗀다
  for (const faces of queue) {
    const s = side[faces[0]];
    const flat = faces.map((i) => at(i, s));
    const all = flat.flat();
    const min: P2 = [Infinity, Infinity];
    const max: P2 = [-Infinity, -Infinity];
    for (const p of all) for (const c of [0, 1]) (min[c] = Math.min(min[c], p[c])), (max[c] = Math.max(max[c], p[c]));
    const span = Math.max(max[0] - min[0], max[1] - min[1]) || 1;
    const cell = span / Math.min(64, Math.ceil(Math.sqrt(faces.length)));
    const grid = new Map<number, Tri[]>();
    const kept: number[] = [];
    const rest: number[] = [];
    faces.forEach((i, k) => {
      const { v } = m.faces[i];
      const tris = triangulate(m, m.faces[i]).map((t) => t.map((c) => flat[k][v.indexOf(c)]) as Tri);
      const cells = (t: Tri): number[] => {
        const [x0, x1, y0, y1] = [0, 0, 1, 1].map((c, j) => Math.floor(((j % 2 ? Math.max : Math.min)(t[0][c], t[1][c], t[2][c]) - min[c]) / cell));
        const out: number[] = [];
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(x * 1000 + y);
        return out;
      };
      const where = tris.map(cells);
      if (tris.some((t, n) => where[n].some((c) => grid.get(c)?.some((q) => overlap(t, q, span * 1e-5))))) return void rest.push(i);
      kept.push(i);
      tris.forEach((t, n) => where[n].forEach((c) => (grid.has(c) ? grid.get(c)!.push(t) : grid.set(c, [t]))));
    });
    const inRest = new Set(rest);
    if (rest.length) queue.push(...islands(rest, near, (_, b) => inRest.has(b)));
    // 가운데가 떨어져 나가 끊겼을 수 있어도 겹치지 않으므로 한 조각으로 둔다
    const pts = kept.flatMap((i) => at(i, s));
    const lo = pts.reduce<P2>((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1])], [Infinity, Infinity]);
    const hi = pts.reduce<P2>((a, p) => [Math.max(a[0], p[0]), Math.max(a[1], p[1])], [-Infinity, -Infinity]);
    charts.push({ faces: kept, side: s, min: lo, size: [hi[0] - lo[0], hi[1] - lo[1]] });
  }
  return { charts, at };
}

const triArea = ([a, b, c]: V3[]): number => {
  const [u, w] = [b, c].map((p) => p.map((n, i) => n - a[i]));
  return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
};

/** 상자들을 아래에서부터 빈틈없이 쌓는다. 다 들어가지 않으면 null */
function stack(boxes: P2[], size: number): P2[] | null {
  let sky: [number, number, number][] = [[0, size, 0]]; // [왼쪽, 너비, 높이]
  const out: P2[] = [];
  for (const [w, h] of boxes) {
    let best: { x: number; y: number } | null = null;
    for (let i = 0; i < sky.length; i++) {
      const x = sky[i][0];
      if (x + w > size) break;
      let y = 0;
      for (let j = i; j < sky.length && sky[j][0] < x + w; j++) y = Math.max(y, sky[j][2]);
      if (y + h <= size && (!best || y < best.y)) best = { x, y };
    }
    if (!best) return null;
    const { x, y } = best;
    out.push([x, y]);
    const next: typeof sky = [];
    for (const [sx, sw, sy] of sky) {
      if (sx < x) next.push([sx, Math.min(sw, x - sx), sy]);
      if (sx + sw > x + w) {
        const from = Math.max(sx, x + w);
        next.push([from, sx + sw - from, sy]);
      }
    }
    next.push([x, w, y + h]);
    sky = next.sort((a, b) => a[0] - b[0]);
  }
  return out;
}

/** 면마다 그림 위의 자리(uv)를 붙인다. scale 은 오브젝트의 크기, size 는 그림 한 변의 픽셀 수 */
export function unwrap(m: Mesh, scale: V3, size: number): Face[] {
  const real: Mesh = { ...m, verts: m.verts.map((v) => v.map((n, i) => n * Math.abs(scale[i])) as V3) };
  const { charts, at } = cutCharts(real);
  charts.sort((a, b) => b.size[1] - a.size[1]);
  // 조각이 수만 개면 틈을 둘 자리가 없다
  for (const pad of [3, 1, 0]) {
    const fit = (k: number): P2[] | null => stack(charts.map((c) => [Math.ceil(c.size[0] * k) + pad * 2, Math.ceil(c.size[1] * k) + pad * 2]), size);
    let [lo, hi] = [0, size / Math.max(1e-9, ...charts.flatMap((c) => c.size))];
    let spots = fit(0);
    if (!spots) continue;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      const s = fit(mid);
      if (s) [lo, spots] = [mid, s];
      else hi = mid;
    }
    const faces = [...m.faces];
    charts.forEach((c, n) => {
      const round = (p: number, axis: 0 | 1): number => Math.round(((spots![n][axis] + pad + (p - c.min[axis]) * lo) / size) * 1e5) / 1e5;
      for (const i of c.faces) faces[i] = { ...m.faces[i], uv: at(i, c.side).flatMap((p) => [round(p[0], 0), round(p[1], 1)]) };
    });
    return faces;
  }
  return m.faces;
}
