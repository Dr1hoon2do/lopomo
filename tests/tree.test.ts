import { Quaternion, Vector3, type Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { combine, separate } from '../src/core/combine';
import { allElems, extrudeFaces, faceNormal, paintFaces, type Mesh, type V3 } from '../src/core/mesh';
import { matesOf, mirrorCopy, moveOrigin, setParent } from '../src/core/pair';
import { PRIMITIVES } from '../src/core/primitives';
import { replaceObj, Store, type Obj } from '../src/core/store';
import { applyDelta, pivotOf, type Keep } from '../src/core/transform';
import { ancestors, byId, copyTree, objMatrix, outline, place, removeObjs, visibleObjs } from '../src/core/tree';
import { exportAs, importFiles } from '../src/io/formats';
import { fromProject, toProject } from '../src/io/project';
import { isClosed, volume } from './helpers';

const obj = (id: number, name: string, pos: V3, patch: Partial<Obj> = {}): Obj => ({ id, name, pos, rot: [0, 0, 0], scale: [1, 1, 1], mesh: PRIMITIVES.cone.make(5, 0xff0000), ...patch });
const world = (o: Obj): V3[] => o.mesh.verts.map((v) => new Vector3(...v).applyMatrix4(objMatrix(o)).toArray());
const near = (a: V3[], b: V3[]): void => a.forEach((p, i) => p.forEach((n, k) => expect(n).toBeCloseTo(b[i][k], 6)));
const get = (list: Obj[], name: string): Obj => list.find((o) => o.name === name)!;
const same = { move: new Vector3(), turn: new Quaternion(), scale: new Vector3(1, 1, 1) };
const turn = (x: number, y: number, z: number, deg: number): Quaternion => new Quaternion().setFromAxisAngle(new Vector3(x, y, z).normalize(), (deg * Math.PI) / 180);
/** 몸통 - 왼팔 - 왼손 */
const body = (): Obj[] => [obj(1, '몸통', [0, 1, 0]), obj(2, '왼팔', [-1, 1.5, 0.2], { parent: 1, rot: [0.2, 0.3, 0.9] }), obj(3, '왼손', [-1.6, 1.1, 0.3], { parent: 2, rot: [0, 0.4, 0], scale: [0.5, 0.4, 0.3] })];
/** 거울 x = 0 건너편의 점 */
const over = (pts: V3[], c = 0): V3[] => pts.map(([x, y, z]) => [2 * c - x, y, z]);
const start = (objects: Obj[], ...sel: number[]): Store => {
  const s = new Store();
  s.reset(objects);
  s.select({ sel: new Set(sel) });
  return s;
};
const act = (s: Store, d: Partial<typeof same>, origin = false, keep: Keep = new Set()): void => {
  s.preview(applyDelta(s.state, pivotOf(s.state)!, { ...same, ...d }, [], origin, keep));
  s.commit({});
};

describe('부모와 자식', () => {
  it('부모를 옮기고 돌리고 키우면 자식이 한 덩어리로 따라온다. 비틀려도 정확하다', () => {
    for (const d of [{ move: new Vector3(1, 2, 3) }, { turn: turn(1, 2, 0, 70) }, { scale: new Vector3(2, 2, 2) }, { scale: new Vector3(3, 1, 0.5) }]) {
      const s = start(body(), 2);
      const [, a0, h0] = s.state.objects;
      act(s, d);
      const [b, a, h] = s.state.objects;
      expect(b.pos).toEqual([0, 1, 0]);
      const by: Matrix4 = objMatrix(a).multiply(objMatrix(a0).invert());
      near(world(h), world(h0).map((p) => new Vector3(...p).applyMatrix4(by).toArray()));
    }
  });
  it('부모와 자식을 함께 골라도 한 번만 움직인다', () => {
    const s = start(body(), 1, 2, 3);
    act(s, { move: new Vector3(1, 0, 0) });
    s.state.objects.forEach((o, i) => expect(o.pos[0]).toBeCloseTo(body()[i].pos[0] + 1));
  });
  it('고리를 만들지 않고, 지우면 자식은 할아버지에게 붙는다', () => {
    expect(setParent(body(), new Set([1]), 3)).toEqual(body());
    expect(setParent(body(), new Set([1]), 1)).toEqual(body());
    expect(removeObjs(body(), new Set([2]))[1]).toMatchObject({ id: 3, parent: 1 });
    expect(removeObjs(body(), new Set([1, 2]))[0].parent).toBeUndefined();
  });
  it('목록은 자식을 부모 아래에 놓고, 복제하면 자식까지 복사한다', () => {
    expect(outline([body()[2], body()[1], body()[0]]).map((r) => [r.o.name, r.depth])).toEqual([['몸통', 0], ['왼팔', 1], ['왼손', 2]]);
    const { copies, top } = copyTree(body(), new Set([2]), 10);
    expect(copies.map((o) => [o.id, o.parent])).toEqual([[10, 1], [11, 10]]);
    expect([...top]).toEqual([10]);
  });
  it('파일로 오가도 관계가 남고, 깨진 관계는 거절한다', async () => {
    const list = mirrorCopy(body(), new Set([2]), [0]).objects;
    expect(fromProject(toProject(list))).toEqual(JSON.parse(JSON.stringify(list)));
    for (const patch of [{ parent: 99 }, { parent: 1 }, { parent: 3 }, { parent: null }, { pair: { id: 1 } }, { pair: null }, { pair: { id: 1, side: [7] } }])
      expect(() => fromProject(toProject(replaceObj(body(), 1, patch as Partial<Obj>)))).toThrow();
    const wide = replaceObj(replaceObj(list, 1, { scale: [3, 1, 0.5], rot: [0.4, 0, 0.7] }), 3, { scale: [-0.5, 0.4, 0.3] });
    for (const format of ['glb', 'fbx'] as const) {
      const back = (await importFiles((await exportAs(format, wide, 'm')).map((f) => new File([f.data], f.name)), 20)).models.flat();
      expect(back.length).toBe(5);
      for (const o of wide) {
        const b = get(back, o.name);
        expect(back.find((x) => x.id === b.parent)?.name).toBe(wide.find((x) => x.id === o.parent)?.name);
        near([b.pos], [o.pos]);
        for (const p of world(o)) expect(Math.min(...world(b).map((q) => Math.hypot(...q.map((n, i) => n - p[i]))))).toBeLessThan(1e-4);
        expect(volume(b.mesh)).toBeGreaterThan(0);
      }
    }
  });
});

describe('회전 중심', () => {
  it('모양과 자식은 그대로 두고 중심만 옮긴다', () => {
    const list = moveOrigin(body(), 2, [-0.5, 2, 0]);
    expect(list[1].pos).toEqual([-0.5, 2, 0]);
    list.forEach((o, i) => near(world(o), world(body()[i])));
  });
  it('끌어서 옮기면 그 자리를 중심으로 돈다. 짝의 중심도 거울 자리로 간다', () => {
    const s = start(mirrorCopy(body(), new Set([2]), [0]).objects, 2);
    const before = s.state.objects;
    act(s, { move: new Vector3(0.5, 0.4, 0) }, true);
    s.state.objects.forEach((o, i) => near(world(o), world(before[i])));
    near([get(s.state.objects, '오른팔').pos], over([get(s.state.objects, '왼팔').pos]));
    const at = get(s.state.objects, '왼팔').pos;
    act(s, { turn: turn(0, 0, 1, 40) });
    near([get(s.state.objects, '왼팔').pos], [at]);
    for (const [l, r] of [['왼팔', '오른팔'], ['왼손', '오른손']]) near(world(get(s.state.objects, r)), over(world(get(s.state.objects, l))));
  });
});

describe('짝', () => {
  const pairs = (list: Obj[], c = 0): void => { for (const [l, r] of [['왼팔', '오른팔'], ['왼손', '오른손']]) near(world(get(list, r)), over(world(get(list, l)), c)); };
  const made = (): Obj[] => mirrorCopy(body(), new Set([2]), [0]).objects;
  it('뒤집어 복제하면 자식까지 건너편에 생기고 이름과 부모도 맞는다', () => {
    const list = made();
    pairs(list);
    expect(get(list, '오른팔').parent).toBe(1);
    expect(get(list, '오른손').parent).toBe(get(list, '오른팔').id);
    expect(mirrorCopy(list, new Set([2]), [0])).toMatchObject({ had: true, made: new Set() });
  });
  it('어느 쪽을 움직여도 반대쪽이 거울처럼 따라온다. 두 번 움직이지 않는다', () => {
    for (const names of [['왼팔'], ['오른팔'], ['왼손'], ['오른손'], ['왼팔', '왼손'], ['왼손', '왼팔']]) {
      const s = start(made(), ...names.map((n) => get(made(), n).id));
      for (const d of [{ move: new Vector3(0.3, -1, 0.5) }, { turn: turn(1, 3, 2, 50) }, { scale: new Vector3(1.5, 0.7, 1) }]) act(s, d);
      pairs(s.state.objects);
      expect(get(s.state.objects, names[0]).pos).not.toEqual(get(made(), names[0]).pos);
    }
  });
  it('몸통을 옮기고 돌린 뒤에도 짝이 몸통에 대해 대칭이다', () => {
    const s = start(made(), 1);
    act(s, { move: new Vector3(4, 0, 1) });
    pairs(s.state.objects, 4);
    s.select({ sel: new Set([2]) });
    act(s, { turn: turn(1, 0, 1, 30) });
    pairs(s.state.objects, 4);
    s.select({ sel: new Set([1]) });
    act(s, { turn: turn(1, 1, 0, 80) });
    s.select({ sel: new Set([get(s.state.objects, '오른팔').id]) });
    act(s, { move: new Vector3(0.2, 0.3, 0.4) });
    // 몸통을 되돌려 놓고 본다
    const torso = get(s.state.objects, '몸통');
    pairs(place(s.state.objects, new Map([[1, { ...torso, pos: [0, 1, 0], rot: [0, 0, 0] }]])));
  });
  it('모양과 색도 함께 바뀌고, 실행 취소하면 함께 돌아온다', () => {
    const s = start(made(), 2);
    const arm = s.active!;
    s.commit({ objects: replaceObj(s.state.objects, 2, { mesh: paintFaces(extrudeFaces(arm.mesh, new Set(['0'])), new Set(['0']), 0x00ff00) }) });
    const right = get(s.state.objects, '오른팔');
    expect(right.mesh.faces[0].color).toBe(0x00ff00);
    expect(volume(right.mesh)).toBeCloseTo(volume(s.active!.mesh));
    s.step(-1);
    pairs(s.state.objects);
    expect(get(s.state.objects, '오른팔').mesh.faces[0].color).toBe(0xff0000);
  });
  it('두 축으로 복제하면 넷이 함께 움직인다', () => {
    const { objects, made: m } = mirrorCopy([obj(1, '왼앞다리', [-1, 0, 2])], new Set([1]), [0, 2]);
    expect(objects.map((o) => o.name)).toEqual(['왼앞다리', '오른앞다리', '왼뒤다리', '오른뒤다리']);
    expect(m.size).toBe(3);
    const s = start(objects, 4);
    act(s, { move: new Vector3(1, 1, -1) });
    expect(s.state.objects.map((o) => o.pos)).toEqual([[-2, 1, 3], [2, 1, 3], [-2, 1, -3], [2, 1, -3]]);
  });
  it('부모를 정하면 짝은 짝의 부모에게 붙는다', () => {
    let list: Obj[] = made().map((o) => ({ ...o, parent: undefined }));
    list = setParent(list, new Set([3]), 2);
    expect(get(list, '오른손').parent).toBe(get(list, '오른팔').id);
    list = setParent(list, new Set([2]), 1);
    expect(get(list, '오른팔').parent).toBe(1);
    expect(get(setParent(list, new Set([2]), undefined), '오른팔').parent).toBeUndefined();
  });
});

describe('합치기와 분리', () => {
  it('합쳐도 자리와 부피가 그대로다. 뒤집힌 것도 바깥을 향한다', () => {
    const list = replaceObj(body(), 3, { scale: [-0.5, 0.4, 0.3] });
    const size = (o: Obj): number => volume({ ...o.mesh, verts: world(o) }) * Math.sign(objMatrix(o).determinant());
    const [one] = combine(list, new Set([1, 2, 3]), 2);
    expect(size(one)).toBeCloseTo(list.reduce((n, o) => n + size(o), 0));
    near(world(one).slice(0, 6), world(list[1]).slice(0, 6));
    expect(one).toMatchObject({ id: 2, parent: undefined });
  });
  it('사이에 낀 자식이 있어도 고리가 생기지 않는다', () => {
    const list = [...body(), obj(4, '반지', [-1.7, 1, 0], { parent: 3 })];
    const out = combine(list, new Set([2, 4]), 4); // 왼손은 왼팔의 자식이고 반지의 부모다
    expect(ancestors(byId(out), 3)).toEqual([4, 1]);
    expect(outline(out).length).toBe(3);
  });
  it('면을 떼면 잘린 자리가 회전 중심인 자식이 되고, 합치면 돌아온다', () => {
    const cube: Mesh = PRIMITIVES.cube.make(0, 0);
    const top = String(cube.faces.findIndex((f) => faceNormal(cube, f).y > 0.9));
    const long = extrudeFaces(cube, new Set([top]));
    long.faces[+top].v.forEach((i) => (long.verts[i] = [long.verts[i][0], 2, long.verts[i][2]]));
    const up = new Set([...allElems(long, 'face')].filter((i) => +i === +top || +i >= cube.faces.length));
    const o = obj(1, '몸', [3, 0, 0], { mesh: long, scale: [2, 1, 1] });
    const [rest, piece] = separate([o], 1, up, 2);
    expect(piece).toMatchObject({ parent: 1, pos: [3, 0.5, 0] });
    expect(rest.mesh.faces.length + piece.mesh.faces.length).toBe(long.faces.length);
    expect(Math.max(...world(piece).map((p) => p[1]))).toBeCloseTo(2);
    expect(isClosed(rest.mesh)).toBe(false);
    expect(volume(combine([rest, piece], new Set([1, 2]), 1)[0].mesh)).toBeCloseTo(volume(long));
  });
  it('짝이 있는 것을 합치거나 떼면 연결이 끊긴다', () => {
    const list = mirrorCopy(body(), new Set([2]), [0]).objects;
    expect(matesOf(combine(list, new Set([1, 2]), 2), get(combine(list, new Set([1, 2]), 2), '왼팔'))).toEqual([]);
    expect(separate(list, 2, new Set(['0']), 9).find((o) => o.id === 2)!.pair).toBeUndefined();
  });
});

describe('값 고정', () => {
  const ALL = ['pos', 'rot', 'scale'] as const;
  const deltas = [{ move: new Vector3(1, 2, 3) }, { turn: turn(1, 2, 0, 70) }, { scale: new Vector3(3, 1, 0.5) }, { scale: new Vector3(-1, 1, 1) }];
  const pick: (typeof ALL)[number][][] = [['pos'], ['rot'], ['scale'], ['rot', 'scale'], [...ALL]];

  it('고정한 값은 그대로이고, 보이는 모습은 고정하지 않았을 때와 같다. 짝은 거울상으로 남는다', () => {
    const made = mirrorCopy(body(), new Set([2]), [0]).objects;
    for (const sel of [[1], [2], [1, 2]])
      for (const d of deltas)
        for (const keep of pick) {
          const [plain, kept] = [start(made, ...sel), start(made, ...sel)];
          act(plain, d);
          act(kept, d, false, new Set(keep));
          const [left, right] = ['왼팔', '오른팔'].map((n) => get(kept.state.objects, n).mesh.verts);
          near(over(left), right);
          kept.state.objects.forEach((o, i) => {
            near(world(o), world(plain.state.objects[i]));
            if (o.id === sel[0] || (sel[0] === 2 && o.name === '오른팔')) for (const k of ALL) if (keep.includes(k)) expect(o[k].every((n, c) => n === made[i][k][c])).toBe(true);
          });
        }
  });
  it('뒤집어 키워도 면의 안팎이 그대로이고, 네 번 90도 돌리면 제자리다', () => {
    const s = start([obj(1, '뿔', [0, 0, 0])], 1);
    const first = s.state.objects[0].mesh;
    act(s, { scale: new Vector3(-1, 1, 1) }, false, new Set(['scale']));
    expect(volume(s.state.objects[0].mesh)).toBeCloseTo(volume(first), 6);
    s.step(-1);
    for (let i = 0; i < 4; i++) act(s, { turn: turn(1, 0, 0, 90) }, false, new Set(['rot']));
    near(s.state.objects[0].mesh.verts, first.verts);
    expect(s.state.objects[0].rot).toEqual([0, 0, 0]);
  });
});

it('부모를 숨기면 자식도 안 보이고, 다시 켜면 따로 숨긴 것만 빼고 돌아온다', () => {
  const s = new Store();
  const o = (id: number, parent?: number): Obj => ({ id, name: `${id}`, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: PRIMITIVES.cube.make(0, 0), parent });
  s.reset([o(1), o(2, 1), o(3, 2), o(4)]);
  const seen = (): number[] => visibleObjs(s.state.objects).map((x) => x.id);
  s.setHidden(2, true);
  s.select({ sel: new Set([1, 4]) });
  s.setHidden(1, true);
  expect(seen()).toEqual([4]);
  expect([...s.state.sel]).toEqual([4]);
  s.setHidden(1, false);
  expect(seen()).toEqual([1, 4]);
  s.setHidden(2, false);
  s.select({ sel: new Set([3]), edit: 3 });
  s.setHidden(1, true);
  expect([s.state.edit, s.state.sel.size]).toEqual([null, 0]);
});
