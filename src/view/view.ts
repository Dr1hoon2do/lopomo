/** 3D 화면: 상태를 그리고, 화면의 한 점이 무엇을 가리키는지 찾는다. 상태를 바꾸지 않는다 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { edgeVerts, elemVerts, faceEdges, meshEdges, type ElemMode, type Mesh } from '../core/mesh';
import { twins, type Axes, type Axis } from '../core/mirror';
import { BLANK, PER_ROW, SIZE, TILE, type Paint } from '../core/paint';
import { mirrorAt } from '../core/pair';
import type { Obj, State } from '../core/store';
import { pivotOf, selectedPoints } from '../core/transform';
import { objMatrix, tops, withChildren, visibleObjs } from '../core/tree';
import { flatGeometry } from '../io/geometry';

const INK = 0x16302c;
const PICK = 0xffc93c;
const TWIN = 0xffeebb;

interface Part {
  src: Mesh;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  triFace: number[];
  /** 모든 선. 고를 때마다 다시 만들지 않는다 */
  edges?: THREE.BufferGeometry;
  /** 칠한 그림과, 지금 거기 올라가 있는 것 */
  skin?: { map: THREE.DataTexture; paint: Paint };
}
/** 바닥에 적는 방향. [글자, 축, 부호] */
const SIDES = [['앞', 2, 1], ['뒤', 2, -1], ['오른쪽', 0, 1], ['왼쪽', 0, -1]] as const;

function label(text: string): THREE.Sprite {
  const c = Object.assign(document.createElement('canvas'), { width: 256, height: 96 });
  const g = c.getContext('2d')!;
  Object.assign(g, { font: '700 64px sans-serif', textAlign: 'center', textBaseline: 'middle', fillStyle: '#fff' });
  g.fillText(text, 128, 50);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false }));
  s.scale.set(0.8, 0.3, 1);
  return s;
}
/** 참고 그림의 자리. at, bottom, height 는 그림을 넣을 때의 모델 자리이고 나머지는 거기서 맞춘 값이다 */
export interface RefPlace {
  /** 화면 가로 방향의 가운데 (앞이면 X, 오른쪽이면 Z) */
  at: number;
  bottom: number;
  height: number;
  /** 2 의 몇 제곱 배 */
  size: number;
  x: number;
  y: number;
  fade: number;
  flip: boolean;
  show: boolean;
}
export const REF_FROM: [number, number, number][] = [[0, 0, 1], [1, 0, 0]];
/** 면이 이보다 많으면 선을 가늘게 그리고, 오브젝트를 고를 때는 모든 선 대신 둘러싼 상자만 그린다 */
const HEAVY = 20000;
const FOV = 45;
/** 참고 그림을 볼 때. 멀리서 당겨 보면 가까운 곳과 먼 곳의 크기가 같아져서 그림의 윤곽과 맞는다 */
const FLAT = 4;
const spread = (fov: number): number => Math.tan(THREE.MathUtils.degToRad(fov / 2));

const EMPTY = new Uint8Array(TILE * TILE * 4);

export type Rect = { x0: number; y0: number; x1: number; y1: number };

