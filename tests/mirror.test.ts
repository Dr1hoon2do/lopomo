import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { loopCutSym, subdivideFaces } from '../src/core/cut';
import { mergeVerts } from '../src/core/merge';
import { allElems, edgeVerts, extrudeFaces, faceNormal, meshEdges, type Mesh, type V3 } from '../src/core/mesh';
import { isSymmetric, mirrorObj, pairExtruded, pairsOf, symmetrize, twins, type Axes, type Axis } from '../src/core/mirror';
import { PRIMITIVES } from '../src/core/primitives';
import type { Obj, State } from '../src/core/store';
import { applyDelta, pivotOf, spin } from '../src/core/transform';
import { objMatrix } from '../src/core/tree';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0);
const side = (m: Mesh, x: number): string => String(m.faces.findIndex((f) => faceNormal(m, f).x * x > 0.9));
const state = (mesh: Mesh, elems: string[], mode: State['mode'] = 'face', patch: Partial<Obj> = {}): State => ({
  objects: [{ id: 1, name: 'a', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh, ...patch }], sel: new Set([1]), edit: 1, mode, elems: new Set(elems),
});
const run = (s: State, move: V3, scale = 1, sym: Axes = [0]): Mesh => {
  const at = pivotOf(s)!;
  return applyDelta(s, at, { move: new Vector3(...move), turn: new Quaternion(), scale: new Vector3().setScalar(scale) }, sym).objects[0].mesh;
};
const xs = (m: Mesh): number[] => m.verts.map((v) => v[0]).sort((a, b) => a - b);

describe('대칭', () => {
  it('도형마다 짝을 찾는다', () => {
    for (const p of Object.values(PRIMITIVES)) for (const n of [3, 8, 13]) expect(isSymmetric(p.make(n, 0), 0)).toBe(true);
    expect(twins(cube(), 'face', new Set([side(cube(), 1)]), [0])).toEqual(new Set([side(cube(), 1), side(cube(), -1)]));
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
    pairExtruded(before, mesh, [0], new Map([r, l].flatMap((i) => before.faces[+i].v.map((v, k) => [v, mesh.faces[+i].v[k]] as const))));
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

  it('두 축을 켜면 대각선 건너편까지 네 곳이 함께 바뀐다', () => {
    const at = (m: Mesh, p: V3): number => m.verts.findIndex((v) => v.every((n, i) => Math.abs(n - p[i]) < 1e-9));
    const v = String(at(cube(), [0.5, 0.5, 0.5]));
    expect(twins(cube(), 'vert', new Set([v]), [0, 1]).size).toBe(4);
    expect(twins(cube(), 'vert', new Set([v]), [0, 1, 2]).size).toBe(8);
    const one = run(state(cube(), [v], 'vert'), [0.2, 0.3, 0.1], 1, [0, 1]);
    for (const x of [-0.7, 0.7]) for (const y of [-0.8, 0.8]) expect(at(one, [x, y, 0.6])).toBeGreaterThanOrEqual(0);
    // 대각선으로 마주 보는 둘이나 넷을 다 골라도 + 쪽이 이끈다
    const far = String(at(cube(), [-0.5, -0.5, 0.5]));
    expect(run(state(cube(), [far, v], 'vert'), [0.2, 0.3, 0.1], 1, [0, 1]).verts).toEqual(one.verts);
    const all = run(state(cube(), cube().verts.map((_, i) => String(i)), 'vert'), [0.5, 0.5, 0.5], 1, [0, 1, 2]);
    expect(volume(all)).toBeCloseTo(8);
  });

  it('두 축을 켜고 돌출, 선 넣기, 병합, 맞추기를 해도 두 축 모두 대칭이다', () => {
    const both = (m: Mesh): void => {
      expect(isClosed(m)).toBe(true);
      const fresh = { ...m }; // 물려받은 짝이 아니라 자리로 다시 확인한다
      for (const axis of [0, 1] as Axis[]) expect(isSymmetric(fresh, axis)).toBe(true);
    };
    const before = PRIMITIVES.sphere.make(8, 0);
    const picked = twins(before, 'face', new Set([String(before.faces.findIndex((f) => faceNormal(before, f).x > 0.3 && faceNormal(before, f).y > 0.3))]), [0, 1]);
    expect(picked.size).toBe(4);
    const mesh = extrudeFaces(before, picked);
    pairExtruded(before, mesh, [0, 1], new Map([...picked].flatMap((i) => before.faces[+i].v.map((v, k) => [v, mesh.faces[+i].v[k]] as const))));
    const out = run(state(mesh, [[...picked][0]]), [0.3, 0.3, 0], 1, [0, 1]);
    expect(volume(out)).toBeGreaterThan(volume(before) + 0.1);
    both(out);

    const c = cube();
    const along = [...meshEdges(c)].find((k) => { const [a, b] = edgeVerts(k).map((i) => c.verts[i]); return a[0] !== b[0]; })!;
    const cut = loopCutSym(c, along, 0.2, [0, 1])!.mesh;
    expect(cut.verts).toHaveLength(16);
    both(cut);

    const fine = subdivideFaces(c, allElems(c, 'face')).mesh;
    const near = (p: V3): number => fine.verts.findIndex((v) => v.every((n, i) => Math.abs(n - p[i]) < 1e-9));
    const merged = mergeVerts(fine, new Set([near([0.5, 0.5, 0.5]), near([0.5, 0.5, 0])]), [0, 1]).mesh;
    expect(merged.verts).toHaveLength(fine.verts.length - 4);
    both(merged);

    const off = cube();
    off.verts.forEach((v) => { v[0] += 0.2; v[1] += 0.1; });
    both(([0, 1] as Axis[]).reduce(symmetrize, off));
  });

  it('모양만 돌리면 회전값은 그대로이고 월드에서 정확히 돈다', () => {
    const o = state(PRIMITIVES.cone.make(5, 0), [], 'face', { pos: [2, 1, -1], rot: [0.5, -1.2, 0.3], scale: [1, 2, 0.5] }).objects[0];
    for (const axis of [0, 1, 2] as Axis[]) {
      const r = spin(o, axis, 30);
      expect([r.pos, r.rot, r.scale]).toEqual([o.pos, o.rot, o.scale]);
      const at = new Vector3(...o.pos);
      o.mesh.verts.forEach((v, i) => {
        const want = new Vector3(...v).applyMatrix4(objMatrix(o)).sub(at).applyAxisAngle(new Vector3().setComponent(axis, 1), Math.PI / 6).add(at);
        expect(new Vector3(...r.mesh.verts[i]).applyMatrix4(objMatrix(r)).distanceTo(want)).toBeLessThan(1e-6);
      });
    }
    const plain = state(cube(), []).objects[0];
    expect([1, 2, 3, 4].reduce((x) => spin(x, 1, 90), plain).mesh.verts).toEqual(plain.mesh.verts);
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
