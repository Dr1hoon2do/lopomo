/**
 * 짝: 왼팔과 오른팔처럼 거울로 뒤집힌 오브젝트끼리 함께 바뀐다.
 * 거울이 어디 있는지는 적어 두지 않고 바뀌기 전 두 오브젝트의 자리에서 알아낸다. 그래서 몸통을 옮기거나 돌려도 짝이 어긋나지 않는다
 */
import { Quaternion, Vector3 } from 'three';
import { reversed, type Mesh, type V3 } from './mesh';
import { flip, mirrorObj, type Axes, type Axis } from './mirror';
import { replaceObj, type Obj, type State } from './store';
import { ancestors, byId, objMatrix, place, samePlace, tops, toRot, turnOf, withChildren } from './tree';

const xor = (a: Axes, b: Axes): Axes => ([0, 1, 2] as const).filter((i) => a.includes(i) !== b.includes(i));
const same = (a: Axes, b: Axes): boolean => !xor(a, b).length;
export const matesOf = (objects: Obj[], o: Obj): Obj[] => (o.pair ? objects.filter((x) => x.id !== o.id && x.pair?.id === o.pair!.id) : []);

const flipMesh = (m: Mesh, axes: Axes): Mesh => ({
  verts: m.verts.map((v) => axes.reduce(flip, v)),
  faces: axes.length % 2 ? m.faces.map(reversed) : m.faces,
});

/** a 가 a0 에서 a1 로 움직일 때 짝 b 가 갈 자리 */
function follow(a0: Obj, a1: Obj, b: Obj): Pick<Obj, 'pos' | 'rot' | 'scale'> {
  const axes = xor(a0.pair!.side, b.pair!.side);
  const back = turnOf(a0).invert();
  const step = axes.reduce(flip, new Vector3(...a1.pos).sub(new Vector3(...a0.pos)).applyQuaternion(back).toArray() as V3);
  const turn = back.multiply(turnOf(a1)).toArray();
  for (const axis of axes) for (const i of [0, 1, 2]) if (i !== axis) turn[i] *= -1;
  return {
    pos: new Vector3(...step).applyQuaternion(turnOf(b)).add(new Vector3(...b.pos)).toArray(),
    rot: toRot(turnOf(b).multiply(new Quaternion(...turn))),
    scale: a1.scale,
  };
}

/** before 에서 s 로 바뀐 것을 짝에게도 옮긴다. 고른 것이 앞장선다 */
export function syncPairs(before: Obj[], s: State): Obj[] {
  let { objects } = s;
  if (objects === before || !objects.some((o) => o.pair)) return objects;
  const old = byId(before);
  const now = byId(objects);
  const done = new Set<number>();
  // 손보다 팔을 먼저 옮겨야 반대쪽 손이 두 번 움직이지 않는다
  const leaders = [...s.sel].reverse().sort((a, b) => ancestors(now, a).length - ancestors(now, b).length);
  for (const id of leaders) {
    const a = objects.find((o) => o.id === id);
    const a0 = old.get(id);
    if (!a?.pair || !a0?.pair || a === a0 || done.has(a.pair.id)) continue;
    done.add(a.pair.id);
    const moved = new Map<number, Obj>();
    for (const b of matesOf(objects, a)) {
      const b0 = old.get(b.id);
      if (!b0) continue;
      const mesh = a.mesh === a0.mesh ? b.mesh : flipMesh(a.mesh, xor(a.pair.side, b.pair!.side));
      const go = !samePlace(a, a0) && samePlace(b, b0); // 짝도 이미 움직였으면 (함께 골랐거나 부모를 따라갔으면) 그대로 둔다
      const paint = a.paint === a0.paint ? b.paint : a.paint;
      if (go || mesh !== b.mesh || paint !== b.paint) moved.set(b.id, { ...b, ...(go ? follow(a0, a, b) : {}), mesh, paint });
    }
    if (moved.size) objects = place(objects, moved);
  }
  return objects;
}

/** 위치를 옮기지 않고 회전 중심만 p(월드)로. 짝도 같은 자리로 옮긴다 */
export function moveOrigin(objects: Obj[], id: number, p: V3): Obj[] {
  const a = objects.find((o) => o.id === id)!;
  const to = (o: Obj, pos: V3): Obj => {
    const by = new Vector3(...pos).applyMatrix4(objMatrix(o).invert());
    return { ...o, pos, mesh: { ...o.mesh, verts: o.mesh.verts.map((v) => new Vector3(...v).sub(by).toArray()) } };
  };
  const mates = matesOf(objects, a);
  return objects.map((o) => (o === a ? to(a, p) : mates.includes(o) ? to(o, follow(a, { ...a, pos: p }, o).pos) : o));
}

