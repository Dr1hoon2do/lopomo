/** 메시 ↔ Three.js 모양 */
import * as THREE from 'three';
import { compact, faceNormal, hasUv, reversed, triangulate, type Face, type Mesh, type V3 } from '../core/mesh';
import { bake, painted, ready, SIZE } from '../core/paint';
import type { Obj } from '../core/store';

/** 면마다 각진 삼각형 모양. triFace[삼각형 번호] = 면 번호. order 는 면을 늘어놓는 순서 */
export function flatGeometry(m: Mesh, order = m.faces.map((_, i) => i)): { geo: THREE.BufferGeometry; triFace: number[] } {
  const size = order.reduce((n, i) => n + m.faces[i].v.length - 2, 0) * 9;
  const pos = new Float32Array(size);
  const normal = new Float32Array(size);
  const uv = m.faces.some(hasUv) ? new Float32Array((size / 3) * 2).fill(-1) : null; // -1 은 칠할 자리가 없는 면
  const triFace: number[] = [];
  let at = 0;
  for (const i of order) {
    const n = faceNormal(m, m.faces[i]).toArray();
    const f = m.faces[i];
    for (const tri of triangulate(m, f)) {
      triFace.push(i);
      for (const v of tri) {
        if (uv && hasUv(f)) uv.set(f.uv!.slice(f.v.indexOf(v) * 2, f.v.indexOf(v) * 2 + 2), (at / 3) * 2);
        pos.set(m.verts[v], at);
        normal.set(n, at);
        at += 3;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, at), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal.subarray(0, at), 3));
  if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv.subarray(0, (at / 3) * 2), 2));
  return { geo, triFace };
}

export const colorName = (c: number): string => `color_${c.toString(16).padStart(6, '0')}`;

/** 크기를 점에 굽는다. 부모·자식을 겹쳐 놓을 때 부모의 크기가 자식을 비틀지 않게 한다 */
const bakeScale = (o: Obj): Obj => ({
  ...o,
  scale: [1, 1, 1],
  mesh: { verts: o.mesh.verts.map((v) => v.map((n, i) => n * o.scale[i]) as V3), faces: o.scale[0] * o.scale[1] * o.scale[2] < 0 ? o.mesh.faces.map(reversed) : o.mesh.faces },
});

function picture(rgba: Uint8ClampedArray<ArrayBuffer>, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(rgba.buffer), SIZE, SIZE);
  Object.assign(t, { name, colorSpace: THREE.SRGBColorSpace, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true });
  return t;
}

/** 내보낼 장면. 부모·자식 관계를 지킨다. 색 하나가 재질 하나가 되고, 재질은 오브젝트끼리 나눠 쓴다 */
export function toScene(objects: Obj[]): THREE.Scene {
  const scene = new THREE.Scene();
  const mats = new Map<number, THREE.MeshStandardMaterial>();
  const material = (c: number): THREE.MeshStandardMaterial => {
    let m = mats.get(c);
    if (!m) mats.set(c, (m = new THREE.MeshStandardMaterial({ name: colorName(c), color: c, roughness: 1, metalness: 0 })));
    return m;
  };
  const nodes = new Map<number, THREE.Object3D>();
  for (const raw of objects) {
    const flat = painted(raw) ? { ...raw, ...ready(raw) } : raw;
    const o = raw.parent !== undefined || objects.some((x) => x.parent === raw.id) ? bakeScale(flat) : flat;
    const skin = painted(o) ? new THREE.MeshStandardMaterial({ name: `paint_${o.id}`, map: picture(bake(o.mesh, o.paint), `paint_${o.id}`), roughness: 1, metalness: 0 }) : null;
    const colors = [...new Set(o.mesh.faces.map((f) => f.color))];
    const order = colors.flatMap((c) => o.mesh.faces.flatMap((f, i) => (f.color === c ? [i] : [])));
    const { geo, triFace } = flatGeometry(o.mesh, order);
    if (!skin) geo.deleteAttribute('uv');
    let start = 0;
    if (!skin) colors.forEach((c, slot) => {
      const count = triFace.filter((f) => o.mesh.faces[f].color === c).length * 3;
      geo.addGroup(start, count, slot);
      start += count;
    });
    const mesh = new THREE.Mesh(geo, skin ?? (colors.length === 1 ? material(colors[0]) : colors.map(material)));
    mesh.name = o.name;
    mesh.position.set(...o.pos);
    mesh.rotation.set(...o.rot);
    mesh.scale.set(...o.scale);
    scene.add(mesh);
    nodes.set(o.id, mesh);
  }
  scene.updateMatrixWorld(true);
  for (const o of objects) if (o.parent !== undefined) nodes.get(o.parent)!.attach(nodes.get(o.id)!); // 자리를 지키며 옮겨 붙인다
  scene.updateMatrixWorld(true);
  return scene;
}

