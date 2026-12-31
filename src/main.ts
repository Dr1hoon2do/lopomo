/** 시작점: 화면·패널·입력을 묶고 명령을 실행한다 */
import { Box3, Matrix3, MathUtils, TOUCH, Vector2, Vector3 } from 'three';
import { bevel } from './core/bevel';
import { splitEdges, subdivideFaces } from './core/cut';
import { removeElems } from './core/dissolve';
import { allElems, convertElems, edgeKey, edgeVerts, elemVerts, extrudeEdges, extrudeFaces, faceNormal, paintFaces, triCount, type ElemMode, type Mesh, type V3 } from './core/mesh';
import { join } from './core/join';
import { spread } from './core/layout';
import { selectLoops } from './core/loop';
import { mergeVerts } from './core/merge';
import { combine, separate } from './core/combine';
import { isSymmetric, lead, pairExtruded, symmetrize, twins, type Axes, type Axis } from './core/mirror';
import { clearFaces, keepUv, painted, relayout } from './core/paint';
import { matesOf, mirrorCopy, moveOrigin, setParent } from './core/pair';
import { PRIMITIVES } from './core/primitives';
import { replaceObj, Store, type Obj, type State } from './core/store';
import { applyDelta, pivotOf } from './core/transform';
import { copyTree, objMatrix, removeObjs, tops, visibleObjs } from './core/tree';
import { loadAuto, saveAuto } from './io/autosave';
import { exportAs, IMPORT_TYPES, importFiles, MAX_TRIS, type ExportFormat } from './io/formats';
import { fromProject, toProject } from './io/project';
import { inClaude, saveFiles } from './io/save';
import { $, icon, Panels } from './ui/panels';
import { initReduce } from './ui/reduce';
import { initRefs } from './ui/refs';
import { initSettings } from './ui/settings';
import { Brush, type Tool } from './view/brush';
import { Modal, SNAP } from './view/modal';
import { Painter, type PaintTool } from './view/painter';
import { Plan } from './view/plan';
import { View } from './view/view';

const store = new Store();
const canvas = $<HTMLCanvasElement>('canvas');
const view = new View(canvas);
let modalText: string | null = null;
const live = (t: string | null): void => {
  modalText = t;
  showStatus();
};
const modal = new Modal(store, view, $('shield'), $('modal-bar'), live);
const brush = new Brush(store, view, $('ring'), live, (t) => toast(t));
const painter = new Painter(store, view, $('ring'), (color) => {
  panels.color = color;
  setPaintTool('brush'); // 뽑은 색으로 바로 칠하게 한다
});
const plan = new Plan($<HTMLCanvasElement>('plan'), painter, () => (store.active ? painter.lay(store.active) : null));
const panels = new Panels(store, view, brush, painter, paint);

// ── 알림과 상태 줄 ──────────────────────────────────────────

let toastTimer = 0;
function toast(text: string, error = false, ms = error ? 8000 : 3000): void {
  $('toast').textContent = text;
  $('toast').className = error ? 'error' : '';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($('toast').textContent = ''), ms);
}
const fail = (what: string, e: unknown): void => {
  console.error(e);
  toast(`${what}: ${e instanceof Error ? e.message : String(e)}`, true);
};

const touchFirst = matchMedia('(pointer: coarse)').matches;
const HINTS: Record<Tool, string> = { grab: '', smooth: '', reduce: '', cut: '선 가까이를 누른 채 끌고, 떼면 선이 들어갑니다' };
function showStatus(): void {
  const s = store.state;
  $('status').classList.toggle('live', modalText !== null);
  const kind = { vert: '점', edge: '선', face: '면' }[s.mode];
  $('status').textContent =
    painter.on ? ''
    : brush.active ? modalText ?? HINTS[brush.tool]
    : store.origin && modalText === null ? '회전 중심 옮기는 중'
    : touchFirst ? modalText ?? (s.edit !== null ? `${kind} ${s.elems.size}개` : s.sel.size ? `${s.sel.size}개 선택` : '')
    : modalText !== null ? `${modalText}    X Y Z 축 고정, 숫자 입력, Ctrl 눈금 맞춤, 클릭 확정, Esc 취소`
    : s.edit !== null ? `${kind} ${s.elems.size}개 선택. G 이동, R 회전, S 크기, E 돌출, X 삭제, Tab 편집 끝내기`
    : s.sel.size ? `오브젝트 ${s.sel.size}개 선택. G 이동, R 회전, S 크기, Shift+D 복제, X 삭제, Tab 편집`
    : '클릭해서 선택하고, 오른쪽 버튼을 끌어 시점을 돌립니다.';
}

// ── 자동 저장 ──────────────────────────────────────────────

let autosave = true;
let saveTimer = 0;
function queueSave(): void {
  clearTimeout(saveTimer);
  if (autosave) saveTimer = window.setTimeout(saveNow, 500);
}
let saving = Promise.resolve(true);
/** 저장했으면 true */
function saveNow(): Promise<boolean> {
  clearTimeout(saveTimer);
  saveTimer = 0;
  return (saving = saveAuto(toProject(store.state.objects)).then(
    () => true,
    (e) => (fail('자동 저장을 못 했습니다. 프로젝트 저장으로 파일에 남겨 주세요', e), false),
  ));
}
/** 새로 열어도 되게 남은 저장을 마친다. 바꾼 것이 없으면 쓰지 않는다: 뒤에 남은 창이 다른 창의 새 작업을 덮으면 안 된다 */
const settle = async (): Promise<boolean> => autosave && (saveTimer ? saveNow() : saving);
addEventListener('visibilitychange', () => {
  if (document.hidden && saveTimer) void saveNow();
});

store.onChange((saved) => {
  if (saved) queueSave();
  if (brush.active && !brush.busy && store.state.elems.size) return store.select({ elems: new Set() }); // 실행 취소 등으로 선택이 돌아와도 브러시는 쓰지 않는다
  if (painter.on && store.state.edit !== null) painter.on = painter.flat = view.bare = false; // 실행 취소로 편집하던 때로 돌아갔다
  view.sync(store.state, store.sym);
  if (painter.flat) plan.queue();
  panels.sync();
  showStatus();
});

