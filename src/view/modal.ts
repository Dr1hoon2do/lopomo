/**
 * 블렌더식 G/R/S 와 베벨 폭: 누르면 바로 마우스를 따라오고, 축과 숫자를 받고, 클릭하면 끝난다.
 * 터치에서는 화면 어디든 끌면 끈 만큼 움직이고, 아래 막대의 확정·취소로 끝낸다
 */
import * as THREE from 'three';
import type { State, Store } from '../core/store';
import { applyDelta, pivotOf } from '../core/transform';
import type { View } from './view';

export type Kind = 'move' | 'turn' | 'scale';
/** 끌어서 폭 하나를 정하는 작업. make 는 폭에 맞는 모습을 만든다 */
export interface Width {
  name: string;
  start: number;
  max: number;
  make: (width: number) => State;
}
interface Axis {
  name: string;
  dir: THREE.Vector3;
}
const AXES: Record<string, Axis> = {
  KeyX: { name: 'X', dir: new THREE.Vector3(1, 0, 0) },
  KeyY: { name: 'Y', dir: new THREE.Vector3(0, 1, 0) },
  KeyZ: { name: 'Z', dir: new THREE.Vector3(0, 0, 1) },
};
export const SNAP = { move: 0.25, turn: Math.PI / 12, scale: 0.1, width: 0.05 };
const snap = (n: number, step: number, on: boolean): number => (on ? Math.round(n / step) * step : n);

export class Modal {
  private kind: Kind | 'width' | null = null;
  private width!: Width;
  private base!: State;
  private origin!: THREE.Vector3;
  private axis: Axis | null = null;
  /** 축 고정을 풀면 돌아갈 방향 (돌출이면 면 방향) */
  private along: Axis | null = null;
  private typed = '';
  private from = new THREE.Vector2();
  private now = new THREE.Vector2();
  private ctrl = false;
  /** 눈금 버튼이 켜져 있다 */
  snapOn = false;
  private touch = false;
  private keep = false;

