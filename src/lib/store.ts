/** A small wrapper over IndexedDB. `books` holds details; `files` the EPUBs and covers themselves. */
const TABLES = ['state', 'audio', 'books', 'files'] as const;
type Table = (typeof TABLES)[number];

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('epub-listener', 2);
    request.onupgradeneeded = () => {
      for (const table of TABLES) if (!request.result.objectStoreNames.contains(table)) request.result.createObjectStore(table);
    };
    request.onsuccess = () => {
      // iOS can close the database while the app is in the background: open it again next time.
      request.result.onclose = () => (opening = null);
      // Make way for a newer version of the app opened somewhere else.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onblocked = () => {
      opening = null;
      reject(new Error('The app is open in another tab. Close that tab, then open this one again.'));
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

/** The phone, or what iOS allows this app, is full. */
export class FullError extends Error {
  override message = 'This phone does not have enough free space to save this. Delete some audio, books or other files on the phone, then try again.';
}

async function run<T>(table: Table, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, mode);
      const request = work(tx.objectStore(table));
      tx.oncomplete = () => resolve((request ? request.result : undefined) as T);
      tx.onabort = () => reject(tx.error ?? new Error('Saving was interrupted.'));
    });
  };
  try {
    return await attempt();
  } catch (error) {
    // iOS sometimes drops the connection to its database. Connecting again usually works.
    if (error instanceof DOMException && ['InvalidStateError', 'UnknownError'].includes(error.name)) {
      opening = null;
      return attempt();
    }
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new FullError();
    }
    throw error;
  }
}

export const store = {
  get: <T>(table: Table, key: string) => run<T | undefined>(table, 'readonly', (s) => s.get(key)),
  all: <T>(table: Table, range?: IDBKeyRange) => run<T[]>(table, 'readonly', (s) => s.getAll(range)),
  set: (table: Table, key: string, value: unknown) => run(table, 'readwrite', (s) => s.put(value, key)),
  delete: (table: Table, key: string | IDBKeyRange) => run(table, 'readwrite', (s) => s.delete(key)),
  /** Several changes at once: either all of them happen or none do. */
  write: (table: Table, puts: [key: string, value: unknown][], deletes: (string | IDBKeyRange)[] = []) =>
    run<void>(table, 'readwrite', (s) => {
      for (const key of deletes) s.delete(key);
      for (const [key, value] of puts) s.put(value, key);
    }),
  clear: (table: Table) => run(table, 'readwrite', (s) => s.clear()),
};
