/** 만든 파일을 기기에 저장한다 */
import type { OutFile } from './formats';

/** claude.ai 페이지로 열었을 때만 있다. 그 안에서는 브라우저 다운로드가 막혀 있어 이 통로를 쓴다 */
interface Host {
  use(name: 'downloads'): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null>;
}
const host = (globalThis as { claude?: Host }).claude;
const downloads = host?.use('downloads');
export const inClaude = !!host;
/** 그 통로가 그대로 받아 주는 형식. 나머지는 zip 으로 싼다 */
const PLAIN = /\.(stl|json)$/;

/** 저장한 파일 이름을 돌려준다. 사용자가 그만두면 null */
export async function saveFiles(files: OutFile[], zipName: string): Promise<string | null> {
  let [out] = files;
  // 휴대폰 브라우저는 두 번째 다운로드를 막기도 해서 여러 파일도 하나로 묶는다
  if (files.length > 1 || (host && !PLAIN.test(out.name))) {
    const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js');
    const parts = await Promise.all(files.map(async (f) => [f.name, new Uint8Array(await new Blob([f.data]).arrayBuffer())] as const));
    out = { name: `${zipName}.zip`, data: zipSync(Object.fromEntries(parts)) as Uint8Array<ArrayBuffer> };
  }
  const data = new Blob([out.data], { type: 'application/octet-stream' });
  if (host) {
    const d = await downloads;
    if (!d) throw new Error('이 화면에서는 파일을 저장할 수 없습니다. 브라우저에서 열어 주세요');
    try {
      await d.save({ filename: out.name, data });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'declined') return null;
      if (code === 'host_unavailable') throw new Error('이 앱에서는 파일을 저장할 수 없습니다. 같은 페이지를 브라우저에서 열어 주세요', { cause: e });
      throw e;
    }
    return out.name;
  }
  // 아이폰 홈 화면 앱은 내려받기가 불안정해서 공유 창(파일에 저장, AirDrop …)을 연다
  const file = new File([data], out.name, { type: data.type });
  if ((navigator as { standalone?: boolean }).standalone && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return out.name;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return null; // 그 밖의 실패는 내려받기로 넘어간다
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = out.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return out.name;
}
