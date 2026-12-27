import { describe, expect, it } from 'vitest';
import { splitEdges } from '../src/core/cut';
import { dissolveVerts } from '../src/core/dissolve';
import { meshEdges } from '../src/core/mesh';
import { isSymmetric } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import { isClosed, volume } from './helpers';

describe('선에 점 넣기', () => {
  for (const id of ['cube', 'cylinder', 'cone', 'sphere'])
    it(`${id}: 모양은 그대로이고 틈이 없으며, 넣은 점을 지우면 돌아온다`, () => {
      const m = PRIMITIVES[id].make(8, 0);
      for (const edges of [...[...meshEdges(m)].map((k) => new Set([k])), meshEdges(m)]) {
        const { mesh, made } = splitEdges(m, edges);
        expect(mesh.verts.length).toBe(m.verts.length + edges.size);
        expect(isClosed(mesh)).toBe(true);
        expect(volume(mesh)).toBeCloseTo(volume(m));
        // 전체에 넣어도, 다시 넣어도 된다
        expect(isClosed(splitEdges(mesh, meshEdges(mesh)).mesh)).toBe(true);
        if (edges.size === 1) expect(dissolveVerts(mesh, new Set([...made.values()].map(String))).faces.map((f) => f.v.length).sort()).toEqual(m.faces.map((f) => f.v.length).sort());
      }
      expect(isSymmetric(splitEdges(m, meshEdges(m)).mesh, 0)).toBe(isSymmetric(m, 0));
    });
});
