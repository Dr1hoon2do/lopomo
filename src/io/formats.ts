/** 파일 형식별 내보내기와 불러오기. 무거운 변환기는 쓸 때 받아 온다 */
import * as THREE from 'three';
import { triCount } from '../core/mesh';
import { simplify } from '../core/simplify';
import { SIZE } from '../core/paint';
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
    const { obj, mtl, pictures } = toObj(objects, `${name}.mtl`);
    const png = pictures.length ? (await import('@comfyorg/fbx-exporter-three')).encodeRGBA8PNG : null;
    return [{ name: `${name}.obj`, data: obj }, { name: `${name}.mtl`, data: mtl }, ...pictures.map((p) => ({ name: `${p.name}.png`, data: png!(p.rgba, SIZE, SIZE) }))];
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

/** 고른 파일과 그것이 있던 폴더. 색 파일(mtl)의 짝을 찾는 데 쓴다 */
interface Source {
  file: File;
  dir: string;
}
export interface Imported {
  /** 파일마다 하나씩 */
  models: Obj[][];
  /** 같은 모델의 다른 형식이거나 똑같은 파일이라 뺀 것의 수 */
  skipped: number;
  failed: { name: string; error: Error }[];
  /** 면이 MAX_TRIS 보다 많아서 줄인 오브젝트의 수 */
  reduced: number;
}
/** 폰의 메모리로 다룰 수 있는 만큼. 이 정도면 눈으로는 원본과 구별되지 않는다 */
export const MAX_TRIS = 200000;

/** zip 이면 안에 든 모델 파일들로 바꾼다. 내려받은 모델은 zip 안에 zip 이 또 있기도 하다 */
async function unpack({ file, dir }: Source): Promise<Source[]> {
  if (ext(file) !== 'zip') return [{ file, dir }];
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  let inside: Record<string, Uint8Array>;
  try {
    const wanted = (path: string): boolean => !path.startsWith('__MACOSX/') && /\.(glb|gltf|fbx|obj|mtl|stl|zip)$/i.test(path);
    inside = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (x) => wanted(x.name) });
  } catch (e) {
    throw new Error(`${file.name} 압축을 풀 수 없습니다`, { cause: e });
  }
  const files = Object.entries(inside).map(([path, data]) => {
    const name = path.split('/').pop()!;
    return { file: new File([data as Uint8Array<ArrayBuffer>], name), dir: `${dir}${file.name}/${path.slice(0, -name.length)}` };
  });
  return (await Promise.all(files.map(unpack))).flat();
}

/** obj 가 가리키는 mtl. 재질 이름은 모델끼리 흔히 겹쳐서 아무 mtl 이나 섞으면 색이 바뀐다 */
async function mtlFor(obj: Source, mtls: Source[]): Promise<string> {
  const named = [...(await obj.file.text()).matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].map((m) => m[1].split(/[\\/]/).pop()!.toLowerCase());
  const near = mtls.filter((m) => m.dir === obj.dir);
  const own = [near, mtls].map((all) => all.filter((m) => named.includes(m.file.name.toLowerCase()))).find((all) => all.length);
  return (await Promise.all((own ?? (near.length ? near : mtls)).map((m) => m.file.text()))).join('\n');
}

/** 같은 모델이 여러 형식으로 있으면 앞의 것을 쓴다. 다각형 면을 지키는 형식이 먼저다 */
const PREFER = ['fbx', 'obj', 'glb', 'stl', 'gltf'];

/** 고른 파일들을 불러온다. 몇 개가 깨졌어도 나머지는 연다. 하나도 못 열면 그 까닭을 던진다 */
export async function importFiles(picked: File[], firstId: number, progress?: (done: number, all: number) => void): Promise<Imported> {
  const out: Imported = { models: [], skipped: 0, failed: [], reduced: 0 };
  const failed = (name: string, e: unknown): void => void out.failed.push({ name, error: e as Error });
  const sources: Source[] = [];
  for (const file of picked)
    await unpack({ file, dir: (file.webkitRelativePath ?? '').slice(0, -file.name.length) }).then((found) => sources.push(...found), (e) => failed(file.name, e));

  const mtls = sources.filter((s) => ext(s.file) === 'mtl');
  const sameName = new Map<string, Source[]>();
  for (const s of sources) {
    if (ext(s.file) === 'mtl') continue;
    const key = s.file.name.replace(/\.[^.]+$/, '').toLowerCase();
    const group = sameName.get(key) ?? [];
    if (group.some((g) => ext(g.file) === ext(s.file) && g.file.size === s.file.size)) out.skipped++;
    else sameName.set(key, [...group, s]);
  }

  let [id, done] = [firstId, 0];
  for (const group of sameName.values()) {
    progress?.(++done, sameName.size);
    await new Promise((r) => setTimeout(r)); // 진행 상황이 그려질 틈
    let used = '';
    for (const kind of new Set([...PREFER, ...group.map((s) => ext(s.file))]))
      for (const s of group.filter((g) => ext(g.file) === kind)) {
        if (used && used !== kind) {
          if (PREFER.includes(kind)) out.skipped++;
          continue;
        }
        try {
          const objects = await importFile(s.file, kind === 'obj' ? await mtlFor(s, mtls) : '', id);
          if (!objects.length) throw new Error('파일 안에 모델이 없습니다');
          for (const o of objects)
            if (triCount(o.mesh) > MAX_TRIS) {
              o.mesh = await simplify(o.mesh, MAX_TRIS);
              out.reduced++;
            }
          out.models.push(objects);
          id += objects.length;
          used = kind;
        } catch (e) {
          failed(s.file.name, new Error(`${s.file.name} 파일을 읽을 수 없습니다 (${e instanceof Error ? e.message : String(e)})`, { cause: e }));
        }
      }
  }
  if (!out.models.length) throw out.failed[0]?.error ?? new Error('파일 안에 모델이 없습니다');
  return out;
}
