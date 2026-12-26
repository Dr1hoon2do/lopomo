/** 잇기: 고른 점과 선 사이에 선이나 면을 만든다. 점 번호는 바뀌지 않는다 */
import { Vector3 } from 'three';
import { edgeKey, edgeVerts, faceEdges, faceNormal, type ElemMode, type Elems, type Face, type Mesh } from './mesh';
import { pairsOf, type Axes } from './mirror';

const ring = (v: number[]): [number, number][] => v.map((a, i) => [a, v[(i + 1) % v.length]]);
const from = (v: number[], at: number): number[] => [...v.slice(at), ...v.slice(0, at)];

/** 뚫린 곳의 둘레들. 그대로 면으로 쓰면 이웃과 앞뒤가 맞는 방향으로 돈다 */
export function holes(m: Mesh): number[][] {
  const used = new Set(m.faces.flatMap((f) => ring(f.v).map((e) => e.join('>'))));
  const next = new Map<number, number[]>();
  for (const f of m.faces) for (const [a, b] of ring(f.v)) if (!used.has(`${b}>${a}`)) next.set(b, [...(next.get(b) ?? []), a]);
  const out: number[][] = [];
  for (const start of next.keys())
    while (next.get(start)!.length) {
      const path = [start];
      for (let to = next.get(start)!.pop(); to !== undefined; to = next.get(to)?.pop()) {
        // 두 구멍이 한 점에서 닿아 있으면 그 점에서 나눈다
        const i = path.indexOf(to);
        if (i >= 0) out.push(path.splice(i));
        path.push(to);
      }
    }
  return out.filter((v) => v.length > 2);
}

/** 두 구멍의 둘레를 옆면으로 잇는다. 잘려 나간 중간을 되살릴 때 쓴다 */
function bridge(m: Mesh, a: number[], other: number[]): number[][] {
  const gap = (p: number, q: number): number => new Vector3(...m.verts[p]).distanceToSquared(new Vector3(...m.verts[q]));
  const back = [...other].reverse(); // 마주 보는 두 구멍은 서로 반대로 돈다
  let best: number[][] = [];
  let least = Infinity;
  // 가장 덜 꼬이는 시작점을 찾는다
  for (const k of back.keys()) {
    const b = from(back, k);
    const faces: number[][] = [];
    let cost = 0;
    for (let i = 0, j = 0; i < a.length || j < b.length; ) {
      const [p, q] = [a[i % a.length], b[j % b.length]];
      cost += gap(p, q);
      // 점 개수가 다르면 뒤처진 쪽을 삼각형으로 메운다
      const [u, w] = [(i + 1) / a.length, (j + 1) / b.length];
      const [stepA, stepB] = [u <= w + 1e-9, w <= u + 1e-9];
      if (stepA) i++;
      if (stepB) j++;
      faces.push([p, ...(stepA ? [a[i % a.length]] : []), ...(stepB ? [b[j % b.length]] : []), q]);
    }
    if (cost < least) [best, least] = [faces, cost];
  }
  return best;
}

/** 흩어진 점들을 한 바퀴 도는 순서로 세운다 */
function around(m: Mesh, v: number[]): number[] {
  const at = v.map((i) => new Vector3(...m.verts[i]));
  const mid = at.reduce((s, p) => s.add(p), new Vector3()).divideScalar(v.length);
  for (const p of at) p.sub(mid);
  const n = at.flatMap((p, i) => at.slice(i + 1).map((q) => p.clone().cross(q))).reduce((x, y) => (y.lengthSq() > x.lengthSq() ? y : x)).normalize();
  const side = n.clone().cross(at[0]);
  const turn = at.map((p) => Math.atan2(p.dot(side) / at[0].length(), p.dot(at[0]) / at[0].length()));
  return v.map((i, k) => [i, turn[k]]).sort((x, y) => x[1] - y[1]).map(([i]) => i);
}

