/** 점을 늘리는 연산: 면 나누기와 한 바퀴 자르기(루프 컷) */
import { Line3, Vector3 } from 'three';
import { edgeKey, edgeVerts, faceEdges, meshEdges, type Elems, type Face, type Mesh, type V3 } from './mesh';
import { flip, type Axes } from './mirror';

const mix = (a: V3, b: V3, t: number): V3 => a.map((n, i) => n + (b[i] - n) * t) as V3;

/** 변마다 정해 둔 새 점을 면의 둘레에 끼운다. 이웃 면에도 끼워야 틈이 벌어지지 않는다 */
const insert = (f: Face, cuts: ReadonlyMap<string, number>): number[] =>
  f.v.flatMap((a, i) => {
    const c = cuts.get(edgeKey(a, f.v[(i + 1) % f.v.length]));
    return c === undefined ? [a] : [a, c];
  });

/** 삼각형은 삼각형 넷, 나머지는 꼭짓점마다 사각형 하나로 나눈다. from[새 면] = 원래 면 */
export function subdivideFaces(m: Mesh, sel: Elems): { mesh: Mesh; from: number[] } {
  const verts = [...m.verts];
  const cuts = new Map<string, number>();
  for (const i of sel)
    for (const k of faceEdges(m.faces[+i]))
      if (!cuts.has(k)) {
        const [a, b] = edgeVerts(k);
        cuts.set(k, verts.push(mix(m.verts[a], m.verts[b], 0.5)) - 1);
      }
  const faces: Face[] = [];
  const from: number[] = [];
  m.faces.forEach((f, i) => {
    const put = (v: number[]): void => {
      faces.push({ v, color: f.color });
      from.push(i);
    };
    if (!sel.has(String(i))) return put(insert(f, cuts));
    const n = f.v.length;
    const mid = f.v.map((a, k) => cuts.get(edgeKey(a, f.v[(k + 1) % n]))!);
    const center = n === 3 ? [] : [verts.push(f.v.reduce((s, v) => s.map((x, c) => x + m.verts[v][c] / n) as V3, [0, 0, 0] as V3)) - 1];
    f.v.forEach((a, k) => put([a, mid[k], ...center, mid[(k + n - 1) % n]]));
    if (n === 3) put(mid);
  });
  return { mesh: { verts, faces }, from };
}

const dirOf = (m: Mesh, a: number, b: number): Vector3 => new Vector3(...m.verts[b]).sub(new Vector3(...m.verts[a])).normalize();

/** 면의 변 a→b 로 들어가면 나오는 맞은편 변. 어디로 나갈지 뚜렷하지 않으면 null */
function across(m: Mesh, f: Face, a: number, b: number, ref: Vector3): [number, number] | null {
  const i = f.v.indexOf(a);
  const n = f.v.length;
  if (n === 4) return f.v[(i + 1) % 4] === b ? [f.v[(i + 3) % 4], f.v[(i + 2) % 4]] : [f.v[(i + 1) % 4], f.v[(i + 2) % 4]];
  if (n !== 3) return null;
  // 삼각형은 ref 와 더 나란한 쪽으로 나간다. 원뿔이나 불러온 삼각형 모델도 한 바퀴 돈다
  const c = f.v.find((v) => v !== a && v !== b)!;
  const gap = dirOf(m, a, c).dot(ref) - dirOf(m, c, b).dot(ref);
  return Math.abs(gap) < 0.15 ? null : gap > 0 ? [a, c] : [c, b];
}

