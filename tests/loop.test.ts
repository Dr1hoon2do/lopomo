import { Euler, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { loopCut, subdivideFaces } from '../src/core/cut';
import { selectLoops } from '../src/core/loop';
import { allElems, edgeKey, edgeVerts, meshEdges, triangulate, type Mesh, type V3 } from '../src/core/mesh';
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

describe('반듯하지 않은 둘레', () => {
  /** 층마다 점이 n 개인 다리. 무릎(1층)은 지그재그이고, merge 면 위에서 내려온 선 둘이 무릎의 한 점에서 만난다 */
  const leg = (n: number, zig: number, merge: boolean, turn: V3 = [0, 0, 0]): { m: Mesh; ring: Set<string> } => {
    const verts: V3[] = [];
    const rows = [2.2, 1, 0, -0.4].map((y, r) => Array.from({ length: n + (merge && r === 0 ? 1 : 0) }, (_, i) => {
      const w = ((merge && r === 0 ? Math.max(0, i - 0.5) : i) / n) * Math.PI * 2;
      const up = r === 1 || r === 2 ? zig * (i % 3 === 0 ? 1 : i % 3 === 1 ? -0.4 : 0.3) : 0;
      return verts.push(new Vector3(Math.sin(w) * 0.4, y + up, Math.cos(w) * 0.4).applyEuler(new Euler(...turn)).toArray()) - 1;
    }));
    const faces: Mesh['faces'] = [];
    rows.slice(1).forEach((low, r) => {
      const high = rows[r];
      const off = high.length - n;
      if (off) faces.push({ v: [low[0], high[1], high[0]], color: 0 });
      for (let i = 0; i < n; i++) faces.push({ v: [low[i], low[(i + 1) % n], high[(i + 1 + off) % high.length], high[i + off]], color: 0 });
    });
    faces.push({ v: [...rows[3]].reverse(), color: 0 });
    return { m: { verts, faces }, ring: new Set(rows[1].map((v, i) => edgeKey(v, rows[1][(i + 1) % n]))) };
  };
  for (const [name, turn] of [['선 다리', [0, 0, 0]], ['벌린 팔', [0, 0, Math.PI / 2]], ['비스듬한 팔', [0.4, 0.3, 0.9]]] as [string, V3][])
    it(`${name}: 지그재그이고 삼각형이 끼어도 어느 선에서든 그 둘레만 고른다`, () => {
      for (const n of [6, 8, 11])
        for (const zig of [0, 0.05, 0.1])
          for (const merge of [false, true]) {
            const { m, ring } = leg(n, zig, merge, turn);
            for (const k of ring) expect(selectLoops(m, 'edge', new Set([k])), `${n} ${zig} ${merge} ${k}`).toEqual(ring);
          }
    });
  it('삼각형으로 쪼개진 모델과 점 하나를 골랐을 때도 된다', () => {
    const { m, ring } = leg(8, 0.06, true);
    for (const k of ring) expect(selectLoops(tris(m), 'edge', new Set([k]))).toEqual(ring);
    expect(selectLoops(m, 'vert', new Set([edgeVerts([...ring][3])[0]].map(String))).size).toBe(8);
  });
  it('둘레가 없는 평평한 판에서는 고리를 지어내지 않는다', () => {
    const m = split(split(split(PRIMITIVES.plane.make(0, 0))));
    const bent = tris({ ...m, verts: m.verts.map(([x, , z], i) => [x, ((i * 7) % 5) * 0.01, z]) });
    const rim = (k: string): boolean => bent.faces.filter((f) => edgeVerts(k).every((v) => f.v.includes(v))).length === 1;
    for (const k of [...meshEdges(bent)].filter((k) => !rim(k))) {
      const ends = [...selectLoops(bent, 'edge', new Set([k]))].flatMap(edgeVerts);
      expect(ends.every((v) => ends.filter((w) => w === v).length === 2), k).toBe(false);
    }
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
