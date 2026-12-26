/** 패널과 버튼을 상태에 맞춘다 */
import { MathUtils } from 'three';
import type { V3 } from '../core/mesh';
import { replaceObj, type Obj, type Store } from '../core/store';
import { nonZero } from '../core/transform';
import type { Brush } from '../view/brush';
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

  constructor(
    private readonly store: Store,
    private readonly view: View,
    private readonly brush: Brush,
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
      $('numbers').append(cell(r.name));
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
    this.store.commit({ objects: replaceObj(this.store.state.objects, o.id, { [key]: v }) });
  }

  sync(): void {
    const s = this.store.state;
    const o = this.store.active;
    const editing = s.edit !== null;
    const press = (cmd: string, on: boolean): void => document.querySelector(`[data-cmd=${cmd}]`)!.setAttribute('aria-pressed', String(on));
    const disable = (cmd: string, off: boolean): void => void (document.querySelector<HTMLButtonElement>(`[data-cmd=${cmd}]`)!.disabled = off);
    press('object', !editing);
    press('edit', editing);
    disable('edit', !o);
    $('elem-modes').hidden = !editing;
    const { sym } = this.store;
    $('sym').querySelector('b')!.textContent = sym.map((i) => 'XYZ'[i]).join('');
    $('sym').ariaPressed = String(sym.length > 0);
    for (const i of [0, 1, 2] as const) press(`sym-${'xyz'[i]}`, sym.includes(i));
    disable('symmetrize', !o);
    for (const c of 'xyz') disable(`spin-${c}`, !o);
    disable('mirror-copy', editing || !s.sel.size);
    const brushing = this.brush.active;
    document.body.classList.toggle('brushing', brushing);
    press('brush', brushing);
    for (const t of ['grab', 'smooth', 'cut']) press(`brush-${t}`, this.brush.tool === t);
    $<HTMLInputElement>('brush-size').disabled = this.brush.tool === 'cut';
    for (const m of ['vert', 'edge', 'face']) press(m, !brushing && s.mode === m);
    for (const m of ['translate', 'rotate', 'scale']) press(`tool-${m}`, this.view.gizmo.mode === m);
    press('xray', this.view.xray);
    press('multi', this.multi);
    press('box', this.box);
    press('snap', this.snap);
    for (const el of document.querySelectorAll<HTMLElement>('[data-cmd=extrude], [data-cmd=loop], #refine')) el.hidden = !editing;
    document.querySelector<HTMLElement>('[data-cmd=duplicate]')!.hidden = editing;
    disable('undo', !this.store.canUndo);
    disable('redo', !this.store.canRedo);
    const chosen = editing ? s.elems.size : s.sel.size;
    document.querySelector<HTMLElement>('[data-cmd=none]')!.hidden = !chosen || brushing;
    disable('extrude', !editing || !chosen);
    disable('duplicate', editing || !chosen);
    disable('loop', !editing || !chosen);
    disable('bevel', !editing || !chosen);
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
    $('stats').textContent = o ? `점 ${o.mesh.verts.length}개, 면 ${o.mesh.faces.length}개, 삼각형 ${o.mesh.faces.reduce((n, f) => n + f.v.length - 2, 0)}개` : '오브젝트를 고르면 값이 나타납니다.';

    for (const b of $('palette').children as HTMLCollectionOf<HTMLElement>) b.ariaPressed = String(+b.dataset.color! === this.color);
    $<HTMLInputElement>('custom').value = hex(this.color);
    $('paint-hint').textContent = !chosen ? '다음에 추가할 도형의 색입니다.' : editing ? '색을 누르면 선택한 면에 칠합니다.' : '색을 누르면 선택한 오브젝트 전체에 칠합니다.';
  }

  private listObjects(): void {
    const s = this.store.state;
    // 이름과 선택이 그대로면 그대로 둔다 (끄는 동안 매번 다시 만들지 않는다)
    const same = this.shownSel === s.sel && this.shown?.length === s.objects.length && this.shown.every((o, i) => o.id === s.objects[i].id && o.name === s.objects[i].name && o.hidden === s.objects[i].hidden);
    this.shown = s.objects;
    this.shownSel = s.sel;
    if (same) return;
    $('outliner').replaceChildren(
      ...s.objects.map((o) => {
        const li = document.createElement('li');
        const b = Object.assign(document.createElement('button'), { textContent: o.name });
        b.ariaPressed = String(s.sel.has(o.id));
        b.disabled = !!o.hidden;
        b.onclick = (e) => {
          const add = e.shiftKey || this.multi;
          const sel = new Set(add ? s.sel : []);
          if (add && s.sel.has(o.id)) sel.delete(o.id);
          else sel.add(o.id);
          this.store.select({ sel, edit: null, elems: new Set() });
          ($('outliner').children[s.objects.indexOf(o)].firstChild as HTMLElement).focus();
        };
        const eye = Object.assign(document.createElement('button'), { ariaLabel: `${o.name} ${o.hidden ? '보이기' : '숨기기'}`, title: o.hidden ? '보이기' : '숨기기' });
        eye.append(icon(o.hidden ? 'hidden' : 'view'));
        eye.onclick = () => {
          this.store.setHidden(o.id, !o.hidden);
          ($('outliner').children[s.objects.indexOf(o)].lastChild as HTMLElement).focus();
        };
        li.append(b, eye);
        return li;
      }),
    );
  }
}
