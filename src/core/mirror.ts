/**
 * 대칭. 점마다 거울 건너편의 짝을 찾아, 한쪽을 만지면 짝도 뒤집힌 자리로 따라가게 한다.
 * 거울은 오브젝트 원점을 지나고 오브젝트 자신의 축을 따른다.
 */
import { Euler, Quaternion } from 'three';
import { compact, edgeKey, edgeVerts, meshEdges, reversed, type ElemMode, type Elems, type Face, type Mesh, type V3 } from './mesh';
import type { Obj } from './store';

/** 0 X (좌우), 1 Y (위아래), 2 Z (앞뒤) */
export type Axis = 0 | 1 | 2;
/** 켜 둔 축들. 비었으면 대칭을 쓰지 않는다 */
export type Axes = readonly Axis[];
/** 점 번호 → 짝의 번호. 거울 위의 점은 자기 자신, 짝이 없으면 빠져 있다 */
export type Pairs = ReadonlyMap<number, number>;

const EPS = 1e-4;
export const flip = (p: V3, axis: Axis): V3 => p.map((n, i) => (i === axis ? -n : n)) as V3;

/** 자리로 짝을 찾는다. 한 자리에 점이 여럿이면 순서대로 짝짓는다 */
function pairByPlace(m: Mesh, axis: Axis, skip: ReadonlySet<number> = new Set()): Map<number, number> {
  // 부호를 따로 떼어 반올림해야 +0.5 와 -0.5 가 같은 칸에 든다
  const key = (p: V3, side: number): string => p.map((n, i) => (i === axis ? side * Math.round(Math.abs(n) / EPS) : Math.round(n / EPS)) + 0).join();
  const at = new Map<string, number[]>();
  m.verts.forEach((p, i) => {
    if (skip.has(i)) return;
    const k = key(p, Math.sign(p[axis]));
    at.set(k, [...(at.get(k) ?? []), i]);
  });
  const pairs = new Map<number, number>();
  for (const ids of at.values())
    for (const [n, i] of ids.entries()) {
      const p = m.verts[i];
      const j = Math.abs(p[axis]) < EPS ? i : at.get(key(p, -Math.sign(p[axis])))?.[n];
      if (j !== undefined) pairs.set(i, j);
    }
  return pairs;
}

const cache = new WeakMap<Mesh, Map<Axis, Pairs>>();

/** 점 번호가 그대로인 새 메시에 짝을 물려준다 */
function keepPairs(m: Mesh, axis: Axis, pairs: Pairs): void {
  if (!cache.has(m)) cache.set(m, new Map());
  cache.get(m)!.set(axis, pairs);
}

export function pairsOf(m: Mesh, axis: Axis): Pairs {
  if (!cache.get(m)?.has(axis)) keepPairs(m, axis, pairByPlace(m, axis));
  return cache.get(m)!.get(axis)!;
}

/** 거울상끼리 견주어 a 가 이끄는 쪽이면 양수, b 면 음수. 축마다 + 쪽이 이끌고, side 로 뒤집는다 */
export function lead(a: V3, b: V3, axes: Axes, side = (_: Axis): number => 1): number {
  for (const axis of axes) {
    const gap = (a[axis] - b[axis]) * side(axis);
    if (Math.abs(gap) > EPS) return gap;
  }
  return 0;
}

/** 점들을 새 자리로 옮기고, 켠 축마다 짝도 뒤집힌 자리로 보낸다. 짝을 함께 옮기면 center 점이 있는 쪽이 이끈다 */
export function moveVerts(m: Mesh, moved: ReadonlyMap<number, V3>, sym: Axes, center?: number): Mesh {
  const verts = [...m.verts];
  const pairs = sym.map((axis) => [axis, pairsOf(m, axis)] as const);
  const side = (axis: Axis): number => (center !== undefined && m.verts[center][axis] < 0 ? -1 : 1);
  for (const [i, to] of moved) {
    // 거울 위의 점은 거울을 벗어나지 않는다
    const p = to.map((n, c) => (pairs.some(([axis, of]) => axis === c && of.get(i) === i) ? 0 : n)) as V3;
    // 도는 동안 넣은 것도 이어서 돌므로, 두 축을 켜면 대각선 건너편까지 닿는다
    const images = new Map([[i, p]]);
    for (const [v, q] of images)
      for (const [axis, of] of pairs) {
        const twin = of.get(v);
        if (twin !== undefined && !images.has(twin)) images.set(twin, flip(q, axis));
      }
    const follows = [...images.keys()].some((j) => j !== i && moved.has(j) && (lead(m.verts[i], m.verts[j], sym, side) || j - i) < 0);
    if (!follows) for (const [v, q] of images) verts[v] = q;
  }
  const mesh = { ...m, verts };
  for (const [axis, of] of pairs) keepPairs(mesh, axis, of);
  return mesh;
}

