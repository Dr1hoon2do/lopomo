/** 시작점: 화면·패널·입력을 묶고 명령을 실행한다 */
import { Matrix3, Vector3 } from 'three';
import { allElems, convertElems, deleteElems, extrudeEdges, extrudeFaces, faceNormal, paintFaces, type ElemMode } from './core/mesh';
import { PRIMITIVES } from './core/primitives';
import { replaceObj, Store, type Obj, type State } from './core/store';
import { applyDelta, objMatrix } from './core/transform';
import { loadAuto, saveAuto } from './io/autosave';
import { exportAs, IMPORT_TYPES, importFiles, type ExportFormat } from './io/formats';
import { fromProject, toProject } from './io/project';
import { $, Panels } from './ui/panels';
import { Modal, SNAP } from './view/modal';
import { View } from './view/view';

const store = new Store();
const canvas = $<HTMLCanvasElement>('canvas');
const view = new View(canvas);
const panels = new Panels(store, view, paint);
let modalText: string | null = null;
const modal = new Modal(store, view, $('shield'), (t) => {
  modalText = t;
  showStatus();
});

// ── 알림과 상태 줄 ──────────────────────────────────────────

let toastTimer = 0;
function toast(text: string, error = false): void {
  $('toast').textContent = text;
  $('toast').className = error ? 'error' : '';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($('toast').textContent = ''), error ? 8000 : 3000);
}
const fail = (what: string, e: unknown): void => {
  console.error(e);
  toast(`${what}: ${e instanceof Error ? e.message : String(e)}`, true);
};

function showStatus(): void {
  const s = store.state;
  $('status').classList.toggle('live', modalText !== null);
  $('status').textContent =
    modalText !== null ? `${modalText}    X Y Z 축 고정, 숫자 입력, Ctrl 눈금 맞춤, 클릭 확정, Esc 취소`
    : s.edit !== null ? `${{ vert: '점', edge: '선', face: '면' }[s.mode]} ${s.elems.size}개 선택. G 이동, R 회전, S 크기, E 돌출, X 삭제, Tab 편집 끝내기`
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
function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  saveAuto(toProject(store.state.objects)).catch((e) => fail('자동 저장을 못 했습니다. 프로젝트 저장으로 파일에 남겨 주세요', e));
}
addEventListener('visibilitychange', () => document.hidden && saveTimer && saveNow());

store.onChange((saved) => {
  view.sync(store.state);
  panels.sync();
  showStatus();
  if (saved) queueSave();
});

// ── 명령 ──────────────────────────────────────────────────

