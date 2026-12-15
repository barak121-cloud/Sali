// Fast, streaming helpers for the transparency XML files.
//
// Why not regular expressions: on the phone (Hermes, no JIT) a regex like
// /<Item(?:\s[^>]*)?>([\s\S]*?)<\/Item\s*>/gi took 1.3 s for 0.5 MB and grows faster than the
// file, so Carrefour's 30 MB promotion file never finished and the app froze (2026-12-14).
// indexOf on the same text takes about a millisecond. Everything here uses indexOf, and the
// scanner works on chunks, so a file is never held in memory as one huge string.

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;
const isNameStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNameChar = (c: number) => isNameStart(c) || (c >= 48 && c <= 57) || c === 46 || c === 45;

/** Character after "<Name" that ends the name: whitespace, ">" or "/". -1 = need more text. */
function endsName(s: string, at: number): -1 | 0 | 1 {
  if (at >= s.length) return -1;
  const c = s.charCodeAt(at);
  return isSpace(c) || c === 62 || c === 47 ? 1 : 0;
}

/** Index of the next "<Name" (as a whole tag name) at or after `from`; -2 = cut at the end. */
function findTag(s: string, needle: string, from: number): number {
  let i = s.indexOf(needle, from);
  while (i >= 0) {
    const e = endsName(s, i + needle.length);
    if (e === 1) return i;
    if (e === -1) return -2;
    i = s.indexOf(needle, i + 1);
  }
  return -1;
}

/** "</Name" followed by optional whitespace and ">": [start, end] of the close tag, null = not yet. */
function findClose(s: string, needle: string, from: number): [number, number] | null {
  let i = s.indexOf(needle, from);
  while (i >= 0) {
    let j = i + needle.length;
    while (j < s.length && isSpace(s.charCodeAt(j))) j++;
    if (j >= s.length) return null;
    if (s.charCodeAt(j) === 62) return [i, j + 1];
    i = s.indexOf(needle, i + 1);
  }
  return null;
}

/** Blocks of one element name, from text that arrives in pieces. The tag's spelling (Item, item,
 * ITEM) is taken from its first appearance, as each file is written one way. */
export class BlockScanner {
  private buf = "";
  private spelled: string | null = null;
  private readonly variants: string[];
  /** Blocks that never closed within the limit (a broken file); they are skipped. */
  skipped = 0;

  private readonly onBlock: (inner: string) => void;
  private readonly maxBlockChars: number;

  constructor(name: string, onBlock: (inner: string) => void, maxBlockChars = 8_000_000) {
    this.variants = [...new Set([name, name.toLowerCase(), name.toUpperCase()])];
    this.onBlock = onBlock;
    this.maxBlockChars = maxBlockChars;
  }

  private open(s: string, from: number): number {
    if (this.spelled) return findTag(s, `<${this.spelled}`, from);
    let best = -1;
    let spelled: string | null = null;
    let cut = false;
    for (const v of this.variants) {
      const i = findTag(s, `<${v}`, from);
      if (i === -2) cut = true;
      else if (i >= 0 && (best < 0 || i < best)) {
        best = i;
        spelled = v;
      }
    }
    // A variant cut at the very end of the text comes after any complete match.
    if (best >= 0) {
      this.spelled = spelled;
      return best;
    }
    return cut ? -2 : -1;
  }

  push(text: string): void {
    const s = this.buf ? this.buf + text : text;
    let pos = 0;
    for (;;) {
      const o = this.open(s, pos);
      if (o === -2) {
        this.buf = s.slice(s.lastIndexOf("<"));
        return;
      }
      if (o < 0) {
        const lt = s.lastIndexOf("<");
        this.buf = lt >= pos ? s.slice(lt) : "";
        return;
      }
      const gt = s.indexOf(">", o);
      if (gt < 0) {
        this.buf = s.slice(o);
        return;
      }
      if (s.charCodeAt(gt - 1) === 47) {
        this.onBlock(""); // <Item/>
        pos = gt + 1;
        continue;
      }
      const c = findClose(s, `</${this.spelled}`, gt + 1);
      if (!c) {
        if (s.length - o > this.maxBlockChars) {
          // An element that never closes: skip it instead of holding the rest of the file.
          this.skipped++;
          pos = gt + 1;
          continue;
        }
        this.buf = s.slice(o);
        return;
      }
      this.onBlock(s.slice(gt + 1, c[0]));
      pos = c[1];
    }
  }