// ── 명령 ──────────────────────────────────────────────────

function add(shape: string): void {
  const p = PRIMITIVES[shape];
  const sides = Math.min(64, Math.max(3, Math.round($<HTMLInputElement>('sides').valueAsNumber) || 8));
  const o: Obj = { id: store.nextId(), name: p.name, pos: [0, shape === 'plane' ? 0 : 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: p.make(sides, panels.color) };
  store.commit({ objects: [...store.state.objects, o], sel: new Set([o.id]), edit: null, elems: new Set() });
}

function setPaint(on: boolean): void {
  painter.on = view.bare = on;
  if (!on) painter.flat = false;
  store.origin = false;
  store.select({ edit: null, elems: new Set() });
}

function setPaintTool(tool: PaintTool): void {
  painter.tool = tool;
  painter.color = panels.color;
  panels.sync();
}

/** 도면은 하나씩 편다. 고른 것이 없으면 처음 것 */
function setPlan(on: boolean): void {
  painter.flat = on;
  if (on && !store.active) store.select({ sel: new Set(visibleObjs(store.state.objects).slice(0, 1).map((o) => o.id)) });
  panels.sync(); // 도면이 보여야 크기를 안다
  if (on) plan.fit();
}

function paint(): void {
  if (painter.on) return setPaintTool('brush');
  const s = store.state;
  const color = panels.color;
  const fill = (x: Obj, faces: ReadonlySet<string>): Partial<Obj> => ({ mesh: paintFaces(x.mesh, faces, color), ...(x.paint && { paint: clearFaces(x.paint, x.mesh, faces) }) });
  const o = store.editing;
  if (o) {
    const faces = store.withTwins(o.mesh, 'face', convertElems(o.mesh, s.mode, 'face', s.elems));
    if (faces.size) store.commit({ objects: replaceObj(s.objects, o.id, fill(o, faces)) });
    else if (s.elems.size) toast('색은 면에 칠합니다. 면을 이루는 점이나 선을 모두 고르거나 면 선택으로 바꾸세요.');
  } else if (s.sel.size) store.commit({ objects: s.objects.map((x) => (s.sel.has(x.id) ? { ...x, ...fill(x, allElems(x.mesh, 'face')) } : x)) });
}

function setEdit(on: boolean): void {
  painter.on = painter.flat = view.bare = false;
  const o = store.active;
  if (on && o) store.select({ edit: o.id, sel: new Set([o.id]), elems: new Set() });
  else if (!on) store.select({ edit: null, elems: new Set() });
}

function setMode(mode: ElemMode): void {
  const o = store.editing;
  brush.on = false;
  if (o) store.select({ mode, elems: convertElems(o.mesh, store.state.mode, mode, store.state.elems) });
}

function toggleBrush(): void {
  const o = store.editing;
  if (!o) return;
  brush.on = !brush.on;
  store.select({ mode: brush.on ? brush.mode : 'vert', elems: new Set() });
  if (brush.on && o.mesh.verts.length < 20) toast('점이 적어서 모서리만 움직입니다. 나누기를 한두 번 누르면 부드럽게 휘어집니다.');
}

function setBrush(tool: Tool): void {
  brush.tool = tool;
  store.select({ mode: brush.mode, elems: new Set() });
  if (tool === 'reduce') void brush.load().catch((e) => fail('줄이기를 불러오지 못했습니다', e));
  panels.sync();
  showStatus();
}

const MAX_FACES = 8000; // 이보다 많으면 휴대폰에서 끊긴다
function subdivide(): void {
  const s = store.state;
  const o = store.editing;
  if (!o) return;
  const picked = convertElems(o.mesh, s.mode, 'face', s.elems);
  if (s.elems.size && !picked.size) return toast('나누려면 면을 고르세요. 아무것도 고르지 않으면 전체를 나눕니다.');
  const { mesh, from } = subdivideFaces(o.mesh, picked.size ? store.withTwins(o.mesh, 'face', picked) : allElems(o.mesh, 'face'));
  if (mesh.faces.length > MAX_FACES) return toast('면이 너무 많아져서 더 나누지 않았습니다.');
  const elems = new Set(from.flatMap((f, i) => (picked.has(String(f)) ? [String(i)] : [])));
  store.commit({ objects: replaceObj(s.objects, o.id, { mesh }), mode: picked.size ? 'face' : s.mode, elems });
  if (!picked.size) toast(`전체를 면 ${mesh.faces.length}개로 나눴습니다.`);
}

function bevelPicked(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const b = bevel(o.mesh, s.mode, store.withTwins(o.mesh, s.mode, s.elems));
  if (!b) return toast('깎을 모서리가 없습니다. 두 면이 만나는 선을 고르세요.');
  if (b.at(b.max).mesh.faces.length > MAX_FACES) return toast('면이 너무 많아져서 깎지 않았습니다. 일부만 골라 보세요.');
  const size = Math.cbrt(Math.abs(o.scale[0] * o.scale[1] * o.scale[2])); // 폭은 눈에 보이는 크기로 잰다
  modal.startWidth({
    name: '베벨',
    start: b.max * size * 0.25,
    max: b.max * size,
    make: (width) => {
      const { mesh, made } = b.at(width / size);
      return { ...s, objects: replaceObj(s.objects, o.id, { mesh }), mode: 'face', elems: made };
    },
  });
}

function merge(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const picked = elemVerts(o.mesh, s.mode, s.elems);
  if (picked.size < 2) return toast('병합할 점을 둘 이상 고르세요. 여러 개나 상자를 켜면 한 번에 고를 수 있습니다.');
  const { mesh, at } = mergeVerts(o.mesh, picked, store.sym);
  if (!mesh.faces.length) return toast('모두 한 점으로 모으면 모양이 사라집니다. 일부만 고르세요.');
  store.commit({ objects: replaceObj(s.objects, o.id, { mesh }), mode: 'vert', elems: new Set(at < 0 ? [] : [String(at)]) });
}

function joinPicked(): void {
  const s = store.state;
  const o = store.editing;
  if (!o) return;
  if (s.mode === 'face' || !s.elems.size) return toast('점이나 선으로 바꿔서 이을 것을 고르세요. 구멍은 둘레의 선 하나만 고르면 메워집니다.');
  const mesh = join(o.mesh, s.mode, s.elems, store.sym);
  if (!mesh) return toast(s.elems.size === 1 ? '구멍 둘레의 선 하나, 또는 점을 둘 이상 고르세요.' : '여기는 이을 수 없습니다. 같은 면이나 같은 구멍에 있는 점, 또는 뚫린 곳의 선을 고르세요.');
  store.commit({ objects: replaceObj(s.objects, o.id, { mesh }) });
}

function addPoints(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const picked = convertElems(o.mesh, s.mode, 'edge', s.elems);
  if (!picked.size) return toast('점을 넣을 선을 고르세요. 선으로 이어진 점 둘을 골라도 됩니다.');
  const { mesh, made } = splitEdges(o.mesh, store.withTwins(o.mesh, 'edge', picked));
  store.commit({ objects: replaceObj(s.objects, o.id, { mesh }), mode: 'vert', elems: new Set([...picked].map((k) => String(made.get(k)))) });
}

function pickLoop(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const mat = objMatrix(o);
  const world = { ...o.mesh, verts: o.mesh.verts.map((v) => new Vector3(...v).applyMatrix4(mat).toArray()) };
  const elems = selectLoops(world, s.mode, s.elems);
  if (elems.size === s.elems.size) return toast('여기서 이어지는 줄을 찾지 못했습니다. 가로로 이어진 선을 골라 보세요.');
  store.select({ elems });
}

/** 거울상을 함께 골랐을 때 + 쪽 면인가 */
function leads(m: Mesh, face: string, picked: ReadonlySet<string>): boolean {
  const at = (i: string): V3 => [0, 1, 2].map((c) => m.faces[+i].v.reduce((n, v) => n + m.verts[v][c], 0)) as V3;
  return ![...twins(m, 'face', new Set([face]), store.sym)].some((i) => picked.has(i) && lead(at(face), at(i), store.sym) < 0);
}

function extrude(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const faces = convertElems(o.mesh, s.mode, 'face', s.elems);
  if (faces.size) {
    // 양쪽 짝을 다 골랐으면 + 쪽 면의 방향으로 뽑는다 (둘을 더하면 서로 지워진다)
    const dir = [...faces].filter((i) => leads(o.mesh, i, faces)).reduce((n, i) => n.add(faceNormal(o.mesh, o.mesh.faces[+i])), new Vector3()).applyMatrix3(new Matrix3().getNormalMatrix(objMatrix(o))).normalize();
    const all = store.withTwins(o.mesh, 'face', faces);
    const mesh = extrudeFaces(o.mesh, all);
    pairExtruded(o.mesh, mesh, store.sym, new Map([...all].flatMap((i) => o.mesh.faces[+i].v.map((v, k) => [v, mesh.faces[+i].v[k]] as const))));
    modal.start('move', { ...s, objects: replaceObj(s.objects, o.id, { mesh }), mode: 'face', elems: faces }, dir);
    return;
  }
  const edges = convertElems(o.mesh, s.mode, 'edge', s.elems);
  if (!edges.size) return toast('점 하나는 돌출할 수 없습니다. 선이나 면을 고르세요.');
  const mesh = extrudeEdges(o.mesh, store.withTwins(o.mesh, 'edge', edges));
  const made = new Map(mesh.faces.slice(o.mesh.faces.length).flatMap(({ v: [a, b, b2, a2] }) => [[a, a2], [b, b2]] as const));
  pairExtruded(o.mesh, mesh, store.sym, made);
  const elems = new Set([...edges].map((e) => edgeKey(...(edgeVerts(e).map((v) => made.get(v)!) as [number, number]))));
  modal.start('move', { ...s, objects: replaceObj(s.objects, o.id, { mesh }), mode: 'edge', elems });
}

function duplicate(): void {
  const s = store.state;
  if (s.edit !== null || !s.sel.size) return;
  const { copies, top } = copyTree(s.objects, s.sel, store.nextId());
  store.origin = false;
  modal.start('move', { ...s, objects: [...s.objects, ...copies], sel: top });
}

const SIDES = ['오른쪽', '위쪽', '앞쪽'];

function toggleSym(axis: Axis): void {
  const on = !store.sym.includes(axis);
  store.setSym(([0, 1, 2] as const).filter((i) => (i === axis ? on : store.sym.includes(i))));
  if (!on) return;
  const o = store.editing ?? store.active;
  if (o && !isSymmetric(o.mesh, axis)) toast('모양이 대칭이 아니라서 짝이 있는 부분만 함께 바뀝니다. 대칭 메뉴에서 모양을 맞출 수 있습니다.');
}

/** 메뉴의 맞추기와 복제가 쓸 축. 켠 것이 없으면 좌우 */
const symAxes = (): Axes => (store.sym.length ? store.sym : [0]);

function makeSymmetric(): void {
  const o = store.editing ?? store.active;
  if (!o) return;
  const axes = symAxes();
  const from = axes.map((i) => SIDES[i]).join(', ');
  const mesh = axes.reduce(symmetrize, o.mesh);
  if (!mesh.faces.length) return toast(`${from} 절반에 면이 없어서 맞출 수 없습니다.`);
  // 양쪽이 그림의 같은 자리를 쓰면 한쪽만 칠할 수 없으므로 자리를 나눈다
  const look = painted(o) ? relayout(keepUv(o.mesh, mesh, o.paint), o.scale, () => o.paint) : { mesh };
  store.commit({ objects: replaceObj(store.state.objects, o.id, look), elems: new Set() });
  store.setSym(axes);
  toast(`${from} 모양을 반대쪽에 그대로 옮겼습니다.`);
}

function mirrorPicked(): void {
  const s = store.state;
  const { objects, made, had } = mirrorCopy(s.objects, s.sel, symAxes());
  if (made.size) store.commit({ objects, sel: made });
  else toast(had ? '이미 건너편에 짝이 있습니다.' : '가운데에 있으면 복제해도 겹칩니다. 먼저 옆으로 옮기세요.');
}

function unpair(): void {
  const s = store.state;
  store.commit({ objects: s.objects.map((o) => (s.sel.has(o.id) ? { ...o, pair: undefined } : o)) });
}

function combinePicked(): void {
  const s = store.state;
  const into = store.active;
  if (s.edit !== null || !into || s.sel.size < 2) return;
  const cut = s.objects.some((o) => s.sel.has(o.id) && matesOf(s.objects, o).length);
  store.commit({ objects: combine(s.objects, s.sel, into.id), sel: new Set([into.id]) });
  toast(`${s.sel.size}개를 하나로 합쳤습니다.${cut ? ' 짝 연결은 끊었습니다.' : ''}`);
}

function separatePicked(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const picked = convertElems(o.mesh, s.mode, 'face', s.elems);
  if (!picked.size) return toast('떼어낼 면을 고르세요.');
  const faces = store.withTwins(o.mesh, 'face', picked);
  if (faces.size === o.mesh.faces.length) return toast('전체를 떼어낼 수는 없습니다. 일부만 고르세요.');
  const id = store.nextId();
  const cut = matesOf(s.objects, o).length > 0;
  store.commit({ objects: separate(s.objects, o.id, faces, id), sel: new Set([id]), edit: null, elems: new Set() });
  toast(`따로 떼어 ${o.name}에 붙여 두었습니다.${cut ? ' 짝 연결은 끊었습니다.' : ''}`);
}

/** 회전 중심을 모양의 한가운데나 편집에서 고른 곳으로 */
function originTo(picked: boolean): void {
  const s = store.state;
  const list = store.editing ? [store.editing] : tops(s.objects, s.sel);
  let { objects } = s;
  for (const o of list) {
    const at = picked ? pivotOf(s) : new Box3().setFromPoints(o.mesh.verts.map((v) => new Vector3(...v))).getCenter(new Vector3()).applyMatrix4(objMatrix(o));
    if (at) objects = moveOrigin(objects, o.id, at.toArray());
  }
  if (objects !== s.objects) store.commit({ objects });
}

function remove(): void {
  const s = store.state;
  const o = store.editing;
  if (!o) {
    if (s.sel.size) store.commit({ objects: removeObjs(s.objects, s.sel), sel: new Set() });
    return;
  }
  if (!s.elems.size) return;
  const mesh = removeElems(o.mesh, s.mode, store.withTwins(o.mesh, s.mode, s.elems));
  if (s.mode === 'edge' && mesh.faces.length === o.mesh.faces.length) return toast('이 선들은 지우면 면이 이어지지 않아서 그대로 두었습니다. 조금씩 나눠서 지워 보세요.');
  if (mesh.faces.length) store.commit({ objects: replaceObj(s.objects, o.id, { mesh }), elems: new Set() });
  else store.commit({ objects: removeObjs(s.objects, new Set([o.id])), sel: new Set(), edit: null, elems: new Set() });
}

function selectAll(on: boolean): void {
  const s = store.state;
  const o = store.editing;
  if (o) store.select({ elems: on ? allElems(o.mesh, s.mode) : new Set() });
  else store.select({ sel: new Set(on ? visibleObjs(s.objects).map((x) => x.id) : []) });
}

async function exportModel(format: ExportFormat): Promise<void> {
  if (!store.state.objects.length) return toast('내보낼 오브젝트가 없습니다.');
  try {
    const name = await saveFiles(await exportAs(format, store.state.objects, 'model'), `model-${format}`);
    const hidden = store.state.objects.length - visibleObjs(store.state.objects).length;
    if (name) toast(`${name} 파일로 내보냈습니다.${hidden ? ` 숨긴 오브젝트 ${hidden}개도 들어 있습니다.` : ''}`);
  } catch (e) {
    fail('내보내지 못했습니다', e);
  }
}

async function saveProject(): Promise<void> {
  try {
    const name = await saveFiles([{ name: 'model.lopomo.json', data: toProject(store.state.objects) }], 'model');
    if (name) toast(`${name} 파일로 저장했습니다.`);
  } catch (e) {
    fail('저장하지 못했습니다', e);
  }
}

async function openFiles(files: File[]): Promise<void> {
  if (!files.length || modal.active) return;
  try {
    const project = files.find((f) => /\.json$/i.test(f.name));
    if (project) {
      const objects = fromProject(await project.text());
      store.commit({ objects, sel: new Set(), edit: null, elems: new Set() });
      toast('프로젝트를 열었습니다. 이전 작업은 실행 취소로 돌아갑니다.');
    } else {
      const { models, skipped, failed, reduced } = await importFiles(files, 0, (n, all) => toast(`모델을 불러오는 중…${all > 1 ? ` ${n}/${all}` : ''}`, false, 60000));
      const first = store.nextId(); // 불러오는 사이에 오브젝트가 늘었을 수 있어 번호는 이제 정한다
      const added = (models.length > 1 ? spread(models) : models[0]).map((o) => ({ ...o, id: o.id + first, parent: o.parent === undefined ? undefined : o.parent + first }));
      store.commit({ objects: [...store.state.objects, ...added], sel: new Set(added.map((o) => o.id)), edit: null, elems: new Set() });
      const text = [models.length > 1 ? `모델 ${models.length}개를 불러왔습니다.` : `오브젝트 ${added.length}개를 불러왔습니다.`];
      if (reduced) text.push(`면이 너무 많아 ${MAX_TRIS / 10000}만 개로 줄였습니다.`);
      if (skipped) text.push(`이름이 같은 파일 ${skipped}개는 뺐습니다.`);
      if (failed.length) text.push(`열지 못한 파일: ${failed.slice(0, 3).map((f) => f.name).join(', ')}${failed.length > 3 ? ` 외 ${failed.length - 3}개` : ''}`);
      toast(text.join(' '), failed.length > 0, text.length > 1 ? 8000 : 3000);
      if (added.some((o) => triCount(o.mesh) > 20000)) openReduce();
    }
    view.frame();
  } catch (e) {
    fail('파일을 열지 못했습니다', e);
  }
}

function choose(accept: string, multiple: boolean, folder = false): void {
  const picker = $<HTMLInputElement>('picker');
  // 휴대폰은 fbx, glb 같은 확장자를 몰라서 고를 수 없게 흐려 놓는다. 가리지 않고 받아 열 때 확인한다
  Object.assign(picker, { accept: touchFirst || folder ? '' : accept, multiple, webkitdirectory: folder, value: '' });
  picker.click();
}
$<HTMLInputElement>('picker').onchange = (e) => {
  const { files, webkitdirectory } = e.target as HTMLInputElement;
  if (webkitdirectory) openFolder([...files!]);
  else void openFiles([...files!]);
};
// 안드로이드의 선택 창은 최근 날짜의 파일만 먼저 보여 준다. 압축을 푼 모델은 만든 날짜가 옛날이라 빠진다. 시작 위치는 웹에서 정할 수 없다
$('picker').addEventListener('cancel', () => {
  if (/Android/.test(navigator.userAgent)) toast('찾는 파일이 안 보였다면, 선택 창 왼쪽 위 ☰ 에서 다운로드를 눌러 보세요.', false, 8000);
});
/** 선택 창에서 찾아 들어가는 대신 폴더째 받아 모델을 찾는다 */
function openFolder(all: File[]): void {
  const models = all.filter((f) => /\.(glb|gltf|fbx|obj|stl|zip)$/i.test(f.name));
  const mtls = all.filter((f) => /\.mtl$/i.test(f.name));
  const load = (picked: File[]): void => void openFiles([...picked, ...mtls]);
  if (!models.length) return toast('이 폴더에 모델 파일이 없습니다.', true);
  if (models.length === 1) return load(models);
  $('found').replaceChildren(
    ...[models, ...models.map((f) => [f])].map((picked, i) => {
      const b = document.createElement('button');
      b.textContent = i ? picked[0].name : '전부 불러오기';
      b.onclick = () => {
        $('found').hidePopover();
        load(picked);
      };
      return b;
    }),
  );
  $('found').showPopover();
}
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  void openFiles([...(e.dataTransfer?.files ?? [])]);
});

