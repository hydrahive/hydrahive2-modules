// Ablage der Notfall-Stände im Browser (IndexedDB, localStorage fasst nur rund 5 MB). Hier liegt nur der Zugriff, die
// Regeln stehen in rescue.ts. Gesperrter oder voller Speicher lehnt das Versprechen ab, der Aufrufer macht ohne weiter.

/** Nutzer, Projekt, Song, Sitzung. Der Nutzer steht vorn: Gelesen wird immer nur ein Bereich, nie alles. */
export type RescueKey = [user: string, project: string, song: string, session: string]

export interface RescueRow {
  key: RescueKey
  /** Zeitpunkt der letzten Änderung */
  at: number
  /** Song als JSON: Das kopiert der Browser viel schneller als 100.000 einzelne Noten. */
  body: string
}

const STORE = "songs"
let opened: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("tonstudio-rescue", 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" }).createIndex("at", "at")
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      // Geschlossen vom Browser oder für eine neuere Fassung der Ablage: beim nächsten Mal neu öffnen
      db.onclose = () => { opened = null }
      db.onversionchange = () => { db.close(); opened = null }
      resolve(db)
    }
  }).catch((e: unknown) => { opened = null; throw e })
  return opened
}

/** Eine Transaktion: ganz oder gar nicht. Ausgeführt wird in der Reihenfolge der Aufrufe. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request?.result)
    tx.onabort = () => reject(tx.error)
    // Gleich abschließen: Beim Schließen des Tabs kommt der Browser sonst nicht mehr dazu
    if (mode === "readwrite") tx.commit?.()
  })
}

/** Schreibt einen Stand und entfernt im selben Zug die, die er ersetzt. */
export async function writeRow(row: RescueRow, replaced: RescueKey[]): Promise<void> {
  await run("readwrite", (store) => {
    store.put(row)
    for (const key of replaced) store.delete(key)
  })
}

export async function removeRows(keys: RescueKey[]): Promise<void> {
  await run("readwrite", (store) => { for (const key of keys) store.delete(key) })
}

/** Alle Stände eines Songs dieses Nutzers. Der Inhalt ist ungeprüft. */
export async function readRows(user: string, project: string, song: string): Promise<RescueRow[]> {
  // Listen sortieren hinter Texten, `[]` ist also größer als jede Sitzung
  const range = IDBKeyRange.bound([user, project, song], [user, project, song, []])
  return (await run<RescueRow[]>("readonly", (store) => store.getAll(range))) ?? []
}

/** Entfernt Stände aller Nutzer, die älter sind als `before`, ohne ihren Inhalt zu lesen. */
export async function removeOlder(before: number): Promise<void> {
  const db = await open()
  const store = db.transaction(STORE, "readwrite").objectStore(STORE)
  const request = store.index("at").openKeyCursor(IDBKeyRange.upperBound(before))
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    store.delete(cursor.primaryKey)
    cursor.continue()
  }
}
