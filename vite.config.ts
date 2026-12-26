import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** src/sw.js 에 이번 빌드의 파일 목록을 넣어 dist/sw.js 로 낸다 */
const serviceWorker = (): Plugin => ({
  name: 'service-worker',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const hash = createHash('sha256').update(readFileSync('src/sw.js'));
    for (const out of Object.values(bundle)) hash.update(out.type === 'asset' ? out.source : out.code);
    const assets = readdirSync('public');
    for (const f of assets) hash.update(readFileSync(`public/${f}`));
    const files = ['./', ...Object.keys(bundle).filter((f) => f !== 'index.html'), ...assets];
    const source = readFileSync('src/sw.js', 'utf8')
      .replace('__FILES__', JSON.stringify(files))
      .replace('__VERSION__', JSON.stringify(hash.digest('hex').slice(0, 12)));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

export default defineConfig({
  base: './', // GitHub Pages 처럼 하위 경로에 올려도 동작하게
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: [serviceWorker()],
  test: { include: ['tests/**/*.test.ts'] },
});