function setTool(mode: 'translate' | 'rotate' | 'scale'): void {
  if (mode !== 'translate') store.origin = false; // 중심은 옮기기만 한다
  view.gizmo.setMode(mode);
  view.sync(store.state, store.sym);
  panels.sync();
  showStatus();
}

const COMMANDS: Record<string, () => void> = {
  object: () => setEdit(false),
  edit: () => setEdit(true),
  paint: () => setPaint(!painter.on),
  'paint-brush': () => setPaintTool('brush'),
  'paint-erase': () => setPaintTool('erase'),
  'paint-pick': () => setPaintTool('pick'),
  'plan-off': () => setPlan(false),
  'plan-on': () => setPlan(true),
  'plan-again': () => painter.layAgain(),
  vert: () => setMode('vert'),
  edge: () => setMode('edge'),
  face: () => setMode('face'),
  undo: () => store.step(-1),
  redo: () => store.step(1),
  new: () => {
    store.commit({ objects: [], sel: new Set(), edit: null, elems: new Set() });
    toast('새로 시작합니다. 이전 작업은 실행 취소로 돌아갑니다.');
  },
  open: () => choose('.json', false),
  save: () => void saveProject(),
  import: () => choose(IMPORT_TYPES, true),
  'import-dir': () => choose('', true, true),
  'export-glb': () => void exportModel('glb'),
  'export-fbx': () => void exportModel('fbx'),
  'export-obj': () => void exportModel('obj'),
  'export-stl': () => void exportModel('stl'),
  'tool-translate': () => setTool('translate'),
  'tool-rotate': () => setTool('rotate'),
  'tool-scale': () => setTool('scale'),
  multi: () => {
    panels.multi = !panels.multi;
    panels.sync();
  },
  box: () => {
    panels.box = !panels.box;
    panels.sync();
  },
  snap: () => {
    panels.snap = modal.snapOn = brush.snapOn = !panels.snap;
    setSnap(panels.snap);
    panels.sync();
  },
  settings: () => $('settings').showPopover(),
  refs: () => openRefs(),
  reduce: () => openReduce(),
  update: () => void checkUpdate(),
  all: () => selectAll(true),
  none: () => selectAll(false),
  'sym-x': () => toggleSym(0),
  'sym-y': () => toggleSym(1),
  'sym-z': () => toggleSym(2),
  symmetrize: makeSymmetric,
  'mirror-copy': mirrorPicked,
  unpair,
  combine: combinePicked,
  separate: separatePicked,
  'origin-move': () => {
    const on = !store.origin;
    setTool('translate');
    store.origin = on;
    panels.sync();
    showStatus();
  },
  'origin-mid': () => originTo(false),
  'origin-pick': () => originTo(true),
  brush: toggleBrush,
  'brush-grab': () => setBrush('grab'),
  'brush-smooth': () => setBrush('smooth'),
  'brush-reduce': () => setBrush('reduce'),
  'brush-cut': () => setBrush('cut'),
  subdivide,
  bevel: bevelPicked,
  merge,
  join: joinPicked,
  point: addPoints,
  loop: pickLoop,
  extrude,
  duplicate,
  delete: remove,
  frame: () => view.frame(),
  xray: () => {
    view.xray = !view.xray;
    view.sync(store.state, store.sym);
    panels.sync();
  },
  front: () => view.look(0, 0, 1),
  right: () => view.look(1, 0, 0),
  top: () => view.look(0, 1, 0),
};

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-cmd]'))
  b.addEventListener('click', () => {
    // 대칭 축은 여럿 고를 수 있어서 메뉴를 열어 둔다
    if (!b.matches('[data-cmd^=sym-]')) b.closest<HTMLElement>('[popover]')?.hidePopover();
    if (touchFirst && settings.on('names') && b.matches('nav :has(svg)')) toast(b.ariaLabel!, false, 1000); // 손가락에는 툴팁이 없어서 그림의 이름을 잠깐 보여 준다
    COMMANDS[b.dataset.cmd!]();
  });
