/** 점이나 선을 지우고, 남은 이웃끼리 이어서 구멍 없이 메운다 */
import { compact, deleteFaces, faceEdges, faceNormal, type ElemMode, type Elems, type Face, type Mesh } from './mesh';

const FLAT = 0.999; // 두 면이 이보다 나란하면(약 2.5도) 한 평면으로 보고 합친다
const unique = (v: number[]): boolean => new Set(v).size === v.length;

/**
 * 점 하나를 지운다. 둘레의 면은 이 점을 뺀 모양이 되고, 평평하게 이어진 면끼리는 하나로 합친다.
 * 그래도 남는 틈(잘려 나간 모서리)은 새 면으로 덮는다
 */
function dissolveVert(m: Mesh, v: number): Mesh {
  const rest: Face[] = [];
  /** 점을 뺀 면. path 는 다음 점부터 이전 점까지 */
  const around: { path: number[]; face: Face }[] = [];
  for (const f of m.faces) {
    const i = f.v.indexOf(v);
    if (i < 0) rest.push(f);
    else around.push({ path: [...f.v.slice(i + 1), ...f.v.slice(0, i)], face: f });
  }
  const put = (ring: number[], color: number): void => {
    // 원뿔 꼭대기를 지우면 덮는 면이 바닥과 똑같아진다. 겹친 면은 만들지 않는다
    if (ring.length > 2 && !rest.some((f) => f.v.length === ring.length && ring.every((i) => f.v.includes(i)))) rest.push({ v: ring, color });
  };
  const left = new Set(around);
  while (left.size) {
    // 이웃한 면을 차례로 잇는다. 열린 가장자리의 점이면 끝에서 시작한다
    let at = [...left].find((a) => ![...left].some((b) => b.path.at(-1) === a.path[0])) ?? [...left][0];
    const fan: typeof around = [];
    for (let next: typeof at | undefined = at; next; next = [...left].find((b) => b.path[0] === at.path.at(-1))) {
      at = next;
      left.delete(at);
      fan.push(at);
    }
    const closed = fan.length > 1 && at.path.at(-1) === fan[0].path[0];
    const bent = (a: Face, b: Face): boolean => faceNormal(m, a).dot(faceNormal(m, b)) < FLAT;
    // 꺾인 곳에서 시작하도록 돌려 놓는다
    const turn = closed ? fan.findIndex((a, i) => bent(fan.at(i - 1)!.face, a.face)) : 0;
    const order = [...fan.slice(Math.max(0, turn)), ...fan.slice(0, Math.max(0, turn))];
    let groups: (typeof around)[] = [];
    order.forEach((a, i) => (i && !bent(order[i - 1].face, a.face) ? groups.at(-1)!.push(a) : groups.push([a])));
    const ringOf = (g: typeof around): number[] => [...g.flatMap((a) => a.path.slice(0, -1)), ...(closed && g.length === fan.length ? [] : [g.at(-1)!.path.at(-1)!])];
    if (!groups.every((g) => unique(ringOf(g)))) groups = order.map((a) => [a]);
    for (const g of groups) put(ringOf(g), g[0].face.color);
    if (groups.length > 1) put([...groups.map((g) => g[0].path[0]), ...(closed ? [] : [order.at(-1)!.path.at(-1)!])], groups[0][0].face.color);
  }
  return { verts: m.verts, faces: rest };
}

export function dissolveVerts(m: Mesh, sel: Elems): Mesh {
  if (sel.size === m.verts.length) return { verts: [], faces: [] };
  return compact([...sel].reduce((out, v) => dissolveVert(out, +v), m));
}

/** 한 덩어리로 합친 면의 둘레. 한 줄로 이어지지 않으면 null */
function outline(faces: Face[]): number[] | null {
  const next = new Map<number, number>();
  const dirs = new Set(faces.flatMap((f) => f.v.map((a, i) => `${a}>${f.v[(i + 1) % f.v.length]}`)));
  for (const d of dirs) {
    const [a, b] = d.split('>').map(Number);
    if (dirs.has(`${b}>${a}`)) continue;
    if (next.has(a)) return null;
    next.set(a, b);
  }
  const [start] = next.keys();
  if (start === undefined) return null;
  const ring = [start];
  for (let v = next.get(start); v !== undefined && v !== start && ring.length <= next.size; v = next.get(v)) ring.push(v);
  return ring.length === next.size && ring.length > 2 ? ring : null;
}

/** 선을 지워 양옆의 면을 하나로 합치고, 이제 필요 없어진 끝점도 지운다. 가장자리 선이면 그 면이 지워진다 */
export function dissolveEdges(m: Mesh, sel: Elems): Mesh {
  const owners = new Map<string, number[]>();
  m.faces.forEach((f, i) => faceEdges(f).forEach((k) => owners.set(k, [...(owners.get(k) ?? []), i])));
  if (sel.size === owners.size) return { verts: [], faces: [] };
  const rim = new Set<string>();
  const group = m.faces.map((_, i) => i); // 면 → 덩어리 이름
  const ends = new Set<number>();
  for (const k of sel) {
    const [a, b] = owners.get(k)!;
    if (b === undefined) rim.add(String(a));
    else {
      const [from, to] = [group[a], group[b]];
      group.forEach((g, i) => g === from && (group[i] = to));
      k.split('_').forEach((v) => ends.add(+v));
    }
  }
  const members = new Map<number, number[]>();
  group.forEach((g, i) => !rim.has(String(i)) && members.set(g, [...(members.get(g) ?? []), i]));
  let faces = [...members.values()].flatMap((ids) => {
    const ring = ids.length > 1 ? outline(ids.map((i) => m.faces[i])) : null;
    return ring ? [{ v: ring, color: m.faces[ids[0]].color }] : ids.map((i) => m.faces[i]);
  });
  for (const v of ends) {
    const touching = faces.filter((f) => f.v.includes(v));
    const near = new Set(touching.flatMap((f) => faceEdges(f)).filter((k) => k.split('_').includes(String(v))));
    if (near.size === 2 && touching.every((f) => f.v.length > 3)) faces = faces.map((f) => (f.v.includes(v) ? { ...f, v: f.v.filter((i) => i !== v) } : f));
  }
  return compact({ verts: m.verts, faces });
}

/** 면은 구멍을 남기며 지우고, 점과 선은 지운 자리를 메운다 */
export const removeElems = (m: Mesh, mode: ElemMode, sel: Elems): Mesh =>
  mode === 'vert' ? dissolveVerts(m, sel) : mode === 'edge' ? dissolveEdges(m, sel) : deleteFaces(m, sel);
