/** 편집 상태와 실행 취소. 상태는 불변이라 기록은 참조만 쌓는다 */
import type { ElemMode, Elems, Mesh, V3 } from './mesh';
import { twins, type Axis } from './mirror';

export interface Obj {
  id: number;
  name: string;
  pos: V3;
  /** 라디안, XYZ 순서 */
  rot: V3;
  scale: V3;
  mesh: Mesh;
  /** 화면에서 숨겼다. 숨긴 것은 선택할 수 없다 */
  hidden?: boolean;
}

export interface State {
  objects: Obj[];
  /** 선택한 오브젝트. 마지막에 넣은 것이 활성 오브젝트 */
  sel: ReadonlySet<number>;
  /** 편집 모드로 들어간 오브젝트 */
  edit: number | null;
  mode: ElemMode;
  elems: Elems;
}

const LIMIT = 200;

export class Store {
  state: State = { objects: [], sel: new Set(), edit: null, mode: 'face', elems: new Set() };
  /** 편집할 때 건너편도 함께 바꿀 축. 도구 설정이라 실행 취소에 들어가지 않는다 */
  sym: Axis | null = null;
  private history: State[] = [this.state];
  private at = 0;
  private readonly listeners: ((saved: boolean) => void)[] = [];

  /** saved: 문서 내용이 기록에 남았거나 되돌려졌을 때 true */
  onChange(f: (saved: boolean) => void): void {
    this.listeners.push(f);
  }

  private emit(saved: boolean): void {
    for (const f of this.listeners) f(saved);
  }

  /** 선택·모드처럼 실행 취소 단계를 만들지 않는 변경 */
  select(patch: Partial<Omit<State, 'objects'>>): void {
    this.state = this.history[this.at] = { ...this.state, ...patch };
    this.emit(false);
  }

  /** 끌고 있는 동안의 임시 모습. commit 이나 revert 로 끝낸다 */
  preview(state: State): void {
    this.state = state;
    this.emit(false);
  }

  revert(): void {
    this.preview(this.history[this.at]);
  }

  commit(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    this.history.length = this.at + 1;
    this.history.push(this.state);
    if (this.history.length > LIMIT) this.history.shift();
    this.at = this.history.length - 1;
    this.emit(true);
  }

  get canUndo(): boolean {
    return this.at > 0;
  }
  get canRedo(): boolean {
    return this.at < this.history.length - 1;
  }

  step(d: -1 | 1): void {
    if (d < 0 ? !this.canUndo : !this.canRedo) return;
    this.at += d;
    this.state = this.history[this.at];
    this.emit(true);
  }

  /** 저장본으로 시작한다. 실행 취소로 그 이전에 갈 수 없다 */
  reset(objects: Obj[]): void {
    this.state = { objects, sel: new Set(objects.filter((o) => !o.hidden).slice(-1).map((o) => o.id)), edit: null, mode: 'face', elems: new Set() };
    this.history = [this.state];
    this.at = 0;
    this.emit(false);
  }

  get active(): Obj | undefined {
    const id = [...this.state.sel].at(-1);
    return this.state.objects.find((o) => o.id === id);
  }
  get editing(): Obj | undefined {
    return this.state.objects.find((o) => o.id === this.state.edit);
  }
  setSym(axis: Axis | null): void {
    this.sym = axis;
    this.emit(false);
  }
  /** 요소와 (대칭이 켜져 있으면) 그 건너편 */
  withTwins(m: Mesh, mode: ElemMode, elems: Elems): Set<string> {
    return new Set([...elems, ...(this.sym === null ? [] : twins(m, mode, elems, this.sym))]);
  }
  setHidden(id: number, hidden: boolean): void {
    const s = this.state;
    const sel = new Set(s.sel);
    if (hidden) sel.delete(id);
    const leave = hidden && s.edit === id;
    this.commit({ objects: replaceObj(s.objects, id, { hidden }), sel, ...(leave ? { edit: null, elems: new Set<string>() } : {}) });
  }
  nextId(): number {
    return Math.max(0, ...this.state.objects.map((o) => o.id)) + 1;
  }
}

export const replaceObj = (objects: Obj[], id: number, patch: Partial<Obj>): Obj[] => objects.map((o) => (o.id === id ? { ...o, ...patch } : o));
