/**
 * 3.1.0 (Part VIII §8.3) — a small, defensive ZIP reader for `.raven` / `.zip` extension packages (no dependency).
 * Reads the central directory, supports "stored" and "deflate" entries (via the platform's DecompressionStream), and refuses anything
 * that looks like an attack: path traversal, absolute paths, too many entries, oversized files, zip-bombs (declared vs actual size),
 * encrypted entries, and unsupported compression. Packages are untrusted input.
 */
export const ZIP_LIMITS = { maxEntries: 400, maxFileBytes: 5 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024, maxPackageBytes: 25 * 1024 * 1024 } as const;

export interface ZipFile { path: string; data: Uint8Array }
export class ZipError extends Error {}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function safeName(name: string): string {
  if (name.length === 0 || name.length > 200) throw new ZipError("The package contains an invalid file name.");
  if (name.includes("\\") || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.includes("\0")) throw new ZipError(`Unsafe path in package: ${name}`);
  if (name.split("/").some((s) => s === "..")) throw new ZipError(`Unsafe path in package: ${name}`);
  return name;
}

async function inflateRaw(data: Uint8Array, expected: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new ZipError("This device can't unpack compressed packages.");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > expected || total > ZIP_LIMITS.maxFileBytes) { await reader.cancel(); throw new ZipError("A file in the package is larger than it declares (rejected)."); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function readZip(bytes: Uint8Array): Promise<ZipFile[]> {
  if (bytes.length > ZIP_LIMITS.maxPackageBytes) throw new ZipError("The package is too large.");
  if (bytes.length < 22) throw new ZipError("That isn't a valid package.");
  // End of central directory record: scan backwards for its signature.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ZipError("That isn't a valid package (no directory found).");
  const count = u16(bytes, eocd + 10);
  const cdOffset = u32(bytes, eocd + 16);
  if (count > ZIP_LIMITS.maxEntries) throw new ZipError("The package contains too many files.");
  if (cdOffset >= bytes.length) throw new ZipError("The package directory is damaged.");

  const files: ZipFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new ZipError("The package directory is damaged.");
    const flags = u16(bytes, p + 8), method = u16(bytes, p + 10), csize = u32(bytes, p + 20), usize = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32), local = u32(bytes, p + 42);
    const name = safeName(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue; // directory entry
    if (flags & 1) throw new ZipError("Encrypted packages aren't supported.");
    if (seen.has(name)) throw new ZipError(`The package lists ${name} twice.`);
    seen.add(name);
    if (usize > ZIP_LIMITS.maxFileBytes) throw new ZipError(`${name} is too large.`);
    total += usize;
    if (total > ZIP_LIMITS.maxTotalBytes) throw new ZipError("The package unpacks to too much data.");
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError("The package is damaged.");
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    if (start + csize > bytes.length) throw new ZipError("The package is damaged (file runs past the end).");
    const raw = bytes.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) { if (csize !== usize) throw new ZipError(`${name} is damaged.`); data = raw.slice(); }
    else if (method === 8) data = await inflateRaw(raw, usize);
    else throw new ZipError(`${name} uses an unsupported compression method.`);
    if (data.length !== usize) throw new ZipError(`${name} doesn't match its recorded size (rejected).`);
    files.push({ path: name, data });
  }
  return files;
}
