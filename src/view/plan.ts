/** 도면: 펼친 모델을 종이 한 장으로 보여 준다. 한 손가락으로 칠하고 두 손가락으로 옮기고 키운다 */
import { Vector2 } from 'three';
import type { Face } from '../core/mesh';
import { flatten, PER_ROW, SIZE, TILE, type Paint } from '../core/paint';
import type { Painter } from './painter';

export class Plan {
  private readonly ctx: CanvasRenderingContext2D;
  /** 합친 그림. 화면에는 이것을 옮기고 키워 그린다 */
  private readonly sheet = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
  private readonly pixels = new ImageData(SIZE, SIZE);
  private shown: { faces: Face[]; paint: Paint; lines: Path2D } | null = null;
  private zoom = 0;
  private readonly at = new Vector2();
  private readonly fingers = new Map<number, Vector2>();
  private queued = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    painter: Painter,
    private readonly current: () => ReturnType<Painter['lay']> | null,
  ) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) this.release(); // 뗀 것을 놓친 손가락이 남아 있을 수 있다
      canvas.setPointerCapture(e.pointerId);
      const p = new Vector2(e.offsetX, e.offsetY);
      this.fingers.set(e.pointerId, p);
      if (this.fingers.size > 1) return painter.cancel();
      if (e.button !== 0) return;
      painter.downFlat(this.toSheet(p), painter.size / this.zoom);
      if (painter.busy) painter.showRing(p);
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = new Vector2(e.offsetX, e.offsetY);
      const old = this.fingers.get(e.pointerId);
      if (painter.busy) painter.move(this.toSheet(p));
      else if (old) {
        const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          const was = old.clone().add(other).divideScalar(2);
          this.scale(was, p.distanceTo(other) / Math.max(1, old.distanceTo(other)));
          this.at.add(p.clone().add(other).divideScalar(2).sub(was));
        } else if (e.buttons & 6) this.at.add(p).sub(old);
        this.queue();
      }
      if (old) this.fingers.set(e.pointerId, p);
      if (painter.busy || (e.pointerType === 'mouse' && !e.buttons)) painter.showRing(p);
    });
    for (const type of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(type, (e) => {
        this.fingers.delete(e.pointerId);
        if (type === 'pointerup') painter.finish();
        else painter.cancel();
      });
    canvas.addEventListener('pointerleave', () => painter.showRing(null));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.scale(new Vector2(e.offsetX, e.offsetY), Math.exp(-e.deltaY * 0.0015));
      this.queue();
    }, { passive: false });
  }

  release(): void {
    this.fingers.clear();
  }

  /** 종이가 화면에 다 들어오게 한다 */
  fit(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.zoom = (Math.min(w, h) * 0.96) / SIZE;
    this.at.set((w - SIZE * this.zoom) / 2, (h - SIZE * this.zoom) / 2);
    this.queue();
  }

  private toSheet(p: Vector2): Vector2 {
    return p.clone().sub(this.at).divideScalar(this.zoom);
  }
  private scale(around: Vector2, by: number): void {
    const next = Math.min(24, Math.max(0.15, this.zoom * by));
    this.at.sub(around).multiplyScalar(next / this.zoom).add(around);
    this.zoom = next;
  }

  queue(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.draw();
    });
  }

  private refresh(o: ReturnType<Painter['lay']>): Path2D {
    const { faces } = o.mesh;
    const old = this.shown?.faces === faces ? this.shown : null;
    if (old?.paint === o.paint) return old.lines;
    const changed = [...o.paint.keys()].filter((i) => !old || old.paint[i] !== o.paint[i]);
    flatten(o.mesh, o.paint, this.pixels.data, changed);
    const g = this.sheet.getContext('2d')!;
    for (const i of changed) g.putImageData(this.pixels, 0, 0, (i % PER_ROW) * TILE, Math.floor(i / PER_ROW) * TILE, TILE, TILE);
    let lines = old?.lines;
    if (!lines) {
      lines = new Path2D();
      // 선이 너무 많으면 그림을 다 가리고 느려진다
      if (faces.length < 20000)
        for (const { uv } of faces) {
          if (!uv) continue;
          for (let i = 0; i < uv.length; i += 2) lines[i ? 'lineTo' : 'moveTo'](uv[i] * SIZE, uv[i + 1] * SIZE);
          lines.closePath();
        }
    }
    this.shown = { faces, paint: o.paint, lines };
    return lines;
  }

  private draw(): void {
    const { canvas, ctx } = this;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const dpr = Math.min(2, devicePixelRatio);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) Object.assign(canvas, { width: Math.round(w * dpr), height: Math.round(h * dpr) });
    if (!this.zoom) return this.fit();
    const css = getComputedStyle(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(this.at.x, this.at.y);
    ctx.scale(this.zoom, this.zoom);
    ctx.fillStyle = css.getPropertyValue('--paper');
    ctx.fillRect(0, 0, SIZE, SIZE);
    const o = this.current();
    if (!o) return;
    const lines = this.refresh(o);
    ctx.imageSmoothingEnabled = this.zoom * dpr < 3;
    ctx.drawImage(this.sheet, 0, 0);
    ctx.lineWidth = 1 / this.zoom;
    ctx.strokeStyle = '#16302c80';
    ctx.stroke(lines);
  }
}
