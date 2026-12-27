/**
 * 서비스 워커: 앱 파일을 모두 받아 두고 인터넷 없이도 연다.
 * FILES 와 VERSION 은 빌드할 때 vite.config.ts 가 채운다.
 * 새 버전은 뒤에서 받아 두고, 앱이 저장을 마치고 'skip' 을 보내면 바뀐다.
 * 앱이 닫히기를 기다리지 않는다: 폰은 최근 앱에서 지워도 앱을 살려 두는 일이 있다.
 */
const FILES = __FILES__;
const PREFIX = 'lopomo-'; // 같은 주소(github.io)의 다른 앱 캐시를 건드리지 않는다
const CACHE = PREFIX + '2-' + __VERSION__;
// 'skip' 을 보낼 줄 모르는 예전 버전이 깔려 있으면 여기서 직접 바꾸고 새로 연다
const isOld = (k) => k.startsWith(PREFIX) && !k.startsWith(PREFIX + '2-');

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).some(isOld);
    await (await caches.open(CACHE)).addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    if (old) await self.skipWaiting();
  })());
});

self.addEventListener('message', (e) => e.data === 'skip' && self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // 새로 열기는 이 단계가 끝나야 진행되므로 기다리지 않는다
    if (keys.some(isOld)) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});

/** 다른 앱에서 공유로 받은 파일을 잠시 두고 앱을 연다. 앱이 읽고 지운다 (main.ts 의 takeShared) */
async function receive(request) {
  try {
    const files = (await request.formData()).getAll('files');
    await caches.delete('shared-lopomo');
    const box = await caches.open('shared-lopomo');
    await Promise.all(files.map((f, i) => box.put(`./shared/${i}/${encodeURIComponent(f.name)}`, new Response(f))));
  } catch (e) {
    console.error(e); // 받은 것이 없으면 앱이 알린다
  }
  return Response.redirect('./?shared', 303);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && e.request.url === new URL('./share', self.registration.scope).href) return e.respondWith(receive(e.request));
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(key, { ignoreVary: true })) ?? fetch(e.request)));
});
