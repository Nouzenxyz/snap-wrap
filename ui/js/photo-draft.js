// The packing tab owns this origin's draft until the document closes.
let db;

export async function openPhotoDraft() {
  if (!db) {
    const open = indexedDB.open("snap-wrap-photo-draft", 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore("photos", { keyPath: "slot" });
    db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }
  return transaction("readonly", (store) => store.getAll());
}

function transaction(mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("photos", mode, { durability: "strict" });
    const request = operation(tx.objectStore("photos"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error("Photo storage was interrupted."));
  });
}

export function saveDraftPhoto(photo) {
  if (db) return transaction("readwrite", (store) => store.put(photo));
}

export function discardDraftPhotos() {
  if (db) return transaction("readwrite", (store) => store.clear());
}