/** 돌출 직후에는 새 점이 옛 점과 한 자리에 겹쳐 자리로는 못 찾는다. made(옛 점 → 새 점)로 짝을 옮긴다 */
export function pairExtruded(before: Mesh, after: Mesh, axes: Axes, made: ReadonlyMap<number, number>): void {
  for (const axis of axes) {
    const old = pairsOf(before, axis);
    const pairs = pairByPlace(after, axis, new Set(made.values()));
    for (const [from, to] of made) {
      const twin = made.get(old.get(from) ?? -1);
      if (twin !== undefined) pairs.set(to, twin);
    }
    keepPairs(after, axis, pairs);
  }
}

/** 선택한 요소와, 켠 축마다 그 건너편 요소 */
export function twins(m: Mesh, mode: ElemMode, elems: Elems, axes: Axes): Set<string> {
  const move = (vs: number[], pairs: Pairs): number[] | null => {
    const out = vs.map((v) => pairs.get(v));
    return out.includes(undefined) ? null : (out as number[]);
  };
  const out = new Set(elems);
  if (!axes.length) return out;
  const sorted = (v: number[]): string => [...v].sort((a, b) => a - b).join();
  const faces = mode === 'face' ? new Map(m.faces.map((f, i) => [sorted(f.v), String(i)])) : null;
  const edges = mode === 'edge' ? meshEdges(m) : null;
  for (const e of out)
    for (const axis of axes) {
      const v = move(faces ? m.faces[+e].v : edges ? edgeVerts(e) : [+e], pairsOf(m, axis));
      if (!v) continue;
      const key = faces ? faces.get(sorted(v)) : edges ? edgeKey(v[0], v[1]) : String(v[0]);
      if (key !== undefined && (!edges || edges.has(key))) out.add(key);
    }
  return out;
}

export const isSymmetric = (m: Mesh, axis: Axis): boolean => pairsOf(m, axis).size === m.verts.length;

/** + 쪽 절반을 남기고 건너편을 그 거울상으로 바꾼다. 거울을 지나는 면은 잘린다 */
export function symmetrize(m: Mesh, axis: Axis): Mesh {
  const verts = m.verts.map((p) => (Math.abs(p[axis]) < EPS ? (p.map((n, i) => (i === axis ? 0 : n)) as V3) : p));
  const side = (i: number): number => Math.sign(verts[i][axis]);
  const cuts = new Map<string, number>();
  const cut = (a: number, b: number): number => {
    const k = edgeKey(a, b);
    let i = cuts.get(k);
    if (i === undefined) {
      const t = verts[a][axis] / (verts[a][axis] - verts[b][axis]);
      i = verts.push(verts[a].map((n, c) => (c === axis ? 0 : n + (verts[b][c] - n) * t)) as V3) - 1;
      cuts.set(k, i);
    }
    return i;
  };
  const half = m.faces.flatMap((f): Face[] => {
    if (!f.v.some((i) => side(i) > 0)) return [];
    const v = f.v.flatMap((a, k) => {
      const b = f.v[(k + 1) % f.v.length];
      return [...(side(a) >= 0 ? [a] : []), ...(side(a) * side(b) < 0 ? [cut(a, b)] : [])];
    });
    return [v.length === f.v.length && v.every((i, k) => i === f.v[k]) ? f : { v, color: f.color }];
  });
  const twin = new Map<number, number>();
  const other = (i: number): number => {
    if (verts[i][axis] === 0) return i;
    let j = twin.get(i);
    if (j === undefined) twin.set(i, (j = verts.push(flip(verts[i], axis)) - 1));
    return j;
  };
  return compact({ verts, faces: [...half, ...half.map((f) => reversed({ ...f, v: f.v.map(other) }))] });
}

/** 오브젝트를 월드 가운데(축 = 0) 건너편에 뒤집어 놓은 것 */
export function mirrorObj(o: Obj, axis: Axis): Obj {
  const q = new Quaternion().setFromEuler(new Euler(...o.rot)).toArray();
  for (const i of [0, 1, 2]) if (i !== axis) q[i] *= -1;
  const e = new Euler().setFromQuaternion(new Quaternion(...q));
  return {
    ...o,
    pos: flip(o.pos, axis),
    rot: [e.x, e.y, e.z],
    mesh: { verts: o.mesh.verts.map((p) => flip(p, axis)), faces: o.mesh.faces.map(reversed) },
  };
}
