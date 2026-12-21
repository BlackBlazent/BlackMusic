import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";

/**
 * 3.1.0 (Part VIII §8.14) — where installed extensions live.
 *  - Desktop: `<per-user app data>/extensions/<id>/{package.raven,state.json}` via the `ext_store_*` Rust commands (never the install
 *    directory, never beside the bundled tools; the front end can't name any other path).
 *  - Mobile / plain browser: IndexedDB (`blackmusic-extensions`).
 */
export interface StoredExtension { id: string; packageBytes: Uint8Array | null; state: string | null }

export interface ExtensionStore {
  readonly label: string;
  list(): Promise<string[]>;
  load(id: string): Promise<StoredExtension>;
  savePackage(id: string, bytes: Uint8Array): Promise<void>;
  saveState(id: string, json: string): Promise<void>;
  remove(id: string): Promise<void>;
}

const toB64 = (b: Uint8Array): string => { let s = ""; const CH = 0x8000; for (let i = 0; i < b.length; i += CH) s += String.fromCharCode(...b.subarray(i, i + CH)); return btoa(s); };
const fromB64 = (t: string): Uint8Array => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

class TauriStore implements ExtensionStore {
  readonly label = "App data folder";
  private async inv<T>(cmd: string, args?: Record<string, unknown>): Promise<T> { const { invoke } = await import("@tauri-apps/api/core"); return invoke<T>(cmd, args); }
  list() { return this.inv<string[]>("ext_store_list"); }
  async load(id: string): Promise<StoredExtension> {
    const [pkg, state] = await Promise.all([this.inv<string | null>("ext_store_get", { id, name: "package.raven" }), this.inv<string | null>("ext_store_get", { id, name: "state.json" })]);
    return { id, packageBytes: pkg ? fromB64(pkg) : null, state: state ? new TextDecoder().decode(fromB64(state)) : null };
  }
  savePackage(id: string, bytes: Uint8Array) { return this.inv<void>("ext_store_put", { id, name: "package.raven", data: toB64(bytes) }); }
  saveState(id: string, json: string) { return this.inv<void>("ext_store_put", { id, name: "state.json", data: toB64(new TextEncoder().encode(json)) }); }
  remove(id: string) { return this.inv<void>("ext_store_remove", { id }); }
  dir() { return this.inv<string>("ext_store_dir"); }
}

class IdbStore implements ExtensionStore {
  readonly label = "This device (browser storage)";
  private db: Promise<IDBDatabase> | null = null;
  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((res, rej) => {
      const r = indexedDB.open("blackmusic-extensions", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("ext");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  }
  private async tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((res, rej) => { const r = f(db.transaction("ext", mode).objectStore("ext")); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async list() { return (await this.tx("readonly", (s) => s.getAllKeys())).map(String).filter((k) => !k.includes("/")); }
  async load(id: string): Promise<StoredExtension> {
    const [pkg, state] = await Promise.all([this.tx<Uint8Array | undefined>("readonly", (s) => s.get(`${id}/package`)), this.tx<string | undefined>("readonly", (s) => s.get(`${id}/state`))]);
    return { id, packageBytes: pkg ?? null, state: state ?? null };
  }
  async savePackage(id: string, bytes: Uint8Array) { await this.tx("readwrite", (s) => s.put(bytes, `${id}/package`)); await this.tx("readwrite", (s) => s.put(true, id)); }
  async saveState(id: string, json: string) { await this.tx("readwrite", (s) => s.put(json, `${id}/state`)); await this.tx("readwrite", (s) => s.put(true, id)); }
  async remove(id: string) { for (const k of [id, `${id}/package`, `${id}/state`]) await this.tx("readwrite", (s) => s.delete(k)); }
}

let singleton: ExtensionStore | null = null;
export function getExtensionStore(): ExtensionStore {
  singleton ??= isTauri() && !isMobileOs() ? new TauriStore() : new IdbStore();
  return singleton;
}
export async function extensionsDirectory(): Promise<string | null> {
  const s = getExtensionStore();
  return s instanceof TauriStore ? s.dir().catch(() => null) : null;
}
