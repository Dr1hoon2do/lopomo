/** 프로젝트 파일(편집용 원본). 불러온 내용은 믿지 않고 모양을 확인한다 */
import { unzlibSync, zlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import type { Mesh, V3 } from '../core/mesh';
import { BLANK, TILE, type Paint } from '../core/paint';
import type { Obj } from '../core/store';
import { outline } from '../core/tree';

/** 2 부터 칠한 그림이 들어 있다. 칠하지 않은 것은 예전 lopomo 에서도 열리게 1 로 적는다 */
const VERSION = 2;

/** 자동 저장이 바뀌지 않은 타일을 매번 다시 압축하지 않게 한다 */
const packed = new WeakMap<Uint8Array, string>();
function pack(tile: Uint8Array): string {
  let text = packed.get(tile);
  if (text === undefined) packed.set(tile, (text = btoa(String.fromCharCode(...zlibSync(tile)))));
  return text;
}
const packPaint = (paint: Paint): Record<string, string> => Object.fromEntries(paint.flatMap((t, i) => (t ? [[i, pack(t)]] : [])));

function unpackPaint(data: unknown): Paint {
  const tiles = [...BLANK];
  if (!data || typeof data !== 'object') throw new Error();
  for (const [key, text] of Object.entries(data)) {
    if (!(key in tiles)) throw new Error();
    const bytes = unzlibSync(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), { out: new Uint8Array(TILE * TILE * 4) });
    if (bytes.length !== TILE * TILE * 4) throw new Error();
    tiles[+key] = bytes;
  }
  return tiles;
}

export const toProject = (objects: Obj[]): string =>
  JSON.stringify({ format: 'lopomo', version: objects.some((o) => o.paint) ? VERSION : 1, objects: objects.map((o) => (o.paint ? { ...o, paint: packPaint(o.paint) } : o)) });

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isV3 = (x: unknown): x is V3 => Array.isArray(x) && x.length === 3 && x.every(isNum);

function isMesh(m: Mesh | undefined): m is Mesh {
  if (!Array.isArray(m?.verts) || !m.verts.every(isV3) || !Array.isArray(m.faces)) return false;
  const inRange = (i: unknown): boolean => Number.isInteger(i) && (i as number) >= 0 && (i as number) < m.verts.length;
  return m.faces.every(
    (f) => Array.isArray(f?.v) && f.v.length >= 3 && f.v.every(inRange) && new Set(f.v).size === f.v.length && Number.isInteger(f.color) && f.color >= 0 && f.color <= 0xffffff && (f.uv === undefined || (Array.isArray(f.uv) && f.uv.every((n) => isNum(n) && n >= 0 && n <= 1))),
  );
}

const isPair = (p: Obj['pair'] | null): boolean => Number.isInteger(p?.id) && Array.isArray(p!.side) && p!.side.every((a, i) => [0, 1, 2].includes(a) && p!.side.indexOf(a) === i);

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
  const ok = (o: Obj): boolean => Number.isInteger(o?.id) && typeof o.name === 'string' && isV3(o.pos) && isV3(o.rot) && isV3(o.scale) && !o.scale.includes(0) && isMesh(o.mesh) && (o.hidden === undefined || typeof o.hidden === 'boolean') && (o.pair === undefined || isPair(o.pair));
  // 부모가 없거나 서로의 부모이면 목록 차례에서 빠진다
  if (!Array.isArray(objects) || !objects.every(ok) || new Set(objects.map((o) => o.id)).size !== objects.length || outline(objects).length !== objects.length)
    throw new Error('프로젝트 파일의 내용이 올바르지 않습니다');
  try {
    return objects.map((o) => (o.paint === undefined ? o : { ...o, paint: unpackPaint(o.paint) }));
  } catch (e) {
    throw new Error('프로젝트 파일의 그림이 깨져 있습니다', { cause: e });
  }
}
