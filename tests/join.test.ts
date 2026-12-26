import { describe, expect, it } from 'vitest';
import { loopCut } from '../src/core/cut';
import { holes, join } from '../src/core/join';
import { selectLoops } from '../src/core/loop';
import { allElems, deleteFaces, edgeKey, edgeVerts, faceNormal, meshEdges, type Mesh, type V3 } from '../src/core/mesh';
import { isSymmetric } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const facing = (m: Mesh, axis: number, s = 1): string => String(m.faces.findIndex((f) => faceNormal(m, f).getComponent(axis) * s > 0.9));
const strs = (v: Iterable<number>): Set<string> => new Set([...v].map(String));
const edges = (v: number[]): string[] => v.map((a, i) => edgeKey(a, v[(i + 1) % v.length]));
/** 위아래로 세 토막 낸 뒤 가운데 옆면을 지운다 */
const gap = (m: Mesh): Mesh => {
  const up = [...meshEdges(m)].find((k) => { const [a, b] = edgeVerts(k).map((i) => m.verts[i]); return Math.abs(a[1] - b[1]) > 0.9; })!;
  const one = loopCut(m, up, 0.3)!.mesh;
  const rest = [...meshEdges(one)].find((k) => { const [a, b] = edgeVerts(k).map((i) => one.verts[i][1]); return Math.abs(a - b) > 0.6; })!;
  const two = loopCut(one, rest, 0.5)!.mesh;
  const ys = (i: number): number[] => two.faces[i].v.map((v) => two.verts[v][1]);
  const mid = [...two.faces.keys()].filter((i) => Math.max(...ys(i)) < 0.49 && Math.min(...ys(i)) > -0.49);
  return deleteFaces(two, strs(mid));
};

describe('잇기', () => {
  it('마주 보는 두 점을 이으면 면이 선으로 나뉜다', () => {
    const c = cube();
    const [a, , b] = c.faces[0].v;
    const m = join(c, 'vert', strs([a, b]), [])!;
    expect(m.faces).toHaveLength(7);
    expect(meshEdges(m).has(edgeKey(a, b))).toBe(true);
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeCloseTo(1);
    expect(join(c, 'vert', strs(c.faces[0].v.slice(0, 2)), [])).toBeNull();
    expect(join(c, 'vert', strs(c.faces[0].v), [])).toBeNull();
  });

  it('지운 면은 선 하나, 점 셋이나 전부로 되살아난다', () => {
    for (const p of ['cube', 'cylinder', 'sphere', 'cone'])
      for (const i of PRIMITIVES[p].make(6, 0).faces.keys()) {
        const full = PRIMITIVES[p].make(6, 0);
        const m = deleteFaces(full, new Set([String(i)]));
        const [hole, ...none] = holes(m);
        expect(none).toEqual([]);
        for (const [mode, sel] of [['edge', [edges(hole)[0]]], ['edge', edges(hole)], ['vert', hole.map(String)]] as const) {
          const back = join(m, mode, new Set(sel), [])!;
          expect(isClosed(back)).toBe(true);
          expect(volume(back)).toBeCloseTo(volume(full));
        }
      }
    const m = deleteFaces(cube(), new Set(['0']));
    const [h] = holes(m);
    const part = join(m, 'vert', strs(h.slice(0, 3)), [])!;
    expect(isClosed(join(part, 'vert', strs([h[0], h[2], h[3]]), [])!)).toBe(true);
    expect(isClosed(join(m, 'vert', strs([h[0], h[2]]), [])!)).toBe(true); // 구멍을 가로지르는 선
  });

  it('잘려 나간 중간을 두 둘레를 골라 되살린다', () => {
    for (const full of [cube(), PRIMITIVES.cylinder.make(7, 0), PRIMITIVES.cylinder.make(12, 0)]) {
      const m = gap(full);
      const [a, b] = holes(m);
      expect(isClosed(m)).toBe(false);
      // 둘레마다 선 하나씩 고르고 한 바퀴
      const sel = selectLoops(m, 'edge', new Set([edges(a)[0], edges(b)[1]]));
      expect(sel.size).toBe(a.length + b.length);
      const back = join(m, 'edge', sel, [])!;
      expect(isClosed(back)).toBe(true);
      expect(back.faces).toHaveLength(m.faces.length + a.length);
      expect(volume(back)).toBeCloseTo(volume(full));
      // 선 두 개만 고르면 그 사이에 면 하나
      const pair = [a, b].map((v) => edges(v).find((k) => edgeVerts(k).every((i) => Math.abs(m.verts[i][2] - Math.max(...v.map((j) => m.verts[j][2]))) < 0.2)));
      if (full.verts.length === 8) expect(join(m, 'edge', new Set(pair as string[]), [])!.faces).toHaveLength(m.faces.length + 1);
    }
  });

  it('점 개수가 다른 두 둘레도 틈 없이 잇는다', () => {
    const [a, b] = [PRIMITIVES.cylinder.make(5, 0), PRIMITIVES.cylinder.make(8, 0)];
    const lift = b.verts.map(([x, y, z]): V3 => [x, y + 3, z]);
    const both: Mesh = { verts: [...a.verts, ...lift], faces: [...a.faces.filter((f) => faceNormal(a, f).y < 0.9), ...b.faces.filter((f) => faceNormal(b, f).y > -0.9).map((f) => ({ ...f, v: f.v.map((i) => i + a.verts.length) }))] };
    const m = join(both, 'vert', strs(holes(both).flat()), [])!;
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(volume(a) + volume(b) + 1);
  });

  it('비스듬하게 뚫린 구멍도 한 바퀴 고를 수 있다', () => {
    const s = PRIMITIVES.sphere.make(8, 0);
    const m = deleteFaces(s, new Set(['9', '10', '17']));
    const [h] = holes(m);
    expect(selectLoops(m, 'edge', new Set([edges(h)[0]]))).toEqual(new Set(edges(h)));
  });

  it('대칭이면 건너편도 잇고, 할 수 없는 것은 거절한다', () => {
    const m = deleteFaces(cube(), new Set([facing(cube(), 0), facing(cube(), 0, -1)]));
    const [h] = holes(m);
    const back = join(m, 'edge', new Set([edges(h)[0]]), [0])!;
    expect(isClosed(back)).toBe(true);
    expect(isSymmetric(back, 0)).toBe(true);
    expect(isClosed(join(m, 'edge', new Set([edges(h)[0]]), [])!)).toBe(false);
    expect(join(cube(), 'edge', new Set([edges(cube().faces[0].v)[0]]), [])).toBeNull();
    expect(join(cube(), 'vert', new Set(['0']), [])).toBeNull();
    expect(join(cube(), 'face', allElems(cube(), 'face'), [])).toBeNull();
  });
});
