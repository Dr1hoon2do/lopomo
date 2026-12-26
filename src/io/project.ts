/** 프로젝트 파일(편집용 원본). 불러온 내용은 믿지 않고 모양을 확인한다 */
import type { Mesh, V3 } from '../core/mesh';
import type { Obj } from '../core/store';

const VERSION = 1;

export const toProject = (objects: Obj[]): string => JSON.stringify({ format: 'lopomo', version: VERSION, objects });

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isV3 = (x: unknown): x is V3 => Array.isArray(x) && x.length === 3 && x.every(isNum);

function isMesh(m: Mesh | undefined): m is Mesh {
  if (!Array.isArray(m?.verts) || !m.verts.every(isV3) || !Array.isArray(m.faces)) return false;
  const inRange = (i: unknown): boolean => Number.isInteger(i) && (i as number) >= 0 && (i as number) < m.verts.length;
  return m.faces.every(
    (f) => Array.isArray(f?.v) && f.v.length >= 3 && f.v.every(inRange) && new Set(f.v).size === f.v.length && Number.isInteger(f.color) && f.color >= 0 && f.color <= 0xffffff,
  );
}

export function fromProject(text: string): Obj[] {
  let data: { format?: unknown; version?: unknown; objects?: unknown } | null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSON 파일이 깨져 있습니다');
  }
  if (data?.format !== 'lopomo') throw new Error('lopomo 프로젝트 파일이 아닙니다');
  if (!isNum(data.version) || data.version > VERSION) throw new Error('더 새 버전의 lopomo 에서 만든 파일입니다');
  const objects = data.objects as Obj[];
  const ok = (o: Obj): boolean => Number.isInteger(o?.id) && typeof o.name === 'string' && isV3(o.pos) && isV3(o.rot) && isV3(o.scale) && !o.scale.includes(0) && isMesh(o.mesh) && (o.hidden === undefined || typeof o.hidden === 'boolean');
  if (!Array.isArray(objects) || !objects.every(ok) || new Set(objects.map((o) => o.id)).size !== objects.length)
    throw new Error('프로젝트 파일의 내용이 올바르지 않습니다');
  return objects;
}
