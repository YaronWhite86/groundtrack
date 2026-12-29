// Everything is stored on the phone, in IndexedDB. Nothing is uploaded.
let opening;
const open = () => (opening ??= new Promise((ok, fail) => {
  const q = indexedDB.open('groundtrack', 1);
  q.onupgradeneeded = () => {
    q.result.createObjectStore('recordings', { keyPath: 'id' });
    q.result.createObjectStore('points', { keyPath: ['rec', 'seq'] });
  };
  q.onsuccess = () => {
    // iOS can drop the connection while the app is in the background; reopen on next use.
    q.result.onclose = () => { opening = null; };
    ok(q.result);
  };
  q.onerror = () => { opening = null; fail(q.error); };
}));

async function run(stores, mode, work) {
  let db = await open();
  let tx;
  try { tx = db.transaction(stores, mode); }
  catch { opening = null; db = await open(); tx = db.transaction(stores, mode); }
  return new Promise((ok, fail) => {
    const q = work(tx);
    tx.oncomplete = () => ok(q?.result);
    tx.onabort = tx.onerror = () => fail(tx.error || new Error('Storage failed'));
  });
}

const range = (id) => IDBKeyRange.bound([id], [id, []]);

export const listRecordings = async () =>
  (await run('recordings', 'readonly', (t) => t.objectStore('recordings').getAll()))
    .sort((a, b) => b.startedAt - a.startedAt);
export const getRecording = (id) =>
  run('recordings', 'readonly', (t) => t.objectStore('recordings').get(id));
export const saveRecording = (r) =>
  run('recordings', 'readwrite', (t) => t.objectStore('recordings').put(r));
export const getPoints = (id) =>
  run('points', 'readonly', (t) => t.objectStore('points').getAll(range(id)));
export const savePoints = (points) =>
  run('points', 'readwrite', (t) => { for (const p of points) t.objectStore('points').put(p); });
export const removeRecording = (id) =>
  run(['recordings', 'points'], 'readwrite', (t) => {
    t.objectStore('recordings').delete(id);
    t.objectStore('points').delete(range(id));
  });
