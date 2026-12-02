import { garageCar, type GarageCar } from "@smashhole/shared";

export type GarageEntry = { id: string; name: string };
export async function carCatalog(): Promise<GarageEntry[]> {
  const response = await fetch("/api/cars");
  return response.ok ? await response.json() : [];
}
export async function loadCar(id: string) {
  const response = await fetch(`/api/cars/${encodeURIComponent(id)}/car.json`);
  if (!response.ok) throw new Error("That car is unavailable.");
  return garageCar.parse(await response.json());
}
export async function draftCar(car?: GarageCar) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("smashhole-car-prep", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("cars");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<GarageCar | undefined>((resolve, reject) => {
      const transaction = db.transaction("cars", car ? "readwrite" : "readonly");
      const store = transaction.objectStore("cars");
      const request = car ? store.put(car, "test-drive") : store.get("test-drive");
      transaction.oncomplete = () => resolve(car ?? request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
