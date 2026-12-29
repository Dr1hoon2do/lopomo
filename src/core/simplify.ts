/** 면 줄이기. 모양이 덜 상하는 변부터 합친다 (Three.js 에 든 meshoptimizer) */
import { compact, triangulate, type Face, type Mesh } from './mesh';
import { pairsOf, type Axes } from './mirror';

const MANY_COLORS = 64;

export async function loadSimplifier(): Promise<Simplifier> {
  // @ts-expect-error 타입 선언이 없다
  const { MeshoptSimplifier: tool }: { MeshoptSimplifier: Simplifier } = await import('three/examples/jsm/libs/meshopt_simplifier.module.js');
  await tool.ready;
  return tool;
}

/** 삼각형 약 target 개로 줄인다. 색의 경계는 지킨다. 더 줄일 수 없으면 target 보다 많이 남는다 */
export async function simplify(m: Mesh, target: number): Promise<Mesh> {
  const faces = collapse(await loadSimplifier(), m, () => target, 'Prune');
  return faces ? compact({ verts: m.verts, faces }) : m;
}

/**
 * near 의 점에 닿은 면만 keep 비율로 줄인다. 그 둘레의 점은 그대로 두어 나머지와 틈이 없다.
 * 대칭이면 center 가 있는 쪽을 줄여 건너편에 비춘다. 건너편의 면이 똑같이 나뉘지 않았으면 짝이 있는 점 둘레를 따로 줄인다
 */
export function simplifyNear(tool: Simplifier, m: Mesh, near: ReadonlySet<number>, keep: number, sym: Axes, center: number): Mesh {
  const around = (vs: ReadonlySet<number>): Set<Face> => new Set(m.faces.filter((f) => f.v.some((i) => vs.has(i))));
  let region = around(near);
  const copies: { of: (v: number) => number; flip: boolean }[] = [{ of: (v) => v, flip: false }];
  const mirrored = sym.length ? halfOf(m, region, sym, center) : null;
  if (mirrored) {
    region = mirrored;
    for (const axis of sym) {
      const pairs = pairsOf(m, axis);
      copies.push(...copies.map((c) => ({ of: (v: number) => pairs.get(c.of(v))!, flip: !c.flip })));
    }
  } else if (sym.length) {
    const both = new Set(near);
    for (const axis of sym) for (const i of [...both]) both.add(pairsOf(m, axis).get(i) ?? i);
    region = around(both);
  }
  const gone = new Set<string>();
  for (const c of copies) for (const f of region) gone.add(faceKey(f.v.map(c.of)));
  const rest = m.faces.filter((f) => !gone.has(faceKey(f.v)));
  const part = { verts: m.verts, faces: [...region] };
  const before = flaws(part.faces, m.faces.filter((f) => !region.has(f)));
  // 얇은 곳에서는 세게 줄이면 맞은편 면에 들러붙을 수 있어서, 그러면 덜 줄인다
  for (const k of [keep, (1 + keep) / 2, (3 + keep) / 4]) {
    const less = collapse(tool, part, (n) => n * k, 'LockBorder');
    if (!less) continue;
    const made = copies.flatMap((c) => less.map((f): Face => ({ ...f, v: c.flip ? f.v.map(c.of).reverse() : f.v.map(c.of) })));
    if (flaws(made, rest) <= before) return compact({ verts: m.verts, faces: [...rest, ...made] });
  }
  return m;
}

const faceKey = (v: number[]): string => [...v].sort((a, b) => a - b).join();

/** 문지른 면 가운데 center 쪽의 것. 건너편에 짝이 없는 면이 있으면 null */
function halfOf(m: Mesh, region: ReadonlySet<Face>, sym: Axes, center: number): Set<Face> | null {
  const side = sym.map((axis) => [axis, m.verts[center][axis] < 0 ? -1 : 1] as const);
  const half = new Set([...region].filter((f) => side.every(([axis, s]) => f.v.every((i) => m.verts[i][axis] * s > -1e-4) && f.v.some((i) => m.verts[i][axis] * s > 1e-4))));
  const all = new Set(m.faces.map((f) => faceKey(f.v)));
  for (const axis of sym) {
    const pairs = pairsOf(m, axis);
    for (const f of half) if (!f.v.every((i) => pairs.has(i)) || !all.has(faceKey(f.v.map((i) => pairs.get(i)!)))) return null;
  }
  return half.size ? half : null;
}

/** 같은 방향의 변을 두 면이 함께 쓰는 횟수. 면이 겹치거나 한 변에 셋 이상 붙으면 늘어난다 */
function flaws(part: Face[], rest: Face[]): number {
  const touched = new Set(part.flatMap((f) => f.v));
  const seen = new Set<string>();
  let n = 0;
  const count = (f: Face): void =>
    f.v.forEach((a, i) => {
      const k = `${a}>${f.v[(i + 1) % f.v.length]}`;
      if (seen.has(k)) n++;
      seen.add(k);
    });
  part.forEach(count);
  for (const f of rest) if (f.v.filter((i) => touched.has(i)).length > 1) count(f);
  return n;
}

/** 줄어든 면. 줄일 것이 없으면 null */
function collapse(tool: Simplifier, m: Mesh, target: (count: number) => number, mode: 'Prune' | 'LockBorder'): Face[] | null {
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
  const count = Math.max(mode === 'Prune' ? 4 : 1, Math.round(target(indices.length / 3))) * 3;
  if (count >= indices.length) return null;
  const run = (...flags: string[]): Uint32Array => tool.simplify(indices, positions, 3, count, 1, [mode, ...flags])[0];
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
  return faces.length && faces.length < indices.length / 3 ? faces : null;
}

export interface Simplifier {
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