/** 부모를 정한다. 왼손을 왼팔에 붙이면 짝인 오른손은 오른팔에 붙는다 */
export function setParent(objects: Obj[], ids: ReadonlySet<number>, parent: number | undefined): Obj[] {
  const attach = (list: Obj[], id: number, to: number | undefined): Obj[] =>
    to !== undefined && (to === id || ancestors(byId(list), to).includes(id)) ? list : replaceObj(list, id, { parent: to });
  for (const o of tops(objects, ids)) {
    objects = attach(objects, o.id, parent);
    const p = objects.find((x) => x.id === parent);
    for (const b of matesOf(objects, o)) {
      if (ids.has(b.id)) continue;
      const axes = xor(o.pair!.side, b.pair!.side);
      objects = attach(objects, b.id, (p && matesOf(objects, p).find((x) => same(xor(p.pair!.side, x.pair!.side), axes))?.id) ?? parent);
    }
  }
  return objects;
}

const WORDS: Partial<Record<Axis, [string, string]>> = { 0: ['왼', '오른'], 2: ['앞', '뒤'] };
/** 왼팔 → 오른팔. 바꿀 말이 없으면 뒤에 붙인다 */
function mirrorName(name: string, axes: Axes): string {
  let known = true;
  for (const axis of axes) {
    const [a, b] = WORDS[axis] ?? [];
    if (a && name.includes(a)) name = name.replace(a, b!);
    else if (b && name.includes(b)) name = name.replace(b, a!);
    else known = false;
  }
  return known ? name : `${name} 대칭`;
}

/** 오브젝트를 뒤집어 복제할 때 거울이 지나는 자리 */
export function mirrorAt(objects: Obj[], id: number): V3 {
  const all = byId(objects);
  const root = ancestors(all, id).at(-1);
  return root === undefined ? [0, 0, 0] : all.get(root)!.pos;
}

/** 고른 것을 자식까지 건너편에 뒤집어 놓고 짝으로 잇는다. 몸통에 붙어 있으면 몸통 가운데가, 아니면 월드 가운데가 거울이다 */
export function mirrorCopy(objects: Obj[], ids: ReadonlySet<number>, axes: Axes): { objects: Obj[]; made: Set<number>; had: boolean } {
  const all = byId(objects);
  const made = new Set<number>();
  let had = false;
  let next = Math.max(0, ...all.keys()) + 1;
  let group = Math.max(0, ...objects.map((o) => o.pair?.id ?? 0)) + 1;
  for (const top of tops(objects, ids)) {
    const c = mirrorAt(objects, top.id);
    // 거울 위에 있으면 복제해도 겹치므로 그 축은 건너뛴다
    const use = axes.filter((i) => Math.abs(top.pos[i] - c[i]) > 1e-4);
    const sides = use.reduce<Axis[][]>((list, axis) => [...list, ...list.map((x) => [...x, axis])], [[]]).slice(1);
    for (const side of sides) {
      const now = objects.find((o) => o.id === top.id)!;
      if (matesOf(objects, now).some((m) => same(xor(now.pair!.side, m.pair!.side), side))) {
        had = true;
        continue;
      }
      const from = withChildren(objects, new Set([top.id])).map((o) => (matesOf(objects, o).length ? o : { ...o, pair: { id: group++, side: [] } }));
      const at = new Map(from.map((o) => [o.id, next++]));
      const shift = (o: Obj, k: number): Obj => ({ ...o, pos: o.pos.map((n, i) => n + k * c[i]) as V3 });
      const copies = from.map((o) => ({ ...shift(side.reduce(mirrorObj, shift(o, -1)), 1), id: at.get(o.id)!, name: mirrorName(o.name, side), parent: at.get(o.parent!) ?? o.parent, pair: { id: o.pair!.id, side: xor(o.pair!.side, side) } }));
      const paired = byId(from);
      objects = [...objects.map((o) => paired.get(o.id) ?? o), ...copies];
      made.add(at.get(top.id)!);
    }
  }
  return { objects, made, had };
}
