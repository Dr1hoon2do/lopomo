/** 선택한 것을 옮기고 돌리고 키운다. 기즈모와 G/R/S 가 같은 함수를 쓴다 */
import { MathUtils, Matrix4, Vector3, type Quaternion } from 'three';
import { elemVerts, type V3 } from './mesh';
import { moveVerts, type Axes, type Axis } from './mirror';
import { moveOrigin, matesOf } from './pair';
import { replaceObj, type Obj, type State } from './store';
import { objMatrix, place, tops, toRot, turnOf } from './tree';

export interface Delta {
  move: Vector3;
  turn: Quaternion;
  scale: Vector3;
}

/** 위치·회전·크기 값은 그대로 두고 모양만 원점 둘레로 돌린다. 축은 월드 기준 */
export function spin(o: Obj, axis: Axis, degrees: number): Obj {
  const mat = objMatrix({ ...o, pos: [0, 0, 0] });
  const turn = new Matrix4().makeRotationAxis(new Vector3().setComponent(axis, 1), MathUtils.degToRad(degrees));
  const all = mat.clone().invert().multiply(turn).multiply(mat);
  // 90도씩 돌릴 때 끝자리 오차가 쌓이지 않게 반올림한다
  const verts = o.mesh.verts.map((v) => new Vector3(...v).applyMatrix4(all).toArray().map((n) => Math.round(n * 1e9) / 1e9) as V3);
  return { ...o, mesh: { ...o.mesh, verts } };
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
export function applyDelta(s: State, pivot: Vector3, d: Delta, sym: Axes = [], origin = false): State {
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
  return { ...s, objects: place(s.objects, new Map(moved)) };
}
