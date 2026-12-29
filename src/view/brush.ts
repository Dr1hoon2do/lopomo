/**
 * 브러시: 요소를 고르지 않고 모델을 바로 문지른다. 끌기, 부드럽게, 줄이기, 선 넣기.
 * 손가락이 모델에 닿으면 브러시, 빈 곳에 닿으면 시점 회전이다
 */
import { Matrix3, Vector2, Vector3 } from 'three';
import { grab, neighbors, smooth, weightsAround, type Weights } from '../core/brush';
import { loopCutSym } from '../core/cut';
import type { ElemMode, Mesh } from '../core/mesh';
import { loadSimplifier, simplifyNear, type Simplifier } from '../core/simplify';
import { replaceObj, type Obj, type State, type Store } from '../core/store';
import { objMatrix } from '../core/tree';
import type { View } from './view';

export type Tool = 'grab' | 'smooth' | 'reduce' | 'cut';

interface Stroke {
  base: State;
  o: Obj;
  from: Vector2;
  far: boolean;
  /** 여기까지 온 획을 at 까지 잇는다 */
  to: (at: Vector2) => void;
}

export class Brush {
  on = false;
  tool: Tool = 'grab';
  /** 화면에서 본 반지름(px) */
  size = 70;
  snapOn = false;
  private stroke: Stroke | null = null;
  private simplifier: Simplifier | null = null;