function add(shape: string): void {
  const p = PRIMITIVES[shape];
  const sides = Math.min(64, Math.max(3, Math.round($<HTMLInputElement>('sides').valueAsNumber) || 8));
  const o: Obj = { id: store.nextId(), name: p.name, pos: [0, shape === 'plane' ? 0 : 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: p.make(sides, panels.color) };
  store.commit({ objects: [...store.state.objects, o], sel: new Set([o.id]), edit: null, elems: new Set() });
}

function paint(): void {
  const s = store.state;
  const color = panels.color;
  const o = store.editing;
  if (o) {
    const faces = convertElems(o.mesh, s.mode, 'face', s.elems);
    if (faces.size) store.commit({ objects: replaceObj(s.objects, o.id, { mesh: paintFaces(o.mesh, faces, color) }) });
    else if (s.elems.size) toast('색은 면에 칠합니다. 면을 이루는 점이나 선을 모두 고르거나 면 선택으로 바꾸세요.');
  } else if (s.sel.size) store.commit({ objects: s.objects.map((x) => (s.sel.has(x.id) ? { ...x, mesh: paintFaces(x.mesh, allElems(x.mesh, 'face'), color) } : x)) });
}

function setEdit(on: boolean): void {
  const o = store.active;
  if (on && o) store.select({ edit: o.id, sel: new Set([o.id]), elems: new Set() });
  else if (!on) store.select({ edit: null, elems: new Set() });
}

function setMode(mode: ElemMode): void {
  const o = store.editing;
  if (o) store.select({ mode, elems: convertElems(o.mesh, store.state.mode, mode, store.state.elems) });
}

function extrude(): void {
  const s = store.state;
  const o = store.editing;
  if (!o || !s.elems.size) return;
  const faces = convertElems(o.mesh, s.mode, 'face', s.elems);
  if (faces.size) {
    const dir = [...faces].reduce((n, i) => n.add(faceNormal(o.mesh, o.mesh.faces[+i])), new Vector3()).applyMatrix3(new Matrix3().getNormalMatrix(objMatrix(o))).normalize();
    modal.start('move', { ...s, objects: replaceObj(s.objects, o.id, { mesh: extrudeFaces(o.mesh, faces) }), mode: 'face', elems: faces }, dir);
    return;
  }
  const edges = convertElems(o.mesh, s.mode, 'edge', s.elems);
  if (!edges.size) return toast('점 하나는 돌출할 수 없습니다. 선이나 면을 고르세요.');
  const { mesh, elems } = extrudeEdges(o.mesh, edges);
  modal.start('move', { ...s, objects: replaceObj(s.objects, o.id, { mesh }), mode: 'edge', elems });
}

function duplicate(): void {
  const s = store.state;
  if (s.edit !== null || !s.sel.size) return;
  const first = store.nextId();
  const copies = s.objects.filter((o) => s.sel.has(o.id)).map((o, i) => ({ ...o, id: first + i, name: `${o.name} 복사` }));
  modal.start('move', { ...s, objects: [...s.objects, ...copies], sel: new Set(copies.map((o) => o.id)) });
}

function remove(): void {
  const s = store.state;
  const o = store.editing;
  if (!o) {
    if (s.sel.size) store.commit({ objects: s.objects.filter((x) => !s.sel.has(x.id)), sel: new Set() });
    return;
  }
  if (!s.elems.size) return;
  const mesh = deleteElems(o.mesh, s.mode, s.elems);
  if (mesh.faces.length) store.commit({ objects: replaceObj(s.objects, o.id, { mesh }), elems: new Set() });
  else store.commit({ objects: s.objects.filter((x) => x.id !== o.id), sel: new Set(), edit: null, elems: new Set() });
}

function selectAll(on: boolean): void {
  const s = store.state;
  const o = store.editing;
  if (o) store.select({ elems: on ? allElems(o.mesh, s.mode) : new Set() });
  else store.select({ sel: new Set(on ? s.objects.map((x) => x.id) : []) });
}

function download(name: string, data: BlobPart): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function exportModel(format: ExportFormat): Promise<void> {
  if (!store.state.objects.length) return toast('내보낼 오브젝트가 없습니다.');
  try {
    for (const f of await exportAs(format, store.state.objects, 'model')) download(f.name, f.data);
    toast(`${format.toUpperCase()}로 내보냈습니다.`);
  } catch (e) {
    fail('내보내지 못했습니다', e);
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
      const added = await importFiles(files, store.nextId());
      store.commit({ objects: [...store.state.objects, ...added], sel: new Set(added.map((o) => o.id)), edit: null, elems: new Set() });
      toast(`오브젝트 ${added.length}개를 불러왔습니다.`);
    }
    view.frame();
  } catch (e) {
    fail('파일을 열지 못했습니다', e);
  }
}

function choose(accept: string, multiple: boolean): void {
  const picker = $<HTMLInputElement>('picker');
  Object.assign(picker, { accept, multiple, value: '' });
  picker.click();
}
$<HTMLInputElement>('picker').onchange = (e) => void openFiles([...(e.target as HTMLInputElement).files!]);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  void openFiles([...(e.dataTransfer?.files ?? [])]);
});

function setTool(mode: 'translate' | 'rotate' | 'scale'): void {
  view.gizmo.setMode(mode);
  view.sync(store.state);
  panels.sync();
}

const COMMANDS: Record<string, () => void> = {
  object: () => setEdit(false),
  edit: () => setEdit(true),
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
  save: () => download('model.lopomo.json', toProject(store.state.objects)),
  import: () => choose(IMPORT_TYPES, true),
  'export-glb': () => void exportModel('glb'),
  'export-fbx': () => void exportModel('fbx'),
  'export-obj': () => void exportModel('obj'),
  'export-stl': () => void exportModel('stl'),
  'tool-translate': () => setTool('translate'),
  'tool-rotate': () => setTool('rotate'),
  'tool-scale': () => setTool('scale'),
  extrude,
  duplicate,
  delete: remove,
  frame: () => view.frame(),
  xray: () => {
    view.xray = !view.xray;
    view.sync(store.state);
    panels.sync();
  },
  front: () => view.look(0, 0, 1),
  right: () => view.look(1, 0, 0),
  top: () => view.look(0, 1, 0),
};

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-cmd]'))
  b.addEventListener('click', () => {
    b.closest<HTMLElement>('[popover]')?.hidePopover();
    COMMANDS[b.dataset.cmd!]();
  });
for (const [id, p] of Object.entries(PRIMITIVES)) {
  const b = Object.assign(document.createElement('button'), { textContent: p.name });
  b.onclick = () => {
    $('add-menu').hidePopover();
    add(id);
  };
  $('shapes').append(b);
}
for (const pop of document.querySelectorAll<HTMLElement>('[popover]'))
  pop.addEventListener('beforetoggle', () => {
    const r = document.querySelector(`[popovertarget=${pop.id}]`)!.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    if (r.left < innerWidth / 2) pop.style.left = `${r.left}px`;
    else pop.style.right = `${innerWidth - r.right}px`;
  });

// ── 키보드 ─────────────────────────────────────────────────
// 한글 입력 상태에서도 되도록 글자(key)가 아니라 자리(code)로 본다