export class View {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 2000);
  readonly orbit: OrbitControls;
  readonly gizmo: TransformControls;
  /** 기즈모가 붙는 자리 (선택한 것의 가운데) */
  readonly pivot = new THREE.Object3D();
  xray = false;
  /** G/R/S 나 돌출로 움직이는 동안에는 기즈모를 치운다 */
  hideGizmo = false;
  /** 고른 모델의 모양이 잘 보이게 선과 기즈모를 치우고 둘러싼 상자만 그린다 */
  plain = false;
  /** 색칠하는 동안에는 모델만 보여 준다 */
  bare = false;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly parts = new Map<number, Part>();
  private readonly overlay = new THREE.Group();
  /** 덧그리는 재질. 버렸다 다시 만들면 끄는 동안 매번 셰이더를 컴파일해서 느려진다 */
  private readonly paints = new Map<string, THREE.Material>();
  private readonly ray = new THREE.Raycaster();
  private readonly stamp = new THREE.DataTexture(new Uint8Array(EMPTY), TILE, TILE);
  /** 앞과 오른쪽 참고 그림 */
  /** 원근: 'auto' 는 참고 그림을 똑바로 볼 때만 끈다. 'on' 은 늘 켜고 'off' 는 늘 끈다 */
  private lens = 'auto';
  private refsAlways = false;
  private readonly refs: { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; show: boolean }[];
  private readonly sides = SIDES.map(([text]) => label(text));
  /** 가는 격자, 다섯 칸마다 굵은 격자, X 축, Z 축 */
  private readonly floor: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>[];
  /** 배경 위에서 잘 보이는 색 */
  private ink = 0xffffff;
  private marks = 1;
  private queued = false;
  private state!: State;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    const sun = new THREE.DirectionalLight(0xffffff, 2.1);
    sun.position.set(3, 6, 4);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8f9f9a, 1.7), sun);
    const line = (at: number, cross: boolean): THREE.Vector3[] =>
      // 한 칸씩 끊는다. 카메라 뒤로 이어지는 긴 선을 통째로 버리는 소프트웨어 렌더러가 있다
      Array.from({ length: 40 }, (_, i) => [i - 20, i - 19]).flat().map((n) => (cross ? new THREE.Vector3(n, 0, at) : new THREE.Vector3(at, 0, n)));
    const lines = (pts: THREE.Vector3[]) => new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial());
    const grid = Array.from({ length: 41 }, (_, i) => i - 20).filter((n) => n !== 0);
    const both = (ns: number[]): THREE.Vector3[] => ns.flatMap((n) => [...line(n, true), ...line(n, false)]);
    this.floor = [both(grid.filter((n) => n % 5)), both(grid.filter((n) => n % 5 === 0)), line(0, true), line(0, false)].map(lines);
    this.refs = [0, 1].map(() => {
      // 모델과 격자보다 먼저 그려 뒤에 깔리게 한다. transparent 로 두면 모델보다 나중에 그려진다
      const material = new THREE.MeshBasicMaterial({ blending: THREE.CustomBlending, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
      mesh.renderOrder = -1;
      mesh.visible = false;
      return { mesh, show: false };
    });
    this.refs[1].mesh.rotation.y = Math.PI / 2;
    this.scene.add(
      ...this.refs.map((r) => r.mesh),
      ...this.floor,
      this.overlay,
      this.pivot,
      ...this.sides,
    );

    this.camera.position.set(3.2, 2.6, 4.2);
    // 화살표가 먼저 손가락을 받아야 화살표를 잡은 손가락을 시점 조작이 세지 않는다
    this.gizmo = new TransformControls(this.camera, canvas);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
    this.orbit.addEventListener('change', () => {
      this.flatten();
      this.render();
    });
    // 그림에 맞춰 보다가 살짝 돌아가면 제자리로 되돌린다. 돌려도 보이는 그림은 사라지지 않으니 그대로 둔다
    this.orbit.addEventListener('end', () => {
      if (this.refsAlways) return;
      const i = this.refSide(0.985);
      if (i >= 0) this.look(...REF_FROM[i]);
    });
    // 폰은 뒤에 남은 앱의 그래픽 메모리를 거둬 간다. 돌려받으면 다시 그려야 빈 화면으로 남지 않는다
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.render());
    this.gizmo.addEventListener('change', () => this.render());
    this.gizmo.addEventListener('dragging-changed', (e) => (this.orbit.enabled = !e.value));
    this.scene.add(this.gizmo.getHelper());

    new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera); // 크기가 바뀌면 화면이 지워지므로 바로 그린다
    }).observe(canvas);
  }

  /** 닿은 손가락이 없다. 뗐다는 신호를 놓쳤어도 화살표와 시점 조작이 손가락을 놓게 한다 */
  release(): void {
    this.gizmo.enabled = true;
    if (this.gizmo.dragging) this.gizmo.pointerUp(null);
    this.orbit.disconnect();
    this.orbit.connect(this.canvas);
  }

  render(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** 설정대로 꾸민다. 격자와 글자는 배경이 밝으면 어둡게, 어두우면 밝게 바꾼다 */
  setLook(look: { bg: string; grid: boolean; axes: boolean; dirs: boolean; marks: number; lens: string; refsAlways: boolean }): void {
    this.lens = look.lens;
    this.refsAlways = look.refsAlways;
    this.flatten();
    const bg = new THREE.Color(look.bg);
    const [r, g, b] = bg.toArray(); // 선형 값이라 그대로 밝기를 셈할 수 있다
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.35;
    this.ink = light ? INK : 0xffffff;
    this.marks = look.marks;
    this.scene.background = bg;
    const mix = (k: number): THREE.Color => new THREE.Color().setStyle(look.bg).convertLinearToSRGB().lerp(new THREE.Color(this.ink).convertLinearToSRGB(), k).convertSRGBToLinear();
    const colors = [mix(0.14), mix(0.4), new THREE.Color(light ? 0xc8402e : 0xff8a7a), new THREE.Color(light ? 0x2a6fb5 : 0x8fc7ff)];
    for (const [i, l] of this.floor.entries()) {
      l.material.color.copy(colors[i]);
      l.visible = i < 2 ? look.grid : look.axes;
    }
    for (const [i, s] of this.sides.entries()) {
      s.material.color.copy(i ? mix(0.75) : new THREE.Color(light ? 0xa85a00 : PICK));
      s.visible = look.dirs;
    }
  }

  sync(s: State, sym: Axes): void {
    this.state = s;
    const shown = visibleObjs(s.objects);
    for (const [id, p] of this.parts)
      if (!shown.some((o) => o.id === id)) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.edges?.dispose();
        p.mesh.material.dispose();
        p.skin?.map.dispose();
        this.parts.delete(id);
      }
    for (const o of shown) this.syncPart(o);
    const box = this.placeSides();
    this.drawOverlay(s, sym);
    if (s.edit === null && s.sel.size && !this.plain && !this.bare) {
      const at = new THREE.Vector3(...mirrorAt(s.objects, [...s.sel].at(-1)!));
      box.expandByPoint(at);
      for (const axis of sym) this.overlay.add(this.mirrorPlane(box, axis, at.getComponent(axis)));
    }
    if (!this.gizmo.dragging) this.placeGizmo(s);
    this.render();
  }

  /** 방향 글자를 모델에 가리지 않게 바깥으로 민다 */
  private placeSides(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const p of this.parts.values()) box.expandByObject(p.mesh);
    for (const [i, [, axis, sign]] of SIDES.entries()) {
      const reach = Math.max(0.5, (sign > 0 ? box.max : box.min).getComponent(axis) * sign); // 비었으면 -Infinity 라 0.5 가 된다
      this.sides[i].position.set(0, 0, 0).setComponent(axis, sign * (reach + 0.6));
    }
    return box;
  }

  private syncPart(o: Obj): void {
    let p = this.parts.get(o.id);
    if (!p) {
      // 선을 면 위에 또렷하게 그리려고 면을 살짝 뒤로 민다
      const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      p = { src: { verts: [], faces: [] }, mesh: new THREE.Mesh(new THREE.BufferGeometry(), material), triFace: [] };
      p.mesh.userData.id = o.id;
      p.mesh.matrixAutoUpdate = false;
      this.scene.add(p.mesh);
      this.parts.set(o.id, p);
    }
    if (p.src !== o.mesh) {
      const { geo, triFace } = flatGeometry(o.mesh);
      const colors = new Float32Array(triFace.length * 9);
      const c = new THREE.Color();
      triFace.forEach((f, i) => {
        c.set(o.mesh.faces[f].color);
        for (let k = 0; k < 9; k += 3) c.toArray(colors, i * 9 + k);
      });
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      p.mesh.geometry.dispose();
      p.edges?.dispose();
      p.edges = undefined;
      p.mesh.geometry = geo;
      p.triFace = triFace;
      p.src = o.mesh;
    }
    this.syncSkin(p, o.paint);
    const m = p.mesh.material;
    if (m.transparent !== this.xray) {
      Object.assign(m, { transparent: this.xray, opacity: this.xray ? 0.45 : 1, depthWrite: !this.xray });
      m.needsUpdate = true;
    }
    p.mesh.matrix.copy(objMatrix(o));
    p.mesh.matrixWorld.copy(p.mesh.matrix);
  }

  /** 칠한 그림을 면 색 위에 덮는다. 바뀐 타일만 그래픽 메모리로 보낸다 */
  private syncSkin(p: Part, paint: Paint | undefined): void {
    if (!p.skin) {
      if (!paint?.some((t) => t)) return;
      const map = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE);
      Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
      p.skin = { map, paint: BLANK };
      p.mesh.material.onBeforeCompile = (s) => {
        s.uniforms.skin = { value: map };
        s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec2 vSkin;\nvoid main() {\nvSkin = uv;');
        // 붓이 색을 섞는 것과 같게 sRGB 값에서 덮는다. 칠할 자리가 없는 면은 uv 가 음수다
        s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying vec2 vSkin;\nuniform sampler2D skin;\nvoid main() {').replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec4 dye = texture2D(skin, vSkin);
          if (vSkin.x >= 0.0) diffuseColor.rgb = sRGBTransferEOTF(vec4(sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb * (1.0 - dye.a) + dye.rgb, 1.0)).rgb;`,
        );
      };
      p.mesh.material.customProgramCacheKey = () => 'skin';
      p.mesh.material.needsUpdate = true;
    }
    const { map, paint: old } = p.skin;
    const now = paint ?? BLANK;
    if (now === old) return;
    p.skin.paint = now;
    const all = map.image.data as Uint8Array;
    const changed = [...now.keys()].filter((i) => now[i] !== old[i]);
    for (const i of changed) {
      const [x, y] = [(i % PER_ROW) * TILE, Math.floor(i / PER_ROW) * TILE];
      const tile = now[i] ?? EMPTY;
      for (let r = 0; r < TILE; r++) all.set(tile.subarray(r * TILE * 4, (r + 1) * TILE * 4), ((y + r) * SIZE + x) * 4);
      if (changed.length > 60) continue;
      this.stamp.image.data!.set(tile);
      this.renderer.copyTextureToTexture(this.stamp, map, null, new THREE.Vector2(x, y));
    }
    if (changed.length > 60) map.needsUpdate = true;
  }

  private paint(key: string, make: () => THREE.Material): THREE.Material {
    let p = this.paints.get(key);
    if (!p) this.paints.set(key, (p = make()));
    p.depthTest = !this.xray;
    return p;
  }

  private lines(m: Mesh, keys: Iterable<string>, color: number, width: number): THREE.Object3D {
    const pos = [...keys].flatMap((k) => edgeVerts(k).flatMap((v) => m.verts[v]));
    const l = new LineSegments2(new LineSegmentsGeometry().setPositions(pos), this.linePaint(color, width));
    l.frustumCulled = false;
    return l;
  }

  private allLines(o: Obj, color: number, width: number): THREE.Object3D {
    const p = this.parts.get(o.id)!;
    const thin = o.mesh.faces.length > HEAVY;
    if (!p.edges) {
      const { verts, faces } = o.mesh;
      const seen = new Set<number>();
      const pos: number[] = [];
      for (const { v } of faces)
        for (const [i, a] of v.entries()) {
          const b = v[(i + 1) % v.length];
          const key = Math.min(a, b) * verts.length + Math.max(a, b);
          if (seen.has(key)) continue;
          seen.add(key);
          pos.push(...verts[a], ...verts[b]);
        }
      p.edges = thin ? new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)) : new LineSegmentsGeometry().setPositions(pos);
    }
    const l = thin
      ? new THREE.LineSegments(p.edges, this.paint(`thin ${color}`, () => new THREE.LineBasicMaterial({ color })))
      : new LineSegments2(p.edges as LineSegmentsGeometry, this.linePaint(color, width));
    l.frustumCulled = false;
    return l;
  }

  private linePaint(color: number, width: number): LineMaterial {
    return this.paint(`line ${color} ${width * this.marks}`, () => new LineMaterial({ color, linewidth: width * this.marks })) as LineMaterial;
  }

  private points(m: Mesh, ids: Iterable<number>, color: number, size: number): THREE.Object3D {
    const geo = new THREE.BufferGeometry().setFromPoints([...ids].map((i) => new THREE.Vector3(...m.verts[i])));
    const p = new THREE.Points(geo, this.paint(`point ${color} ${size * this.marks}`, () => new THREE.PointsMaterial({ color, size: size * this.marks, sizeAttenuation: false })));
    p.frustumCulled = false;
    return p;
  }

  private drawOverlay(s: State, sym: Axes): void {
    const kept = new Set([...this.parts.values()].map((p) => p.edges));
    this.overlay.traverse((o) => void (!kept.has((o as THREE.Mesh).geometry) && (o as THREE.Mesh).geometry?.dispose()));
    this.overlay.clear();
    if (this.bare) return;
    for (const o of s.objects) {
      const editing = o.id === s.edit;
      if (!editing && !s.sel.has(o.id)) continue;
      const g = new THREE.Group();
      objMatrix(o).decompose(g.position, g.quaternion, g.scale);
      this.overlay.add(g);
      if (!o.mesh.faces.length) continue;
      const heavy = o.mesh.faces.length > HEAVY;
      if (!editing) {
        g.add(heavy || this.plain ? this.boxLines(o) : this.allLines(o, PICK, 2));
        continue;
      }
      const twin = new Set([...twins(o.mesh, s.mode, s.elems, sym)].filter((e) => !s.elems.has(e)));
      for (const axis of sym) g.add(this.mirrorPlane(new THREE.Box3().setFromPoints(o.mesh.verts.map((v) => new THREE.Vector3(...v))), axis));
      // 고른 것은 빼고 그린다. 같은 자리에 겹치면 얼룩진다
      g.add(s.mode === 'edge' && s.elems.size && !heavy ? this.lines(o.mesh, [...meshEdges(o.mesh)].filter((k) => !s.elems.has(k) && !twin.has(k)), INK, 1.25) : this.allLines(o, INK, 1.25));
      if (s.mode === 'vert') g.add(this.points(o.mesh, [...o.mesh.verts.keys()].filter((i) => !s.elems.has(String(i)) && !twin.has(String(i))), INK, 7));
      if (!s.elems.size) continue;
      for (const [set, color, opacity] of [[s.elems, PICK, 0.6], [twin, TWIN, 0.4]] as const) {
        if (!set.size) continue;
        if (s.mode === 'vert') g.add(this.points(o.mesh, elemVerts(o.mesh, 'vert', set), color, 10));
        else if (s.mode === 'edge') g.add(this.lines(o.mesh, set, color, 4));
        else {
          const { geo } = flatGeometry(o.mesh, [...set].map(Number));
          g.add(new THREE.Mesh(geo, this.paint(`face ${color}`, () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }))));
        }
      }
    }
  }

  private boxLines(o: Obj): THREE.Object3D {
    const { geometry } = this.parts.get(o.id)!.mesh;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const size = geometry.boundingBox!.getSize(new THREE.Vector3());
    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(...size.toArray()));
    const l = new LineSegments2(new LineSegmentsGeometry().fromEdgesGeometry(box), this.linePaint(PICK, 2));
    geometry.boundingBox!.getCenter(l.position);
    return l;
  }

  /** 거울 자리를 보여 주는 옅은 판. 모델보다 조금 크다 */
  private mirrorPlane(box: THREE.Box3, axis: Axis, at = 0): THREE.Object3D {
    const c = box.getCenter(new THREE.Vector3()).setComponent(axis, at);
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(1.3).addScalar(0.15).setComponent(axis, 1e-4);
    const plane = new THREE.Mesh(new THREE.BoxGeometry(...size.toArray()), this.paint(`mirror ${this.ink}`, () => new THREE.MeshBasicMaterial({ color: this.ink, transparent: true, opacity: 0.16, depthWrite: false })));
    plane.position.copy(c);
    return plane;
  }

  placeGizmo(s: State): void {
    const at = this.hideGizmo || this.plain || this.bare ? null : pivotOf(s);
    if (!at) return void this.gizmo.detach();
    this.pivot.position.copy(at);
    this.pivot.scale.set(1, 1, 1);
    this.pivot.rotation.set(0, 0, 0);
    const [only, more] = s.edit === null ? tops(s.objects, s.sel) : [];
    if (only && !more && this.gizmo.mode === 'scale') this.pivot.rotation.set(...only.rot);
    this.pivot.updateMatrixWorld();
    this.gizmo.attach(this.pivot);
  }

  /** 월드 좌표 → 캔버스 안의 픽셀. 카메라 뒤면 null */
  toScreen(p: THREE.Vector3): THREE.Vector2 | null {
    const v = p.clone().project(this.camera);
    return v.z > 1 || v.z < -1 ? null : new THREE.Vector2(((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight);
  }

  rayAt(x: number, y: number): THREE.Ray {
    const ndc = new THREE.Vector2((x / this.canvas.clientWidth) * 2 - 1, 1 - (y / this.canvas.clientHeight) * 2);
    this.ray.near = 0;
    this.ray.far = Infinity;
    this.ray.setFromCamera(ndc, this.camera);
    return this.ray.ray;
  }

  /** 화면의 점을 through 를 지나고 화면과 나란한 평면에 옮긴다 */
  onPlane(at: THREE.Vector2, through: THREE.Vector3): THREE.Vector3 | null {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), through);
    return this.rayAt(at.x, at.y).intersectPlane(plane, new THREE.Vector3());
  }

  /** p 만큼 떨어진 곳에서 화면 1px 의 길이 */
  pixelAt(p: THREE.Vector3): number {
    const depth = p.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new THREE.Vector3()));
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * depth) / this.canvas.clientHeight;
  }

  private visible(p: THREE.Vector3): boolean {
    if (this.xray) return true;
    const dir = p.clone().sub(this.camera.position);
    const dist = dir.length();
    this.ray.set(this.camera.position, dir.normalize());
    this.ray.near = 0;
    this.ray.far = dist * (1 - (0.001 * spread(this.camera.fov)) / spread(FOV)) - 1e-4;
    return !this.ray.intersectObjects([...this.parts.values()].map((q) => q.mesh), false).length;
  }

  pickObject(x: number, y: number): number | null {
    this.rayAt(x, y);
    return this.ray.intersectObjects([...this.parts.values()].map((p) => p.mesh), false)[0]?.object.userData.id ?? null;
  }

  /** 화면의 점에서 맨 앞에 보이는 것. tri 는 그 오브젝트의 몇 번째 삼각형인지 */
  hitTop(x: number, y: number): { id: number; face: number; tri: number; p: THREE.Vector3; uv?: THREE.Vector2 } | null {
    this.rayAt(x, y);
    const hit = this.ray.intersectObjects([...this.parts.values()].map((p) => p.mesh), false)[0];
    if (!hit) return null;
    const { id } = hit.object.userData as { id: number };
    return { id, face: this.parts.get(id)!.triFace[hit.faceIndex!], tri: hit.faceIndex!, p: hit.point, uv: hit.uv };
  }

  private hit(o: Obj, x: number, y: number): { face: number; p: THREE.Vector3 } | null {
    const part = this.parts.get(o.id)!;
    this.rayAt(x, y);
    const hit = this.ray.intersectObject(part.mesh, false)[0];
    return hit ? { face: part.triFace[hit.faceIndex!], p: hit.point } : null;
  }

  /** 손가락이 닿은 면에서 가장 가까운 점. 살짝 빗나가면 화면에서 가까운 점 */
  nearVert(o: Obj, x: number, y: number, touch: boolean): number | null {
    const hit = this.hit(o, x, y);
    if (!hit) {
      const key = this.pickElem(o, x, y, touch, 'vert');
      return key === null ? null : +key;
    }
    const { mesh } = this.state.objects.find((q) => q.id === o.id)!; // 문지르는 동안에는 o 보다 새 모양이다
    const mat = objMatrix(o);
    const far = (i: number): number => new THREE.Vector3(...mesh.verts[i]).applyMatrix4(mat).distanceToSquared(hit.p);
    return mesh.faces[hit.face].v.reduce((a, b) => (far(b) < far(a) ? b : a));
  }

  /** 손가락이 닿은 면에서 화면으로 가장 가까운 변 */
  nearEdge(o: Obj, x: number, y: number, touch: boolean): string | null {
    const hit = this.hit(o, x, y);
    if (!hit) return this.pickElem(o, x, y, touch, 'edge');
    const world = this.worldVerts(o);
    const at = new THREE.Vector2(x, y);
    const far = (k: string): number => this.toEdge(world, k, at)?.d ?? Infinity;
    return faceEdges(o.mesh.faces[hit.face]).reduce((a, b) => (far(b) < far(a) ? b : a));
  }

  /** 화면의 점과 가장 가까운 변 위의 자리 0~1 */
  alongEdge(o: Obj, key: string, at: THREE.Vector2): number {
    const [a, b] = edgeVerts(key).map((i) => new THREE.Vector3(...o.mesh.verts[i]).applyMatrix4(objMatrix(o)));
    const p = new THREE.Vector3();
    this.rayAt(at.x, at.y).distanceSqToSegment(a, b, undefined, p);
    return p.distanceTo(a) / (a.distanceTo(b) || 1);
  }

  private toEdge(world: THREE.Vector3[], key: string, at: THREE.Vector2): { d: number; p: THREE.Vector3 } | null {
    const [a, b] = edgeVerts(key).map((i) => world[i]);
    const [sa, sb] = [this.toScreen(a), this.toScreen(b)];
    if (!sa || !sb) return null;
    const ab = sb.clone().sub(sa);
    const t = THREE.MathUtils.clamp(at.clone().sub(sa).dot(ab) / (ab.lengthSq() || 1), 0, 1);
    return { d: sa.addScaledVector(ab, t).distanceTo(at), p: a.clone().lerp(b, t) };
  }

  /** 편집 중인 메시에서 화면의 점에 가장 가까운 요소 */
  pickElem(o: Obj, x: number, y: number, touch: boolean, mode: ElemMode = this.state.mode): string | null {
    if (mode === 'face') {
      const hit = this.hit(o, x, y);
      return hit ? String(hit.face) : null;
    }
    const world = this.worldVerts(o);
    const at = new THREE.Vector2(x, y);
    const found: { key: string; d: number; p: THREE.Vector3 }[] = [];
    // 면이 많으면 전부 훑는 대신 닿은 면에서만 찾는다
    const face = o.mesh.faces.length > HEAVY / 4 ? this.hit(o, x, y)?.face : undefined;
    const near = face === undefined ? null : o.mesh.faces[face];
    if (mode === 'vert')
      (near?.v ?? world.map((_, i) => i)).forEach((i) => {
        const p = world[i];
        const d = this.toScreen(p)?.distanceTo(at) ?? Infinity;
        if (d < (touch ? 26 : 14)) found.push({ key: String(i), d, p });
      });
    else
      for (const key of near ? faceEdges(near) : meshEdges(o.mesh)) {
        const e = this.toEdge(world, key, at);
        if (e && e.d < (touch ? 22 : 10)) found.push({ key, ...e });
      }
    return found.sort((a, b) => a.d - b.d).find((f) => this.visible(f.p))?.key ?? null;
  }

  private worldVerts(o: Obj): THREE.Vector3[] {
    const mat = objMatrix(o);
    return o.mesh.verts.map((v) => new THREE.Vector3(...v).applyMatrix4(mat));
  }

  /** 사각형 안에 든 요소. 점은 자기 자리, 선과 면은 가운데로 판단한다 */
  boxElems(o: Obj, r: Rect): string[] {
    const world = this.worldVerts(o);
    const mode = this.state.mode;
    const mid = (ids: number[]): THREE.Vector3 => ids.reduce((s, i) => s.add(world[i]), new THREE.Vector3()).divideScalar(ids.length);
    const list: [string, THREE.Vector3][] =
      mode === 'vert' ? world.map((p, i) => [String(i), p])
      : mode === 'edge' ? [...meshEdges(o.mesh)].map((k) => [k, mid(edgeVerts(k))])
      : o.mesh.faces.map((f, i) => [String(i), mid(f.v)]);
    const inside = list.filter(([, p]) => this.inRect(p, r));
    if (inside.length <= 2000 || this.xray) return inside.filter(([, p]) => this.visible(p)).map(([k]) => k);
    // shortcut: 많으면 가려졌는지 하나씩 재는 데 몇 분이 걸려서, 이쪽을 보는 면에 속했는지만 본다. 앞의 팔에 가린 몸통도 골라지는 것이 불편해지면 깊이 그림으로 바꾼다
    const front = new Set<string>();
    const [ab, ac, eye] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const turned = Math.sign(o.scale[0] * o.scale[1] * o.scale[2]);
    o.mesh.faces.forEach((f, i) => {
      const [a, b, c] = f.v.map((k) => world[k]);
      if (ab.subVectors(b, a).cross(ac.subVectors(c, a)).dot(eye.subVectors(this.camera.position, a)) * turned <= 0) return;
      if (mode === 'face') front.add(String(i));
      else for (const k of mode === 'vert' ? f.v.map(String) : faceEdges(f)) front.add(k);
    });
    return inside.filter(([k]) => front.has(k)).map(([k]) => k);
  }

  boxObjects(r: Rect): number[] {
    return visibleObjs(this.state.objects).filter((o) => this.worldVerts(o).some((p) => this.inRect(p, r))).map((o) => o.id);
  }

  private inRect(p: THREE.Vector3, r: Rect): boolean {
    const s = this.toScreen(p);
    return !!s && s.x >= r.x0 && s.x <= r.x1 && s.y >= r.y0 && s.y <= r.y1;
  }

  /** 선택한 것(없으면 전체)이 화면에 차게 한다 */
  frame(): void {
    const s = this.state;
    const box = new THREE.Box3();
    if (s.edit !== null) box.setFromPoints(selectedPoints(s));
    if (box.isEmpty()) {
      const only = s.edit !== null ? [s.edit] : s.sel.size ? withChildren(s.objects, s.sel).map((o) => o.id) : [...this.parts.keys()];
      for (const id of only) for (const p of this.worldVerts(s.objects.find((o) => o.id === id)!)) box.expandByPoint(p);
    }
    if (box.isEmpty()) return;
    const ball = box.getBoundingSphere(new THREE.Sphere());
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.copy(ball.center);
    this.camera.position.copy(ball.center).addScaledVector(dir, ((Math.max(0.5, ball.radius) * 3.2) / Math.min(1, this.camera.aspect)) * (spread(FOV) / spread(this.camera.fov)));
    this.orbit.update();
  }

  /** 그림이 있는 쪽에서 보고 있으면 그 번호, 아니면 -1 */
  private refSide(near: number): number {
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    return this.refs.findIndex((r, i) => r.show && dir.dot(new THREE.Vector3(...REF_FROM[i])) > near);
  }

  /** 참고 그림은 따로 켜지 않으면 똑바로 볼 때만 보이고, 그동안은 원근을 없앤다 */
  private flatten(): void {
    const side = this.refSide(1 - 1e-9);
    this.refs.forEach((r, i) => (r.mesh.visible = this.refsAlways ? r.show : i === side));
    const flat = this.lens === 'off' || (this.lens === 'auto' && side >= 0);
    const fov = flat ? FLAT : FOV;
    if (fov === this.camera.fov) return;
    const { position } = this.camera;
    position.sub(this.orbit.target).multiplyScalar(spread(this.camera.fov) / spread(fov)).add(this.orbit.target);
    this.camera.fov = fov;
    this.camera.near = flat ? 0.2 : 0.01; // 멀리서 볼 때도 앞뒤를 또렷하게 가리도록
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** 그림을 처음 넣을 자리. 보이는 모델과 바닥과 키를 맞춘다 */
  refHome(side: number): Pick<RefPlace, 'at' | 'bottom' | 'height'> {
    const box = new THREE.Box3();
    for (const p of this.parts.values()) box.expandByObject(p.mesh);
    if (box.isEmpty() || box.max.y - box.min.y < 1e-3) return { at: 0, bottom: 0, height: 2 };
    return { at: box.getCenter(new THREE.Vector3()).getComponent(side ? 2 : 0), bottom: box.min.y, height: box.max.y - box.min.y };
  }

  setRef(side: number, image: HTMLCanvasElement | null): void {
    const r = this.refs[side];
    r.mesh.material.map?.dispose();
    r.mesh.material.map = image && new THREE.CanvasTexture(image);
    if (r.mesh.material.map) r.mesh.material.map.colorSpace = THREE.SRGBColorSpace;
    r.mesh.material.needsUpdate = true;
    if (!image) r.show = false;
    this.flatten();
    this.render();
  }

  placeRef(side: number, p: RefPlace): void {
    const r = this.refs[side];
    const { width, height } = r.mesh.material.map!.image as HTMLCanvasElement;
    const h = p.height * 2 ** p.size;
    r.show = p.show;
    r.mesh.material.opacity = p.fade;
    r.mesh.scale.set((h * width) / height * (p.flip ? -1 : 1), h, 1);
    r.mesh.position.set(0, p.bottom + p.y * p.height + h / 2, 0).setComponent(side ? 2 : 0, p.at + p.x * p.height * (side ? -1 : 1));
    this.flatten();
    this.render();
  }

  /** 그림이 창(cover)에 가리지 않게 화면에 맞춘다 */
  fitRef(side: number, cover: DOMRect): void {
    const { mesh } = this.refs[side];
    const c = this.canvas.getBoundingClientRect();
    const share = (n: number): number => THREE.MathUtils.clamp(n, 0, 0.7);
    const wide = cover.width > c.width * 0.6; // 아래에 깔린 창인가, 오른쪽에 붙은 창인가
    const below = wide ? share((c.bottom - cover.top) / c.height) : 0;
    const beside = wide ? 0 : share((c.right - cover.left) / c.width);
    const need = Math.max(mesh.scale.y / (1 - below), Math.abs(mesh.scale.x) / this.camera.aspect / (1 - beside)) * 1.12;
    this.orbit.target.copy(mesh.position);
    this.orbit.target.y -= (need * below) / 2;
    this.orbit.target.add(new THREE.Vector3((need * this.camera.aspect * beside) / 2, 0, 0).applyQuaternion(mesh.quaternion));
    this.camera.position.copy(this.orbit.target).addScaledVector(new THREE.Vector3(...REF_FROM[side]), need / 2 / spread(this.camera.fov));
    this.orbit.update();
  }

  /** 정해진 방향에서 본다 */
  look(x: number, y: number, z: number): void {
    const dist = this.camera.position.distanceTo(this.orbit.target);
    this.camera.position.copy(this.orbit.target).addScaledVector(new THREE.Vector3(x, y, z).normalize(), dist);
    this.orbit.update();
  }
}