for (const [id, p] of Object.entries(PRIMITIVES)) {
  const b = document.createElement('button');
  b.append(icon(id), p.name);
  b.onclick = () => {
    $('add-menu').hidePopover();
    add(id);
  };
  $('shapes').append(b);
}
// 조작법의 아이콘 설명은 화면에 있는 버튼에서 뽑는다
for (const b of document.querySelectorAll('header button:has(svg), nav button:has(svg)')) {
  const li = document.createElement('li');
  li.append(b.querySelector('svg')!.cloneNode(true), b.ariaLabel!);
  $('legend').append(li);
}
for (const pop of document.querySelectorAll<HTMLElement>('[popover]')) {
  pop.addEventListener('beforetoggle', () => {
    // 여는 버튼은 화면 너비에 따라 다르다. 보이는 것에 붙인다
    const r = [...document.querySelectorAll(`[popovertarget=${pop.id}]`)].map((b) => b.getBoundingClientRect()).find((q) => q.width);
    if (!r) return; // 설정은 명령으로 열고 자리도 정해져 있다
    const above = r.top > innerHeight / 2;
    Object.assign(pop.style, { top: above ? 'auto' : `${r.bottom + 6}px`, bottom: above ? `${innerHeight - r.top + 6}px` : 'auto', left: `${Math.max(8, r.left)}px` });
  });
  // 너비는 열린 뒤에야 안다. 오른쪽으로 넘치면 당긴다
  pop.addEventListener('toggle', () => {
    const over = pop.getBoundingClientRect().right - (innerWidth - 8);
    if (over > 0) pop.style.left = `${Math.max(8, parseFloat(pop.style.left) - over)}px`;
  });
}