/** 자리(0.01 mm 눈금)로 점 번호를 찾는 해시 표. 글자를 열쇠로 쓰는 Map 은 점이 수십만 개면 몇 초씩 걸린다 */
class PointIndex {
  private slots = new Int32Array(1 << 12).fill(-1);
  private keys = new Float64Array(3 << 11);
  private size = 0;

  /** 없으면 새 번호(지금까지의 개수)를 준다 */
  find(p: V3): number {
    const [x, y, z] = p.map((n) => Math.round(n * 1e5) + 0); // -0 을 0 으로
    let s = this.slot(x, y, z);
    for (; this.slots[s] >= 0; s = (s + 1) & (this.slots.length - 1)) {
      const k = this.slots[s] * 3;
      if (this.keys[k] === x && this.keys[k + 1] === y && this.keys[k + 2] === z) return this.slots[s];
    }
    this.slots[s] = this.size;
    this.keys.set([x, y, z], this.size * 3);
    if (++this.size * 2 >= this.slots.length) this.grow();
    return this.size - 1;
  }

  private slot(x: number, y: number, z: number): number {
    const h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    return (h ^ (h >>> 15)) & (this.slots.length - 1);
  }

  private grow(): void {
    this.slots = new Int32Array(this.slots.length * 2).fill(-1);
    const { keys } = this;
    this.keys = new Float64Array(keys.length * 2);
    this.keys.set(keys);
    for (let i = 0; i < this.size; i++) {
      let s = this.slot(keys[i * 3], keys[i * 3 + 1], keys[i * 3 + 2]);
      while (this.slots[s] >= 0) s = (s + 1) & (this.slots.length - 1);
      this.slots[s] = i;
    }
  }
}

/** 같은 자리의 점을 하나로 합치며 면을 모은다 */
class Welder {
  private readonly at = new PointIndex();
  readonly mesh: Mesh = { verts: [], faces: [] };

  add(points: V3[], color: number): void {
    const v = points.map((p) => {
      const i = this.at.find(p);
      if (i === this.mesh.verts.length) this.mesh.verts.push(p);
      return i;
    });
    const face: Face = { v: v.filter((i, k) => i !== v[(k + 1) % v.length]), color };
    const { length } = face.v;
    if (length < 3) return;
    if (new Set(face.v).size === length) this.mesh.faces.push(face);
    // 한 점을 두 번 지나는 면(구멍 뚫린 면)은 다룰 수 없어서 이것만 쪼갠다
    else for (const tri of triangulate(this.mesh, face)) if (new Set(tri).size === 3) this.mesh.faces.push({ v: tri, color });
  }
}

/**
 * read 가 다각형을 삼각형으로 쪼개는 대신 꼭짓점을 그대로 늘어놓게 한다. FBXLoader 는 원래 면을 알려 주지 않는다.
 * n 각형 = (0, 0, j) 다음에 (1, 1, 1) … (n-1, n-1, n-1). 진짜 삼각형은 점이 겹치지 않아 구분된다. fromScene 이 다시 읽는다
 */
