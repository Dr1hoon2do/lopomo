/** 면 줄이기 창. 손잡이를 놓을 때마다 원래 모양에서 다시 줄이고, 실행 취소에는 한 단계로만 남는다 */
import { triCount, type Mesh } from '../core/mesh';
import { simplify } from '../core/simplify';
import type { Obj, Store } from '../core/store';
import type { View } from '../view/view';

export function initReduce(store: Store, view: View, fail: (what: string, e: unknown) => void): () => void {
  const sheet = document.getElementById('reduce')!;
  const slider = sheet.querySelector('input')!;
  const text = sheet.querySelector('output')!;
  /** 줄이기 전의 모양과, 지금 화면에 있는 모양 */
  let base = new Map<number, Mesh>();
  let last = base;
  /** 마지막으로 줄인 결과의 목록. 그 뒤에 다른 작업을 했으면 달라진다 */
  let mine: Obj[] | null = null;
  let turn = 0;
  /** 앞서 줄인 것을 스스로 되돌리는 중 */
  let quiet = false;

  const picked = (): Obj[] => (store.editing ? [store.editing] : store.state.objects.filter((o) => store.state.sel.has(o.id)));
  const meshes = (ids: Iterable<number>): Map<number, Mesh> => new Map([...ids].flatMap((id) => store.state.objects.filter((o) => o.id === id).map((o) => [id, o.mesh] as const)));
  const same = (a: Map<number, Mesh>, b: Map<number, Mesh>): boolean => a.size === b.size && [...a].every(([id, m]) => b.get(id) === m);
  const count = (all: Map<number, Mesh>): number => [...all.values()].reduce((n, m) => n + triCount(m), 0);
  /** 적은 쪽을 섬세하게 고르도록 비율로 나눈다 */
  const ratio = (): number => Math.min(1, 20 / count(base)) ** (1 - slider.valueAsNumber);
  const show = (n: number): void => void (text.textContent = `삼각형 ${count(base).toLocaleString()} → ${Math.round(n).toLocaleString()}`);
  const open = (): boolean => sheet.matches(':popover-open');

  const sync = (): void => {
    if (quiet || !open()) return;
    const now = meshes(picked().map((o) => o.id));
    if (!now.size) return sheet.hidePopover();
    if (same(now, last)) return;
    turn++; // 계산 중이던 것은 버린다
    if (!same(now, base)) base = now;
    last = base;
    slider.value = '1';
    show(count(base));
  };
  store.onChange(sync);
  sheet.addEventListener('toggle', () => {
    view.plain = open();
    view.sync(store.state, store.sym);
  });

  slider.oninput = () => show(count(base) * ratio());
  slider.onchange = async () => {
    const my = ++turn;
    const k = ratio();
    try {
      const made = new Map<number, Mesh>();
      for (const [id, m] of base) made.set(id, k === 1 ? m : await simplify(m, triCount(m) * k));
      if (my !== turn) return;
      last = made; // 아래에서 상태가 바뀔 때 손잡이를 되돌리지 않게 먼저 적어 둔다
      if (store.state.objects === mine) {
        quiet = true;
        store.step(-1);
        quiet = false;
      }
      if (k < 1) {
        store.commit({ objects: store.state.objects.map((o) => (made.has(o.id) ? { ...o, mesh: made.get(o.id)! } : o)), elems: new Set() });
        mine = store.state.objects;
      } else mine = null;
      last = meshes(base.keys()); // 짝이 있으면 넣은 것과 조금 다를 수 있다
      show(count(last));
    } catch (e) {
      fail('면을 줄이지 못했습니다', e);
    }
  };

  return () => {
    sheet.togglePopover(true);
    base = last = new Map();
    mine = null;
    sync();
  };
}