  constructor(
    private readonly store: Store,
    private readonly view: View,
    private readonly ring: HTMLElement,
    private readonly onStatus: (text: string | null) => void,
    private readonly onFail: (text: string) => void,
  ) {
    const { canvas } = view;
    canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      const at = new Vector2(e.offsetX, e.offsetY);
      if (this.stroke && e.isPrimary) this.move(at);
      if (this.stroke || (e.pointerType === 'mouse' && !e.buttons)) this.showRing(at);
    });
    canvas.addEventListener('pointerup', (e) => e.isPrimary && this.finish());
    canvas.addEventListener('pointercancel', () => this.cancel());
    canvas.addEventListener('pointerleave', () => (ring.hidden = true));
  }

  get active(): boolean {
    return this.on && this.store.state.edit !== null;
  }
  /** 촘촘한 모델은 점이 모양을 다 가려서, 줄일 때는 선만 보여 준다 */
  get mode(): ElemMode {
    return this.tool === 'reduce' ? 'edge' : 'vert';
  }
  get busy(): boolean {
    return this.stroke !== null;
  }

  /** 줄이기를 쓰기 전에 부른다 */
  async load(): Promise<void> {
    this.simplifier ??= await loadSimplifier();
  }

  /** at 이 null 이면 치운다 */
  showRing(at: Vector2 | null): void {
    this.ring.hidden = !at || this.tool === 'cut';
    if (at) Object.assign(this.ring.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${this.size * 2}px`, height: `${this.size * 2}px` });
  }

  /** 모델에 닿았으면 획을 시작하고 true */
  down(e: PointerEvent): boolean {
    const o = this.store.editing;
    if (!o || e.button !== 0 || !e.isPrimary) return false;
    const at = new Vector2(e.offsetX, e.offsetY);
    const to = { grab: this.grab, smooth: this.smooth, reduce: this.reduce, cut: this.cut }[this.tool].call(this, o, at, e.pointerType !== 'mouse');
    if (!to) return false;
    this.stroke = { base: this.store.state, o, from: at, far: false, to };
    this.view.hideGizmo = true; // 움직이는 점을 고른 것처럼 보여 주지만 화살표는 필요 없다
    if (this.tool === 'cut') to(at);
    this.showRing(at);
    return true;
  }

  private move(at: Vector2): void {
    const s = this.stroke!;
    s.far ||= at.distanceTo(s.from) > 4;
    if (s.far) s.to(at);
  }

  private finish(): void {
    const s = this.stroke;
    if (!s) return;
    if (!s.far && (this.tool === 'smooth' || this.tool === 'reduce')) s.to(s.from); // 톡 누르면 한 번만 문지른다
    const next = this.store.state;
    this.end();
    if (next !== s.base) this.store.commit({ ...next, elems: new Set() });
    else if (this.tool === 'cut') this.onFail('여기는 이어지는 면이 없어서 선을 넣을 수 없습니다. 옆의 다른 선 가까이를 눌러 보세요.');
  }

  /** 두 번째 손가락이 닿으면 시점 조작이므로 하던 획을 되돌린다 */
  cancel(): void {
    if (!this.stroke) return;
    this.end();
    this.store.revert();
  }

  private end(): void {
    this.stroke = null;
    this.view.hideGizmo = false;
    this.ring.hidden = true;
    this.onStatus(null);
  }

  private show(o: Obj, mesh: Mesh, w: Weights): void {
    const { base } = this.stroke!;
    this.store.preview({ ...base, objects: replaceObj(base.objects, o.id, { mesh }), mode: this.mode, elems: new Set([...w.keys()].map(String)) });
  }

  private grab(o: Obj, at: Vector2, touch: boolean): Stroke['to'] | null {
    const center = this.view.nearVert(o, at.x, at.y, touch);
    if (center === null) return null;
    const mat = objMatrix(o);
    const origin = new Vector3(...o.mesh.verts[center]).applyMatrix4(mat);
    const w = weightsAround(o.mesh, mat, center, this.size * this.view.pixelAt(origin));
    const start = this.view.onPlane(at, origin);
    const toLocal = new Matrix3().setFromMatrix4(mat.clone().invert());
    return (now) => {
      const p = this.view.onPlane(now, origin);
      if (p && start) this.show(o, grab(o.mesh, w, center, p.sub(start).applyMatrix3(toLocal), this.store.sym), w);
    };
  }

  private smooth(o: Obj, at: Vector2, touch: boolean): Stroke['to'] | null {
    if (this.view.nearVert(o, at.x, at.y, touch) === null) return null;
    const near = neighbors(o.mesh);
    let { mesh } = o;
    return this.dabs(o, at, touch, () => mesh, (w, center) => (mesh = smooth(mesh, w, center, near, this.store.sym)), (w) => this.show(o, mesh, w));
  }

  /** 한 획에 문지른 곳을 절반으로 줄인다. 같은 획에서 여러 번 지나가도 더 줄지 않게 늘 원래 모양에서 다시 줄인다 */
  private reduce(o: Obj, at: Vector2, touch: boolean): Stroke['to'] | null {
    const first = this.view.nearVert(o, at.x, at.y, touch);
    if (first === null || !this.simplifier) return null;
    const near = new Set<number>();
    return this.dabs(o, at, touch, () => o.mesh, (w) => w.forEach((_, i) => near.add(i)), () => this.show(o, simplifyNear(this.simplifier!, o.mesh, near, 0.5, this.store.sym, first), new Map()));
  }

  /** 지나간 자리마다 dab 을, 움직일 때마다 끝으로 show 를 부른다. 빨리 문질러도 건너뛰지 않는다 */
  private dabs(o: Obj, at: Vector2, touch: boolean, mesh: () => Mesh, dab: (w: Weights, center: number) => void, show: (w: Weights) => void): Stroke['to'] {
    const mat = objMatrix(o);
    const step = Math.max(6, this.size / 4);
    const last = at.clone();
    return (now) => {
      const count = this.stroke!.far ? Math.floor(last.distanceTo(now) / step) : 1;
      let w: Weights | null = null;
      for (let i = 0; i < count; i++) {
        if (this.stroke!.far) last.add(now.clone().sub(last).setLength(step));
        const center = this.view.nearVert(o, last.x, last.y, touch);
        if (center === null) continue;
        w = weightsAround(mesh(), mat, center, this.size * this.view.pixelAt(new Vector3(...mesh().verts[center]).applyMatrix4(mat)));
        dab(w, center);
      }
      if (w) show(w);
    };
  }

  private cut(o: Obj, at: Vector2, touch: boolean): Stroke['to'] | null {
    const edge = this.view.nearEdge(o, at.x, at.y, touch);
    if (!edge) return null;
    return (now) => {
      let t = this.view.alongEdge(o, edge, now);
      if (this.snapOn) t = Math.round(t * 10) / 10;
      else if (Math.abs(t - 0.5) < 0.06) t = 0.5; // 가운데에 잘 붙게
      t = Math.min(0.95, Math.max(0.05, t));
      const r = loopCutSym(o.mesh, edge, t, this.store.sym);
      if (!r) return;
      const { base } = this.stroke!;
      this.onStatus(t === 0.5 ? '선 넣기 한가운데' : `선 넣기 ${Math.round(t * 100)}%`);
      this.store.preview({ ...base, objects: replaceObj(base.objects, o.id, { mesh: r.mesh }), mode: 'edge', elems: new Set(r.line) });
    };
  }
}
