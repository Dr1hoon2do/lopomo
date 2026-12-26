import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { grab, neighbors, smooth, weightsAround } from '../src/core/brush';
import { loopCut, loopCutSym, subdivideFaces } from '../src/core/cut';
import { allElems, edgeVerts, meshEdges, triangulate, type Mesh } from '../src/core/mesh';
import { isSymmetric } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const split = (m: Mesh, times = 1): Mesh => (times ? split(subdivideFaces(m, allElems(m, 'face')).mesh, times - 1) : m);
const triangles = (m: Mesh): Mesh => ({ verts: m.verts, faces: m.faces.flatMap((f) => triangulate(m, f).map((v) => ({ v, color: f.color }))) });
/** 두 점이 이 축으로만 다른 변 */
const along = (m: Mesh, axis: number): string => [...meshEdges(m)].find((k) => { const [a, b] = edgeVerts(k).map((i) => m.verts[i]); return a.every((n, i) => (i === axis) !== (Math.abs(n - b[i]) < 1e-9)); })!;
const heights = (m: Mesh, y: number): number => m.verts.filter((v) => Math.abs(v[1] - y) < 1e-9).length;

describe('면 나누기', () => {
  it('전체를 나눠도 모양과 부피가 그대로다', () => {
    for (const p of ['cube', 'cylinder', 'cone', 'sphere']) {
      const m = PRIMITIVES[p].make(7, 0);
      const s = split(m, 2);
      expect(isClosed(s)).toBe(true);
      expect(volume(s)).toBeCloseTo(volume(m));
    }
    expect([split(cube()).faces.length, split(cube()).verts.length]).toEqual([24, 26]);
  });
  it('한 면만 나눠도 이웃과 틈이 없고, 조각의 출처를 안다', () => {
    const { mesh, from } = subdivideFaces(cube(), new Set(['2']));
    expect(isClosed(mesh)).toBe(true);
    expect(mesh.faces).toHaveLength(9);
    expect(from.filter((i) => i === 2)).toHaveLength(4);
  });
});

describe('한 바퀴 자르기', () => {
  it('정육면체를 원하는 높이에서 자른다', () => {
    const m = cube();
    const key = along(m, 1);
    const r = loopCut(m, key, 0.25)!;
    expect(isClosed(r.mesh)).toBe(true);
    expect([r.mesh.verts.length, r.mesh.faces.length, r.line.length]).toEqual([12, 10, 4]);
    expect(heights(r.mesh, -0.25)).toBe(4);
    expect(r.line.every((k) => meshEdges(r.mesh).has(k))).toBe(true);
  });
  it('원뿔과 삼각형으로 쪼개진 모델도 한 바퀴 돈다', () => {
    const cone = PRIMITIVES.cone.make(8, 0);
    const c = loopCut(cone, '0_8', 0.5)!;
    expect(isClosed(c.mesh)).toBe(true);
    expect(heights(c.mesh, 0)).toBe(8);
    const tri = triangles(cube());
    const t = loopCut(tri, along(tri, 1), 0.5)!;
    expect(isClosed(t.mesh)).toBe(true);
    expect(heights(t.mesh, 0)).toBe(8);
    expect(volume(t.mesh)).toBeCloseTo(1);
  });
  it('어떤 변을 잘라도 닫힌 모양이 깨지지 않는다', () => {
    for (const p of ['cube', 'cylinder', 'cone', 'sphere'])
      for (const m of [PRIMITIVES[p].make(6, 0), triangles(PRIMITIVES[p].make(5, 0)), subdivideFaces(PRIMITIVES[p].make(5, 0), new Set(['0'])).mesh])
        for (const k of meshEdges(m)) {
          const r = loopCut(m, k, 0.3);
          if (!r) continue;
          expect(isClosed(r.mesh)).toBe(true);
          expect(volume(r.mesh)).toBeCloseTo(volume(m));
        }
  });
  it('대칭이면 건너편도 자르고, 이미 대칭인 선은 한 번만 자른다', () => {
    const m = cube();
    const two = loopCutSym(m, along(m, 0), 0.2, [0])!;
    expect(two.mesh.verts).toHaveLength(16);
    expect(isClosed(two.mesh) && isSymmetric(two.mesh, 0)).toBe(true);
    expect(loopCutSym(m, along(m, 0), 0.5, [0])!.mesh.verts).toHaveLength(12);
    expect(loopCutSym(m, along(m, 1), 0.2, [0])!.mesh.verts).toHaveLength(12);
  });
});

describe('브러시', () => {
  const at = (m: Mesh, p: number[]): number => m.verts.findIndex((v) => v.every((n, i) => Math.abs(n - p[i]) < 1e-9));

  it('잡은 점은 그대로 따라오고 멀수록 덜 움직인다', () => {
    const m = split(PRIMITIVES.plane.make(0, 0), 3);
    const c = at(m, [0, 0, 0]);
    const out = grab(m, weightsAround(m, new Matrix4(), c, 0.3), c, new Vector3(0, 1, 0), []);
    const h = (x: number): number => out.verts[at(m, [x, 0, 0])][1];
    expect(h(0)).toBe(1);
    expect(h(0.125)).toBeGreaterThan(h(0.25));
    expect(h(0.25)).toBeGreaterThan(0);
    expect(h(0.375)).toBe(0);
  });
  it('점이 성겨도 잡은 점 하나는 움직이고, 거리는 오브젝트 크기를 반영한다', () => {
    expect(weightsAround(cube(), new Matrix4(), 3, 0.1)).toEqual(new Map([[3, 1]]));
    expect(weightsAround(cube(), new Matrix4().makeScale(0.05, 0.05, 0.05), 3, 0.1).size).toBe(8);
  });
  it('대칭이면 어느 쪽을 잡아도 반대쪽이 따라온다', () => {
    const m = split(cube(), 2);
    for (const x of [0.5, -0.5, 0]) {
      const c = at(m, [x, 0.5, 0]);
      const w = weightsAround(m, new Matrix4(), c, 0.8);
      const g = grab(m, w, c, new Vector3(0.2, 0.3, 0.1), [0]);
      expect(isSymmetric(g, 0)).toBe(true);
      expect(g.verts[c][1]).toBeCloseTo(0.8);
      expect(g.verts[c][0]).toBeCloseTo(x ? x + 0.2 : 0);
      expect(isSymmetric(smooth(g, w, c, neighbors(g), [0]), 0)).toBe(true);
    }
  });
  it('문지르면 튀어나온 점이 가라앉고, 평면의 테두리는 오그라들지 않는다', () => {
    const m = split(PRIMITIVES.plane.make(0, 0), 3);
    const c = at(m, [0, 0, 0]);
    m.verts[c] = [0, 1, 0];
    let s = m;
    for (let i = 0; i < 20; i++) s = smooth(s, weightsAround(s, new Matrix4(), c, 5), c, neighbors(m), []);
    expect(s.verts[c][1]).toBeLessThan(0.1);
    expect(Math.max(...s.verts.map((v) => v[0]))).toBeCloseTo(0.5);
    expect(s.verts[at(m, [0.5, 0, 0.5])]).toEqual([0.5, 0, 0.5]);
  });
});
