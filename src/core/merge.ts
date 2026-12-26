/** 고른 점들을 가운데 한 점으로 모은다 */
import { compact, type Face, type Mesh, type V3 } from './mesh';
import { pairsOf, type Axes } from './mirror';

/** 같은 점을 두 번 지나는 둘레를 그 점에서 끊는다. 넓이가 없는 조각은 버린다 */
function loops(v: number[]): number[][] {
  for (let i = 0; i < v.length; i++) {
    const j = v.indexOf(v[i], i + 1);
    if (j > 0) return [...loops(v.slice(i, j)), ...loops([...v.slice(j), ...v.slice(0, i)])];
  }
  return v.length > 2 ? [v] : [];
}

/** at 은 모인 점의 번호. 대칭이면 건너편은 건너편끼리 모으고, 서로 겹치면 한데 모은다 */
export function mergeVerts(m: Mesh, picked: ReadonlySet<number>, sym: Axes): { mesh: Mesh; at: number } {
  const images = [picked];
  for (const axis of sym) images.push(...images.map((g) => new Set([...g].flatMap((v) => pairsOf(m, axis).get(v) ?? []))));
  let groups: ReadonlySet<number>[] = [];
  for (const g of images) {
    const hit = groups.filter((h) => [...g].some((v) => h.has(v)));
    groups = [...groups.filter((h) => !hit.includes(h)), new Set([...hit, g].flatMap((h) => [...h]))];
  }
  const verts = [...m.verts];
  const to = new Map<number, number>();
  for (const g of groups)
    for (const v of g) {
      if (!to.has(v)) for (const w of g) to.set(w, v);
      if (to.get(v) === v) verts[v] = [0, 1, 2].map((c) => [...g].reduce((s, w) => s + m.verts[w][c], 0) / g.size) as V3;
    }
  const faces: Face[] = [];
  for (const f of m.faces) {
    if (!f.v.some((i) => to.has(i))) {
      faces.push(f);
      continue;
    }
    for (const v of loops(f.v.map((i) => to.get(i) ?? i))) {
      // 납작하게 접혀 맞붙은 두 면은 속이 없으므로 함께 없앤다
      const back = faces.findIndex((g) => g.v.length === v.length && v.every((a, i) => { const k = g.v.indexOf(a); return k >= 0 && g.v[(k + v.length - 1) % v.length] === v[(i + 1) % v.length]; }));
      if (back >= 0) faces.splice(back, 1);
      else faces.push({ v, color: f.color });
    }
  }
  const mesh = compact({ verts, faces });
  return { mesh, at: mesh.verts.indexOf(verts[to.get([...picked][0])!]) };
}