function joinOnce(m: Mesh, mode: ElemMode, elems: Elems): Mesh | null {
  const picked = new Set([...elems].flatMap((e) => (mode === 'edge' ? edgeVerts(e) : [+e])));
  const all = (v: number[]): boolean => [...picked].every((i) => v.includes(i));
  const add = (made: number[][]): Mesh => {
    const near = m.faces.find((f) => f.v.some((i) => picked.has(i)))!;
    return { verts: m.verts, faces: [...m.faces, ...made.map((v): Face => ({ v, color: near.color }))] };
  };
  const open = holes(m);
  if (mode === 'edge' && elems.size === 1) {
    const hole = open.find((v) => ring(v).some(([a, b]) => elems.has(edgeKey(a, b))));
    return hole ? add([hole]) : null;
  }
  if (picked.size < 2) return null;

  if (picked.size === 2) {
    const [a, b] = picked;
    if (m.faces.some((f) => faceEdges(f).includes(edgeKey(a, b)))) return null;
    const halves = (v: number[]): number[][] => {
      const r = from(v, v.indexOf(a));
      const k = r.indexOf(b);
      return [r.slice(0, k + 1), [...r.slice(k), a]];
    };
    const i = m.faces.findIndex((f) => all(f.v));
    if (i >= 0) {
      const { v, color } = m.faces[i];
      const [one, two] = halves(v);
      return { verts: m.verts, faces: [...m.faces.map((f, k) => (k === i ? { v: one, color } : f)), { v: two, color }] };
    }
    const hole = open.find(all);
    return hole ? add(halves(hole)) : null;
  }

  if (m.faces.some((f) => all(f.v))) return null;
  const whole = open.filter((v) => v.every((i) => picked.has(i)));
  if (whole.length === 2 && whole[0].length + whole[1].length === picked.size) return add(bridge(m, whole[0], whole[1]));
  const hole = open.find(all);
  const v = hole ? hole.filter((i) => picked.has(i)) : around(m, [...picked]);
  // 이웃 면과 같은 변을 같은 방향으로 돌면 앞뒤가 어긋나거나 한 선에 면이 셋이 된다
  const used = new Set(m.faces.flatMap((f) => ring(f.v).map((e) => e.join('>'))));
  const fits = [v, [...v].reverse()].filter((w) => faceNormal(m, { v: w, color: 0 }).lengthSq() > 0 && !ring(w).some((e) => used.has(e.join('>'))));
  if (fits.length < 2) return fits.length ? add(fits) : null;
  // 닿은 면이 없으면 모델 바깥쪽을 보게 한다
  const mid = (ids: number[]): Vector3 => ids.reduce((s, i) => s.add(new Vector3(...m.verts[i])), new Vector3()).divideScalar(ids.length);
  const out = mid(v).sub(mid([...m.verts.keys()]));
  return add([faceNormal(m, { v: fits[0], color: 0 }).dot(out) < 0 ? fits[1] : fits[0]]);
}

/** 이을 수 없으면 null. 대칭이면 건너편에도 똑같이 잇는다 */
export function join(m: Mesh, mode: ElemMode, elems: Elems, sym: Axes): Mesh | null {
  if (mode === 'face') return null;
  const images: Elems[] = [elems];
  for (const axis of sym) {
    const pairs = pairsOf(m, axis);
    for (const set of [...images]) {
      const twin = [...set].map((e) => (mode === 'edge' ? edgeVerts(e) : [+e]).map((v) => pairs.get(v)));
      if (!twin.flat().includes(undefined)) images.push(new Set(twin.map((v) => (mode === 'edge' ? edgeKey(v[0]!, v[1]!) : String(v[0])))));
    }
  }
  let done = joinOnce(m, mode, elems);
  // 건너편이 같은 자리이거나 이미 이어졌으면 null 이 나와서 그대로 둔다
  for (const set of images.slice(1)) done &&= joinOnce(done, mode, set) ?? done;
  return done;
}
