/** 브러시: 한 점에서 멀어질수록 약해지는 힘으로 여러 점을 함께 바꾼다 */
import { Vector3, type Matrix4 } from 'three';
import { edgeVerts, faceEdges, type Mesh, type V3 } from './mesh';
import { moveVerts, type Axis } from './mirror';

/** 점 번호 → 힘 0~1 */
export type Weights = ReadonlyMap<number, number>;

/** center 점은 항상 1 이라 점이 성긴 모델에서도 손가락에 닿은 점은 움직인다. 거리 r 은 월드 기준 */
export function weightsAround(m: Mesh, mat: Matrix4, center: number, r: number): Weights {
  const at = (i: number): Vector3 => new Vector3(...m.verts[i]).applyMatrix4(mat);
  const c = at(center);
  const out = new Map<number, number>();
  m.verts.forEach((_, i) => {
    const k = 1 - at(i).distanceTo(c) / r;
    if (k > 0) out.set(i, k * k * (3 - 2 * k));
  });
  return out.set(center, 1);
}

/** 대칭일 때 손을 댄 쪽이 이끌고 건너편이 따라온다 */
const sideOf = (m: Mesh, center: number, sym: Axis | null): number => (sym !== null && m.verts[center][sym] < 0 ? -1 : 1);

export function grab(m: Mesh, w: Weights, center: number, by: Vector3, sym: Axis | null): Mesh {
  const moved = new Map([...w].map(([i, k]) => [i, new Vector3(...m.verts[i]).addScaledVector(by, k).toArray() as V3]));
  return moveVerts(m, moved, sym, sideOf(m, center, sym));
}

/** 점마다 이어진 점. 열린 가장자리는 가장자리끼리만 이어서 평면이 안으로 오그라들지 않게 한다 */
export function neighbors(m: Mesh): Map<number, number[]> {
  const count = new Map<string, number>();
  for (const f of m.faces) for (const k of faceEdges(f)) count.set(k, (count.get(k) ?? 0) + 1);
  const all = new Map<number, number[]>();
  const rim = new Map<number, number[]>();
  const link = (to: Map<number, number[]>, a: number, b: number): void => void to.set(a, [...(to.get(a) ?? []), b]);
  for (const [k, n] of count) {
    const [a, b] = edgeVerts(k);
    for (const to of n === 1 ? [all, rim] : [all]) {
      link(to, a, b);
      link(to, b, a);
    }
  }
  for (const [i, ns] of rim) all.set(i, all.get(i)!.length > 2 ? ns : []); // 모퉁이는 그대로 둔다
  return all;
}

/** 이웃의 가운데로 조금씩 당긴다. shortcut: 오래 문지르면 모양이 작아진다, 불편하면 부피를 지키는 방식으로 바꾼다 */
export function smooth(m: Mesh, w: Weights, center: number, near: ReadonlyMap<number, number[]>, sym: Axis | null): Mesh {
  const moved = new Map<number, V3>();
  for (const [i, k] of w) {
    const ns = near.get(i) ?? [];
    if (!ns.length) continue;
    const mid = ns.reduce((s, j) => s.add(new Vector3(...m.verts[j])), new Vector3()).divideScalar(ns.length);
    moved.set(i, new Vector3(...m.verts[i]).lerp(mid, k * 0.5).toArray());
  }
  return moveVerts(m, moved, sym, sideOf(m, center, sym));
}
