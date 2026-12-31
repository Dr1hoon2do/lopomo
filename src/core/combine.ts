/** 오브젝트 합치기와 떼어내기 */
import { Vector3 } from 'three';
import { compact, deleteFaces, elemVerts, reversed, type Elems, type V3 } from './mesh';
import { BLANK, relayout, type Paint } from './paint';
import { moveOrigin } from './pair';
import { replaceObj, type Obj } from './store';
import { ancestors, byId, mapVerts, objMatrix, removeObjs } from './tree';

/** 고른 것들을 into 하나로 모은다. 겹친 면은 그대로 둔다 */
export function combine(objects: Obj[], ids: ReadonlySet<number>, into: number): Obj[] {
  const all = byId(objects);
  const target = all.get(into)!;
  const verts = [...target.mesh.verts];
  const faces = [...target.mesh.faces];
  const paints: (Paint | undefined)[] = faces.map(() => target.paint);
  for (const o of objects) {
    if (o.id === into || !ids.has(o.id)) continue;
    const mat = objMatrix(target).invert().multiply(objMatrix(o));
    const base = verts.length;
    const turn = mat.determinant() < 0;
    verts.push(...mapVerts(o.mesh.verts, mat));
    for (const f of o.mesh.faces) {
      const g = turn ? reversed(f) : f;
      faces.push({ ...g, v: g.v.map((i) => i + base) });
      paints.push(o.paint);
    }
  }
  const up = ancestors(all, into);
  // 함께 합치는 것의 자식이면 그 위로 올라가 붙는다 (자기 자식에게 붙으면 고리가 된다)
  const parent = up[up.indexOf(up.filter((a) => ids.has(a)).at(-1)!) + 1];
  const gone = new Set([...ids].filter((id) => id !== into));
  const kept = objects.map((o) => (o.parent !== undefined && gone.has(o.parent) ? { ...o, parent: into } : o));
  // 짝에는 합친 부위가 이미 따로 있으므로 연결을 끊는다
  const mesh = { verts, faces };
  const look = paints.some((p) => p && p !== BLANK) ? relayout(mesh, target.scale, (i) => paints[i]) : { mesh };
  return removeObjs(replaceObj(kept, into, { ...look, parent, pair: undefined }), gone);
}

/** 고른 면을 새 오브젝트로 떼어 원래 것의 자식으로 둔다. 회전 중심은 잘린 자리다 (팔이면 어깨) */
export function separate(objects: Obj[], id: number, faces: Elems, newId: number): Obj[] {
  const o = objects.find((x) => x.id === id)!;
  const rest = new Set(o.mesh.faces.map((_, i) => String(i)).filter((i) => !faces.has(i)));
  const mine = [...elemVerts(o.mesh, 'face', faces)];
  const others = elemVerts(o.mesh, 'face', rest);
  const seam = mine.filter((i) => others.has(i));
  const around = seam.length ? seam : mine;
  const mid = around.reduce((s, i) => s.add(new Vector3(...o.mesh.verts[i])), new Vector3()).divideScalar(around.length).applyMatrix4(objMatrix(o)).toArray() as V3;
  const piece: Obj = { ...o, id: newId, name: `${o.name} 조각`, parent: id, pair: undefined, mesh: compact(deleteFaces(o.mesh, rest)) };
  return moveOrigin([...replaceObj(objects, id, { mesh: deleteFaces(o.mesh, faces), pair: undefined }), piece], newId, mid);
}
