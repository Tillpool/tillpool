export function browserDatabase(
  name: string,
  upgrade: (db: IDBDatabase) => void,
  blockedMessage: string,
) {
  let current: Promise<IDBDatabase> | undefined;
  return function open() {
    if (current) return current;
    const request = indexedDB.open(name, 1);
    const opened = new Promise<IDBDatabase>((resolve, reject) => {
      const clear = () => {
        if (current === opened) current = undefined;
      };
      request.onupgradeneeded = () => upgrade(request.result);
      request.onsuccess = () => {
        const db = request.result;
        // A blocked request can still complete after its caller has been told to retry.
        if (current !== opened) {
          db.close();
          return;
        }
        db.onclose = clear;
        db.onversionchange = () => {
          clear();
          db.close();
        };
        resolve(db);
      };
      request.onerror = () => {
        clear();
        reject(request.error);
      };
      request.onblocked = () => {
        clear();
        reject(new Error(blockedMessage));
      };
    });
    current = opened;
    return opened;
  };
}
