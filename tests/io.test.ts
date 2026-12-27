import { Box3, Mesh as TMesh, Vector3 } from 'three';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { describe, expect, it } from 'vitest';
import { PRIMITIVES } from '../src/core/primitives';
import type { Obj } from '../src/core/store';
import { exportAs, importFiles, type ExportFormat } from '../src/io/formats';
import { toScene } from '../src/io/geometry';
import { fromObj } from '../src/io/obj';
import { fromProject, toProject } from '../src/io/project';
import { isClosed, volume } from './helpers';

const COLORS = [0x336699, 0xc8402f, 0xffffff, 0x112233, 0x808080, 0xffc93c];
const cube = PRIMITIVES.cube.make(0, 0);
cube.faces.forEach((f, i) => (f.color = COLORS[i]));
const SCENE: Obj[] = [
  { id: 1, name: 'Box', pos: [1, 2, 3], rot: [0.3, 0.5, 0], scale: [2, 1, 1], mesh: cube },
  { id: 2, name: 'Mirror', pos: [-3, 0, 0], rot: [0, 0, 0], scale: [-1, 1, 1], mesh: PRIMITIVES.cone.make(5, 0x44aa66) },
];
const box = (objects: Obj[]): number[] => {
  const b = new Box3();
  toScene(objects).traverse((o) => void ((o as TMesh).isMesh && b.expandByObject(o, true)));
  return [...b.min.toArray(), ...b.max.toArray()];
};

describe('내보냈다가 다시 불러오기', () => {
  for (const format of ['glb', 'fbx', 'obj', 'stl'] as ExportFormat[])
    it(format, async () => {
      const files = (await exportAs(format, SCENE, 'model')).map((f) => new File([f.data], f.name));
      const back = await importFiles(files, 10);
      box(SCENE).forEach((n, i) => expect(box(back)[i]).toBeCloseTo(n, 3));
      for (const o of back) if (format !== 'stl') expect(volume(o.mesh)).toBeGreaterThan(0);
      if (format === 'stl') return expect(back.length).toBe(1); // STL 은 색도 오브젝트 구분도 없다
      expect(back.map((o) => o.id)).toEqual([10, 11]);
      back.sort((a, b) => a.name.localeCompare(b.name)); // FBX 는 오브젝트 순서를 지키지 않는다
      expect(back.map((o) => o.name)).toEqual(['Box', 'Mirror']);
      expect(back.every((o) => isClosed(o.mesh))).toBe(true);
      expect(new Set(back[0].mesh.faces.map((f) => f.color))).toEqual(new Set(COLORS));
      if (format === 'obj') expect(back[0].mesh.faces.length).toBe(6); // 사각형이 쪼개지지 않는다
    });

  it('FBX 는 cm 단위 파일을 미터로 읽는다', async () => {
    const [f] = await exportAs('fbx', SCENE.slice(0, 1), 'a');
    const bytes = new Uint8Array(f.data as Uint8Array<ArrayBuffer>);
    const at = Buffer.from(bytes).indexOf('UnitScaleFactor');
    const view = new DataView(bytes.buffer);
    let patched = false;
    for (let i = at; i < at + 80; i++) if (view.getFloat64(i, true) === 100) { view.setFloat64(i, 1, true); patched = true; break; }
    expect(patched).toBe(true);
    const [o] = await importFiles([new File([bytes], 'a.fbx')], 1);
    expect(new Vector3(...o.pos).length()).toBeCloseTo(Math.hypot(1, 2, 3) / 100);
  });
});

describe('믿을 수 없는 파일', () => {
  it('프로젝트는 그대로 돌아온다', () => expect(fromProject(toProject(SCENE))).toEqual(SCENE));
  it('잘못된 프로젝트를 거절한다', () => {
    const bad = (patch: object): string => toProject([{ ...SCENE[0], ...patch }]);
    for (const t of ['{', 'null', '{}', bad({ pos: [0, null, 0] }), bad({ scale: [0, 1, 1] }), bad({ mesh: { verts: [[0, 0, 0]], faces: [{ v: [0, 1, 2], color: 0 }] } }), toProject([SCENE[0], SCENE[0]])])
      expect(() => fromProject(t)).toThrow();
    expect(() => fromProject('{"format":"lopomo","version":99,"objects":[]}')).toThrow('더 새 버전');
  });
  it('OBJ 의 음수 번호와 줄 이음을 읽고, 없는 점은 거절한다', () => {
    const t = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf -4/1 -3/2 \\\n -2/3 -1/4\n';
    expect(fromObj(t, '', 1, 'x')[0]).toMatchObject({ name: 'x', mesh: { faces: [{ v: [0, 1, 2, 3] }] } });
    expect(() => fromObj('v 0 0 0\nf 1 2 3', '', 1, 'x')).toThrow();
  });
  it('모르는 형식과 빈 파일을 알린다', async () => {
    await expect(importFiles([new File(['x'], 'a.png')], 1)).rejects.toThrow('불러올 수 없는');
    await expect(importFiles([new File([''], 'a.obj')], 1)).rejects.toThrow('모델이 없습니다');
  });
});

