// Reading a zip somebody sent (card e485b324). Nothing in it is trusted: the sizes it states are checked against
// what comes out, and unpacking stops at the limit, so a small zip cannot fill the memory. It only reads; what is
// kept, and under what name, is decided in src/files.js.
import { HttpError } from "./cards.js";

const bad = (why) => new HttpError(400, `that zip could not be read: ${why}`);
/** The most entries looked at, folders and skipped ones included. */
const MAX_ENTRIES = 1000;

/** What a zip lists, in its own order: { name, dir, link, locked, method, packed, size, at }. */
export function zipEntries(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65535; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw bad("it is not a zip, or it is cut short");
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw bad("it is in the large zip64 form");
  if (count > MAX_ENTRIES) throw bad(`it lists more than ${MAX_ENTRIES} items`);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50) throw bad("its list of files is damaged");
    const nameLen = v.getUint16(at + 28, true), next = at + 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    out.push({
      name, dir: /[\\/]$/.test(name), link: ((v.getUint32(at + 38, true) >>> 16) & 0xf000) === 0xa000, locked: (v.getUint16(at + 8, true) & 1) === 1,
      method: v.getUint16(at + 10, true), packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), at: v.getUint32(at + 42, true),
    });
    at = next;
  }
  return out;
}

/** The bytes of one entry, never more than the size it stated. Throws an HttpError when it is not what it said. */
export async function unzipEntry(bytes, e) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (e.at + 30 > bytes.length || v.getUint32(e.at, true) !== 0x04034b50) throw bad("a file in it is damaged");
  const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
  if (from + e.packed > bytes.length) throw bad("a file in it is cut short");
  const packed = bytes.subarray(from, from + e.packed);
  if (e.method === 0) { if (packed.length !== e.size) throw bad("a file in it is not the size it said"); return packed; }
  if (e.method !== 8) throw bad("a file in it is packed in a way the Brain does not read");
  const out = new Uint8Array(e.size);
  const reader = new Response(packed).body.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > e.size) throw bad("a file in it is larger than it said");
      out.set(value, n); n += value.length;
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err instanceof HttpError ? err : bad("a file in it is damaged");
  }
  if (n !== e.size) throw bad("a file in it is not the size it said");
  return out;
}
