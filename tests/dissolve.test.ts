import { describe, expect, it } from 'vitest';
import { loopCut, subdivideFaces } from '../src/core/cut';
import { dissolveEdges, dissolveVerts } from '../src/core/dissolve';
import { allElems, meshEdges, triangulate, type Mesh } from '../src/core/mesh';
import { PRIMITIVES } from '../src/core/primitives';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const split = (m: Mesh): Mesh => subdivideFaces(m, allElems(m, 'face')).mesh;
const at = (m: Mesh, ...p: number[]): string => String(m.verts.findIndex((v) => v.every((n, i) => Math.abs(n - p[i]) < 1e-9)));
const tris = (m: Mesh): Mesh => ({ verts: m.verts, faces: m.faces.flatMap((f) => triangulate(m, f).map((v) => ({ v, color: f.color }))) });

describe('지우고 메우기', () => {
  it('평평한 곳의 점은 둘레 면이 하나로 합쳐진다', () => {
    const m = split(cube());
    const out = dissolveVerts(m, new Set([at(m, 0, 0.5, 0)]));
    expect(out.faces).toHaveLength(21);
    expect(isClosed(out)).toBe(true);
    expect(volume(out)).toBeCloseTo(1);
  });
  it('꺾인 모서리 가운데의 점은 양쪽 평면이 그대로 남는다', () => {
    const m = split(cube());
    const out = dissolveVerts(m, new Set([at(m, 0, 0.5, 0.5)]));
    expect(out.faces).toHaveLength(22);
    expect(isClosed(out)).toBe(true);
    expect(volume(out)).toBeCloseTo(1);
  });
  it('정육면체 꼭짓점은 비스듬한 면으로 잘린다', () => {
    const out = dissolveVerts(cube(), new Set(['7']));
    expect([out.verts.length, out.faces.length]).toEqual([7, 7]);
    expect(isClosed(out)).toBe(true);
    expect(volume(out)).toBeCloseTo(5 / 6);
    const wedge = dissolveVerts(cube(), new Set(['6', '7']));
    expect(isClosed(wedge)).toBe(true);
    expect(volume(wedge)).toBeCloseTo(0.5);
  });
  it('원뿔 꼭대기를 지우면 바닥만 남고, 다 지우면 비워진다', () => {
    expect(dissolveVerts(PRIMITIVES.cone.make(6, 0), new Set(['6'])).faces).toHaveLength(1);
    expect(dissolveVerts(cube(), allElems(cube(), 'vert')).faces).toEqual([]);
    expect(dissolveEdges(cube(), allElems(cube(), 'edge')).faces).toEqual([]);
  });
  it('평면의 가장자리와 모퉁이 점', () => {
    const m = split(PRIMITIVES.plane.make(0, 0));
    expect(dissolveVerts(m, new Set([at(m, 0, 0, 0.5)])).faces).toHaveLength(3);
    const corner = dissolveVerts(m, new Set([at(m, 0.5, 0, 0.5)]));
    expect(corner.faces.map((f) => f.v.length).sort()).toEqual([3, 4, 4, 4]);
  });
  it('어떤 점이나 선을 지워도 구멍이 나지 않는다', () => {
    for (const p of ['cube', 'cylinder', 'cone', 'sphere'])
      for (const m of [PRIMITIVES[p].make(6, 0), tris(PRIMITIVES[p].make(5, 0)), split(PRIMITIVES[p].make(5, 0))]) {
        m.verts.forEach((_, i) => {
          const out = dissolveVerts(m, new Set([String(i)]));
          if (out.faces.length > 1) expect(isClosed(out), `${p} 점 ${i}`).toBe(true);
          expect(out.verts).toHaveLength(m.verts.length - 1);
        });
        for (const k of meshEdges(m)) expect(isClosed(dissolveEdges(m, new Set([k]))), `${p} 선 ${k}`).toBe(true);
      }
  });
  it('넣은 선을 지우면 원래 모양으로 돌아온다', () => {
    const cut = loopCut(cube(), '0_2', 0.3)!;
    const out = dissolveEdges(cut.mesh, new Set(cut.line));
    expect([out.verts.length, out.faces.length]).toEqual([8, 6]);
    expect(isClosed(out)).toBe(true);
  });
  it('가장자리 선은 그 면을 지운다', () => {
    const m = split(PRIMITIVES.plane.make(0, 0));
    const [a, b] = [at(m, 0.5, 0, 0.5), at(m, 0, 0, 0.5)].map(Number).sort((x, y) => x - y);
    expect(dissolveEdges(m, new Set([`${a}_${b}`])).faces).toHaveLength(3);
  });
});
