import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { combine } from '../src/core/combine';
import { splitEdges, subdivideFaces } from '../src/core/cut';
import { allElems, edgeKey, extrudeFaces, hasUv, reversed, type Mesh, type V3 } from '../src/core/mesh';
import { mirrorCopy } from '../src/core/pair';
import { BLANK, clearFaces, flatten, keepUv, painted, ready, relayout, rubSheet, sample, SIZE, Stroke, Surface, under, type Paint } from '../src/core/paint';
import { PRIMITIVES } from '../src/core/primitives';
import { replaceObj, Store, type Obj } from '../src/core/store';
import { exportAs, importFiles } from '../src/io/formats';
import { fromProject, toProject } from '../src/io/project';
import './helpers';

const RED = 0xff0000;
const WHITE = 0xffffff;
const obj = (mesh: Mesh, patch: Partial<Obj> = {}): Obj => ({ id: 1, name: 'a', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh, ...patch });
/** 앞(+Z)에서 보며 p 를 칠한 것 */
function dab(o: Obj, p: V3, r = 0.1, color: number | null = RED): Obj {
  const { mesh, paint } = ready(o);
  const s = new Stroke(paint, color);
  new Surface(mesh, o.scale).rub(s, p, p, r, [p[0], p[1], p[2] + 5], false);
  return { ...o, mesh, paint: s.paint() };
}
/** 면 f 의 꼭짓점들을 w 로 섞은 자리의 칠한 색 */
function colorAt(o: Obj, f: number, w: number[]): number[] {
  const { uv } = o.mesh.faces[f];
  const at = (c: number): number => w.reduce((n, k, i) => n + k * uv![i * 2 + c], 0) * SIZE;
  return sample(o.paint!, at(0), at(1)).map(Math.round);
}
const MID = [0.25, 0.25, 0.25, 0.25];
const facing = (m: Mesh, axis: number, sign: number): number => m.faces.findIndex((f) => f.v.every((i) => Math.sign(m.verts[i][axis]) === sign));
const area = (paint: Paint): number => paint.reduce((n, t) => n + (t ? t.reduce((s, x, i) => s + (i % 4 === 3 ? x / 255 : 0), 0) : 0), 0);

describe('펼치기', () => {
  it.each(Object.keys(PRIMITIVES))('%s: 모든 면이 서로 겹치지 않고 들어간다', (name) => {
    const { mesh } = relayout(PRIMITIVES[name].make(12, 0), [1, 2, 1], () => undefined);
    expect(mesh.faces.every((f) => hasUv(f) && f.uv!.every((n) => n > 0 && n < 1))).toBe(true);
    const seen = new Uint8Array(SIZE * SIZE);
    let twice = 0;
    for (const f of mesh.faces) {
      const p = f.v.map((_, i) => [f.uv![i * 2] * SIZE, f.uv![i * 2 + 1] * SIZE]);
      const side = (x: number, y: number): number[] => p.map((a, i) => { const b = p[(i + 1) % p.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); });
      const [x0, y0, x1, y1] = [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
      for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) {
        const s = side(x + 0.5, y + 0.5);
        if (s.every((n) => n > 1) || s.every((n) => n < -1)) twice += seen[y * SIZE + x]++ ? 1 : 0;
      }
    }
    expect(twice).toBe(0);
    expect(under(mesh).island.filter((n) => n).length / SIZE / SIZE).toBeGreaterThan(0.3);
  });

  it('상자는 여섯 조각이고 앞면은 똑바로 서 있다', () => {
    const { mesh } = ready(obj(PRIMITIVES.cube.make(0, 0)));
    expect(new Set(under(mesh).island).size).toBe(7);
    const f = mesh.faces[facing(mesh, 2, 1)];
    f.v.forEach((a, i) => f.v.forEach((b, j) => {
      const [p, q] = [mesh.verts[a], mesh.verts[b]];
      expect(Math.sign(+(f.uv![i * 2] - f.uv![j * 2]).toFixed(4))).toBe(Math.sign(p[0] - q[0]));
      expect(Math.sign(+(f.uv![i * 2 + 1] - f.uv![j * 2 + 1]).toFixed(4))).toBe(Math.sign(q[1] - p[1]));
    }));
  });
});

