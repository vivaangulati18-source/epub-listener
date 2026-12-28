/** A small wrapper over IndexedDB: one table for settings and results, one for audio. */
type Table = 'state' | 'audio';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('epub-listener', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state');
      request.result.createObjectStore('audio');
    };
    request.onsuccess = () => {
      // iOS can close the database while the app is in the background: open it again next time.
      request.result.onclose = () => (opening = null);
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

async function run<T>(table: Table, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, mode);
      const request = work(tx.objectStore(table));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('Saving was interrupted.'));
    });
  };
  try {
    return await attempt();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'InvalidStateError') {
      opening = null;
      return attempt();
    }
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error('This phone does not have enough free space to save the audio.');
    }
    throw error;
  }
}

export const store = {
  get: <T>(table: Table, key: string) => run<T | undefined>(table, 'readonly', (s) => s.get(key)),
  set: (table: Table, key: string, value: unknown) => run(table, 'readwrite', (s) => s.put(value, key)),
  delete: (table: Table, key: string | IDBKeyRange) => run(table, 'readwrite', (s) => s.delete(key)),
  clear: (table: Table) => run(table, 'readwrite', (s) => s.clear()),
};
