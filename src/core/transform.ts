/** 선택한 것을 옮기고 돌리고 키운다. 기즈모와 G/R/S 가 같은 함수를 쓴다 */
import { Vector3, type Quaternion } from 'three';
import { elemVerts, type V3 } from './mesh';
import { moveVerts, type Axes } from './mirror';
import { matesOf, moveOrigin, syncPairs } from './pair';
import { replaceObj, type Obj, type State } from './store';
import { byId, mapVerts, objMatrix, place, tops, toRot, turnOf } from './tree';

export interface Delta {
  move: Vector3;
  turn: Quaternion;
  scale: Vector3;
}

/** 위치·회전·크기 가운데 값을 고정한 것 */
export type Keep = ReadonlySet<'pos' | 'rot' | 'scale'>;

/**
 * picked 와 그 짝의 고정한 값을 before 의 것으로 되돌리고, 그만큼을 점에 옮겨 보이는 모습은 s 그대로 둔다.
 * 딸려 간 자식은 값이 바뀌게 둔다. 자식의 점까지 고치면 왼팔과 오른팔이 거울상이 아니게 된다
 */
export function keepValues(before: Obj[], s: State, picked: Obj[], keep: Keep): State {
  if (!keep.size) return s;
  const old = byId(picked.flatMap((o) => [o, ...matesOf(before, o)]));
  const objects = syncPairs(before, s).map((o) => {
    const was = old.get(o.id);
    if (!was || ![...keep].some((k) => o[k].some((n, i) => n !== was[k][i]))) return o;
    const to = { ...o };
    for (const k of keep) to[k] = was[k];
    const all = objMatrix(to).invert().multiply(objMatrix(o));
    // 90도씩 돌릴 때 끝자리 오차가 쌓이지 않게 반올림한다
    const verts = mapVerts(o.mesh.verts, all).map((v) => v.map((n) => Math.round(n * 1e9) / 1e9) as V3);
    // 크기를 음수로 뒤집은 몫이 점으로 옮겨 가면 면도 뒤집어야 안팎이 바뀌지 않는다
    const faces = all.determinant() < 0 ? o.mesh.faces.map((f) => ({ ...f, v: [...f.v].reverse() })) : o.mesh.faces;
    return { ...to, mesh: { verts, faces } };
  });
  return { ...s, objects };
}

const editTarget = (s: State): Obj | undefined => s.objects.find((o) => o.id === s.edit);

/** 선택한 점들(월드 좌표). 오브젝트 모드에서는 원점들 */
export function selectedPoints(s: State): Vector3[] {
  const o = editTarget(s);
  if (!o) return tops(s.objects, s.sel).map((x) => new Vector3(...x.pos));
  const mat = objMatrix(o);
  return [...elemVerts(o.mesh, s.mode, s.elems)].map((i) => new Vector3(...o.mesh.verts[i]).applyMatrix4(mat));
}

export function pivotOf(s: State): Vector3 | null {
  const pts = selectedPoints(s);
  return pts.length ? pts.reduce((a, p) => a.add(p), new Vector3()).divideScalar(pts.length) : null;
}

/** 크기 0 은 되돌릴 수 없으므로 아주 작은 값으로 둔다 */
export const nonZero = (n: number): number => (Math.abs(n) < 1e-4 ? 1e-4 : n);

/** sym 을 주면 편집 모드에서 건너편 점이 거울처럼 따라 움직인다. origin 이면 모양은 두고 회전 중심만 옮긴다 */
export function applyDelta(s: State, pivot: Vector3, d: Delta, sym: Axes = [], origin = false, keep: Keep = new Set()): State {
  const go = (p: Vector3): V3 => p.sub(pivot).multiply(d.scale).applyQuaternion(d.turn).add(pivot).add(d.move).toArray();
  const o = editTarget(s);
  if (o) {
    const mat = objMatrix(o);
    const back = mat.clone().invert();
    const moved = new Map([...elemVerts(o.mesh, s.mode, s.elems)].map((i) => [i, new Vector3(...go(new Vector3(...o.mesh.verts[i]).applyMatrix4(mat))).applyMatrix4(back).toArray() as V3]));
    const mesh = moveVerts(o.mesh, moved, sym);
    return { ...s, objects: replaceObj(s.objects, o.id, { mesh }) };
  }
  const picked = tops(s.objects, s.sel);
  if (origin) {
    const done = new Set<number>();
    let { objects } = s;
    for (const x of picked) {
      if (done.has(x.id)) continue;
      for (const m of matesOf(objects, x)) done.add(m.id); // 짝은 함께 옮겨진다
      objects = moveOrigin(objects, x.id, go(new Vector3(...x.pos)));
    }
    return { ...s, objects };
  }
  const moved = picked.map((x): [number, Obj] => [
    x.id,
    // 축 하나만 키울 때는 오브젝트 자신의 축을 따른다 (월드 축으로 키우면 모양이 비틀린다)
    { ...x, pos: go(new Vector3(...x.pos)), rot: toRot(turnOf(x).premultiply(d.turn)), scale: d.scale.toArray().map((k, i) => nonZero(k * x.scale[i])) as V3 },
  ]);
  return keepValues(s.objects, { ...s, objects: place(s.objects, new Map(moved)) }, picked, keep);
}
