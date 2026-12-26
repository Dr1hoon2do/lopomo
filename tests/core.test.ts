import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { allElems, convertElems, deleteElems, elemVerts, extrudeEdges, extrudeFaces, faceNormal, triangulate, type Mesh, type V3 } from '../src/core/mesh';
import { PRIMITIVES } from '../src/core/primitives';
import { Store, type Obj } from '../src/core/store';
import { applyDelta, pivotOf } from '../src/core/transform';
import { isClosed, volume } from './helpers';

const cube = (): Mesh => PRIMITIVES.cube.make(0, 0xff0000);
const obj = (mesh: Mesh, patch: Partial<Obj> = {}): Obj => ({ id: 1, name: 'a', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh, ...patch });
const move = (x: number, y: number, z: number) => ({ move: new Vector3(x, y, z), turn: new Quaternion(), scale: new Vector3(1, 1, 1) });
const topFace = (m: Mesh): string => String(m.faces.findIndex((f) => faceNormal(m, f).y > 0.9));

describe('기본 도형', () => {
  for (const [id, p] of Object.entries(PRIMITIVES).filter(([id]) => id !== 'plane'))
    for (const n of [3, 4, 8, 13])
      it(`${id} (${n}) 는 닫혀 있고 면이 바깥을 향한다`, () => {
        const m = p.make(n, 0);
        expect(isClosed(m)).toBe(true);
        expect(volume(m)).toBeGreaterThan(0.05);
      });
  it('평면은 위를 본다', () => expect(faceNormal(PRIMITIVES.plane.make(0, 0), PRIMITIVES.plane.make(0, 0).faces[0]).y).toBe(1));
});

describe('편집 연산', () => {
  it('오목한 면도 방향과 넓이를 지키며 나눈다', () => {
    const L: V3[] = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
    for (const v of [[0, 1, 2, 3, 4, 5], [5, 4, 3, 2, 1, 0]])
      for (const turn of [(p: V3): V3 => p, (p: V3): V3 => [p[2], p[0], p[1]], (p: V3): V3 => [p[1], p[2], p[0]]]) {
        const m: Mesh = { verts: L.map(turn), faces: [{ v, color: 0 }] };
        const n = faceNormal(m, m.faces[0]);
        const areas = triangulate(m, m.faces[0]).map(([a, b, c]) => {
          const p = new Vector3(...m.verts[a]);
          return new Vector3(...m.verts[b]).sub(p).cross(new Vector3(...m.verts[c]).sub(p)).dot(n) / 2;
        });
        expect(Math.min(...areas)).toBeGreaterThan(0);
        expect(areas.reduce((a, b) => a + b)).toBeCloseTo(3);
      }
  });

  it('면을 돌출해 옮기면 부피가 그만큼 는다', () => {
    const m = extrudeFaces(cube(), new Set([topFace(cube())]));
    const s = applyDelta({ objects: [obj(m)], sel: new Set([1]), edit: 1, mode: 'face', elems: new Set([topFace(cube())]) }, new Vector3(), move(0, 2, 0));
    expect(m.verts.length).toBe(12);
    expect(isClosed(m)).toBe(true);
    expect(volume(s.objects[0].mesh)).toBeCloseTo(3);
  });

  it('이웃한 두 면은 한 덩어리로 돌출된다', () => {
    const m = extrudeFaces(cube(), new Set(['0', '2']));
    expect(isClosed(m)).toBe(true);
    expect(m.faces.length).toBe(6 + 6);
  });

  it('평면을 돌출하면 속이 찬 상자가 된다', () => {
    const m = extrudeFaces(PRIMITIVES.plane.make(0, 0), new Set(['0']));
    for (const i of elemVerts(m, 'face', new Set(['0']))) m.verts[i][1] += 1;
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeCloseTo(1);
  });

  it('선 돌출은 이웃 면과 앞뒤가 맞는다', () => {
    const { mesh, elems } = extrudeEdges(PRIMITIVES.plane.make(0, 0), new Set(['0_1']));
    for (const i of elemVerts(mesh, 'edge', elems)) mesh.verts[i][2] += 1;
    expect(mesh.faces.map((f) => faceNormal(mesh, f).y)).toEqual([1, 1]);
  });

  it('지우면 안 쓰는 점도 사라진다', () => {
    expect(deleteElems(cube(), 'vert', new Set(['0']))).toMatchObject({ verts: { length: 7 }, faces: { length: 3 } });
    expect(deleteElems(cube(), 'face', allElems(cube(), 'face')).verts).toEqual([]);
  });

  it('선택 단위를 바꾼다', () => {
    const m = cube();
    const verts = convertElems(m, 'face', 'vert', new Set(['0']));
    expect(verts.size).toBe(4);
    expect(convertElems(m, 'vert', 'edge', verts).size).toBe(4);
    expect(convertElems(m, 'vert', 'face', verts)).toEqual(new Set(['0']));
    // 마주 보는 두 변의 점을 모두 골랐어도 선 모드에서는 그 사이 면을 고른 것이 아니다
    expect(convertElems(m, 'edge', 'face', new Set(['1_3', '5_7'])).size).toBe(0);
  });
});

describe('변형과 실행 취소', () => {
  it('돌고 늘어난 오브젝트에서도 점이 월드 축으로 움직인다', () => {
    const o = obj(cube(), { pos: [5, 0, 0], rot: [0.3, 1, -0.4], scale: [2, 1, -3] });
    const s = { objects: [o], sel: new Set([1]), edit: 1, mode: 'vert' as const, elems: new Set(['3']) };
    const before = pivotOf(s)!;
    expect(pivotOf(applyDelta(s, before, move(1, 2, 3)))!.sub(before).toArray().map((n) => +n.toFixed(6))).toEqual([1, 2, 3]);
  });

  it('되돌리고 다시 하고, 임시 모습은 기록에 남지 않는다', () => {
    const st = new Store();
    st.commit({ objects: [obj(cube())] });
    st.preview({ ...st.state, objects: [] });
    st.revert();
    expect(st.state.objects.length).toBe(1);
    st.step(-1);
    expect(st.state.objects.length).toBe(0);
    st.step(1);
    expect(st.state.objects.length).toBe(1);
    expect(st.canRedo).toBe(false);
  });
});