describe('칠하기', () => {
  const cube = obj(PRIMITIVES.cube.make(0, WHITE));
  const front = facing(cube.mesh, 2, 1);

  it('누른 곳만 칠하고, 뒷면에는 묻지 않고, 지우면 돌아온다', () => {
    const o = dab(cube, [0, 0, 0.5]);
    expect(colorAt(o, front, MID)).toEqual([255, 0, 0, 255]);
    expect(colorAt(o, front, [1, 0, 0, 0])[3]).toBe(0);
    const through = dab(cube, [0, 0, 0.5], 3);
    expect(colorAt(through, facing(cube.mesh, 2, -1), MID)[3]).toBe(0);
    expect(area(dab(o, [0, 0, 0.5], 0.2, null).paint!)).toBe(0);
  });

  it('크기가 다른 오브젝트에도 둥글게 칠한다', () => {
    const o = dab(obj(PRIMITIVES.cube.make(0, WHITE), { scale: [4, 1, 1] }), [0, 0, 0.5], 0.3);
    const f = o.mesh.faces[front];
    const wide = Math.max(...f.uv!.filter((_, i) => i % 2 === 0)) - Math.min(...f.uv!.filter((_, i) => i % 2 === 0));
    expect(area(o.paint!) / ((wide * SIZE) / 4) ** 2).toBeCloseTo(Math.PI * 0.09, 1);
  });

  it('한 획에서 겹쳐도 진해지지 않고, 바뀐 타일만 새로 만든다', () => {
    const { mesh, paint } = ready(cube);
    const s = new Stroke(paint, RED);
    const surface = new Surface(mesh, [1, 1, 1]);
    const rub = (): Paint => (surface.rub(s, [0, 0, 0.5], [0.1, 0, 0.5], 0.05, [0, 0, 5], false), s.paint());
    const once = rub();
    expect(rub()).toBe(once);
    expect(once.filter((t, i) => t !== BLANK[i]).length).toBeLessThan(6);
  });

  it('도면에서는 누른 조각에만 묻는다', () => {
    const { mesh, paint } = ready(cube);
    const u = under(mesh);
    const f = mesh.faces[front];
    const at: [number, number] = [f.uv![0] * SIZE, f.uv![1] * SIZE];
    const s = new Stroke(paint, RED);
    const id = u.island[Math.round((f.uv!.filter((_, i) => i % 2).reduce((a, b) => a + b) / 4) * SIZE) * SIZE + Math.round((f.uv!.filter((_, i) => !(i % 2)).reduce((a, b) => a + b) / 4) * SIZE)];
    rubSheet(s, u, id, at, at, 60);
    const o = { ...cube, mesh, paint: s.paint() };
    expect(area(o.paint)).toBeGreaterThan(500);
    mesh.faces.forEach((_, i) => i !== front && expect(colorAt(o, i, MID)[3]).toBe(0));
    const out = new Uint8ClampedArray(SIZE * SIZE * 4);
    flatten(mesh, o.paint, out);
    expect(new Set(Array.from({ length: SIZE * SIZE }, (_, i) => out[i * 4 + 3]))).toEqual(new Set([0, 255]));
  });

  it('면 색을 정하면 그 면에 칠한 것만 지운다', () => {
    const o = dab(cube, [0.5, 0, 0.5], 0.3);
    const side = new Surface(o.mesh, [1, 1, 1]);
    const s = new Stroke(o.paint!, RED);
    side.rub(s, [0.5, 0, 0], [0.5, 0, 0], 0.3, [5, 0, 0], false);
    const both = { ...o, paint: s.paint() };
    const left = { ...both, paint: clearFaces(both.paint, o.mesh, new Set([String(front)])) };
    expect(colorAt(both, front, MID.map((_, i) => (o.mesh.verts[o.mesh.faces[front].v[i]][0] > 0 ? 0.45 : 0.05)))[3]).toBe(255);
    expect(area(clearFaces(left.paint, o.mesh, new Set([String(facing(o.mesh, 0, 1))])))).toBe(0);
    expect(colorAt(left, facing(o.mesh, 0, 1), MID)).toEqual([255, 0, 0, 255]);
  });
});

