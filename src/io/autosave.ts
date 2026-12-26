/** 브라우저 자동 저장 (IndexedDB 칸 하나) */
const open = (): Promise<IDBDatabase> =>
  new Promise((ok, fail) => {
    const r = indexedDB.open('lopomo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('project');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise((ok, fail) => {
      const tx = db.transaction('project', mode);
      const req = f(tx.objectStore('project'));
      tx.oncomplete = () => ok(req.result);
      tx.onabort = tx.onerror = () => fail(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadAuto = (): Promise<string | undefined> => run('readonly', (s) => s.get('auto'));
export const saveAuto = (text: string): Promise<unknown> => run('readwrite', (s) => s.put(text, 'auto'));
