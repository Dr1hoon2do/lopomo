import { describe, expect, it } from 'vitest';
import { bevel } from '../src/core/bevel';
import { subdivideFaces } from '../src/core/cut';
import { allElems, meshEdges, triangulate, type Mesh } from '../src/core/mesh';
import { mergeVerts } from '../src/core/merge';
import { isSymmetric, twins } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const split = (m: Mesh): Mesh => subdivideFaces(m, allElems(m, 'face')).mesh;
const tris = (m: Mesh): Mesh => ({ verts: m.verts, faces: m.faces.flatMap((f) => triangulate(m, f).map((v) => ({ v, color: f.color }))) });
const shapes = (): [string, Mesh][] => ['cube', 'cylinder', 'cone', 'sphere'].flatMap((p) => [PRIMITIVES[p].make(6, 0), tris(PRIMITIVES[p].make(5, 0)), split(PRIMITIVES[p].make(5, 0))].map((m, i): [string, Mesh] => [`${p}${i}`, m]));

describe('베벨', () => {
  it('정육면체 모서리 하나', () => {
    const b = bevel(cube(), 'edge', new Set(['6_7']))!;
    expect(b.max).toBeCloseTo(0.98);
    const { mesh, made } = b.at(0.2);
    expect([mesh.verts.length, mesh.faces.length, made.size]).toEqual([10, 7, 1]);
    expect(isClosed(mesh)).toBe(true);
    expect(volume(mesh)).toBeCloseTo(1 - 0.02);
  });
  it('모든 모서리를 깎으면 면 6 + 모서리 12 + 꼭짓점 8', () => {
    for (const [mode, m] of [['edge', cube()], ['face', cube()]] as const) {
      const b = bevel(m, mode, allElems(m, mode))!;
      expect(b.max).toBeCloseTo(0.49);
      const { mesh } = b.at(0.1);
      expect([mesh.verts.length, mesh.faces.length]).toEqual([24, 26]);
      expect(isClosed(mesh)).toBe(true);
      expect(volume(mesh)).toBeLessThan(1);
      expect(volume(b.at(9).mesh)).toBeGreaterThan(0); // 끝까지 넓혀도 뒤집히지 않는다
    }
  });
  it('꼭짓점 하나를 깎는다', () => {
    const { mesh } = bevel(cube(), 'vert', new Set(['7']))!.at(0.5);
    expect([mesh.verts.length, mesh.faces.length]).toEqual([10, 7]);
    expect(volume(mesh)).toBeCloseTo(1 - 0.125 / 6);
    expect(isClosed(mesh)).toBe(true);
  });
  it('면을 고르면 평평한 선은 건드리지 않는다', () => {
    const m = split(cube());
    const { mesh } = bevel(m, 'face', allElems(m, 'face'))!.at(0.1);
    expect(isClosed(mesh)).toBe(true);
    expect(mesh.faces).toHaveLength(24 + 24 + 8);
    expect(bevel(PRIMITIVES.plane.make(0, 0), 'face', new Set(['0']))).toBeNull();
  });
  it('어떤 선, 점, 면을 깎아도 틈이 없다', () => {
    for (const [name, m] of shapes()) {
      const all = [...meshEdges(m)];
      const picks = [...all.map((k) => ['edge', [k]] as const), ...all.map((k, i) => ['edge', [k, all[(i * 7 + 3) % all.length], all[(i * 5 + 1) % all.length]]] as const), ...m.verts.map((_, i) => ['vert', [String(i), String((i * 3 + 1) % m.verts.length)]] as const), ['edge', all] as const, ['vert', [...allElems(m, 'vert')]] as const, ['face', ['0', '1']] as const];
      for (const [mode, sel] of picks) {
        const b = bevel(m, mode, new Set(sel));
        if (!b) continue;
        const { mesh } = b.at(b.max * 0.5);
        expect(isClosed(mesh), `${name} ${mode} ${sel}`).toBe(true);
        expect(mesh.verts.flat().every(Number.isFinite) && b.max > 0).toBe(true);
      }
    }
  });
  it('양쪽을 함께 깎으면 대칭이 지켜진다', () => {
    const m = split(PRIMITIVES.sphere.make(8, 0));
    for (const k of [...meshEdges(m)].slice(0, 40)) {
      const b = bevel(m, 'edge', new Set([k, ...twins(m, 'edge', new Set([k]), 0)]))!;
      expect(isSymmetric(b.at(b.max / 2).mesh, 0)).toBe(true);
    }
  });
});

describe('병합', () => {
  it('정육면체 윗면을 모으면 피라미드가 된다', () => {
    const { mesh, at } = mergeVerts(cube(), new Set([2, 3, 6, 7]), null);
    expect([mesh.verts.length, mesh.faces.length]).toEqual([5, 5]);
    expect(mesh.verts[at]).toEqual([0, 0.5, 0]);
    expect(isClosed(mesh)).toBe(true);
    expect(volume(mesh)).toBeCloseTo(1 / 3);
  });
  it('대칭이면 건너편은 건너편끼리 모인다', () => {
    const { mesh } = mergeVerts(cube(), new Set([3, 7]), 0);
    expect(mesh.verts).toHaveLength(6);
    expect(isClosed(mesh) && isSymmetric(mesh, 0)).toBe(true);
    expect(mergeVerts(cube(), new Set([2, 3, 7]), 0).mesh.verts).toHaveLength(5);
  });
  it('어떤 두 점을 모아도 틈이 없고, 다 모으면 남는 면이 없다', () => {
    for (const [name, m] of shapes())
      for (const k of meshEdges(m)) {
        const { mesh } = mergeVerts(m, new Set(k.split('_').map(Number)), null);
        expect(isClosed(mesh), `${name} ${k}`).toBe(true);
      }
    expect(mergeVerts(cube(), new Set(cube().verts.keys()), null).mesh.faces).toEqual([]);
    expect(isClosed(mergeVerts(cube(), new Set([0, 3]), null).mesh)).toBe(true); // 마주 보는 두 점
  });
});
