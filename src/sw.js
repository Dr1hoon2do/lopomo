/**
 * 서비스 워커: 앱 파일을 모두 받아 두고 인터넷 없이도 연다.
 * FILES 와 VERSION 은 빌드할 때 vite.config.ts 가 채운다.
 * 새 버전은 뒤에서 받아 두었다가 앱을 완전히 닫고 다시 열 때 바뀐다 (쓰는 중에 파일이 섞이지 않게).
 */
const FILES = __FILES__;
const PREFIX = 'lopomo-'; // 같은 주소(github.io)의 다른 앱 캐시를 건드리지 않는다
const CACHE = PREFIX + __VERSION__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(key, { ignoreVary: true })) ?? fetch(e.request)));
});
