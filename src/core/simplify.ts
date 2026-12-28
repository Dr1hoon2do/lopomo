/** 면 줄이기. 모양이 덜 상하는 변부터 합친다 (Three.js 에 든 meshoptimizer) */
import { compact, triangulate, type Face, type Mesh } from './mesh';

const MANY_COLORS = 64;

/** 삼각형 약 target 개로 줄인다. 색의 경계는 지킨다. 더 줄일 수 없으면 target 보다 많이 남는다 */
export async function simplify(m: Mesh, target: number): Promise<Mesh> {
  // @ts-expect-error 타입 선언이 없다
  const { MeshoptSimplifier: tool }: { MeshoptSimplifier: Simplifier } = await import('three/examples/jsm/libs/meshopt_simplifier.module.js');
  await tool.ready;
  // 색이 다른 면은 같은 자리에 다른 점을 쓰게 해서 경계를 알린다. 면마다 색이 다른 모델은 경계뿐이라 줄지 않으므로 점의 평균색을 쓴다
  const palette = new Map<number, number>();
  for (const f of m.faces) if (!palette.has(f.color)) palette.set(f.color, palette.size);
  const blend = palette.size > MANY_COLORS;
  const at = new Map<number, number>();
  const from: { v: number; color: number }[] = [];
  const index: number[] = [];
  for (const f of m.faces) {
    const layer = blend ? 0 : palette.get(f.color)!;
    for (const tri of triangulate(m, f))
      for (const v of tri) {
        const key = v * MANY_COLORS + layer;
        let i = at.get(key);
        if (i === undefined) at.set(key, (i = from.push({ v, color: f.color }) - 1));
        index.push(i);
      }
  }
  const indices = Uint32Array.from(index);
  const positions = new Float32Array(from.length * 3);
  from.forEach(({ v }, i) => positions.set(m.verts[v], i * 3));
  const count = Math.max(4, Math.round(target)) * 3;
  if (count >= indices.length) return m;
  const run = (...flags: string[]): Uint32Array => tool.simplify(indices, positions, 3, count, 1, ['Prune', ...flags])[0];
  let out = run();
  if (out.length > count * 1.2) {
    const looser = run('Permissive');
    if (looser.length < out.length) out = looser;
  }

  const colorOf = blend ? vertColors(m) : null;
  const faces: Face[] = [];
  for (let i = 0; i < out.length; i += 3) {
    const wedge = [out[i], out[i + 1], out[i + 2]].map((k) => from[k]);
    const v = wedge.map((w) => w.v);
    if (new Set(v).size === 3) faces.push({ v, color: colorOf ? mean(v.map((k) => colorOf[k])) : wedge[0].color });
  }
  return faces.length ? compact({ verts: m.verts, faces }) : m;
}

interface Simplifier {
  ready: Promise<void>;
  simplify(indices: Uint32Array, positions: Float32Array, stride: number, target: number, error: number, flags: string[]): [Uint32Array, number];
}

function mean(colors: number[]): number {
  const part = (shift: number): number => Math.round(colors.reduce((s, c) => s + ((c >> shift) & 255), 0) / colors.length) << shift;
  return part(16) | part(8) | part(0);
}

function vertColors(m: Mesh): number[] {
  const around: number[][] = m.verts.map(() => []);
  for (const f of m.faces) for (const v of f.v) around[v].push(f.color);
  return around.map((c) => (c.length ? mean(c) : 0));
}
