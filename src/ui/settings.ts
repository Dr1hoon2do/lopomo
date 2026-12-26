/** 설정 창. 항목과 기본값은 index.html 의 #settings 폼에 있고, 바꾼 값은 이 브라우저에만 남는다 */
const KEY = 'lopomo.settings';

export interface Settings {
  num(name: string): number;
  on(name: string): boolean;
  text(name: string): string;
}

export function initSettings(form: HTMLFormElement, apply: (s: Settings) => void): Settings {
  const fields = ([...form.elements] as HTMLInputElement[]).filter((el) => el.name);
  const field = (name: string): HTMLInputElement => fields.find((el) => el.name === name)!;
  const settings: Settings = { num: (n) => +field(n).value, on: (n) => field(n).checked, text: (n) => field(n).value };
  const update = (): void => {
    apply(settings);
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(fields.map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value]))));
    } catch {
      // 저장 공간을 막은 브라우저에서는 이번에만 쓴다
    }
  };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    for (const el of fields) {
      const value = saved[el.name];
      if (el.type === 'checkbox' && typeof value === 'boolean') el.checked = value;
      else if (el.type !== 'checkbox' && typeof value === 'string') {
        const before = el.value;
        el.value = value;
        if (!el.value) el.value = before; // 지금은 없는 선택지
      }
    }
  } catch {
    form.reset();
  }
  form.addEventListener('input', update);
  // reset 이벤트는 값이 돌아가기 전에 온다
  form.addEventListener('reset', () => setTimeout(update));
  form.addEventListener('submit', (e) => e.preventDefault());
  for (const b of form.querySelectorAll<HTMLButtonElement>('[data-bg]')) {
    b.style.background = b.dataset.bg!;
    b.onclick = () => {
      field('bg').value = b.dataset.bg!;
      update();
    };
  }
  apply(settings);
  return settings;
}
