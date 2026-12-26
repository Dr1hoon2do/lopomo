/** 기본 도형. 지름·한 변이 1 이고 원점이 가운데다. n 은 둘레를 나누는 면 수 */
import type { Mesh, V3 } from './mesh';

const ring = (n: number, r: number, y: number): V3[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    return [Math.sin(a) * r, y, Math.cos(a) * r];
  });
const range = (n: number, from = 0): number[] => Array.from({ length: n }, (_, i) => from + i);
const mesh = (verts: V3[], faces: number[][], color: number): Mesh => ({ verts, faces: faces.map((v) => ({ v, color })) });

function cylinder(n: number, color: number): Mesh {
  const sides = range(n).map((i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i]);
  return mesh([...ring(n, 0.5, -0.5), ...ring(n, 0.5, 0.5)], [...sides, range(n).reverse(), range(n, n)], color);
}

function cone(n: number, color: number): Mesh {
  return mesh([...ring(n, 0.5, -0.5), [0, 0.5, 0]], [...range(n).map((i) => [i, (i + 1) % n, n]), range(n).reverse()], color);
}

function sphere(n: number, color: number): Mesh {
  const rows = Math.max(2, Math.round(n / 2)); // 위아래로 나누는 칸 수
  const verts = range(rows - 1, 1).flatMap((k) => ring(n, Math.sin((k / rows) * Math.PI) / 2, -Math.cos((k / rows) * Math.PI) / 2));
  const bottom = verts.push([0, -0.5, 0]) - 1;
  const top = verts.push([0, 0.5, 0]) - 1;
  const last = (rows - 2) * n;
  const faces = range(n).flatMap((i) => {
    const j = (i + 1) % n;
    return [[bottom, j, i], ...range(rows - 2).map((k) => [k * n + i, k * n + j, k * n + n + j, k * n + n + i]), [last + i, last + j, top]];
  });
  return mesh(verts, faces, color);
}

function cube(color: number): Mesh {
  const verts = range(8).map((i): V3 => [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5]);
  return mesh(verts, [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]], color);
}

const plane = (color: number): Mesh => mesh([[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5]], [[0, 1, 2, 3]], color);

export const PRIMITIVES: Record<string, { name: string; make: (n: number, color: number) => Mesh }> = {
  cube: { name: '정육면체', make: (_, c) => cube(c) },
  cylinder: { name: '원기둥', make: cylinder },
  cone: { name: '원뿔', make: cone },
  sphere: { name: '구', make: sphere },
  plane: { name: '평면', make: (_, c) => plane(c) },
};
