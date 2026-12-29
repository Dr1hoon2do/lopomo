import { SphereGeometry, Mesh as TMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { triCount, type Mesh } from '../src/core/mesh';
import { isSymmetric, symmetrize } from '../src/core/mirror';
import { loadSimplifier, simplify, simplifyNear } from '../src/core/simplify';
import { fromScene } from '../src/io/geometry';
import { isClosed, volume } from './helpers';

const ball = (color: (y: number, i: number) => number): Mesh => {
  const { mesh } = fromScene(new TMesh(new SphereGeometry(1, 80, 60)), 1, 'a')[0];
  return { ...mesh, faces: mesh.faces.map((f, i) => ({ ...f, color: color(Math.min(...f.v.map((v) => mesh.verts[v][1])), i) })) };
};

describe('면 줄이기', () => {
  it('막힌 모양을 지키며 원하는 만큼 줄이고 원본은 그대로 둔다', async () => {
    const m = ball(() => 0xffffff);
    const before = triCount(m);
    const small = await simplify(m, 300);
    expect(triCount(small)).toBeLessThanOrEqual(300);
    expect(triCount(small)).toBeGreaterThan(250);
    expect(isClosed(small)).toBe(true);
    expect(volume(small) / volume(m)).toBeCloseTo(1, 1);
    expect(triCount(m)).toBe(before);
    expect(await simplify(m, before)).toBe(m);
  });
  it('색의 경계가 흐트러지지 않는다', async () => {
    const small = await simplify(ball((y) => (y >= -0.001 ? 0xff0000 : 0x0000ff)), 300);
    expect(new Set(small.faces.map((f) => f.color))).toEqual(new Set([0xff0000, 0x0000ff]));
    for (const f of small.faces) for (const v of f.v) expect(f.color === 0xff0000 ? small.verts[v][1] >= -0.03 : small.verts[v][1] <= 0.03).toBe(true);
  });
  it('면마다 색이 달라도 줄어든다', async () => {
    const small = await simplify(ball((_, i) => 0x400000 + i), 300);
    expect(triCount(small)).toBeLessThanOrEqual(360);
    for (const f of small.faces) expect(f.color >> 16).toBe(0x40);
  });
});

describe('줄이기 브러시', () => {
  const within = (m: Mesh, c: number[], r: number): Set<number> => new Set(m.verts.flatMap((p, i) => (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < r ? [i] : [])));

  it('문지른 곳만 절반쯤 줄고 나머지와 틈이 없다', async () => {
    const tool = await loadSimplifier();
    const m = ball(() => 0xffffff);
    const near = within(m, [0, 0, 1], 0.5);
    const out = simplifyNear(tool, m, near, 0.5, [], [...near][0]);
    expect(isClosed(out)).toBe(true);
    const touched = m.faces.filter((f) => f.v.some((i) => near.has(i))).length;
    expect(m.faces.length - out.faces.length).toBeGreaterThan(touched * 0.35);
    const old = new Set(m.verts.map(String));
    expect(out.verts.every((p) => old.has(String(p)))).toBe(true);
    const far = (x: Mesh): number => x.verts.filter((p) => p[2] < 0.7).length;
    expect(far(out)).toBe(far(m));
  });
  it.each([[[0] as const, [0.6, 0.3, 0.7]], [[0, 1] as const, [0.1, 0.1, 1]]])('대칭 %j 이면 건너편도 똑같이 줄어든다', async (sym, at) => {
    const tool = await loadSimplifier();
    const m = sym.reduce<Mesh>((x, axis) => symmetrize(x, axis), ball(() => 0xffffff));
    const near = within(m, at, 0.4);
    const out = simplifyNear(tool, m, near, 0.5, [...sym], [...near][0]);
    expect(out.faces.length).toBeLessThan(m.faces.length - 100);
    expect(isClosed(out)).toBe(true);
    for (const axis of sym) expect(isSymmetric(out, axis)).toBe(true);
  });
  it('아무 데나 여러 번 문질러도 틈이나 겹친 면이 생기지 않는다', async () => {
    const tool = await loadSimplifier();
    for (const sym of [[], [0]] as const) {
      let m = await simplify(ball(() => 0xffffff), 600);
      if (sym.length) m = symmetrize(m, 0);
      let stuck = 0;
      for (let k = 0; k < 25; k++) {
        const c = (k * 37) % m.verts.length;
        const next = simplifyNear(tool, m, within(m, m.verts[c], 0.2 + (k % 5) * 0.1), 0.5, [...sym], c);
        if (next === m) stuck++;
        m = next;
        expect(isClosed(m)).toBe(true);
      }
      expect(triCount(m)).toBeLessThan(300);
      expect(volume(m)).toBeGreaterThan(3);
      expect(stuck).toBeLessThan(6);
      if (sym.length) expect(isSymmetric(m, 0)).toBe(true);
    }
  });
});
