/**
 * 부모·자식. 위치·회전·크기는 모두 월드 값이고, 부모가 움직이면 움직인 만큼을 자식에게 전한다.
 * 부모 기준 값으로 두지 않는 까닭: 선택·편집·내보내기가 부모를 몰라도 되고, 부모를 정하거나 끊어도 자리가 그대로다
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { V3 } from './mesh';
import type { Obj } from './store';

export const turnOf = (o: Obj): Quaternion => new Quaternion().setFromEuler(new Euler(...o.rot));
export const toRot = (q: Quaternion): V3 => {
  const e = new Euler().setFromQuaternion(q);
  return [e.x, e.y, e.z];
};
export const objMatrix = (o: Obj): Matrix4 => new Matrix4().compose(new Vector3(...o.pos), turnOf(o), new Vector3(...o.scale));
export const mapVerts = (verts: V3[], mat: Matrix4): V3[] => verts.map((v) => new Vector3(...v).applyMatrix4(mat).toArray());
export const byId = (objects: Obj[]): Map<number, Obj> => new Map(objects.map((o) => [o.id, o]));

/** 가까운 부모부터 */
export function ancestors(all: ReadonlyMap<number, Obj>, id: number): number[] {
  const out: number[] = [];
  for (let p = all.get(id)?.parent; p !== undefined; p = all.get(p)?.parent) out.push(p);
  return out;
}

/** 자신이나 부모를 숨겼으면 보이지 않는다. 부모를 다시 켜면 자식은 따로 숨긴 것만 빼고 돌아온다 */
export function visibleObjs(objects: Obj[]): Obj[] {
  const all = byId(objects);
  return objects.filter((o) => !o.hidden && !ancestors(all, o.id).some((a) => all.get(a)!.hidden));
}

/** 고른 것 중에서 부모가 함께 골라지지 않은 것. 나머지는 부모를 따라간다 */
export function tops(objects: Obj[], ids: ReadonlySet<number>): Obj[] {
  const all = byId(objects);
  return objects.filter((o) => ids.has(o.id) && !ancestors(all, o.id).some((a) => ids.has(a)));
}

/** 고른 것과 그 아래 모두 */
export function withChildren(objects: Obj[], ids: ReadonlySet<number>): Obj[] {
  const all = byId(objects);
  return objects.filter((o) => ids.has(o.id) || ancestors(all, o.id).some((a) => ids.has(a)));
}

/** 목록에 보일 차례. 자식은 부모 바로 아래에 온다 */
export function outline(objects: Obj[], parent?: number, depth = 0): { o: Obj; depth: number }[] {
  return objects.filter((o) => o.parent === parent).flatMap((o) => [{ o, depth }, ...outline(objects, o.id, depth + 1)]);
}

export const samePlace = (a: Obj, b: Obj): boolean => (['pos', 'rot', 'scale'] as const).every((k) => a[k].every((n, i) => n === b[k][i]));

/** 부모가 from 에서 to 로 바뀔 때 딸려 가는 o */
function carry(o: Obj, from: Obj, to: Obj): Obj {
  const k = to.scale.map((n, i) => n / from.scale[i]);
  if (k.every((n) => Math.abs(n - k[0]) < 1e-9)) {
    const turn = turnOf(to).multiply(turnOf(from).invert());
    const still = 1 - Math.abs(turn.w) < 1e-15;
    return {
      ...o,
      pos: new Vector3(...o.pos).sub(new Vector3(...from.pos)).multiplyScalar(k[0]).applyQuaternion(turn).add(new Vector3(...to.pos)).toArray(),
      rot: still ? o.rot : toRot(turn.multiply(turnOf(o))),
      scale: o.scale.map((n) => n * k[0]) as V3,
    };
  }
  // 한 축만 키운 부모에 비스듬히 붙은 자식은 비틀린다. 위치·회전·크기로 나타낼 수 없는 몫은 점에 굽는다
  const all = objMatrix(to).multiply(objMatrix(from).invert()).multiply(objMatrix(o));
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  all.decompose(p, q, s);
  q.normalize(); // 비틀린 행렬에서 뽑으면 길이가 1 이 아니다
  const rest = new Matrix4().compose(p, q, s).invert().multiply(all);
  const skewed = rest.elements.some((n, i) => Math.abs(n - (i % 5 ? 0 : 1)) > 1e-9);
  return { ...o, pos: p.toArray(), rot: toRot(q), scale: s.toArray(), mesh: skewed ? { ...o.mesh, verts: mapVerts(o.mesh.verts, rest) } : o.mesh };
}

/** 바뀐 것들을 넣고, 자식들을 따라가게 한다 */
export function place(objects: Obj[], moved: ReadonlyMap<number, Obj>): Obj[] {
  const all = byId(objects);
  return objects.map((o) => {
    const top = ancestors(all, o.id).filter((id) => moved.has(id)).at(-1);
    if (top === undefined) return moved.get(o.id) ?? o;
    const [from, to] = [all.get(top)!, moved.get(top)!];
    return samePlace(from, to) ? (moved.get(o.id) ?? o) : carry(o, from, to);
  });
}

/** 지운다. 남은 자식은 그 위의 부모에게 붙는다 */
export function removeObjs(objects: Obj[], ids: ReadonlySet<number>): Obj[] {
  const all = byId(objects);
  return objects.filter((o) => !ids.has(o.id)).map((o) => (o.parent !== undefined && ids.has(o.parent) ? { ...o, parent: ancestors(all, o.id).find((a) => !ids.has(a)) } : o));
}

/** 자식까지 복사한다. 짝은 이어받지 않는다 */
export function copyTree(objects: Obj[], ids: ReadonlySet<number>, first: number): { copies: Obj[]; top: Set<number> } {
  const from = withChildren(objects, ids);
  const at = new Map(from.map((o, i) => [o.id, first + i]));
  const copies = from.map((o) => ({ ...o, id: at.get(o.id)!, name: `${o.name} 복사`, parent: at.get(o.parent!) ?? o.parent, pair: undefined }));
  return { copies, top: new Set(tops(objects, ids).map((o) => at.get(o.id)!)) };
}
