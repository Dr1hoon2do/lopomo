import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { extrudeFaces, faceNormal, type Mesh, type V3 } from '../src/core/mesh';
import { isSymmetric, mirrorObj, pairExtruded, pairsOf, symmetrize, twins, type Axis } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import type { Obj, State } from '../src/core/store';
import { applyDelta, objMatrix, pivotOf } from '../src/core/transform';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const side = (m: Mesh, x: number): string => String(m.faces.findIndex((f) => faceNormal(m, f).x * x > 0.9));
const state = (mesh: Mesh, elems: string[], mode: State['mode'] = 'face', patch: Partial<Obj> = {}): State => ({
  objects: [{ id: 1, name: 'a', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh, ...patch }], sel: new Set([1]), edit: 1, mode, elems: new Set(elems),
});
const run = (s: State, move: V3, scale = 1): Mesh => {
  const at = pivotOf(s)!;
  return applyDelta(s, at, { move: new Vector3(...move), turn: new Quaternion(), scale: new Vector3().setScalar(scale) }, 0).objects[0].mesh;
};
const xs = (m: Mesh): number[] => m.verts.map((v) => v[0]).sort((a, b) => a - b);

describe('대칭', () => {
  it('도형마다 짝을 찾는다', () => {
    for (const p of Object.values(PRIMITIVES)) for (const n of [3, 8, 13]) expect(isSymmetric(p.make(n, 0), 0)).toBe(true);
    expect(twins(cube(), 'face', new Set([side(cube(), 1)]), 0)).toEqual(new Set([side(cube(), -1)]));
  });

  it('한쪽 면을 옮기고 줄이면 반대쪽이 따라온다', () => {
    const m = run(state(cube(), [side(cube(), 1)]), [1, 0.5, 0], 0.5);
    expect(xs(m)).toEqual([-1.5, -1.5, -1.5, -1.5, 1.5, 1.5, 1.5, 1.5]);
    expect(isSymmetric(m, 0)).toBe(true);
    expect(volume(m)).toBeCloseTo(0.75);
  });

  it('돌고 늘어난 오브젝트에서도 대칭이 지켜진다', () => {
    const s = state(cube(), [side(cube(), 1)], 'face', { pos: [3, 1, 0], rot: [0.4, 1, 0], scale: [2, 1, 1] });
    const m = run(s, [0.3, 0.2, 0.1]);
    expect(m.verts.every((v, i) => Math.abs(v[0] + m.verts[pairsOf(cube(), 0).get(i)!][0]) < 1e-9)).toBe(true);
  });

  it('돌출 직후 점이 겹쳐 있어도 양쪽으로 뽑힌다', () => {
    const before = cube();
    const [r, l] = [side(before, 1), side(before, -1)];
    const mesh = extrudeFaces(before, new Set([r, l]));
    pairExtruded(before, mesh, 0, new Map([r, l].flatMap((i) => before.faces[+i].v.map((v, k) => [v, mesh.faces[+i].v[k]] as const))));
    let m = run(state(mesh, [r]), [1, 0, 0]);
    expect(volume(m)).toBeCloseTo(3);
    expect(isClosed(m)).toBe(true);
    m = run(state(m, [r]), [1, 0, 0]); // 이어서 또 옮겨도 된다
    expect(volume(m)).toBeCloseTo(5);
  });

  it('양쪽을 다 골라 옮기면 벌어지고, 가운데 점은 거울을 벗어나지 않는다', () => {
    const all = cube().verts.map((_, i) => String(i));
    expect(new Set(xs(run(state(cube(), all, 'vert'), [0.5, 0, 0])))).toEqual(new Set([-1, 1]));
    const cone = PRIMITIVES.cone.make(4, 0);
    const m = run(state(cone, ['4'], 'vert'), [1, 1, 0]);
    expect(m.verts[4]).toEqual([0, 1.5, 0]);
  });

  it('대칭이 아닌 모양을 + 쪽 기준으로 맞춘다', () => {
    for (const axis of [0, 1, 2] as Axis[])
      for (const p of ['cube', 'cylinder', 'sphere']) {
        const m = PRIMITIVES[p].make(7, 0);
        m.verts.forEach((v) => (v[axis] += 0.2));
        const s = symmetrize(m, axis);
        expect(isClosed(s)).toBe(true);
        expect(isSymmetric(s, axis)).toBe(true);
        expect(volume(s)).toBeGreaterThan(volume(m));
        if (p === 'cube') expect(volume(s)).toBeCloseTo(1.4);
      }
    const far = cube();
    far.verts.forEach((v) => (v[0] -= 5));
    expect(symmetrize(far, 0).faces).toEqual([]);
  });

  it('건너편에 뒤집어 놓은 오브젝트는 월드에서 정확히 거울상이다', () => {
    const o = state(PRIMITIVES.cone.make(5, 0), [], 'face', { pos: [2, 1, -1], rot: [0.5, -1.2, 0.3], scale: [1, 2, 0.5] }).objects[0];
    for (const axis of [0, 1, 2] as Axis[]) {
      const w = (x: Obj): V3[] => x.mesh.verts.map((v) => new Vector3(...v).applyMatrix4(objMatrix(x)).toArray());
      const c = mirrorObj(o, axis);
      const s: V3 = [1, 1, 1];
      s[axis] = -1;
      w(o).forEach((v, i) => new Vector3(...v).applyMatrix4(new Matrix4().makeScale(...s)).toArray().forEach((n, k) => expect(w(c)[i][k]).toBeCloseTo(n)));
      expect(volume(c.mesh)).toBeGreaterThan(0);
    }
  });
});
