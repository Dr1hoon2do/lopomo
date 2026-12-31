/** 패널과 버튼을 상태에 맞춘다 */
import { MathUtils } from 'three';
import type { V3 } from '../core/mesh';
import { matesOf } from '../core/pair';
import { replaceObj, type Obj, type Store } from '../core/store';
import { keepValues, nonZero } from '../core/transform';
import { ancestors, byId, outline, place, visibleObjs, withChildren } from '../core/tree';
import type { Brush } from '../view/brush';
import type { Painter } from '../view/painter';
import type { View } from '../view/view';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
/** index.html 의 아이콘 모음에서 하나를 가져온다 */
export const icon = (name: string): SVGSVGElement => {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="i"><use href="#i-${name}" /></svg>`;
  return t.content.firstChild as SVGSVGElement;
};
const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

const PALETTE = [
  0xffffff, 0xd9d9d4, 0xa6a8a4, 0x747874, 0x474b49, 0x232625, 0x5b3a29, 0x8a5a3b,
  0xc58b5b, 0xe8bf92, 0xf6dfc4, 0x7d1f2a, 0xc23b3b, 0xe8743b, 0xf2a93b, 0xf6d55c,
  0xa9c94c, 0x5e9c45, 0x2f6b3f, 0x2b8a83, 0x6cc5c1, 0x4a90d9, 0x2f4f9e, 0x7a4fa3,
];
const ROWS: { key: 'pos' | 'rot' | 'scale'; name: string }[] = [
  { key: 'pos', name: '위치' },
  { key: 'rot', name: '회전' },
  { key: 'scale', name: '크기' },
];

export class Panels {
  color = 0x4a90d9;
  /** 켜면 Shift 를 누른 것처럼 선택에 더한다 */
  multi = false;
  box = false;
  snap = false;
  private readonly inputs: { el: HTMLInputElement; key: 'pos' | 'rot' | 'scale'; i: number }[] = [];
  private shown: Obj[] | null = null;
  private shownSel: ReadonlySet<number> | null = null;
  /** 목록에서 접어 둔 부모 */
  private readonly folded = new Set<number>();

  constructor(
    private readonly store: Store,
    private readonly view: View,
    private readonly brush: Brush,
    private readonly painter: Painter,
    onColor: () => void,
  ) {
    const pick = (c: number): void => {
      this.color = c;
      onColor();
      this.sync();
    };
    for (const c of PALETTE) {
      const b = document.createElement('button');
      b.style.setProperty('--c', hex(c));
      b.dataset.color = String(c);
      b.ariaLabel = `색 ${hex(c)}`;
      b.onclick = () => pick(c);
      $('palette').append(b);
    }
    $<HTMLInputElement>('custom').onchange = (e) => pick(parseInt((e.target as HTMLInputElement).value.slice(1), 16));

    const cell = (text: string, tag = 'span'): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
    $('numbers').append(cell(''), cell('X', 'b'), cell('Y', 'b'), cell('Z', 'b'));
    for (const r of ROWS) {
      const lock = Object.assign(document.createElement('button'), { title: `${r.name} 값 고정`, ariaLabel: `${r.name} 값 고정` });
      lock.dataset.keep = r.key;
      lock.append(r.name, icon('lock'));
      lock.onclick = () => {
        if (!store.keep.delete(r.key)) store.keep.add(r.key);
        this.sync();
      };
      $('numbers').append(lock);
      for (let i = 0; i < 3; i++) {
        const el = Object.assign(document.createElement('input'), { type: 'number', step: 'any', autocomplete: 'off', enterKeyHint: 'done', ariaLabel: `${r.name} ${'XYZ'[i]}` });
        el.onchange = () => this.setNumber(r.key, i, el.valueAsNumber);
        el.onfocus = () => el.select();
        this.inputs.push({ el, key: r.key, i });
        $('numbers').append(el);
      }
    }
    $<HTMLInputElement>('name').onchange = (e) => {
      const name = (e.target as HTMLInputElement).value.trim();
      const o = store.active;
      if (o && name) store.commit({ objects: replaceObj(store.state.objects, o.id, { name }) });
      else this.sync();
    };
  }

  private setNumber(key: 'pos' | 'rot' | 'scale', i: number, value: number): void {
    const o = this.store.active;
    if (!o || !Number.isFinite(value)) return this.sync();
    const v = [...o[key]] as V3;
    v[i] = key === 'rot' ? MathUtils.degToRad(value) : key === 'scale' ? nonZero(value) : value;
    const s = this.store.state;
    this.store.commit(keepValues(s.objects, { ...s, objects: place(s.objects, new Map([[o.id, { ...o, [key]: v }]])) }, [o], this.store.keep));
  }

  sync(): void {
    const s = this.store.state;
    const o = this.store.active;
    const editing = s.edit !== null;
    const press = (cmd: string, on: boolean): void => document.querySelector(`[data-cmd=${cmd}]`)!.setAttribute('aria-pressed', String(on));
    const disable = (cmd: string, off: boolean): void => void (document.querySelector<HTMLButtonElement>(`[data-cmd=${cmd}]`)!.disabled = off);
    const { painter } = this;
    press('object', !editing && !painter.on);
    press('paint', painter.on);
    document.body.classList.toggle('painting', painter.on);
    document.body.style.setProperty('--now', hex(this.color));
    for (const t of ['brush', 'erase', 'pick']) press(`paint-${t}`, painter.tool === t);
    press('plan-on', painter.flat);
    press('plan-off', !painter.flat);
    disable('plan-again', !o);
    $('plan').hidden = !painter.flat;
    $('plan-modes').hidden = !painter.on;
    document.querySelector<HTMLElement>('[data-cmd=plan-again]')!.hidden = !painter.flat;
    $('sym').parentElement!.hidden = painter.flat; // 도면에서는 거울 자리를 알 수 없다
    press('edit', editing);
    disable('edit', !o);
    $('elem-modes').hidden = !editing;
    const { sym } = this.store;
    $('sym').querySelector('b')!.textContent = sym.map((i) => 'XYZ'[i]).join('');
    $('sym').ariaPressed = String(sym.length > 0);
    for (const i of [0, 1, 2] as const) press(`sym-${'xyz'[i]}`, sym.includes(i));
    disable('symmetrize', !o);
    for (const b of document.querySelectorAll<HTMLElement>('[data-keep]')) b.ariaPressed = String(this.store.keep.has(b.dataset.keep as 'pos'));
    disable('mirror-copy', editing || !s.sel.size);
    press('origin-move', this.store.origin);
    disable('origin-move', editing || !o);
    disable('origin-mid', !o);
    disable('origin-pick', !editing || !s.elems.size);
    const brushing = this.brush.active;
    document.body.classList.toggle('brushing', brushing);
    press('brush', brushing);
    for (const t of ['grab', 'smooth', 'reduce', 'cut']) press(`brush-${t}`, this.brush.tool === t);
    $<HTMLInputElement>('brush-size').disabled = this.brush.tool === 'cut';
    for (const m of ['vert', 'edge', 'face']) press(m, !brushing && s.mode === m);
    for (const m of ['translate', 'rotate', 'scale']) press(`tool-${m}`, this.view.gizmo.mode === m);
    press('xray', this.view.xray);
    press('multi', this.multi);
    press('box', this.box);
    press('snap', this.snap);
    for (const el of document.querySelectorAll<HTMLElement>('[data-cmd=extrude], [data-cmd=loop], #refine')) el.hidden = !editing;
    for (const el of document.querySelectorAll<HTMLElement>('[data-cmd=duplicate], [data-cmd=combine]')) el.hidden = editing;
    for (const el of document.querySelectorAll<HTMLElement>('[data-for]')) el.hidden = !el.dataset.for!.split(' ').includes(s.mode);
    disable('reduce', !o);
    disable('combine', editing || s.sel.size < 2);
    disable('separate', !editing || !s.elems.size);
    disable('undo', !this.store.canUndo);
    disable('redo', !this.store.canRedo);
    const chosen = editing ? s.elems.size : s.sel.size;
    document.querySelector<HTMLElement>('[data-cmd=none]')!.hidden = !chosen || brushing || painter.on;
    disable('extrude', !editing || !chosen);
    disable('duplicate', editing || !chosen);
    disable('loop', !editing || !chosen);
    disable('bevel', !editing || !chosen);
    disable('point', !editing || !chosen);
    disable('merge', !editing || !chosen);
    disable('delete', !chosen);
    $('empty').hidden = s.objects.length > 0;

    if (this.shown !== s.objects || this.shownSel !== s.sel) this.listObjects();
    for (const { el, key, i } of this.inputs) {
      el.disabled = !o;
      el.value = o ? String(+(key === 'rot' ? MathUtils.radToDeg(o.rot[i]) : o[key][i]).toFixed(4)) : '';
    }
    const name = $<HTMLInputElement>('name');
    name.disabled = !o;
    name.value = o?.name ?? '';
    $('stats').textContent = o ? `점 ${o.mesh.verts.length}개, 면 ${o.mesh.faces.length}개, 삼각형 ${o.mesh.faces.reduce((n, f) => n + f.v.length - 2, 0)}개` : '';

    for (const b of $('palette').children as HTMLCollectionOf<HTMLElement>) b.ariaPressed = String(+b.dataset.color! === this.color);
    $<HTMLInputElement>('custom').value = hex(this.color);
  }

  private listObjects(): void {
    const s = this.store.state;
    // 이름과 선택이 그대로면 그대로 둔다 (끄는 동안 매번 다시 만들지 않는다)
    const same = this.shownSel === s.sel && this.shown?.length === s.objects.length && this.shown.every((o, i) => o.id === s.objects[i].id && o.name === s.objects[i].name && o.hidden === s.objects[i].hidden && o.parent === s.objects[i].parent && o.pair === s.objects[i].pair);
    this.shown = s.objects;
    this.shownSel = s.sel;
    const rows = outline(s.objects);
    if (same) return;
    const shown = new Set(visibleObjs(s.objects));
    const o = this.store.active;
    const mates = o ? matesOf(s.objects, o) : [];
    $('pair').hidden = !mates.length;
    $('pair').querySelector('span')!.textContent = `짝: ${mates.map((m) => m.name).join(', ')}`;
    const inside = new Set(withChildren(s.objects, s.sel)); // 자기 자식은 부모가 될 수 없다
    const parent = $<HTMLSelectElement>('parent');
    parent.disabled = !o;
    parent.replaceChildren(new Option('없음', ''), ...rows.filter((r) => !inside.has(r.o) && shown.has(r.o)).map((r) => new Option(r.o.name, String(r.o.id))));
    parent.value = String(o?.parent ?? '');
    const all = byId(s.objects);
    const parents = new Set(s.objects.map((q) => q.parent));
    const holds = new Set([...s.sel].flatMap((id) => ancestors(all, id))); // 접어도 고른 것이 어디 있는지 보이게
    const open = rows.filter((r) => !ancestors(all, r.o.id).some((a) => this.folded.has(a)));
    $('outliner').replaceChildren(
      ...open.map(({ o, depth }, row) => {
        const li = document.createElement('li');
        li.style.setProperty('--depth', String(Math.min(depth, 6)));
        if (parents.has(o.id)) {
          const shut = this.folded.has(o.id);
          const fold = Object.assign(document.createElement('button'), { className: 'fold', ariaLabel: `${o.name} ${shut ? '펼치기' : '접기'}`, title: shut ? '펼치기' : '접기', ariaExpanded: String(!shut) });
          fold.classList.toggle('holds', shut && holds.has(o.id));
          fold.append(icon('fold'));
          fold.onclick = () => {
            if (!this.folded.delete(o.id)) this.folded.add(o.id);
            this.shown = null;
            this.listObjects();
            ($('outliner').children[row].firstChild as HTMLElement).focus();
          };
          li.append(fold);
        }
        const b = Object.assign(document.createElement('button'), { className: 'obj', textContent: o.name });
        b.ariaPressed = String(s.sel.has(o.id));
        b.disabled = !shown.has(o);
        b.onclick = (e) => {
          const add = e.shiftKey || this.multi;
          const sel = new Set(add ? s.sel : []);
          if (add && s.sel.has(o.id)) sel.delete(o.id);
          else sel.add(o.id);
          this.store.select({ sel, edit: null, elems: new Set() });
          $('outliner').children[row].querySelector<HTMLElement>('.obj')!.focus();
        };
        const eye = Object.assign(document.createElement('button'), { className: 'eye', ariaLabel: `${o.name} ${o.hidden ? '보이기' : '숨기기'}`, title: o.hidden ? '보이기' : '숨기기' });
        eye.append(icon(shown.has(o) ? 'view' : 'hidden'));
        eye.disabled = !shown.has(o) && !o.hidden; // 부모를 켜야 보인다
        eye.onclick = () => {
          this.store.setHidden(o.id, !o.hidden);
          ($('outliner').children[row].lastChild as HTMLElement).focus();
        };
        li.append(b, eye);
        return li;
      }),
    );
  }
}
