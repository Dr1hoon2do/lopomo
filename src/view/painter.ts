/** 색칠: 모델에 바로 칠하거나 도면에서 칠한다. 둘은 같은 그림이다 */
import { Quaternion, Vector2, Vector3 } from 'three';
import { flip } from '../core/mirror';
import type { V3 } from '../core/mesh';
import { over, ready, relayout, rubSheet, sample, SIZE, Stroke, Surface, type Paint, under } from '../core/paint';
import { replaceObj, type Obj, type State, type Store } from '../core/store';
import { turnOf } from '../core/tree';
import type { View } from './view';

export type PaintTool = 'brush' | 'erase' | 'pick';
type P2 = [number, number];

interface Active {
  base: State;
  o: Obj & { paint: Paint };
  stroke: Stroke;
  /** 여기까지 온 획을 at 까지 잇는다 */
  to: (at: Vector2) => void;
}

export class Painter {
  on = false;
  /** 도면을 펴 놓았다 */
  flat = false;
  tool: PaintTool = 'brush';
  /** 화면에서 본 반지름(px) */
  size = 14;
  color = 0;
  private active: Active | null = null;
  private readonly laid = new WeakMap<Obj, Obj & { paint: Paint }>();
  private surface: { o: Obj['mesh']; scale: V3; s: Surface } | null = null;

  constructor(
    private readonly store: Store,
    private readonly view: View,
    private readonly ring: HTMLElement,
    private readonly onPick: (color: number) => void,
  ) {
    const { canvas } = view;
    canvas.addEventListener('pointermove', (e) => {
      if (!this.on) return;
      const at = new Vector2(e.offsetX, e.offsetY);
      if (e.isPrimary) this.move(at);
      if (this.active || (e.pointerType === 'mouse' && !e.buttons)) this.showRing(at);
    });
    canvas.addEventListener('pointerup', (e) => e.isPrimary && this.finish());
    canvas.addEventListener('pointercancel', () => this.cancel());
    canvas.addEventListener('pointerleave', () => this.on && this.showRing(null));
  }

  get busy(): boolean {
    return this.active !== null;
  }

