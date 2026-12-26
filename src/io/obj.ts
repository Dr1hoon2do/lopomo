/**
 * OBJ + MTL. Three.js 의 OBJLoader 는 면을 삼각형으로 쪼개므로, 다각형을 지키려고 직접 읽고 쓴다.
 * 색(Kd)은 대부분의 프로그램처럼 sRGB 값으로 다룬다.
 */
import { Matrix3, Vector3 } from 'three';
import { compact, faceNormal, type V3 } from '../core/mesh';
import type { Obj } from '../core/store';
import { objMatrix } from '../core/transform';
import { colorName } from './geometry';

const num = (n: number): string => String(+n.toFixed(6));

export function toObj(objects: Obj[], mtlName: string): { obj: string; mtl: string } {
  const out = [`mtllib ${mtlName}`];
  let base = 1;
  let normals = 0;
  for (const o of objects) {
    const mat = objMatrix(o);
    const nmat = new Matrix3().getNormalMatrix(mat);
    const flip = mat.determinant() < 0;
    out.push(`o ${o.name.replace(/\s+/g, '_')}`, 's off');
    for (const v of o.mesh.verts) out.push(`v ${new Vector3(...v).applyMatrix4(mat).toArray().map(num).join(' ')}`);
    let color = -1;
    for (const f of o.mesh.faces) {
      if (f.color !== color) out.push(`usemtl ${colorName((color = f.color))}`);
      out.push(`vn ${faceNormal(o.mesh, f).applyMatrix3(nmat).normalize().toArray().map(num).join(' ')}`);
      normals++;
      out.push(`f ${(flip ? [...f.v].reverse() : f.v).map((i) => `${i + base}//${normals}`).join(' ')}`);
    }
    base += o.mesh.verts.length;
  }
  const colors = new Set(objects.flatMap((o) => o.mesh.faces.map((f) => f.color)));
  const mtl = [...colors].flatMap((c) => [`newmtl ${colorName(c)}`, `Kd ${[c >> 16, (c >> 8) & 255, c & 255].map((x) => num(x / 255)).join(' ')}`]);
  return { obj: out.join('\n') + '\n', mtl: mtl.join('\n') + '\n' };
}

const lines = (text: string): [string, string][] =>
  text
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .map((l) => /^\s*(\S+)\s*(.*?)\s*$/.exec(l))
    .flatMap((m) => (m ? [[m[1], m[2]] as [string, string]] : []));

export function fromObj(text: string, mtl: string, firstId: number, fallbackName: string): Obj[] {
  const colors = new Map<string, number>();
  let current = '';
  for (const [k, rest] of lines(mtl)) {
    if (k === 'newmtl') current = rest;
    if (k !== 'Kd') continue;
    const rgb = rest.split(/\s+/).map((x) => Math.round(Math.min(1, Math.max(0, +x || 0)) * 255));
    colors.set(current, (rgb[0] << 16) | (rgb[1] << 8) | (rgb[2] ?? 0));
  }

  const verts: V3[] = [];
  const objects: Obj[] = [];
  const open = (name: string): Obj => {
    const o: Obj = { id: firstId + objects.length, name, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: { verts, faces: [] } };
    objects.push(o);
    return o;
  };
  let target: Obj | null = null;
  let color = 0xffffff;
  for (const [k, rest] of lines(text)) {
    if (k === 'v') {
      const p = rest.split(/\s+/).slice(0, 3).map(Number);
      if (p.length < 3 || !p.every(Number.isFinite)) throw new Error('OBJ 파일의 점 좌표가 올바르지 않습니다');
      verts.push(p as V3);
    } else if (k === 'o' || k === 'g') target = target && !target.mesh.faces.length ? Object.assign(target, { name: rest || fallbackName }) : open(rest || fallbackName);
    else if (k === 'usemtl') color = colors.get(rest) ?? 0xffffff;
    else if (k === 'f') {
      const v = [...new Set(rest.split(/\s+/).map((t) => parseInt(t)).map((i) => (i < 0 ? verts.length + i : i - 1)))];
      if (!v.every((i) => i >= 0 && i < verts.length)) throw new Error('OBJ 파일의 면이 없는 점을 가리킵니다');
      if (v.length >= 3) (target ??= open(fallbackName)).mesh.faces.push({ v, color });
    }
  }
  return objects.filter((o) => o.mesh.faces.length).map((o, i) => ({ ...o, id: firstId + i, mesh: compact(o.mesh) }));
}
