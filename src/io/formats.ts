/** 파일 형식별 내보내기와 불러오기. 무거운 변환기는 쓸 때 받아 온다 */
import * as THREE from 'three';
import type { Obj } from '../core/store';
import { fromScene, keepPolygons, toScene } from './geometry';
import { fromObj, toObj } from './obj';

export interface OutFile {
  name: string;
  data: BlobPart;
}
export type ExportFormat = 'glb' | 'fbx' | 'obj' | 'stl';

export async function exportAs(format: ExportFormat, objects: Obj[], name: string): Promise<OutFile[]> {
  if (format === 'obj') {
    const { obj, mtl } = toObj(objects, `${name}.mtl`);
    return [{ name: `${name}.obj`, data: obj }, { name: `${name}.mtl`, data: mtl }];
  }
  const scene = toScene(objects);
  const file = (data: BlobPart): OutFile[] => [{ name: `${name}.${format}`, data }];
  if (format === 'glb') {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    return file((await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer);
  }
  if (format === 'fbx') {
    const { FBXExporter } = await import('@comfyorg/fbx-exporter-three');
    // 변환기는 선형 값을 그대로 쓰지만 FBX 를 읽는 쪽은 sRGB 로 본다. 그냥 두면 색이 어두워진다
    scene.traverse((o) => {
      for (const m of new Set(([] as THREE.Material[]).concat((o as THREE.Mesh).material ?? []))) {
        const mat = m as THREE.MeshStandardMaterial;
        if (!mat.userData.srgb) mat.color.convertLinearToSRGB();
        mat.userData.srgb = true;
      }
    });
    return file(new FBXExporter().parseSync(scene, { unitScale: 100 }) as Uint8Array<ArrayBuffer>); // 1 단위 = 100 cm
  }
  const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  scene.rotation.x = Math.PI / 2; // 3D 프린터 프로그램은 Z 가 위쪽이다
  scene.updateMatrixWorld(true);
  return file(new STLExporter().parse(scene, { binary: true }) as DataView<ArrayBuffer>);
}

export const IMPORT_TYPES = '.glb,.gltf,.fbx,.obj,.mtl,.stl,.zip';

const ext = (f: File): string => f.name.split('.').pop()!.toLowerCase();

async function importFile(f: File, mtl: string, id: number): Promise<Obj[]> {
  const kind = ext(f);
  const name = f.name.replace(/\.[^.]+$/, '');
  if (kind === 'mtl') return [];
  if (kind === 'obj') return fromObj(await f.text(), mtl, id, name);
  if (kind === 'glb' || kind === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(await f.arrayBuffer(), '');
    const link = gltf.parser.associations;
    const isPart = (m: THREE.Mesh): boolean => !!m.parent && link.get(m)?.meshes !== undefined && link.get(m)?.meshes === link.get(m.parent)?.meshes;
    return fromScene(gltf.scene, id, name, (m) => (isPart(m) ? m.parent! : m));
  }
  if (kind === 'fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    const data = await f.arrayBuffer();
    const root = keepPolygons(() => new FBXLoader().parse(data, ''));
    root.scale.multiplyScalar((root.userData.unitScaleFactor ?? 1) / 100); // FBX 의 기본 단위는 cm
    return fromScene(root, id, name);
  }
  if (kind === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const mesh = new THREE.Mesh(new STLLoader().parse(await f.arrayBuffer()), new THREE.MeshStandardMaterial());
    mesh.rotation.x = -Math.PI / 2;
    return fromScene(mesh, id, name);
  }
  throw new Error('불러올 수 없는 형식입니다. GLB, FBX, OBJ, STL 이나 이것들이 든 ZIP 을 골라 주세요');
}

/** zip 이면 안에 든 모델 파일들로 바꾼다. 내려받은 모델은 zip 안에 zip 이 또 있기도 하다 */
async function unpack(f: File): Promise<File[]> {
  if (ext(f) !== 'zip') return [f];
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  let inside: Record<string, Uint8Array>;
  try {
    const wanted = (path: string): boolean => !path.startsWith('__MACOSX/') && /\.(glb|gltf|fbx|obj|mtl|stl|zip)$/i.test(path);
    inside = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (x) => wanted(x.name) });
  } catch (e) {
    throw new Error(`${f.name} 압축을 풀 수 없습니다`, { cause: e });
  }
  const files = Object.entries(inside).map(([path, data]) => new File([data as Uint8Array<ArrayBuffer>], path.split('/').pop()!));
  return (await Promise.all(files.map(unpack))).flat();
}

/** 고른 파일들을 불러온다. mtl 은 함께 고른 obj 의 색으로 쓴다 */
export async function importFiles(picked: File[], firstId: number): Promise<Obj[]> {
  const files = (await Promise.all(picked.map(unpack))).flat();
  const mtl = (await Promise.all(files.filter((f) => ext(f) === 'mtl').map((f) => f.text()))).join('\n');
  const out: Obj[] = [];
  for (const f of files) {
    try {
      out.push(...(await importFile(f, mtl, firstId + out.length)));
    } catch (e) {
      throw new Error(`${f.name} 파일을 읽을 수 없습니다 (${e instanceof Error ? e.message : String(e)})`, { cause: e });
    }
  }
  if (!out.length) throw new Error('파일 안에 모델이 없습니다');
  return out;
}