for (const b of document.querySelectorAll<HTMLElement>('[data-modal]')) b.onclick = () => modal.key({ code: b.dataset.modal!, key: '', ctrlKey: false, metaKey: false });

$<HTMLSelectElement>('parent').onchange = (e) => {
  const { value } = e.target as HTMLSelectElement;
  store.commit({ objects: setParent(store.state.objects, store.state.sel, value ? +value : undefined) });
};

// 좁은 화면에서는 패널을 하나씩 아래 시트로 연다
const tabs = [...document.querySelectorAll<HTMLElement>('[data-tab]')];
for (const b of tabs)
  b.onclick = () => {
    const open = document.body.dataset.sheet !== b.dataset.tab;
    if (open) document.body.dataset.sheet = b.dataset.tab;
    else delete document.body.dataset.sheet;
    for (const t of tabs) t.ariaExpanded = String(open && t === b);
  };

// 크기를 바꾸는 동안 화면 가운데에 원을 보여 준다
const size = $<HTMLInputElement>('brush-size');
size.oninput = () => {
  brush.size = size.valueAsNumber;
  brush.showRing(new Vector2(canvas.clientWidth / 2, canvas.clientHeight / 2));
};
size.onchange = () => brush.showRing(null);
const paintSize = $<HTMLInputElement>('paint-size');
paintSize.oninput = () => {
  painter.size = paintSize.valueAsNumber;
  painter.showRing(new Vector2(canvas.clientWidth / 2, canvas.clientHeight / 2));
};
paintSize.onchange = () => painter.showRing(null);

