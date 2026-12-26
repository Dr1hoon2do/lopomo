/** 한 바퀴 선택: 고른 것에서 같은 줄로 이어지는 요소를 모두 찾는다 */
import { Vector3 } from 'three';
import { loopCut } from './cut';
import { edgeKey, edgeVerts, elemVerts, faceEdges, meshEdges, type ElemMode, type Elems, type Mesh } from './mesh';

/** m 의 점은 월드 좌표여야 한다. 같은 높이인지를 보기 때문이다 */
export function selectLoops(m: Mesh, mode: ElemMode, sel: Elems): Set<string> {
  const near = new Map<number, Set<number>>();
  const link = (a: number, b: number): void => void near.set(a, (near.get(a) ?? new Set()).add(b));
  const edges = meshEdges(m);
  for (const k of edges) {
    const [a, b] = edgeVerts(k);
    link(a, b);
    link(b, a);
  }
  const dir = (a: number, b: number): Vector3 => new Vector3(...m.verts[b]).sub(new Vector3(...m.verts[a])).normalize();
  const slope = (k: string): number => Math.abs(dir(...edgeVerts(k)).y);
  const level = (a: number, b: number): boolean => Math.abs(dir(a, b).y) < 0.05;

  if (mode === 'face') {
    // 가장 세로로 선 변을 가로지르면 같은 높이의 면을 따라 돈다
    const out = new Set(sel);
    for (const i of sel) {
      const upright = faceEdges(m.faces[+i]).reduce((a, b) => (slope(b) > slope(a) ? b : a));
      if (slope(upright) > 0.05) for (const f of loopCut(m, upright, 0.5)?.through ?? []) out.add(String(f));
    }
    return out;
  }

  const facesOf = new Map<string, number[]>();
  m.faces.forEach((f, i) => faceEdges(f).forEach((k) => facesOf.set(k, [...(facesOf.get(k) ?? []), i])));
  /** a→b 로 와서 이어지는 다음 점. 갈림길이라 정할 수 없으면 undefined */
  const next = (a: number, b: number): number | undefined => {
    const rest = [...near.get(b)!].filter((c) => c !== a);
    // 뚫린 곳의 둘레는 기울어졌거나 꺾여도 둘레를 따라 돈다
    const open = (p: number, q: number): boolean => facesOf.get(edgeKey(p, q))!.length === 1;
    const rim = open(a, b) ? rest.filter((c) => open(b, c)) : [];
    if (rim.length === 1) return rim[0];
    const quads = [...near.get(b)!].every((c) => facesOf.get(edgeKey(b, c))!.every((f) => m.faces[f].v.length > 3));
    if (rest.length === 3 && quads) {
      // 사각형 넷이 만나면 같은 면을 나누지 않는 맞은편으로 곧장 간다
      const mine = facesOf.get(edgeKey(a, b))!;
      const facing = rest.filter((c) => !facesOf.get(edgeKey(b, c))!.some((f) => mine.includes(f)));
      if (facing.length === 1) return facing[0];
    }
    const turn = (c: number): number => dir(a, b).dot(dir(b, c));
    // 수평인 선은 모퉁이에서 꺾여도 같은 높이를 따라가고, 나머지는 거의 곧은 쪽으로만 간다
    const ways = rest.filter((c) => (level(a, b) ? level(b, c) : turn(c) > 0.3)).sort((x, y) => turn(y) - turn(x));
    return ways.length > 1 && turn(ways[0]) - turn(ways[1]) < 0.02 ? undefined : ways[0];
  };

  let from = [...sel];
  if (mode === 'vert') {
    from = [...edges].filter((k) => edgeVerts(k).every((v) => sel.has(String(v))));
    // 이어진 점을 고르지 않았으면 그 점을 지나는 수평선을 따라간다
    if (!from.length) from = [...edges].filter((k) => edgeVerts(k).some((v) => sel.has(String(v))) && level(...edgeVerts(k)));
  }
  const out = new Set(from);
  for (const k of from)
    for (const start of [edgeVerts(k), edgeVerts(k).reverse() as [number, number]]) {
      let [a, b] = start;
      const seen = new Set([k]);
      for (let c = next(a, b); c !== undefined && !seen.has(edgeKey(b, c)); c = next(a, b)) {
        [a, b] = [b, c];
        seen.add(edgeKey(a, b));
        out.add(edgeKey(a, b));
      }
    }
  return mode === 'edge' ? out : new Set([...sel, ...[...elemVerts(m, 'edge', out)].map(String)]);
}
