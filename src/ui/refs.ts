/** 참고 그림 창. 그림과 맞춘 값은 이 브라우저에만 남고 프로젝트 파일에는 들어가지 않는다 */
import { loadRef, saveRef } from '../io/autosave';
import { REF_FROM, type RefPlace, type View } from '../view/view';

interface Saved extends RefPlace {
  blob: Blob;
}
const MAX = 1600; // 폰의 그래픽 메모리를 아낀다

/** 사진의 돌림 정보까지 반영해 그림판에 옮긴다 */
async function decode(blob: Blob): Promise<HTMLCanvasElement> {
  const img = await createImageBitmap(blob);
  const k = Math.min(1, MAX / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)) });
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c;
}

export function initRefs(view: View, fail: (what: string, e: unknown) => void): () => void {
  const sheet = document.getElementById('refs')!;
  const file = document.getElementById('ref-file') as HTMLInputElement;
  const tabs = [...sheet.querySelectorAll<HTMLButtonElement>('[data-side]')];
  const act = (name: string): HTMLButtonElement => sheet.querySelector(`[data-act=${name}]`)!;
  const fields = [...sheet.querySelectorAll<HTMLInputElement>('input')];
  const saved: (Saved | undefined)[] = [];
  let side = 0;

  const sync = (): void => {
    const r = saved[side];
    tabs.forEach((b, i) => (b.ariaPressed = String(i === side)));
    (sheet.querySelector('.fit') as HTMLElement).hidden = !r;
    act('remove').hidden = !r;
    act('pick').textContent = r ? '다른 그림' : '그림 고르기';
    if (r) for (const el of fields) el.type === 'checkbox' ? (el.checked = r[el.name as 'show' | 'flip']) : (el.value = String(r[el.name as 'size']));
  };
  const store = (): void => void saveRef(side, saved[side]).catch((e) => fail('참고 그림을 저장하지 못했습니다', e));
  const show = (): void => {
    sync();
    view.look(...REF_FROM[side]);
    if (saved[side]?.show) view.fitRef(side, sheet.getBoundingClientRect());
  };

  tabs.forEach((b, i) => (b.onclick = () => ((side = i), show())));
  sheet.addEventListener('input', () => {
    const r = saved[side]!;
    for (const el of fields) Object.assign(r, { [el.name]: el.type === 'checkbox' ? el.checked : +el.value });
    view.placeRef(side, r);
  });
  sheet.addEventListener('change', store);
  act('pick').onclick = () => {
    file.value = '';
    file.click();
  };
  act('remove').onclick = () => {
    saved[side] = undefined;
    view.setRef(side, null);
    store();
    sync();
  };
  file.onchange = async () => {
    const [picked] = file.files!;
    if (!picked) return;
    const to = side; // 여는 사이에 앞·오른쪽을 바꿀 수 있다
    try {
      const image = await decode(picked);
      const blob = await new Promise<Blob | null>((ok) => image.toBlob(ok, 'image/webp', 0.9));
      if (!blob) throw new Error('그림을 바꿀 수 없습니다');
      side = to;
      view.setRef(side, image);
      saved[side] = { ...(saved[side] ?? { ...view.refHome(side), size: 0, x: 0, y: 0, fade: 0.6, flip: false }), show: true, blob };
      view.placeRef(side, saved[side]!);
      store();
      show();
    } catch (e) {
      fail('그림을 열지 못했습니다', e);
    }
  };
  for (const i of [0, 1])
    void loadRef(i)
      .then(async (r) => {
        if (!r) return;
        const image = await decode((r as Saved).blob);
        if (saved[i]) return; // 그사이에 새로 골랐다
        saved[i] = r as Saved;
        view.setRef(i, image);
        view.placeRef(i, saved[i]!);
        sync();
      })
      .catch((e) => fail('참고 그림을 불러오지 못했습니다', e));

  return () => {
    sheet.togglePopover(true);
    show();
  };
}
