/**
 * 메시: 점 목록과 다각형 면. 모든 연산은 원본을 바꾸지 않고 새 메시를 돌려준다
 * (실행 취소가 이전 상태의 참조만 들고 있으면 되고, 화면은 참조가 바뀐 것만 다시 만든다).
 */
import { ShapeUtils, Vector2, Vector3 } from 'three';

export type V3 = [number, number, number];
export interface Face {
  /** 바깥에서 볼 때 반시계 방향인 점 번호 */
  v: number[];
  /** 0xRRGGBB (sRGB) */
  color: number;
  /** 꼭짓점마다 그림 위의 자리 [x, y] 0~1 을 이어 붙인 것. 왼쪽 위가 0 이다. v 와 개수가 다르면 옛것이라 쓰지 않는다 */
  uv?: number[];
}
export interface Mesh {
  verts: V3[];
  faces: Face[];
}

/** 선택 단위. 요소 이름은 점·면이 번호("3"), 선이 "작은번호_큰번호" */
export type ElemMode = 'vert' | 'edge' | 'face';
export type Elems = ReadonlySet<string>;

export const edgeKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);
export const edgeVerts = (key: string): [number, number] => key.split('_').map(Number) as [number, number];

/** 면의 변 [시작, 끝] 들 (면이 도는 방향) */
const loop = (f: Face): [number, number][] => f.v.map((a, i) => [a, f.v[(i + 1) % f.v.length]]);
export const faceEdges = (f: Face): string[] => loop(f).map(([a, b]) => edgeKey(a, b));

const edgesOf = new WeakMap<Mesh, ReadonlySet<string>>();
export function meshEdges(m: Mesh): ReadonlySet<string> {
  let edges = edgesOf.get(m);
  if (!edges) edgesOf.set(m, (edges = new Set(m.faces.flatMap(faceEdges))));
  return edges;
}
export const triCount = (m: Mesh): number => m.faces.reduce((n, f) => n + f.v.length - 2, 0);

export const hasUv = (f: Face): boolean => f.uv?.length === f.v.length * 2;
/** 안팎을 뒤집는다 */
export const reversed = (f: Face): Face => ({ ...f, v: [...f.v].reverse(), ...(f.uv && { uv: f.uv.flatMap((_, i) => (i % 2 ? [] : f.uv!.slice(-i - 2, -i || undefined))) }) });

/** 뉴웰 방식 법선. 평평하지 않거나 오목한 면에도 쓸 수 있다. 넓이가 없으면 0 벡터 */
export function faceNormal(m: Mesh, f: Face): Vector3 {
  const n = new Vector3();
  for (const [a, b] of loop(f)) {
    const [ax, ay, az] = m.verts[a];
    const [bx, by, bz] = m.verts[b];
    n.x += (ay - by) * (az + bz);
    n.y += (az - bz) * (ax + bx);
    n.z += (ax - bx) * (ay + by);
  }
  return n.normalize();
}

/** 면을 삼각형(점 번호 3개씩)으로 나눈다 */
export function triangulate(m: Mesh, f: Face): number[][] {
  if (f.v.length === 3) return [f.v];
  const n = faceNormal(m, f);
  if (n.lengthSq() > 0) {
    const u = new Vector3(Math.abs(n.x) > 0.9 ? 0 : 1, Math.abs(n.x) > 0.9 ? 1 : 0, 0).cross(n).normalize();
    const w = n.clone().cross(u);
    const p = new Vector3();
    const tris = ShapeUtils.triangulateShape(f.v.map((i) => new Vector2(p.set(...m.verts[i]).dot(u), p.dot(w))), []);
    if (tris.length) return tris.map((t) => t.map((i) => f.v[i]));
  }
  return f.v.slice(2).map((c, i) => [f.v[0], f.v[i + 1], c]);
}

/** 어느 면에도 쓰이지 않는 점을 버리고 번호를 당긴다 */
export function compact(m: Mesh): Mesh {
  const map = new Map<number, number>();
  const verts: V3[] = [];
  const faces = m.faces.map((f) => ({
    ...f,
    v: f.v.map((i) => {
      let j = map.get(i);
      if (j === undefined) {
        j = verts.push(m.verts[i]) - 1;
        map.set(i, j);
      }
      return j;
    }),
  }));
  return { verts, faces };
}

export function elemVerts(m: Mesh, mode: ElemMode, elems: Elems): Set<number> {
  const out = new Set<number>();
  for (const e of elems) for (const v of mode === 'vert' ? [+e] : mode === 'edge' ? edgeVerts(e) : m.faces[+e].v) out.add(v);
  return out;
}