describe('zip 불러오기', () => {
  const zip = (parts: Record<string, Uint8Array>, name = 'a.zip'): File => new File([zipSync(parts) as Uint8Array<ArrayBuffer>], name);
  const bytes = async (d: BlobPart): Promise<Uint8Array> => new Uint8Array(await new Blob([d]).arrayBuffer());
  it('폴더와 겹친 zip 속의 모델을 찾고 색과 상관없는 파일도 가린다', async () => {
    const [obj, mtl] = await exportAs('obj', SCENE, 'model');
    const inner = zipSync({ 'source/model.obj': await bytes(obj.data), 'source/model.mtl': await bytes(mtl.data) });
    const back = await importFiles([zip({ 'x/inner.ZIP': inner, 'readme.txt': new Uint8Array(3), '__MACOSX/._model.obj': new Uint8Array(3) })], 1);
    expect(back.map((o) => o.name)).toEqual(['Box', 'Mirror']);
    expect(back[0].mesh.faces.map((f) => f.color)).toEqual(COLORS);
  });
  it('모델이 없거나 깨진 zip 은 이유를 알린다', async () => {
    await expect(importFiles([zip({ 'a.txt': new Uint8Array(3) })], 1)).rejects.toThrow('모델이 없습니다');
    await expect(importFiles([new File(['nope'], 'b.zip')], 1)).rejects.toThrow('압축을 풀 수 없습니다');
  });
});

describe('FBX 의 다각형 면', () => {
  const V = [[0, 0, 0], [200, 0, 0], [200, 100, 0], [100, 100, 0], [100, 200, 0], [0, 200, 0], [0, 0, 100], [200, 0, 100], [0, 200, 100]];
  /** 끝 점을 뒤집어 적는 FBX 글자 형식 */
  const fbx = (faces: number[][], mats: number[]): File => {
    const list = (a: number[], tab = '\t\t'): string => `*${a.length} {\n${tab}\ta: ${a.join(',')}\n${tab}}`;
    return new File([`; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7400
}
Objects:  {
	Geometry: 100, "Geometry::g", "Mesh" {
		Vertices: ${list(V.flat())}
		PolygonVertexIndex: ${list(faces.flatMap((f) => f.map((v, i) => (i === f.length - 1 ? -v - 1 : v))))}
		LayerElementMaterial: 0 {
			MappingInformationType: "ByPolygon"
			ReferenceInformationType: "IndexToDirect"
			Materials: ${list(mats, '\t\t\t')}
		}
	}
	Model: 200, "Model::shape", "Mesh" {
	}
	Material: 300, "Material::a", "" {
		ShadingModel: "phong"
	}
	Material: 301, "Material::b", "" {
		ShadingModel: "phong"
	}
}
Connections:  {
	C: "OO",200,0
	C: "OO",100,200
	C: "OO",300,200
	C: "OO",301,200
}
`], 'p.fbx');
  };
  it('사각형, 오목한 육각형, 삼각형을 섞어도 원래 면으로 읽는다', async () => {
    const faces = [[0, 1, 2, 3, 4, 5], [0, 6, 7, 1], [0, 5, 8], [0, 5, 8, 6]];
    for (const mats of [[0, 0, 0, 0], [0, 1, 1, 0]]) {
      const [o] = await importFiles([fbx(faces, mats)], 1);
      expect(o.mesh.faces.map((f) => f.v.length)).toEqual([6, 4, 3, 4]);
      expect(o.mesh.faces.map((f) => f.v.map((i) => o.mesh.verts[i].map((n) => Math.round(n * 100))))).toEqual(faces.map((f) => f.map((i) => V[i])));
    }
  });
  it('겹친 점은 빼고, 한 점을 두 번 지나는 면만 쪼갠다', async () => {
    const [o] = await importFiles([fbx([[0, 0, 1, 2, 3], [0, 1, 2, 0, 4, 5], [0, 1, 7, 6]], [0, 0, 0])], 1);
    expect(o.mesh.faces[0].v.length).toBe(4);
    expect(o.mesh.faces.at(-1)!.v.length).toBe(4);
    for (const f of o.mesh.faces) expect(new Set(f.v).size).toBe(f.v.length);
  });
});
