/** 한 바퀴 선택: 고른 것에서 같은 줄로 이어지는 요소를 모두 찾는다 */
import { Vector3 } from 'three';
import { loopCut } from './cut';
import { edgeKey, edgeVerts, elemVerts, faceEdges, faceNormal, meshEdges, type ElemMode, type Elems, type Mesh } from './mesh';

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
    const at = [...edges].filter((k) => edgeVerts(k).some((v) => sel.has(String(v))));
    if (!from.length) from = at.filter((k) => level(...edgeVerts(k)));
    if (!from.length) from = at.filter((k) => slope(k) < 0.5).sort((a, b) => slope(a) - slope(b)).slice(0, 1);
  }
  /**
   * 둘레가 기울거나 삼각형이 끼어 next 가 멈출 때 쓴다. k 를 지나 제자리로 돌아오는 길 가운데
   * 팔다리의 길이 방향(axis)으로 가장 덜 벗어나는 것을 찾는다. 같은 면을 따라 꺾는 것도 조금 벗어난 것으로 친다
   */
  const around = (k: string): string[] | null => {
    const [a, b] = edgeVerts(k);
    const sides = facesOf.get(k)!;
    if (sides.length !== 2) return null;
    const center = (f: number): Vector3 => m.faces[f].v.reduce((s, v) => s.add(new Vector3(...m.verts[v])), new Vector3()).divideScalar(m.faces[f].v.length);
    const across = center(sides[0]).sub(center(sides[1]));
    const e = dir(a, b);
    // 기운 선에는 앞의 것이, 삼각형 사이에서는 뒤의 것이 맞다. 막힌 끝의 둘레면 뚜껑이 보는 쪽이다
    const axes = [across, across.clone().addScaledVector(e, -across.dot(e)), ...sides.filter((f) => m.faces[f].v.length > 4).map((f) => faceNormal(m, m.faces[f]))];
    let best: { cost: number; path: string[] } | null = null;
    for (const axis of axes) {
      if (axis.lengthSq() < 1e-12) continue;
      axis.normalize();
      const start = `${a}>${b}`;
      const cost = new Map([[start, 0]]);
      const came = new Map<string, string>();
      const queue: { at: string; n: number }[] = [{ at: start, n: 0 }];
      const done = new Set<string>();
      let end: string | undefined;
      while (queue.length && end === undefined) {
        const { at, n } = queue.pop()!;
        if (done.has(at)) continue;
        done.add(at);
        const [p, q] = at.split('>').map(Number);
        const mine = facesOf.get(edgeKey(p, q))!;
        for (const c of near.get(q)!) {
          if (c === p) continue;
          if (q === a) {
            if (c === b) end = at;
            continue;
          }
          const to = `${q}>${c}`;
          const sum = n + dir(q, c).dot(axis) ** 2 + (facesOf.get(edgeKey(q, c))!.some((f) => mine.includes(f)) ? 0.25 : 0);
          if (sum > 8 || sum >= (cost.get(to) ?? Infinity)) continue;
          cost.set(to, sum);
          came.set(to, at);
          let i = queue.length;
          while (i > 0 && queue[i - 1].n < sum) i--;
          queue.splice(i, 0, { at: to, n: sum });
        }
      }
      if (end === undefined) continue;
      const path = [end];
      while (path[0] !== start) path.unshift(came.get(path[0])!);
      const ring = path.map((x) => +x.split('>')[0]);
      const mean = cost.get(end)! / ring.length;
      // 축을 감고 돌아야 둘레다. 면 하나의 테두리나 옆으로 누운 고리는 아니다
      const wraps = Math.abs(faceNormal(m, { v: ring, color: 0 }).dot(axis)) > 0.7 && new Set(ring).size === ring.length;
      if (wraps && mean < 0.4 && mean < (best?.cost ?? Infinity)) best = { cost: mean, path: path.map((x) => edgeKey(...(x.split('>').map(Number) as [number, number]))) };
    }
    return best && best.path;
  };

  const out = new Set(from);
  for (const k of from) {
    const line = new Set<string>();
    let closed = false;
    for (const start of [edgeVerts(k), edgeVerts(k).reverse() as [number, number]]) {
      let [a, b] = start;
      const seen = new Set([k]);
      let c = next(a, b);
      for (; c !== undefined && !seen.has(edgeKey(b, c)); c = next(a, b)) {
        [a, b] = [b, c];
        seen.add(edgeKey(a, b));
        line.add(edgeKey(a, b));
      }
      closed ||= c !== undefined && edgeKey(b, c) === k;
    }
    for (const x of (closed ? null : around(k)) ?? line) out.add(x);
  }
  return mode === 'edge' ? out : new Set([...sel, ...[...elemVerts(m, 'edge', out)].map(String)]);
}