// ── 키보드 ─────────────────────────────────────────────────
// 한글 입력 상태에서도 되도록 글자(key)가 아니라 자리(code)로 본다

const startModal = (kind: 'turn' | 'scale'): void => {
  store.origin = false;
  modal.start(kind);
};
const KEYS: Record<string, () => void> = {
  Digit1: COMMANDS.vert, Digit2: COMMANDS.edge, Digit3: COMMANDS.face, Digit4: COMMANDS.brush,
  Numpad1: COMMANDS.front, Numpad3: COMMANDS.right, Numpad7: COMMANDS.top,
  KeyG: () => modal.start('move'), KeyR: () => startModal('turn'), KeyS: () => startModal('scale'),
  KeyE: extrude, KeyX: remove, Delete: remove, KeyF: COMMANDS.frame, KeyA: () => selectAll(true),
  KeyM: merge, KeyJ: joinPicked, KeyL: pickLoop, KeyP: separatePicked, 'Ctrl+KeyJ': combinePicked, 'Ctrl+KeyB': bevelPicked, 'Shift+KeyD': duplicate, 'Alt+KeyA': () => selectAll(false), 'Alt+KeyZ': COMMANDS.xray,
  'Ctrl+KeyZ': COMMANDS.undo, 'Ctrl+Shift+KeyZ': COMMANDS.redo, 'Ctrl+KeyY': COMMANDS.redo,
  'Ctrl+KeyS': COMMANDS.save, 'Ctrl+KeyO': COMMANDS.open,
};
addEventListener('keydown', (e) => {
  if (modal.active) {
    e.preventDefault();
    return modal.key(e);
  }
  if (view.gizmo.dragging || brush.busy || painter.busy) return;
  const target = e.target as HTMLElement;
  if (target.matches('input, select') || document.querySelector(':popover-open')) return;
  if (e.code === 'Tab') {
    // 키보드로 버튼 사이를 옮겨 다니는 중이면 Tab 을 뺏지 않는다
    if (e.shiftKey || (target !== document.body && target !== canvas)) return;
    e.preventDefault();
    return setEdit(store.state.edit === null);
  }
  const run = KEYS[`${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`];
  if (painter.on && !/^(Ctrl|Numpad|Tab$|KeyF$)/.test(`${e.ctrlKey || e.metaKey ? 'Ctrl' : e.code}`)) return; // 옮기거나 지우는 키는 고른 것이 보이지 않아서 막는다
  if (!run || (e.repeat && !/KeyZ|KeyY/.test(e.code))) return;
  e.preventDefault();
  run();
});