  constructor(
    private readonly store: Store,
    private readonly view: View,
    private readonly shield: HTMLElement,
    private readonly bar: HTMLElement,
    private readonly onStatus: (text: string | null) => void,
  ) {
    const track = (e: PointerEvent): void => {
      const r = view.canvas.getBoundingClientRect();
      this.now.set(e.clientX - r.left, e.clientY - r.top);
      this.ctrl = e.ctrlKey || e.metaKey;
      if (this.kind) this.apply();
    };
    // 어떤 버튼으로 시작하든 그보다 먼저 손가락인지 마우스인지 안다
    addEventListener('pointerdown', (e) => (this.touch = e.pointerType !== 'mouse'), true);
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') track(e);
    });
    let last: { x: number; y: number } | null = null;
    shield.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') {
        if (e.isPrimary) last = { x: e.clientX, y: e.clientY };
        return;
      }
      track(e);
      this.end(e.button === 0);
    });
    shield.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || !last) return;
      this.now.add(new THREE.Vector2(e.clientX - last.x, e.clientY - last.y)); // 손을 떼었다 다시 대도 이어진다
      last = { x: e.clientX, y: e.clientY };
      if (this.kind) this.apply();
    });
    shield.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get active(): boolean {
    return this.kind !== null;
  }

  /**
   * base 를 주면 거기서 시작한다 (돌출·복제 직후). 취소하면 그 변화까지 함께 사라진다.
   * along 은 처음에 고정할 방향
   */
  start(kind: Kind, base?: State, along?: THREE.Vector3): boolean {
    return this.begin(kind, base, along);
  }

  /** 오른쪽이나 위로 끌면 넓어진다 */
  startWidth(width: Width): boolean {
    this.width = width;
    return this.begin('width', this.store.state);
  }

  private begin(kind: Kind | 'width', base?: State, along?: THREE.Vector3): boolean {
    const s = base ?? this.store.state;
    const at = pivotOf(s);
    if (!at) return false;
    this.kind = kind;
    this.base = s;
    this.origin = at;
    this.keep = !!base;
    this.axis = this.along = along?.lengthSq() ? { name: '면 방향', dir: along } : null;
    this.typed = '';
    if (this.touch) this.now.copy(this.view.toScreen(at) ?? this.now);
    this.from.copy(this.now);
    this.shield.hidden = false;
    this.bar.hidden = !this.touch;
    this.bar.querySelector<HTMLElement>('.group')!.hidden = kind === 'width'; // 폭에는 축이 없다
    this.view.hideGizmo = true;
    this.apply();
    return true;
  }

  /** 진행 중일 때 모든 키를 받는다 */
  key(e: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey'>): void {
    if (e.code === 'Escape') return this.end(false);
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') return this.end(true);
    if (AXES[e.code]) this.axis = this.axis === AXES[e.code] ? this.along : AXES[e.code];
    else if (e.key === 'Backspace') this.typed = this.typed.slice(0, -1);
    else if (/^\d$/.test(e.key) || (e.key === '.' && !this.typed.includes('.'))) this.typed += e.key;
    else if (e.key === '-') this.typed = this.typed.startsWith('-') ? this.typed.slice(1) : `-${this.typed}`;
    this.ctrl = e.ctrlKey || e.metaKey;
    this.apply();
  }

  private end(ok: boolean): void {
    const next = this.store.state;
    this.kind = null;
    this.shield.hidden = this.bar.hidden = true;
    this.view.hideGizmo = false;
    this.onStatus(null);
    if (ok && (this.keep || next !== this.base)) this.store.commit(next);
    else this.store.revert();
  }

  private apply(): void {
    const snapping = this.ctrl || this.snapOn;
    for (const b of this.bar.querySelectorAll<HTMLElement>('[data-modal^=Key]')) b.ariaPressed = String(this.axis === AXES[b.dataset.modal!]);
    const typed = this.typed && this.typed !== '-' && this.typed !== '.' && this.typed !== '-.' ? Number(this.typed) : null;
    const d = { move: new THREE.Vector3(), turn: new THREE.Quaternion(), scale: new THREE.Vector3(1, 1, 1) };
    let text: string;
    if (this.kind === 'width') {
      const { name, start, max, make } = this.width;
      const pulled = (this.now.x - this.from.x - (this.now.y - this.from.y)) * this.view.pixelAt(this.origin);
      const n = Math.min(max, Math.max(max / 100, typed ?? snap(start + pulled, SNAP.width, snapping)));
      this.onStatus(`${name} ${n.toFixed(2)}`);
      return this.store.preview(make(n));
    }
    if (this.kind === 'move') {
      // 숫자만 치면 축을 고르지 않았어도 X 로 본다
      const axis = this.axis ?? (typed !== null ? AXES.KeyX : null);
      if (axis) {
        const n = typed ?? snap(this.alongAxis(axis.dir), SNAP.move, snapping);
        d.move.copy(axis.dir).multiplyScalar(n);
        text = `이동 ${axis.name} ${n.toFixed(2)}`;
      } else {
        const a = this.view.onPlane(this.from, this.origin);
        const b = this.view.onPlane(this.now, this.origin);
        if (a && b) d.move.subVectors(b, a);
        d.move.set(snap(d.move.x, SNAP.move, snapping), snap(d.move.y, SNAP.move, snapping), snap(d.move.z, SNAP.move, snapping));
        text = `이동 ${d.move.toArray().map((n) => n.toFixed(2)).join(', ')}`;
      }
    } else {
      const c = this.view.toScreen(this.origin) ?? new THREE.Vector2();
      const a = this.from.clone().sub(c);
      const b = this.now.clone().sub(c);
      if (this.kind === 'turn') {
        const toEye = this.view.camera.position.clone().sub(this.origin).normalize();
        const dir = this.axis?.dir ?? toEye;
        const mouse = Math.atan2(-b.y, b.x) - Math.atan2(-a.y, a.x);
        const wrapped = Math.atan2(Math.sin(mouse), Math.cos(mouse)) * (dir.dot(toEye) < 0 ? -1 : 1);
        const n = typed !== null ? THREE.MathUtils.degToRad(typed) : snap(wrapped, SNAP.turn, snapping);
        d.turn.setFromAxisAngle(dir, n);
        text = `회전 ${this.axis?.name ?? '화면'} ${THREE.MathUtils.radToDeg(n).toFixed(1)}°`;
      } else {
        const n = typed ?? snap(b.length() / Math.max(1, a.length()), SNAP.scale, snapping);
        if (this.axis) d.scale.copy(this.axis.dir).multiplyScalar(n - 1).addScalar(1);
        else d.scale.setScalar(n);
        text = `크기 ${this.axis?.name ?? '전체'} ${n.toFixed(2)}배`;
      }
    }
    this.onStatus(text);
    this.store.preview(applyDelta(this.base, this.origin, d, this.store.sym, this.store.origin, this.store.keep));
  }

  /** 마우스가 축을 따라 움직인 거리 */
  private alongAxis(dir: THREE.Vector3): number {
    const at = (p: THREE.Vector2): number => {
      const ray = this.view.rayAt(p.x, p.y);
      const w = this.origin.clone().sub(ray.origin);
      const b = dir.dot(ray.direction);
      const den = 1 - b * b;
      return den < 1e-3 ? 0 : (b * ray.direction.dot(w) - dir.dot(w)) / den; // 축을 정면으로 보면 거리를 알 수 없다
    };
    return at(this.now) - at(this.from);
  }
}
