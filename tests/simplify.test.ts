import { SphereGeometry, Mesh as TMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { triCount, type Mesh } from '../src/core/mesh';
import { simplify } from '../src/core/simplify';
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