export function keepPolygons<T>(read: () => T): T {
  const original = THREE.ShapeUtils.triangulateShape;
  THREE.ShapeUtils.triangulateShape = (p) => {
    const j = p.findIndex((q) => q.x !== p[0].x || q.y !== p[0].y);
    return j < 0 ? [] : [[0, 0, j], ...p.slice(1).map((_, i) => [i + 1, i + 1, i + 1])];
  };
  try {
    return read();
  } finally {
    THREE.ShapeUtils.triangulateShape = original;
  }
}

/**
 * 불러온 Three.js 장면을 오브젝트로 바꾼다. 회전과 크기는 점에 구워 넣고 위치만 남긴다.
 * keepPolygons 로 읽은 다각형은 한 면으로 되살린다.
 * owner 가 같은 값을 돌려주는 메시들은 한 오브젝트로 합친다 (GLB 는 재질마다 메시를 나눠 담는다).
 */
export function fromScene(root: THREE.Object3D, firstId: number, fallbackName: string, owner: (m: THREE.Mesh) => THREE.Object3D = (m) => m): Obj[] {
  root.updateMatrixWorld(true);
  const groups = new Map<THREE.Object3D, { origin: THREE.Vector3; weld: Welder }>();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    const pos = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined;
    if (!pos) return;
    const key = owner(mesh);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { origin: new THREE.Vector3().setFromMatrixPosition(key.matrixWorld), weld: new Welder() }));
    const { origin, weld } = g;
    const mats = ([] as THREE.Material[]).concat(mesh.material) as THREE.MeshStandardMaterial[];
    const vcol = mats[0]?.vertexColors ? mesh.geometry.getAttribute('color') : undefined;
    const index = mesh.geometry.index;
    const flip = mesh.matrixWorld.determinant() < 0;
    const total = index?.count ?? pos.count;
    const ranges = Array.isArray(mesh.material) ? mesh.geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const r of ranges) {
      const base = mats[r.materialIndex ?? 0]?.color ?? new THREE.Color(1, 1, 1);
      const end = Math.min(total, r.start + r.count);
      const at = (t: number): number[] => [t, t + 1, t + 2].map((k) => index?.getX(k) ?? k);
      const same = (a: number, b: number): boolean => pos.getX(a) === pos.getX(b) && pos.getY(a) === pos.getY(b) && pos.getZ(a) === pos.getZ(b);
      for (let t = r.start; t + 2 < end; t += 3) {
        let ids = at(t);
        if (same(ids[0], ids[1]) && !same(ids[0], ids[2])) {
          ids = [ids[0]];
          for (let c; t + 5 < end && same((c = at(t + 3))[0], c[1]) && same(c[0], c[2]); t += 3) ids.push(c[0]);
        }
        if (flip) ids.reverse();
        const color = base.clone();
        if (vcol) color.multiply(new THREE.Color(...[0, 1, 2].map((c) => ids.reduce((s, i) => s + vcol.getComponent(i, c), 0) / ids.length)));
        weld.add(
          ids.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(origin).toArray()),
          color.getHex(),
        );
      }
    }
  });
  const found = [...groups].filter(([, g]) => g.weld.mesh.faces.length);
  const ids = new Map(found.map(([node], i) => [node, firstId + i]));
  const parentOf = (node: THREE.Object3D): number | undefined => {
    let p = node.parent;
    while (p && !ids.has(p)) p = p.parent;
    return p ? ids.get(p) : undefined;
  };
  return found.map(([node, g], i) => ({ id: firstId + i, name: node.name || fallbackName, pos: g.origin.toArray(), rot: [0, 0, 0], scale: [1, 1, 1], mesh: compact(g.weld.mesh), parent: parentOf(node) }));
}
