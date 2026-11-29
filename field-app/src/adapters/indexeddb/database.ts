/**
 * Esquema IndexedDB de la app de campo. Cada almacén guarda una entidad por su clave:
 * - `package`: paquetes de trabajo descargados · `orders`: órdenes del paquete (con su versión local).
 * - `operations` / `visits`: registros de cortes/reconexiones y de visitas, por `operationId`.
 * - `evidence`: fotos (bytes + hash) · `sync`: cola de sincronización, por `operationId`.
 * - `conflicts`: conflictos conservados · `drafts`: borradores de captura.
 * - `physicalTransitions`: historial append-only de cambios de estado físico.
 *
 * Al subir `FIELD_DB_VERSION` solo se crean almacenes nuevos; nunca se borran datos existentes.
 */
export const FIELD_DB_VERSION = 3;
export const FIELD_STORES = [
  "package",
  "orders",
  "operations",
  "visits",
  "evidence",
  "sync",
  "conflicts",
  "drafts",
  "physicalTransitions",
] as const;

export type FieldStoreName = (typeof FIELD_STORES)[number];

/** Convierte una petición IndexedDB en promesa. */
export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falló una lectura o escritura en la base local."));
  });
}

/** Resuelve cuando la transacción se confirma; rechaza si falla o se aborta (nada se escribe). */
export function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Falló una transacción en la base local."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Se canceló una transacción en la base local."));
  });
}

export function openFieldDatabase(name = "sepsa-field-app"): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Este navegador no permite guardar datos locales (IndexedDB no disponible)."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, FIELD_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of FIELD_STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: keyPathFor(storeName) });
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("No se pudo abrir la base local."));
    request.onblocked = () => reject(new Error("La actualización de la base local está bloqueada por otra pestaña abierta."));
  });
}

function keyPathFor(storeName: FieldStoreName): string {
  switch (storeName) {
    case "package":
      return "packageId";
    case "orders":
      return "orderId";
    case "operations":
      return "operationId";
    case "visits":
      return "operationId";
    case "evidence":
      return "evidenceId";
    case "sync":
      return "operationId";
    case "conflicts":
      return "conflictId";
    case "drafts":
      return "draftId";
    case "physicalTransitions":
      return "transitionId";
  }
}

export async function deleteFieldDatabase(name = "sepsa-field-app"): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("No se pudo borrar la base local."));
    request.onblocked = () => reject(new Error("El borrado de la base local está bloqueado por otra pestaña abierta."));
  });
}