describe('칠한 뒤에 모양 고치기', () => {
  const o = dab(obj(PRIMITIVES.cube.make(0, WHITE)), [0, 0, 0.5], 0.2);
  const front = facing(o.mesh, 2, 1);

  it('나누거나 점을 넣어도 칠한 것이 제자리에 있다', () => {
    const cut = keepUv(o.mesh, subdivideFaces(o.mesh, allElems(o.mesh, 'face')).mesh, o.paint!);
    expect(cut.faces.every(hasUv)).toBe(true);
    const mid = cut.verts.findIndex((v) => new Vector3(...v).distanceTo(new Vector3(0, 0, 0.5)) < 1e-6);
    for (const [i, f] of cut.faces.entries()) if (f.v.includes(mid)) expect(colorAt({ ...o, mesh: cut }, i, f.v.map((v) => +(v === mid)))).toEqual([255, 0, 0, 255]);
    const [a, b] = o.mesh.faces[front].v;
    expect(keepUv(o.mesh, splitEdges(o.mesh, new Set([edgeKey(a, b)])).mesh, o.paint!).faces.every(hasUv)).toBe(true);
  });

  it('돌출하면 앞면의 그림은 남고, 새 옆면은 칠할 때 자리를 얻는다', () => {
    const s = new Store();
    s.reset([o]);
    s.commit({ objects: replaceObj(s.state.objects, 1, { mesh: extrudeFaces(o.mesh, new Set([String(front)])) }) });
    const now = s.state.objects[0];
    expect(now.mesh.faces.filter((f) => !hasUv(f)).length).toBe(4);
    const next = { ...now, ...ready(now) };
    expect(next.mesh.faces.every(hasUv)).toBe(true);
    expect(colorAt(next, front, MID)).toEqual([255, 0, 0, 255]);
  });

  it('뒤집어도 꼭짓점의 자리가 따라간다', () => {
    const f = o.mesh.faces[front];
    const r = reversed(f);
    r.v.forEach((v, i) => expect(r.uv!.slice(i * 2, i * 2 + 2)).toEqual(f.uv!.slice(f.v.indexOf(v) * 2, f.v.indexOf(v) * 2 + 2)));
  });

  it('짝도 함께 칠해지고, 합치면 각자의 그림이 남는다', () => {
    const s = new Store();
    const bare = obj(PRIMITIVES.cube.make(0, WHITE), { pos: [2, 0, 0] });
    const { objects } = mirrorCopy([bare], new Set([1]), [0]);
    s.reset(objects);
    s.commit({ sel: new Set([1]), objects: s.state.objects.map((x) => (x.id === 1 ? dab(x, [0.3, 0, 0.5]) : x)) });
    const twin = s.state.objects[1];
    expect(painted(twin)).toBe(true);
    const f = facing(twin.mesh, 2, 1);
    const near = twin.mesh.faces[f].v.map((i) => (twin.mesh.verts[i][0] < 0 ? 0.4 : 0.1));
    expect(colorAt(twin, f, near)).toEqual([255, 0, 0, 255]);
    const [one] = combine([...s.state.objects], new Set([1, twin.id]), 1);
    expect(one.mesh.faces.filter((_, i) => { const n = one.mesh.faces[i].v.map((v) => (Math.abs(one.mesh.verts[v][0] + 2) > 2 ? 0.4 : 0.1)); return colorAt(one, i, n)[3] === 255; }).length).toBeGreaterThanOrEqual(1);
    expect(area(one.paint!)).toBeGreaterThan(100);
  });
});

describe('저장과 내보내기', () => {
  const o = dab(obj(PRIMITIVES.cube.make(0, 0x336699)), [0, 0, 0.5], 0.2);

  it('프로젝트에 그대로 남고, 깨진 그림은 거절한다', () => {
    const [back] = fromProject(toProject([o]));
    expect(back.paint).toEqual(o.paint);
    expect(back.mesh).toEqual(o.mesh);
    const data = JSON.parse(toProject([o]));
    data.objects[0].paint = { 0: btoa('깨짐'.length + 'x') };
    expect(() => fromProject(JSON.stringify(data))).toThrow('그림');
    expect(JSON.parse(toProject([obj(o.mesh)])).version).toBe(1);
  });

  it('OBJ 는 그림 파일과 자리를 함께 준다', async () => {
    const files = await exportAs('obj', [o], 'm');
    expect(files.map((f) => f.name)).toEqual(['m.obj', 'm.mtl', 'paint_1.png']);
    expect(files[1].data).toContain('map_Kd paint_1.png');
    const text = files[0].data as string;
    expect(text.match(/^vt /gm)?.length).toBe(24);
    expect(text).toMatch(/^f 2\/1\/1 /m);
    const { models } = await importFiles([new File([text], 'm.obj')], 1);
    expect(models[0][0].mesh.faces.length).toBe(6);
  });

  it('FBX 에 그림이 들어간다', async () => {
    const [f] = await exportAs('fbx', [o], 'm');
    const bytes = Buffer.from(f.data as Uint8Array);
    expect(bytes.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    expect(bytes.includes('LayerElementUV')).toBe(true);
  });
});