const KEYS: Record<string, () => void> = {
  Digit1: COMMANDS.vert, Digit2: COMMANDS.edge, Digit3: COMMANDS.face,
  Numpad1: COMMANDS.front, Numpad3: COMMANDS.right, Numpad7: COMMANDS.top,
  KeyG: () => modal.start('move'), KeyR: () => modal.start('turn'), KeyS: () => modal.start('scale'),
  KeyE: extrude, KeyX: remove, Delete: remove, KeyF: COMMANDS.frame, KeyA: () => selectAll(true),
  'Shift+KeyD': duplicate, 'Alt+KeyA': () => selectAll(false), 'Alt+KeyZ': COMMANDS.xray,
  'Ctrl+KeyZ': COMMANDS.undo, 'Ctrl+Shift+KeyZ': COMMANDS.redo, 'Ctrl+KeyY': COMMANDS.redo,
  'Ctrl+KeyS': COMMANDS.save, 'Ctrl+KeyO': COMMANDS.open,
};
addEventListener('keydown', (e) => {
  if (modal.active) return modal.key(e);
  if (view.gizmo.dragging) return;
  const target = e.target as HTMLElement;
  if (target.matches('input') || document.querySelector(':popover-open')) return;
  if (e.code === 'Tab') {
    // 키보드로 버튼 사이를 옮겨 다니는 중이면 Tab 을 뺏지 않는다
    if (e.shiftKey || (target !== document.body && target !== canvas)) return;
    e.preventDefault();
    return setEdit(store.state.edit === null);
  }
  const run = KEYS[`${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`];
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
  if (!dragBase) return;
  store.preview(
    applyDelta(dragBase, startPos, {
      move: view.pivot.position.clone().sub(startPos),
      turn: view.pivot.quaternion.clone().multiply(startQuat.clone().invert()),
      scale: view.pivot.scale.clone(),
    }),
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
    const on = e.ctrlKey || e.metaKey;
    view.gizmo.translationSnap = on ? SNAP.move : null;
    view.gizmo.rotationSnap = on ? SNAP.turn : null;
    view.gizmo.scaleSnap = on ? SNAP.scale : null;
  });

let press: { x: number; y: number } | null = null;
const local = (e: PointerEvent): { x: number; y: number } => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const rectTo = (p: { x: number; y: number }) => ({ x0: Math.min(press!.x, p.x), y0: Math.min(press!.y, p.y), x1: Math.max(press!.x, p.x), y1: Math.max(press!.y, p.y) });

canvas.addEventListener('pointerdown', (e) => {
  canvas.focus();
  if (e.button !== 0 || view.gizmo.dragging) return;
  press = local(e);
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!press) return;
  const r = rectTo(local(e));
  const box = $('marquee');
  if (box.hidden && Math.hypot(r.x1 - r.x0, r.y1 - r.y0) < 5) return;
  box.hidden = false;
  Object.assign(box.style, { left: `${r.x0}px`, top: `${r.y0}px`, width: `${r.x1 - r.x0}px`, height: `${r.y1 - r.y0}px` });
});
canvas.addEventListener('pointercancel', () => {
  press = null;
  $('marquee').hidden = true;
});
canvas.addEventListener('pointerup', (e) => {
  if (!press || e.button !== 0) return;
  const p = local(e);
  const boxed = !$('marquee').hidden;
  const r = rectTo(p);
  $('marquee').hidden = true;
  press = null;
  const o = store.editing;
  /** Shift 는 더하고, 이미 고른 것을 Shift+클릭하면 뺀다 */
  const merge = <T>(old: ReadonlySet<T>, hits: T[]): Set<T> => {
    const out = new Set(e.shiftKey ? old : []);
    if (!boxed && e.shiftKey && hits.length && old.has(hits[0])) out.delete(hits[0]);
    else for (const h of hits) out.add(h);
    return out;
  };
  const one = <T>(x: T | null): T[] => (x === null ? [] : [x]);
  if (o) store.select({ elems: merge(store.state.elems, boxed ? view.boxElems(o, r) : one(view.pickElem(o, p.x, p.y))) });
  else store.select({ sel: merge(store.state.sel, boxed ? view.boxObjects(r) : one(view.pickObject(p.x, p.y))) });
});

// ── 시작 ──────────────────────────────────────────────────

const starter = (): Obj[] => [{ id: 1, name: PRIMITIVES.cube.name, pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], mesh: PRIMITIVES.cube.make(0, panels.color) }];
view.orbit.target.set(0, 0.5, 0);
view.orbit.update();
try {
  const text = await loadAuto();
  store.reset(text ? fromProject(text) : starter());
} catch (e) {
  autosave = false; // 읽지 못한 저장본을 덮어쓰지 않는다
  store.reset(starter());
  fail('자동 저장본을 읽지 못했습니다. 이번 작업은 프로젝트 저장으로 남겨 주세요', e);
}
