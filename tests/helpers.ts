import { Vector3 } from 'three';
import { edgeKey, triangulate, type Mesh } from '../src/core/mesh';

/** 부호 있는 부피. 면이 모두 바깥을 향한 닫힌 모양이면 양수다 */
export const volume = (m: Mesh): number =>
  m.faces.flatMap((f) => triangulate(m, f)).reduce((s, t) => {
    const [a, b, c] = t.map((i) => new Vector3(...m.verts[i]));
    return s + a.dot(b.cross(c)) / 6;
  }, 0);

/** 모든 변이 서로 반대 방향인 면 두 개에 닿는가 */
export function isClosed(m: Mesh): boolean {
  const count = new Map<string, number[]>();
  for (const f of m.faces)
    f.v.forEach((a, i) => {
      const b = f.v[(i + 1) % f.v.length];
      count.set(edgeKey(a, b), [...(count.get(edgeKey(a, b)) ?? []), Math.sign(b - a)]);
    });
  return [...count.values()].every((d) => d.length === 2 && d[0] + d[1] === 0);
}

// Node 에 없고 GLTFExporter 가 쓰는 브라우저 기능
(globalThis as { FileReader?: unknown }).FileReader ??= class {
  result: ArrayBuffer | null = null;
  onloadend?: () => void;
  readAsArrayBuffer(b: Blob): void {
    void b.arrayBuffer().then((r) => {
      this.result = r;
      this.onloadend?.();
    });
  }
};