/** 선택을 다른 단위로 바꾼다. 구성 요소가 모두 선택된 것만 남는다 */
export function convertElems(m: Mesh, from: ElemMode, to: ElemMode, elems: Elems): Set<string> {
  if (from === to) return new Set(elems);
  if (from === 'face' && to === 'edge') return new Set([...elems].flatMap((e) => faceEdges(m.faces[+e])));
  const verts = elemVerts(m, from, elems);
  if (to === 'vert') return new Set([...verts].map(String));
  if (to === 'edge') return new Set([...meshEdges(m)].filter((k) => edgeVerts(k).every((v) => verts.has(v))));
  const inside = (f: Face): boolean => (from === 'edge' ? faceEdges(f).every((k) => elems.has(k)) : f.v.every((v) => verts.has(v)));
  return new Set(m.faces.flatMap((f, i) => (inside(f) ? [String(i)] : [])));
}

export function allElems(m: Mesh, mode: ElemMode): Set<string> {
  if (mode === 'edge') return new Set(meshEdges(m));
  return new Set((mode === 'vert' ? m.verts : m.faces).map((_, i) => String(i)));
}

export const deleteFaces = (m: Mesh, sel: Elems): Mesh => compact({ verts: m.verts, faces: m.faces.filter((_, i) => !sel.has(String(i))) });

export function paintFaces(m: Mesh, faces: Elems, color: number): Mesh {
  return { verts: m.verts, faces: m.faces.map((f, i) => (faces.has(String(i)) ? { ...f, color } : f)) };
}

/** 선택한 면을 한 덩어리로 돌출한다. 새 면은 제자리에 있고 이어서 옮기면 된다. 면 번호는 그대로다 */
export function extrudeFaces(m: Mesh, sel: Elems): Mesh {
  const ids = [...sel].map(Number);
  const inner = new Map<string, number>(); // 선택한 면의 방향 있는 변 → 그 면
  for (const i of ids) for (const [a, b] of loop(m.faces[i])) inner.set(`${a}>${b}`, i);
  const outer = new Set(m.faces.flatMap((f, i) => (sel.has(String(i)) ? [] : faceEdges(f))));

  // 바깥 면과 이어지지 않은 열린 조각(평면 등)은 바닥을 막아 속이 찬 모양으로 만든다
  const capped: number[] = [];
  const seen = new Set<number>();
  for (const start of ids) {
    if (seen.has(start)) continue;
    seen.add(start);
    const island = [start];
    let open = false;
    let attached = false;
    for (const i of island)
      for (const [a, b] of loop(m.faces[i])) {
        const next = inner.get(`${b}>${a}`);
        if (next === undefined) {
          open = true;
          if (outer.has(edgeKey(a, b))) attached = true;
        } else if (!seen.has(next)) {
          seen.add(next);
          island.push(next);
        }
      }
    if (open && !attached) capped.push(...island);
  }

  const verts = [...m.verts];
  const copy = new Map<number, number>();
  for (const v of elemVerts(m, 'face', sel)) copy.set(v, verts.push([...m.verts[v]]) - 1);
  const faces = m.faces.map((f, i) => (sel.has(String(i)) ? { ...f, v: f.v.map((v) => copy.get(v)!) } : f));
  for (const i of ids)
    for (const [a, b] of loop(m.faces[i]))
      if (!inner.has(`${b}>${a}`)) faces.push({ v: [a, b, copy.get(b)!, copy.get(a)!], color: m.faces[i].color });
  for (const i of capped) faces.push({ v: [...m.faces[i].v].reverse(), color: m.faces[i].color });
  return compact({ verts, faces });
}

/** 선택한 선마다 면을 하나씩 뽑아 뒤에 붙인다. 새 면은 [시작, 끝, 새 끝, 새 시작] 순서다 */
export function extrudeEdges(m: Mesh, sel: Elems): Mesh {
  const verts = [...m.verts];
  const copy = new Map<number, number>();
  for (const v of elemVerts(m, 'edge', sel)) copy.set(v, verts.push([...m.verts[v]]) - 1);
  const faces = [...m.faces];
  for (const key of sel) {
    let [a, b] = edgeVerts(key);
    const owner = m.faces.find((f) => faceEdges(f).includes(key))!;
    if (loop(owner).some(([x, y]) => x === a && y === b)) [a, b] = [b, a]; // 이웃 면과 앞뒤를 맞춘다
    faces.push({ v: [a, b, copy.get(b)!, copy.get(a)!], color: owner.color });
  }
  return { verts, faces };
}