// ── 마우스: 기즈모, 클릭 선택, 상자 선택 ─────────────────────

let dragBase: State | null = null;
view.gizmo.addEventListener('mouseDown', () => {
  dragBase = store.state;
  startQuat.copy(view.pivot.quaternion);
  startPos.copy(view.pivot.position);
});
const startQuat = view.pivot.quaternion.clone();
const startPos = new Vector3();
view.gizmo.addEventListener('objectChange', () => {
  if (!dragBase || !press?.far) return;
  store.preview(
    applyDelta(dragBase, startPos, {
      move: view.pivot.position.clone().sub(startPos),
      turn: view.pivot.quaternion.clone().multiply(startQuat.clone().invert()),
      scale: view.pivot.scale.clone(),
    }, store.sym, store.origin, store.keep),
  );
});
view.gizmo.addEventListener('mouseUp', () => {
  const moved = dragBase && store.state !== dragBase;
  dragBase = null;
  if (moved) store.commit({});
  view.placeGizmo(store.state);
});
for (const type of ['keydown', 'keyup', 'pointermove'] as const)
  addEventListener(type, (e) => {
    setSnap(panels.snap || e.ctrlKey || e.metaKey);
  });
function setSnap(on: boolean): void {
  view.gizmo.translationSnap = on ? SNAP.move : null;
  view.gizmo.rotationSnap = on ? SNAP.turn : null;
  view.gizmo.scaleSnap = on ? SNAP.scale : null;
}

/** 누르고 있는 자리. far: 손떨림보다 멀리 움직였다, handle: 기즈모를 잡았다 */
let press: { x: number; y: number; far: boolean; handle: boolean } | null = null;
const fingers = new Set<number>();
const local = (e: PointerEvent): { x: number; y: number } => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const rectTo = (p: { x: number; y: number }) => ({ x0: Math.min(press!.x, p.x), y0: Math.min(press!.y, p.y), x1: Math.max(press!.x, p.x), y1: Math.max(press!.y, p.y) });
const dropPress = (): void => {
  press = null;
  $('marquee').hidden = true;
};

// 끌고 난 직후의 탭을 브라우저가 스크롤 멈춤으로 삼키지 않게 하고, 두 번 탭 확대도 막는다
for (const el of [canvas, $('shield')]) el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
function releaseAll(): void {
  fingers.clear();
  dropPress();
  brush.cancel();
  painter.cancel();
  plan.release();
  view.release();
}
/** 기즈모를 잡은 손가락. 그동안 다른 손가락이 닿아도 튀지 않게 막는다 */
let grip = -1;
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const)
  canvas.addEventListener(type, (e) => view.gizmo.dragging && e.pointerId !== grip && !(type === 'pointerdown' && e.isPrimary) && e.stopImmediatePropagation(), true);
canvas.addEventListener('pointerdown', (e) => {
  if (e.isPrimary && (fingers.size || view.gizmo.dragging)) releaseAll(); // 첫 손가락인데 남은 것이 있으면 뗀 것을 놓친 것이다
  grip = e.pointerId;
  view.gizmo.enabled = !fingers.size; // 두 번째 손가락은 시점 조작이라 화살표를 잡지 않는다
}, true);
// 폰이 알림이나 홈 제스처로 터치를 가로채면 pointerup 이 오지 않기도 한다. 남은 손가락 수는 touches 가 정확하다
for (const type of ['touchend', 'touchcancel'] as const) addEventListener(type, (e) => e.touches.length || releaseAll());
addEventListener('visibilitychange', () => document.hidden && releaseAll());

// 시점 조작보다 먼저 받아서, 한 손가락이 시점을 돌릴지 정한다. 두 손가락 시점 조작은 언제나 된다
canvas.addEventListener('pointerdown', (e) => {
  const own = painter.on ? painter.down(e) : brush.active ? brush.down(e) : panels.box;
  view.orbit.touches.ONE = own ? null : TOUCH.ROTATE;
}, true);
canvas.addEventListener('pointerdown', (e) => {
  canvas.focus();
  fingers.add(e.pointerId);
  if (fingers.size > 1) {
    brush.cancel();
    painter.cancel();
  }
  if (brush.active || painter.on) return;
  if (e.button !== 0 || fingers.size > 1) return dropPress(); // 두 번째 손가락이 닿으면 시점 조작이다
  press = { ...local(e), far: false, handle: view.gizmo.dragging };
  canvas.setPointerCapture(e.pointerId);
});
// 기즈모보다 먼저 받아야 far 를 보고 움직일지 정할 수 있다
canvas.addEventListener('pointermove', (e) => {
  if (!press) return;
  const r = rectTo(local(e));
  if (Math.hypot(r.x1 - r.x0, r.y1 - r.y0) > (e.pointerType === 'mouse' ? 4 : 10)) press.far = true;
  if (!press.far || press.handle || (e.pointerType !== 'mouse' && !panels.box)) return;
  const box = $('marquee');
  box.hidden = false;
  Object.assign(box.style, { left: `${r.x0}px`, top: `${r.y0}px`, width: `${r.x1 - r.x0}px`, height: `${r.y1 - r.y0}px` });
}, true);
canvas.addEventListener('pointercancel', (e) => {
  fingers.delete(e.pointerId);
  dropPress();
});
canvas.addEventListener('pointerup', (e) => {
  fingers.delete(e.pointerId);
  if (!press || e.button !== 0) return;
  const p = local(e);
  const boxed = !$('marquee').hidden;
  const r = rectTo(p);
  const moved = press.far;
  dropPress();
  if (moved && !boxed) return; // 시점을 돌렸거나 기즈모를 끌었다
  const add = e.shiftKey || panels.multi;
  const o = store.editing;
  /** 더하는 중이면 이미 고른 것을 다시 누를 때 뺀다 */
  const merge = <T>(old: ReadonlySet<T>, hits: T[]): Set<T> => {
    const out = new Set(add ? old : []);
    if (!boxed && add && hits.length && old.has(hits[0])) out.delete(hits[0]);
    else for (const h of hits) out.add(h);
    return out;
  };
  const one = <T>(x: T | null): T[] => (x === null ? [] : [x]);
  if (o) store.select({ elems: merge(store.state.elems, boxed ? view.boxElems(o, r) : one(view.pickElem(o, p.x, p.y, e.pointerType !== 'mouse'))) });
  else store.select({ sel: merge(store.state.sel, boxed ? view.boxObjects(r) : one(view.pickObject(p.x, p.y))) });
});

