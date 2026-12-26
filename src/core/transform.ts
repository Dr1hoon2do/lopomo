/** 선택한 것을 옮기고 돌리고 키운다. 기즈모와 G/R/S 가 같은 함수를 쓴다 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { elemVerts, type V3 } from './mesh';
import { flip, keepPairs, pairsOf, type Axis } from './mirror';
import { replaceObj, type Obj, type State } from './store';

export interface Delta {
  move: Vector3;
  turn: Quaternion;
  scale: Vector3;
}

export const objMatrix = (o: Obj): Matrix4 => new Matrix4().compose(new Vector3(...o.pos), new Quaternion().setFromEuler(new Euler(...o.rot)), new Vector3(...o.scale));

const editTarget = (s: State): Obj | undefined => s.objects.find((o) => o.id === s.edit);

/** 선택한 점들(월드 좌표). 오브젝트 모드에서는 원점들 */
export function selectedPoints(s: State): Vector3[] {
  const o = editTarget(s);
  if (!o) return s.objects.filter((x) => s.sel.has(x.id)).map((x) => new Vector3(...x.pos));
  const mat = objMatrix(o);
  return [...elemVerts(o.mesh, s.mode, s.elems)].map((i) => new Vector3(...o.mesh.verts[i]).applyMatrix4(mat));
}

export function pivotOf(s: State): Vector3 | null {
  const pts = selectedPoints(s);
  return pts.length ? pts.reduce((a, p) => a.add(p), new Vector3()).divideScalar(pts.length) : null;
}

/** 크기 0 은 되돌릴 수 없으므로 아주 작은 값으로 둔다 */
export const nonZero = (n: number): number => (Math.abs(n) < 1e-4 ? 1e-4 : n);

/** sym 을 주면 편집 모드에서 건너편 점이 거울처럼 따라 움직인다 */
export function applyDelta(s: State, pivot: Vector3, d: Delta, sym: Axis | null = null): State {
  const place = (p: Vector3): V3 => p.sub(pivot).multiply(d.scale).applyQuaternion(d.turn).add(pivot).add(d.move).toArray();
  const o = editTarget(s);
  if (o) {
    const mat = objMatrix(o);
    const back = mat.clone().invert();
    const verts = [...o.mesh.verts];
    const picked = elemVerts(o.mesh, s.mode, s.elems);
    const pairs = sym === null ? null : pairsOf(o.mesh, sym);
    for (const i of picked) {
      const twin = pairs?.get(i);
      if (sym !== null && twin !== undefined && twin !== i && picked.has(twin)) {
        // 양쪽을 다 골랐으면 + 쪽이 이끈다
        const gap = o.mesh.verts[i][sym] - o.mesh.verts[twin][sym];
        if (gap < 0 || (gap === 0 && i > twin)) continue;
      }
      const p: V3 = new Vector3(...place(new Vector3(...o.mesh.verts[i]).applyMatrix4(mat))).applyMatrix4(back).toArray();
      if (sym !== null && twin === i) p[sym] = 0; // 거울 위의 점은 거울을 벗어나지 않는다
      verts[i] = p;
      if (sym !== null && twin !== undefined && twin !== i) verts[twin] = flip(p, sym);
    }
    const mesh = { ...o.mesh, verts };
    if (sym !== null && pairs) keepPairs(mesh, sym, pairs);
    return { ...s, objects: replaceObj(s.objects, o.id, { mesh }) };
  }
  return {
    ...s,
    objects: s.objects.map((x) => {
      if (!s.sel.has(x.id)) return x;
      const q = new Quaternion().setFromEuler(new Euler(...x.rot)).premultiply(d.turn);
      const e = new Euler().setFromQuaternion(q);
      // 축 하나만 키울 때는 오브젝트 자신의 축을 따른다 (월드 축으로 키우면 모양이 비틀린다)
      return { ...x, pos: place(new Vector3(...x.pos)), rot: [e.x, e.y, e.z], scale: d.scale.toArray().map((k, i) => nonZero(k * x.scale[i])) as V3 };
    }),
  };
}
