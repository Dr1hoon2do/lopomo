/**
 * OBJ + MTL. Three.js 의 OBJLoader 는 면을 삼각형으로 쪼개므로, 다각형을 지키려고 직접 읽고 쓴다.
 * 색(Kd)은 대부분의 프로그램처럼 sRGB 값으로 다룬다.
 */
import { Matrix3, Vector3 } from 'three';
import { compact, faceNormal, type V3 } from '../core/mesh';
import type { Obj } from '../core/store';
import { objMatrix } from '../core/tree';
import { bake, painted, ready } from '../core/paint';
import { colorName } from './geometry';

const num = (n: number): string => String(+n.toFixed(6));

/** pictures 는 칠한 오브젝트의 그림 (RGBA). 이름.png 로 함께 저장해야 한다 */
export function toObj(all: Obj[], mtlName: string): { obj: string; mtl: string; pictures: { name: string; rgba: Uint8ClampedArray }[] } {
  const objects = all.map((o) => (painted(o) ? { ...o, ...ready(o) } : o));
  const pictures: { name: string; rgba: Uint8ClampedArray }[] = [];
  const out = [`mtllib ${mtlName}`];
  let base = 1;
  let normals = 0;
  let spots = 0;
  for (const o of objects) {
    const mat = objMatrix(o);
    const nmat = new Matrix3().getNormalMatrix(mat);
    const flip = mat.determinant() < 0;
    out.push(`o ${o.name.replace(/\s+/g, '_')}`, 's off');
    for (const v of o.mesh.verts) out.push(`v ${new Vector3(...v).applyMatrix4(mat).toArray().map(num).join(' ')}`);
    const skin = painted(o);
    if (skin) {
      pictures.push({ name: `paint_${o.id}`, rgba: bake(o.mesh, o.paint) });
      out.push(`usemtl paint_${o.id}`);
    }
    let color = -1;
    for (const f of o.mesh.faces) {
      if (!skin && f.color !== color) out.push(`usemtl ${colorName((color = f.color))}`);
      out.push(`vn ${faceNormal(o.mesh, f).applyMatrix3(nmat).normalize().toArray().map(num).join(' ')}`);
      normals++;
      if (skin) for (let i = 0; i < f.v.length; i++) out.push(`vt ${num(f.uv![i * 2])} ${num(1 - f.uv![i * 2 + 1])}`); // OBJ 는 아래가 0 이다
      const refs = f.v.map((i, k) => `${i + base}/${skin ? spots + k + 1 : ''}/${normals}`);
      if (skin) spots += f.v.length;
      out.push(`f ${(flip ? refs.reverse() : refs).join(' ')}`);
    }
    base += o.mesh.verts.length;
  }
  const colors = new Set(objects.flatMap((o) => (painted(o) ? [] : o.mesh.faces.map((f) => f.color))));
  const mtl = [...colors].flatMap((c) => [`newmtl ${colorName(c)}`, `Kd ${[c >> 16, (c >> 8) & 255, c & 255].map((x) => num(x / 255)).join(' ')}`]);
  for (const { name } of pictures) mtl.push(`newmtl ${name}`, 'Kd 1 1 1', `map_Kd ${name}.png`);
  return { obj: out.join('\n') + '\n', mtl: mtl.join('\n') + '\n', pictures };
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