// ── 설정 ──────────────────────────────────────────────────

const openRefs = initRefs(view, fail);
const openReduce = initReduce(store, view, fail);
const settings = initSettings($('settings').querySelector('form')!, (s) => {
  document.documentElement.dataset.theme = s.text('theme');
  document.querySelector('meta[name=theme-color]')!.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--card'));
  view.setLook({ bg: s.text('bg'), grid: s.on('grid'), axes: s.on('axes'), dirs: s.on('dirs'), marks: s.num('marks'), lens: s.text('lens'), refsAlways: s.on('refsAlways') });
  view.gizmo.setSize(s.num('gizmo') * (touchFirst ? 1.15 : 0.8));
  view.orbit.rotateSpeed = s.num('orbit');
  Object.assign(SNAP, { move: s.num('snapMove'), turn: MathUtils.degToRad(s.num('snapTurn')) });
  setSnap(panels.snap);
  view.sync(store.state, store.sym);
});

// ── 앱 설치와 업데이트 (PWA) ────────────────────────────────

let app: ServiceWorkerRegistration | null = null;
/** 아직 아무것도 만지지 않았으면 묻지 않고 새 버전으로 바꾼다. 만진 뒤에는 실행 취소 기록이 사라지므로 버튼으로 묻는다 */
let agreed = true;
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => (agreed = false), { once: true, capture: true });

async function useUpdate(): Promise<void> {
  if (!app?.waiting) return;
  // 저장하지 못했으면 바꾸지 않는다. 새로 열면 작업이 사라진다
  if (await settle()) app.waiting?.postMessage('skip');
}

async function checkUpdate(): Promise<void> {
  if (!app) return;
  toast('확인하고 있습니다.');
  try {
    await app.update();
  } catch {
    return toast('확인하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  agreed = app.installing !== null; // 지금 받고 있는 것까지만 묻지 않고 바꾼다
  if (app.waiting) void useUpdate();
  else toast(app.installing ? '새 버전을 받고 있습니다. 곧 바뀝니다.' : '최신 버전입니다.');
}

async function initApp(): Promise<void> {
  // claude.ai 페이지 안에서는 서비스 워커를 쓸 수 없다
  if (!import.meta.env.PROD || inClaude || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let had = sw.controller !== null;
  sw.addEventListener('controllerchange', async () => {
    // 처음 설치될 때는 이미 새것이다. 다른 창에서 바꿨을 때도 여기로 온다
    if (had && (await settle())) location.reload();
    had = true;
  });
  app = await sw.register('./sw.js');
  document.querySelector<HTMLElement>('[data-cmd=update]')!.hidden = false;
  const offer = (): void => {
    if (document.hidden || !app!.waiting || !sw.controller) return; // 뒤에 남은 창이 쓰고 있는 창을 새로 열지 않게 한다
    if (agreed) void useUpdate();
    else $('update').hidden = false;
  };
  const watch = (): void => app!.installing?.addEventListener('statechange', offer);
  $('update').onclick = () => void useUpdate();
  app.addEventListener('updatefound', watch);
  watch();
  offer();
  // 꺼지지 않고 뒤에 남아 있던 앱은 다시 열려도 새로 읽지 않으므로 돌아올 때마다 확인한다
  addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    offer();
    app!.update().catch(() => {}); // 인터넷이 없으면 다음에 한다
  });
}

// ── 시작 ──────────────────────────────────────────────────

const starter = (): Obj[] => [{ id: 1, name: PRIMITIVES.cube.name, pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: PRIMITIVES.cube.make(0, panels.color) }];
view.orbit.target.set(0, 0.5, 0);
view.orbit.update();
void initApp().catch(console.error); // 저장본을 읽다 멈춰도 새 버전은 받을 수 있게 먼저 한다
try {
  const text = await loadAuto();
  store.reset(text ? fromProject(text) : starter());
} catch (e) {
  autosave = false; // 읽지 못한 저장본을 덮어쓰지 않는다
  store.reset(starter());
  fail('자동 저장본을 읽지 못했습니다. 이번 작업은 프로젝트 저장으로 남겨 주세요', e);
}

/** 폰의 파일 앱에서 공유로 보낸 파일을 연다. 선택 창에 파일이 안 보여도 쓸 수 있는 길이다 */
async function takeShared(): Promise<void> {
  history.replaceState(null, '', './'); // 새로 열려도 다시 불러오지 않게
  const box = await caches.open('shared-lopomo');
  const files = await Promise.all((await box.keys()).map(async (k) => new File([await (await box.match(k))!.blob()], decodeURIComponent(k.url.split('/').pop()!))));
  await caches.delete('shared-lopomo');
  if (!files.length) throw new Error('받은 파일이 없습니다');
  await openFiles(files);
}
if (new URLSearchParams(location.search).has('shared')) await takeShared().catch((e) => fail('공유한 파일을 열지 못했습니다', e));

// 저장 공간이 모자랄 때 브라우저가 자동 저장본을 먼저 지우지 않게 부탁한다
if (matchMedia('(display-mode: standalone)').matches) void navigator.storage?.persist?.();