/** 변 key 의 t 자리(작은 번호 점 쪽이 0)를 지나 이어지는 면들을 한 바퀴 자른다. line 은 새로 생긴 선, through 는 지나간 면 */
export function loopCut(m: Mesh, key: string, t: number): { mesh: Mesh; line: string[]; through: number[] } | null {
  const owners = new Map<string, number[]>();
  m.faces.forEach((f, i) => faceEdges(f).forEach((k) => owners.set(k, [...(owners.get(k) ?? []), i])));
  const verts = [...m.verts];
  const cuts = new Map<string, number>();
  const through = new Map<number, [string, string]>();
  const cut = (a: number, b: number): void => void cuts.set(edgeKey(a, b), verts.push(mix(m.verts[a], m.verts[b], t)) - 1);
  cut(...edgeVerts(key));
  for (const first of owners.get(key) ?? []) {
    let [a, b] = edgeVerts(key);
    let ref = dirOf(m, a, b);
    let face: number | undefined = first;
    while (face !== undefined && !through.has(face)) {
      const next = across(m, m.faces[face], a, b, ref);
      if (!next) break;
      const out = edgeKey(...next);
      through.set(face, [edgeKey(a, b), out]);
      if (cuts.has(out)) break; // 한 바퀴 돌아왔다
      cut(...next);
      [a, b] = next;
      const dir = dirOf(m, a, b);
      if (dir.dot(ref) > 0.8) ref = dir; // 삼각형의 대각선은 잠깐 지나가는 변이라 기준으로 삼지 않는다
      const came: number = face;
      face = owners.get(out)!.find((i) => i !== came);
    }
  }
  if (!through.size) return null;
  const faces = m.faces.map((f) => ({ ...f, v: insert(f, cuts) }));
  const line: string[] = [];
  for (const [i, ends] of through) {
    const { v, color } = faces[i];
    const [p, q] = ends.map((k) => v.indexOf(cuts.get(k)!)).sort((x, y) => x - y);
    line.push(edgeKey(v[p], v[q]));
    faces[i] = { v: v.slice(p, q + 1), color };
    faces.push({ v: [...v.slice(q), ...v.slice(0, p + 1)], color });
  }
  return { mesh: { verts, faces }, line, through: [...through.keys()] };
}

/** 자른 뒤, 켠 축마다 거울 건너편이 아직 안 잘렸으면 그쪽도 자른다 */
export function loopCutSym(m: Mesh, key: string, t: number, sym: Axes): { mesh: Mesh; line: string[] } | null {
  let done: { mesh: Mesh; line: string[] } | null = loopCut(m, key, t);
  if (!done) return null;
  const spots = [mix(...(edgeVerts(key).map((i) => m.verts[i]) as [V3, V3]), t)];
  for (const axis of sym) spots.push(...spots.map((p) => flip(p, axis)));
  for (const spot of spots.slice(1)) {
    const { mesh, line }: { mesh: Mesh; line: string[] } = done;
    const at = new Vector3(...spot);
    if (mesh.verts.some((v) => at.distanceToSquared(new Vector3(...v)) < 1e-8)) continue;
    for (const k of meshEdges(mesh)) {
      const seg = new Line3(...(edgeVerts(k).map((i) => new Vector3(...mesh.verts[i])) as [Vector3, Vector3]));
      if (seg.closestPointToPoint(at, true, new Vector3()).distanceToSquared(at) > 1e-8) continue;
      const next = loopCut(mesh, k, seg.closestPointToPointParameter(at, true));
      if (!next) continue;
      // 새 선이 앞의 선을 가로지르면 앞 선의 토막 이름이 바뀐다. 남아 있는 것만 보인다
      const edges = meshEdges(next.mesh);
      done = { mesh: next.mesh, line: [...line, ...next.line].filter((e) => edges.has(e)) };
      break;
    }
  }
  return done;
}

/** 선마다 한가운데에 점을 넣는다. made: 선 → 새 점 */
export function splitEdges(m: Mesh, edges: Elems): { mesh: Mesh; made: Map<string, number> } {
  const verts = [...m.verts];
  const made = new Map([...edges].map((k) => {
    const [a, b] = edgeVerts(k);
    return [k, verts.push(mix(m.verts[a], m.verts[b], 0.5)) - 1];
  }));
  return { mesh: { verts, faces: m.faces.map((f) => ({ ...f, v: insert(f, made) })) }, made };
}
