/**
 * 베벨: 모서리를 비스듬한 면으로 깎는다. 새 점은 모두 "원래 점 + 방향 × 폭" 이라
 * 연결은 한 번만 만들고 폭에 따라 자리만 다시 계산한다
 */
import { Vector3 } from 'three';
import { compact, edgeKey, edgeVerts, faceEdges, faceNormal, type ElemMode, type Elems, type Face, type Mesh, type V3 } from './mesh';

export interface Bevel {
  /** 이보다 넓으면 면이 뒤집힌다 */
  max: number;
  /** made 는 새로 생긴 면 */
  at: (width: number) => { mesh: Mesh; made: Set<string> };
}

/** 점은 그 꼭짓점을, 선은 그 모서리를, 면은 둘레에서 꺾인 모서리를 깎는다. 깎을 것이 없으면 null */
export function bevel(m: Mesh, mode: ElemMode, sel: Elems): Bevel | null {
  const owners = new Map<string, number[]>();
  m.faces.forEach((f, i) => faceEdges(f).forEach((k) => owners.set(k, [...(owners.get(k) ?? []), i])));
  const normals = m.faces.map((f) => faceNormal(m, f));
  const wanted = mode === 'edge' ? [...sel] : mode === 'face' ? [...sel].flatMap((i) => faceEdges(m.faces[+i])) : [];
  const edges = new Set(wanted.filter((k) => {
    const o = owners.get(k)!;
    return o.length === 2 && (mode === 'edge' || normals[o[0]].dot(normals[o[1]]) < 0.999);
  }));
  const corners = new Set(mode === 'vert' ? [...sel].map(Number) : []);
  if (!edges.size && !corners.size) return null;

  const dir = (a: number, b: number): Vector3 => new Vector3(...m.verts[b]).sub(new Vector3(...m.verts[a])).normalize();
  const at = (f: Face, i: number): { v: number; prev: number; next: number; kp: string; kn: string } => {
    const n = f.v.length;
    const [v, prev, next] = [f.v[i], f.v[(i + n - 1) % n], f.v[(i + 1) % n]];
    return { v, prev, next, kp: edgeKey(v, prev), kn: edgeKey(v, next) };
  };

  // 깎지 않는 모서리에서는 점이 그 모서리를 따라 물러난다. 양쪽 면이 원하는 거리가 다르면 평균을 쓴다
  const slides = new Map<string, number[]>();
  const slide = (v: number, k: string, far: number): void => void slides.set(`${v}|${k}`, [...(slides.get(`${v}|${k}`) ?? []), far]);
  for (const f of m.faces)
    f.v.forEach((_, i) => {
      const { v, prev, next, kp, kn } = at(f, i);
      if (corners.has(v)) {
        slide(v, kp, 1);
        slide(v, kn, 1);
      } else if (edges.has(kp) !== edges.has(kn)) slide(v, edges.has(kp) ? kn : kp, Math.min(2, 1 / dir(v, prev).cross(dir(v, next)).length()));
    });

  const points: { from: number; dir: Vector3 }[] = [];
  const add = (from: number, d: Vector3): number => m.verts.length + points.push({ from, dir: d }) - 1;
  const onEdge = new Map<string, number>();
  const pointOn = (v: number, k: string): number => {
    const need = slides.get(`${v}|${k}`);
    if (!need) return v;
    let p = onEdge.get(`${v}|${k}`);
    if (p === undefined) {
      const [a, b] = edgeVerts(k);
      onEdge.set(`${v}|${k}`, (p = add(v, dir(v, a === v ? b : a).multiplyScalar(need.reduce((s, x) => s + x, 0) / need.length))));
    }
    return p;
  };
  /** 두 변을 모두 깎는 면에서는 점이 면 안쪽으로 들어간다 */
  const inset = (v: number, prev: number, next: number, n: Vector3): number => {
    const [dp, dn] = [dir(v, prev), dir(v, next)];
    const sin = dn.clone().cross(dp).dot(n);
    return add(v, Math.abs(sin) < 0.05 ? n.clone().cross(dn) : dp.add(dn).divideScalar(sin));
  };

  /** 점 둘레에 생기는 틈의 변들 */
  const gaps = new Map<number, [number, number][]>();
  const gap = (v: number, a: number, b: number): void => void (a !== b && gaps.set(v, [...(gaps.get(v) ?? []), [a, b]]));
  const corner = m.faces.map((f, fi) =>
    f.v.map((_, i) => {
      const { v, prev, next, kp, kn } = at(f, i);
      const [sp, sn] = [edges.has(kp), edges.has(kn)];
      if (sp && sn) return [inset(v, prev, next, normals[fi])];
      if (sp || sn) return [pointOn(v, sp ? kn : kp)];
      const [a, b] = [pointOn(v, kp), pointOn(v, kn)];
      gap(v, b, a);
      return a === b ? [a] : [a, b];
    }),
  );
  const faces: Face[] = m.faces.map((f, i) => ({ v: corner[i].flat(), color: f.color }));
  const put = (v: number[], color: number): void => {
    const ring = v.filter((p, i) => p !== v[(i + 1) % v.length]);
    if (ring.length > 2) faces.push({ v: ring, color });
  };
  for (const k of edges) {
    const [a, b] = edgeVerts(k);
    const [f, g] = owners.get(k)!;
    const point = (face: number, v: number): number => corner[face][m.faces[face].v.indexOf(v)][0];
    const forward = m.faces[f].v[(m.faces[f].v.indexOf(a) + 1) % m.faces[f].v.length] === b;
    const [l, r] = forward ? [f, g] : [g, f]; // l 은 a→b 로 도는 면
    put([point(l, b), point(l, a), point(r, a), point(r, b)], m.faces[f].color);
    gap(a, point(r, a), point(l, a));
    gap(b, point(l, b), point(r, b));
  }
  for (const [v, list] of gaps) {
    // 서로 마주 보는 변은 이미 맞닿아 있다. 남은 변을 이어 한 바퀴 돌면 면으로 덮는다
    const open = list.filter(([a, b]) => !list.some(([c, d]) => c === b && d === a));
    while (open.length) {
      const ring = [open.pop()!];
      for (let i; (i = open.findIndex(([a]) => a === ring.at(-1)![1])) >= 0 && ring.at(-1)![1] !== ring[0][0]; ) ring.push(...open.splice(i, 1));
      if (ring.at(-1)![1] === ring[0][0]) put(ring.map(([a]) => a), m.faces.find((f) => f.v.includes(v))!.color);
    }
  }

  // 변마다 양 끝에서 물러나는 거리를 더해 변보다 길어지지 않는 폭을 구한다
  let max = Infinity;
  const along = (p: number, d: Vector3): number => (p < m.verts.length ? 0 : points[p - m.verts.length].dir.dot(d));
  m.faces.forEach((f, fi) =>
    f.v.forEach((a, i) => {
      const j = (i + 1) % f.v.length;
      const d = dir(a, f.v[j]);
      const used = along(corner[fi][i].at(-1)!, d) - along(corner[fi][j][0], d);
      if (used > 1e-6) max = Math.min(max, new Vector3(...m.verts[a]).distanceTo(new Vector3(...m.verts[f.v[j]])) / used);
    }),
  );
  max *= 0.98;
  const made = new Set(faces.slice(m.faces.length).map((_, i) => String(m.faces.length + i)));
  return {
    max,
    at: (width) => {
      const w = Math.min(max, width);
      const moved = points.map((p) => new Vector3(...m.verts[p.from]).addScaledVector(p.dir, w).toArray() as V3);
      return { mesh: compact({ verts: [...m.verts, ...moved], faces }), made };
    },
  };
}
