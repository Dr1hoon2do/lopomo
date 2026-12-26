import { describe, expect, it } from 'vitest';
import { loopCut, subdivideFaces } from '../src/core/cut';
import { selectLoops } from '../src/core/loop';
import { allElems, edgeVerts, meshEdges, triangulate, type Mesh } from '../src/core/mesh';
import { PRIMITIVES } from '../src/core/primitives';
import { Store } from '../src/core/store';
import { fromProject, toProject } from '../src/io/project';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const split = (m: Mesh): Mesh => subdivideFaces(m, allElems(m, 'face')).mesh;
const tris = (m: Mesh): Mesh => ({ verts: m.verts, faces: m.faces.flatMap((f) => triangulate(m, f).map((v) => ({ v, color: f.color }))) });
const ys = (m: Mesh, sel: Iterable<string>): Set<number> => new Set([...sel].flatMap(edgeVerts).map((i) => +m.verts[i][1].toFixed(6)));
const levelEdge = (m: Mesh, y: number): string => [...meshEdges(m)].find((k) => edgeVerts(k).every((i) => Math.abs(m.verts[i][1] - y) < 1e-6 && Math.hypot(m.verts[i][0], m.verts[i][2]) > 0.4))!;
const upright = (m: Mesh): string => [...meshEdges(m)].find((k) => { const [a, b] = edgeVerts(k).map((i) => m.verts[i]); return a[0] === b[0] && a[2] === b[2]; })!;

describe('한 바퀴 선택', () => {
  it('중간에 넣은 선 하나로 그 층을 모두 고른다', () => {
    const { mesh, line } = loopCut(cube(), upright(cube()), 0.3)!;
    expect(selectLoops(mesh, 'edge', new Set([line[0]]))).toEqual(new Set(line));
  });
  it('위아래 테두리도 꺾인 모퉁이를 따라 돈다', () => {
    for (const [m, n] of [[cube(), 4], [split(cube()), 8], [PRIMITIVES.cylinder.make(9, 0), 9], [PRIMITIVES.cone.make(3, 0), 3], [tris(PRIMITIVES.cylinder.make(8, 0)), 8]] as const) {
      const y = n === 3 ? -0.5 : 0.5;
      const sel = selectLoops(m, 'edge', new Set([levelEdge(m, y)]));
      expect(sel.size).toBe(n);
      expect(ys(m, sel)).toEqual(new Set([y]));
    }
  });
  it('구의 가로줄은 한 층, 세로줄은 극을 지나 한 바퀴', () => {
    const m = PRIMITIVES.sphere.make(8, 0);
    expect(selectLoops(m, 'edge', new Set(['0_1'])).size).toBe(8);
    expect(selectLoops(m, 'edge', new Set(['0_8'])).size).toBe(8);
  });
  it('이어질 곳이 뚜렷하지 않으면 그대로 둔다', () => {
    expect(selectLoops(cube(), 'edge', new Set([upright(cube())])).size).toBe(1);
  });
  it('점 하나로는 그 높이의 줄을, 면 하나로는 그 층의 면을 고른다', () => {
    const { mesh, line } = loopCut(cube(), upright(cube()), 0.5)!;
    const v = edgeVerts(line[0])[0];
    expect(selectLoops(mesh, 'vert', new Set([String(v)])).size).toBe(4);
    const m = PRIMITIVES.cylinder.make(7, 0);
    expect(selectLoops(m, 'face', new Set(['0'])).size).toBe(7);
    expect(selectLoops(m, 'face', new Set(['7'])).size).toBe(1);
  });
});

describe('숨기기', () => {
  it('숨기면 선택과 편집에서 빠지고, 저장본에 남고, 되돌릴 수 있다', () => {
    const s = new Store();
    const o = { name: 'a', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: cube() } as const;
    s.reset([1, 2].map((id) => ({ ...o, id, pos: [...o.pos], rot: [...o.rot], scale: [...o.scale] })));
    s.select({ edit: 2 });
    s.setHidden(2, true);
    expect([s.state.sel.size, s.state.edit]).toEqual([0, null]);
    const back = fromProject(toProject(s.state.objects));
    expect(back.map((x) => !!x.hidden)).toEqual([false, true]);
    s.reset(back);
    expect([...s.state.sel]).toEqual([1]);
    s.setHidden(1, true);
    s.step(-1);
    expect(s.state.objects[0].hidden).toBeUndefined();
    expect([...s.state.sel]).toEqual([1]);
  });
});
