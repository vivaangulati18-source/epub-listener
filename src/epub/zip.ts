/** Reads single files out of a zip without unpacking, or even loading, the rest. */
import { BookError, damaged } from './errors';

interface Entry {
  offset: number;
  packed: number;
  size: number;
  method: number;
  crc: number;
  encrypted: boolean;
}

/** No honest page or cover is this large; a file built to fill up memory might be. */
const MAX_ENTRY_BYTES = 40_000_000;
const MAX_INDEX_BYTES = 20_000_000;

export class Zip {
  private constructor(private readonly blob: Blob, private readonly entries: Map<string, Entry>) {}

  static async open(blob: Blob): Promise<Zip> {
    const tailStart = Math.max(0, blob.size - 65_557);
    const tail = await view(blob, tailStart, blob.size);
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw await notAZip(blob);
    const count = tail.getUint16(end + 10, true);
    const length = tail.getUint32(end + 12, true);
    const start = tail.getUint32(end + 16, true);
    if (count === 0xffff || start === 0xffffffff) throw new BookError('This file uses a very large zip format that the app cannot read.');
    if (start + length > blob.size || length > MAX_INDEX_BYTES) throw damaged('its table of files is cut off');
    const index = await view(blob, start, start + length);
    const entries = new Map<string, Entry>();
    try {
      for (let i = 0, at = 0; i < count; i++) {
        if (index.getUint32(at, true) !== 0x02014b50) throw new RangeError();
        const nameLength = index.getUint16(at + 28, true);
        const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, nameLength)).replaceAll('\\', '/');
        entries.set(name, {
          encrypted: (index.getUint16(at + 8, true) & 1) !== 0,
          method: index.getUint16(at + 10, true),
          crc: index.getUint32(at + 16, true),
          packed: index.getUint32(at + 20, true),
          size: index.getUint32(at + 24, true),
          offset: index.getUint32(at + 42, true),
        });
        at += 46 + nameLength + index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
      }
    } catch (error) {
      if (error instanceof RangeError) throw damaged('its table of files is unreadable');
      throw error;
    }
    return new Zip(blob, entries);
  }

  /** The exact name of a file. Some books get upper and lower case wrong in their links. */
  find(name: string): string | undefined {
    if (this.entries.has(name)) return name;
    const lower = name.toLowerCase();
    for (const key of this.entries.keys()) if (key.toLowerCase() === lower) return key;
    return undefined;
  }

  async bytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const name = this.find(path);
    if (!name) throw damaged(`“${path}” is missing`);
    const entry = this.entries.get(name)!;
    if (entry.encrypted) throw new BookError('This file is locked with a password, so the app cannot open it.');
    if (entry.size > MAX_ENTRY_BYTES) throw new BookError(`“${name}” inside this book is too large to open safely.`);
    if (entry.method !== 0 && entry.method !== 8) throw damaged(`“${name}” is packed in an unknown way`);
    const header = await view(this.blob, entry.offset, Math.min(this.blob.size, entry.offset + 30));
    if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw damaged(`“${name}” is not where it should be`);
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const packed = this.blob.slice(start, start + entry.packed);
    if (packed.size < entry.packed) throw damaged(`“${name}” is cut off`);
    const data = entry.method === 0 ? new Uint8Array(await packed.arrayBuffer()) : await inflate(packed, entry.size, name);
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw damaged(`“${name}” does not match its checksum`);
    return data;
  }

  /** Text in whatever encoding the file declares. */
  async text(path: string): Promise<string> {
    const data = await this.bytes(path);
    const start = new TextDecoder('latin1').decode(data.subarray(0, 200));
    const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be'
      : (/^[^<]*<\?xml[^>]*encoding=["']([\w-]+)["']/.exec(start)?.[1] ?? 'utf-8');
    try {
      return new TextDecoder(encoding).decode(data);
    } catch {
      return new TextDecoder().decode(data);
    }
  }
}

async function view(blob: Blob, from: number, to: number): Promise<DataView<ArrayBuffer>> {
  try {
    return new DataView(await blob.slice(from, to).arrayBuffer());
  } catch {
    throw new BookError('iOS could not read this file. If it is in iCloud, open the Files app, tap the file once to download it, and try again.');
  }
}

async function notAZip(blob: Blob): Promise<BookError> {
  const start = new TextDecoder('latin1').decode(await blob.slice(0, 80).arrayBuffer());
  if (!blob.size) return new BookError('This file is empty. Try downloading the book again.');
  if (start.startsWith('%PDF')) return new BookError('This is a PDF, not an EPUB. The app can only open EPUB books.');
  if (start.includes('BOOKMOBI')) return new BookError('This is a Kindle book, not an EPUB. The app can only open EPUB books.');
  if (start.startsWith('PK')) return damaged('the end of the file is missing');
  return new BookError('This is not an EPUB book.');
}

async function inflate(packed: Blob, size: number, name: string): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(size);
  let at = 0;
  try {
    const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > size) { // It lied about its size: stop before it fills the memory.
        void reader.cancel().catch(() => {});
        throw new Error();
      }
      out.set(value, at);
      at += value.length;
    }
  } catch {
    throw damaged(`“${name}” cannot be unpacked`);
  }
  return out.subarray(0, at);
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