  showRing(at: Vector2 | null): void {
    this.ring.hidden = !at || this.tool === 'pick';
    if (at) Object.assign(this.ring.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${this.size * 2}px`, height: `${this.size * 2}px` });
  }

  /** 칠할 자리까지 마련한 모습. 칠하기 전에는 기록에 남기지 않는다 */
  lay(o: Obj): Obj & { paint: Paint } {
    let l = this.laid.get(o);
    if (!l) this.laid.set(o, (l = { ...o, ...ready(o) }));
    return l;
  }

  /** 모양을 많이 고쳐 그림이 늘어났을 때 지금 모양대로 다시 펼친다 */
  layAgain(): void {
    const o = this.store.active;
    if (o) this.store.commit({ objects: replaceObj(this.store.state.objects, o.id, relayout(o.mesh, o.scale, () => o.paint)) });
  }

  /** 모델에 닿았으면 칠하기 시작하고 true */
  down(e: PointerEvent): boolean {
    if (e.button !== 0 || !e.isPrimary) return false;
    const at = new Vector2(e.offsetX, e.offsetY);
    const hit = this.view.hitTop(at.x, at.y);
    const found = hit && this.store.state.objects.find((o) => o.id === hit.id);
    if (!hit || !found) return false;
    if (this.tool === 'pick') {
      const base = found.mesh.faces[hit.face].color;
      this.onPick(found.paint && hit.uv && hit.uv.x >= 0 ? over(base, sample(found.paint, hit.uv.x * SIZE, hit.uv.y * SIZE)) : base);
      return true;
    }
    this.begin(found, (o, stroke) => {
      const back = turnOf(o).invert();
      const local = (p: Vector3): V3 => p.clone().sub(new Vector3(...o.pos)).applyQuaternion(back as Quaternion).toArray();
      if (this.surface?.o !== o.mesh || this.surface.scale !== o.scale) this.surface = { o: o.mesh, scale: o.scale, s: new Surface(o.mesh, o.scale) };
      const { s } = this.surface;
      const eye = local(this.view.camera.position);
      const inside = s.isBack(hit.tri, eye);
      const sides = this.store.sym.reduce<((p: V3) => V3)[]>((all, axis) => [...all, ...all.map((f) => (p: V3) => flip(f(p), axis))], [(p) => p]);
      const step = Math.max(2, this.size / 2);
      const from = at.clone();
      let last: Vector3 | null = null;
      return (now) => {
        const steps = Math.max(1, Math.ceil(from.distanceTo(now) / step));
        const start = from.clone();
        for (let i = 1; i <= steps; i++) {
          from.lerpVectors(start, now, i / steps);
          const h = this.view.hitTop(from.x, from.y);
          if (h?.id !== o.id) {
            last = null; // 앞을 가린 다른 것을 넘어가면 끊는다
            continue;
          }
          const r = this.size * this.view.pixelAt(h.p);
          // 팔에서 몸통으로 건너뛴 것은 잇지 않는다
          const a = local(last && last.distanceTo(h.p) < r * 3 ? last : h.p);
          const b = local(h.p);
          for (const f of sides) s.rub(stroke, f(a), f(b), r, f(eye), inside);
          last = h.p;
        }
      };
    });
    this.move(at);
    this.showRing(at);
    return true;
  }

  /** 도면의 at(그림 px) 에서 시작한다. r 은 그림 px 로 잰 반지름 */
  downFlat(at: Vector2, r: number): void {
    const found = this.store.active;
    if (!found) return;
    const l = this.lay(found);
    const u = under(l.mesh);
    const islandAt = (p: Vector2): number => (p.x >= 0 && p.y >= 0 && p.x < SIZE && p.y < SIZE ? u.island[Math.floor(p.y) * SIZE + Math.floor(p.x)] : 0);
    if (this.tool === 'pick') {
      const k = (Math.floor(at.y) * SIZE + Math.floor(at.x)) * 4;
      if (islandAt(at)) this.onPick(over((u.rgba[k] << 16) | (u.rgba[k + 1] << 8) | u.rgba[k + 2], sample(l.paint, at.x, at.y)));
      return;
    }
    this.begin(found, (_, stroke) => {
      const last = at.clone();
      let island = 0;
      return (now) => {
        // 짧게 끊어 지나가는 조각마다 칠한다
        const start = last.clone();
        const steps = Math.max(1, Math.ceil(start.distanceTo(now) / Math.max(1, r / 2)));
        for (let i = 1; i <= steps; i++) {
          const a = last.toArray() as P2;
          last.lerpVectors(start, now, i / steps);
          island = islandAt(last) || island;
          if (island) rubSheet(stroke, u, island, a, last.toArray() as P2, r);
        }
      };
    });
    this.move(at);
  }

  private begin(found: Obj, make: (o: Obj & { paint: Paint }, stroke: Stroke) => Active['to']): void {
    const o = this.lay(found);
    const stroke = new Stroke(o.paint, this.tool === 'erase' ? null : this.color);
    this.active = { base: this.store.state, o, stroke, to: make(o, stroke) };
  }

  move(at: Vector2): void {
    const a = this.active;
    if (!a) return;
    a.to(at);
    const paint = a.stroke.paint();
    if (paint !== a.o.paint && paint !== this.store.state.objects.find((o) => o.id === a.o.id)?.paint)
      this.store.preview({ ...a.base, objects: replaceObj(a.base.objects, a.o.id, { mesh: a.o.mesh, paint }), sel: new Set([a.o.id]) });
  }

  finish(): void {
    const a = this.active;
    if (!a) return;
    this.active = null;
    this.ring.hidden = true;
    if (this.store.state !== a.base) this.store.commit({});
  }

  /** 두 번째 손가락이 닿으면 시점 조작이므로 하던 획을 되돌린다 */
  cancel(): void {
    if (!this.active) return;
    this.active = null;
    this.ring.hidden = true;
    this.store.revert();
  }
}
