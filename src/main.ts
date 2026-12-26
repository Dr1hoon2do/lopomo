/** 시작점: 화면·패널·입력을 묶고 명령을 실행한다 */
import { Matrix3, TOUCH, Vector3 } from 'three';
import { allElems, convertElems, deleteElems, extrudeEdges, extrudeFaces, faceNormal, paintFaces, type ElemMode } from './core/mesh';
import { PRIMITIVES } from './core/primitives';
import { replaceObj, Store, type Obj, type State } from './core/store';
import { applyDelta, objMatrix } from './core/transform';
import { loadAuto, saveAuto } from './io/autosave';
import { exportAs, IMPORT_TYPES, importFiles, type ExportFormat } from './io/formats';
import { fromProject, toProject } from './io/project';
import { inClaude, saveFiles } from './io/save';
import { $, Panels } from './ui/panels';
import { Modal, SNAP } from './view/modal';
import { View } from './view/view';

const store = new Store();
const canvas = $<HTMLCanvasElement>('canvas');
const view = new View(canvas);
const panels = new Panels(store, view, paint);
let modalText: string | null = null;
const modal = new Modal(store, view, $('shield'), $('modal-bar'), (t) => {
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

const touchFirst = matchMedia('(pointer: coarse)').matches;
function showStatus(): void {
  const s = store.state;
  $('status').classList.toggle('live', modalText !== null);
  const kind = { vert: '점', edge: '선', face: '면' }[s.mode];
  $('status').textContent =
    touchFirst ? modalText ?? (s.edit !== null ? `${kind} ${s.elems.size}개` : s.sel.size ? `${s.sel.size}개 선택` : '')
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

async function exportModel(format: ExportFormat): Promise<void> {
  if (!store.state.objects.length) return toast('내보낼 오브젝트가 없습니다.');
  try {
    const name = await saveFiles(await exportAs(format, store.state.objects, 'model'), `model-${format}`);
    if (name) toast(`${name} 파일로 내보냈습니다.`);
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
  // 휴대폰은 fbx, glb 같은 확장자를 몰라서 고를 수 없게 흐려 놓는다. 가리지 않고 받아 열 때 확인한다
  Object.assign(picker, { accept: touchFirst ? '' : accept, multiple, value: '' });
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
  save: () => void saveProject(),
  import: () => choose(IMPORT_TYPES, true),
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
    view.orbit.touches.ONE = panels.box ? null : TOUCH.ROTATE; // 두 손가락 시점 조작은 그대로 된다
    panels.sync();
  },
  snap: () => {
    panels.snap = modal.snapOn = !panels.snap;
    setSnap(panels.snap);
    panels.sync();
  },
  all: () => selectAll(true),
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
    // 여는 버튼은 화면 너비에 따라 다르다. 보이는 것에 붙인다
    const r = [...document.querySelectorAll(`[popovertarget=${pop.id}]`)].map((b) => b.getBoundingClientRect()).find((q) => q.width)!;
    const above = r.top > innerHeight / 2;
    Object.assign(pop.style, { top: above ? 'auto' : `${r.bottom + 6}px`, bottom: above ? `${innerHeight - r.top + 6}px` : 'auto', left: `${Math.max(8, r.left)}px` });
  });

for (const b of document.querySelectorAll<HTMLElement>('[data-modal]')) b.onclick = () => modal.key({ code: b.dataset.modal!, key: '', ctrlKey: false, metaKey: false });

// 좁은 화면에서는 패널을 하나씩 아래 시트로 연다
const tabs = [...document.querySelectorAll<HTMLElement>('[data-tab]')];
for (const b of tabs)
  b.onclick = () => {
    const open = document.body.dataset.sheet !== b.dataset.tab;
    if (open) document.body.dataset.sheet = b.dataset.tab;
    else delete document.body.dataset.sheet;
    for (const t of tabs) t.ariaExpanded = String(open && t === b);
  };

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
  if (modal.active) {
    e.preventDefault();
    return modal.key(e);
  }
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
  if (!dragBase || !press?.far) return;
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
canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
// 기즈모를 끄는 동안 다른 손가락이 닿아도 튀지 않게 한다
for (const type of ['pointerdown', 'pointermove', 'pointerup'] as const)
  canvas.addEventListener(type, (e) => view.gizmo.dragging && !e.isPrimary && e.stopImmediatePropagation(), true);

canvas.addEventListener('pointerdown', (e) => {
  canvas.focus();
  fingers.add(e.pointerId);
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

// 앱으로 설치해 쓰기 (PWA). claude.ai 페이지 안에서는 서비스 워커를 쓸 수 없다
if (import.meta.env.PROD && !inClaude && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.error);
// 저장 공간이 모자랄 때 브라우저가 자동 저장본을 먼저 지우지 않게 부탁한다
if (matchMedia('(display-mode: standalone)').matches) void navigator.storage?.persist?.();