  end(): void {
    this.buf = "";
  }
}

/** Every block of `name` in a whole string (same rules as BlockScanner). */
export function scanBlocks(xml: string, name: string): string[] {
  const out: string[] = [];
  const sc = new BlockScanner(name, (b) => out.push(b));
  sc.push(xml);
  sc.end();
  return out;
}

/** The text with every `name` element (and what is inside it) removed. */
export function removeBlocks(xml: string, name: string): string {
  const parts: string[] = [];
  const variants = [...new Set([name, name.toLowerCase(), name.toUpperCase()])];
  let pos = 0;
  for (const v of variants) {
    if (xml.indexOf(`<${v}`) < 0) continue;
    for (;;) {
      const o = findTag(xml, `<${v}`, pos);
      if (o < 0) break;
      const c = findClose(xml, `</${v}`, o);
      if (!c) break;
      parts.push(xml.slice(pos, o));
      pos = c[1];
    }
    break;
  }
  if (!parts.length) return xml;
  parts.push(xml.slice(pos));
  return parts.join("");
}

const ENT = /&(quot|apos|lt|gt|amp|#\d+|#x[0-9a-fA-F]+);/g;
function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(ENT, (_, e: string) => {
    switch (e) {
      case "quot":
        return '"';
      case "apos":
        return "'";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
    }
    return String.fromCharCode(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** Leaf fields of one block (<Tag>text</Tag>), tag names lowercased, first occurrence wins.
 * Same result as the earlier regex /<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1\s*>/g. */
export function leafFields(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = block.indexOf("<");
  while (i >= 0) {
    if (!isNameStart(block.charCodeAt(i + 1))) {
      i = block.indexOf("<", i + 1);
      continue;
    }
    let j = i + 2;
    while (j < block.length && isNameChar(block.charCodeAt(j))) j++;
    if (j >= block.length) break;
    const after = block.charCodeAt(j);
    if (!isSpace(after) && after !== 62) {
      i = block.indexOf("<", i + 1);
      continue;
    }
    const gt = block.indexOf(">", j);
    if (gt < 0) break;
    const lt = block.indexOf("<", gt + 1);
    if (lt < 0) break;
    const tag = block.slice(i + 1, j);
    if (block.charCodeAt(gt - 1) !== 47 && block.startsWith(`</${tag}`, lt)) {
      let k = lt + 2 + tag.length;
      while (k < block.length && isSpace(block.charCodeAt(k))) k++;
      if (block.charCodeAt(k) === 62) {
        const key = tag.toLowerCase();
        if (!(key in out)) out[key] = decodeEntities(block.slice(gt + 1, lt).trim());
        i = block.indexOf("<", k + 1);
        continue;
      }
    }
    i = lt;
  }
  return out;
}

/** The text of the first <tag>…</tag> leaf in a block, or undefined (tag given exactly). */
export function leafValue(block: string, tag: string): string | undefined {
  for (const v of [tag, tag.toLowerCase()]) {
    const o = block.indexOf(`<${v}>`);
    if (o < 0) continue;
    const c = block.indexOf(`</${v}`, o);
    if (c < 0) return undefined;
    return decodeEntities(block.slice(o + v.length + 2, c).trim());
  }
  return undefined;
}

type NativeDecoder = { decode(u8: Uint8Array, o?: { stream?: boolean }): string };
/** The engine's own TextDecoder when it has one for this encoding (much faster than JS). */
function nativeDecoder(label: "utf-8" | "utf-16le"): NativeDecoder | null {
  try {
    const TD = (globalThis as unknown as { TextDecoder?: new (l: string, o?: { ignoreBOM?: boolean }) => NativeDecoder }).TextDecoder;
    if (!TD) return null;
    const d = new TD(label, { ignoreBOM: true });
    // Some polyfills accept the label but cannot stream; check once.
    const probe = label === "utf-8" ? new Uint8Array([0xd7]) : new Uint8Array([0xd0]);
    const rest = label === "utf-8" ? new Uint8Array([0x90]) : new Uint8Array([0x05]);
    if (d.decode(probe, { stream: true }) + d.decode(rest, { stream: true }) !== "\u05d0") return null;
    return new TD(label, { ignoreBOM: true });
  } catch {
    return null;
  }
}

/** Bytes to text in pieces: UTF-16LE with a BOM, else UTF-8. Never splits a character. */
export class TextChunkDecoder {
  private mode: "unknown" | "utf8" | "utf16" = "unknown";
  private carry: Uint8Array | null = null;
  private native: NativeDecoder | null = null;
  /** Tests turn this off to check the JS fallback. */
  static useNative = true;

  push(chunk: Uint8Array): string {
    if (this.native) return this.native.decode(chunk, { stream: true });
    let u8 = chunk;
    if (this.carry) {
      const m = new Uint8Array(this.carry.length + chunk.length);
      m.set(this.carry);
      m.set(chunk, this.carry.length);
      u8 = m;
      this.carry = null;
    }
    let start = 0;
    if (this.mode === "unknown") {
      if (u8.length < 3) {
        this.carry = u8;
        return "";
      }
      if (u8[0] === 0xff && u8[1] === 0xfe) {
        this.mode = "utf16";
        start = 2;
      } else {
        this.mode = "utf8";
        if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) start = 3;
      }
      this.native = TextChunkDecoder.useNative ? nativeDecoder(this.mode === "utf16" ? "utf-16le" : "utf-8") : null;
      if (this.native) return this.native.decode(u8.subarray(start), { stream: true });
    }
    let end = u8.length;
    if (this.mode === "utf16") end -= (end - start) % 2;
    else {
      // Back up to the start of a character that may be cut at the end.
      let k = end - 1;
      let back = 0;
      while (k >= start && back < 3 && (u8[k] & 0xc0) === 0x80) {
        k--;
        back++;
      }
      if (k >= start) {
        const c = u8[k];
        const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
        if (end - k < need) end = k;
      }
    }
    if (end < u8.length) this.carry = u8.slice(end);
    return this.mode === "utf16" ? decodeUtf16(u8, start, end) : decodeUtf8(u8, start, end);
  }
}

function decodeUtf16(u8: Uint8Array, start: number, end: number): string {
  const parts: string[] = [];
  const codes: number[] = [];
  for (let j = start; j + 1 < end; j += 2) {
    codes.push(u8[j] | (u8[j + 1] << 8));
    if (codes.length >= 8192) {
      parts.push(String.fromCharCode(...codes));
      codes.length = 0;
    }
  }
  if (codes.length) parts.push(String.fromCharCode(...codes));
  return parts.join("");
}

function decodeUtf8(u8: Uint8Array, start: number, end: number): string {
  const parts: string[] = [];
  const codes: number[] = [];
  let i = start;
  while (i < end) {
    const c = u8[i++];
    let cp = c;
    if (c >= 0xf0) cp = ((c & 7) << 18) | ((u8[i++] & 63) << 12) | ((u8[i++] & 63) << 6) | (u8[i++] & 63);
    else if (c >= 0xe0) cp = ((c & 15) << 12) | ((u8[i++] & 63) << 6) | (u8[i++] & 63);
    else if (c >= 0xc0) cp = ((c & 31) << 6) | (u8[i++] & 63);
    if (cp > 0xffff) {
      cp -= 0x10000;
      codes.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    } else codes.push(cp);
    if (codes.length >= 8192) {
      parts.push(String.fromCharCode(...codes));
      codes.length = 0;
    }
  }
  if (codes.length) parts.push(String.fromCharCode(...codes));
  return parts.join("");
}
