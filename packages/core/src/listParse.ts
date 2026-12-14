// Paste a shopping list (BAS, "paste list"): split into lines, read quantities, and find the
// product types each line could mean. The bot (or the local fallback) then picks or asks.
import { scrubAddressText, type DeliveryAddress } from "./address.ts";
import type { Catalog, CatalogType } from "./catalog.ts";
import type { BasketItem } from "./models.ts";
import { normalize } from "./search.ts";
import { searchTypes } from "./catalog.ts";

export interface ListLine {
  i: number;
  raw: string;
  query: string;
  qty: number;
}

const NUM_WORDS: Record<string, number> = {
  אחד: 1, אחת: 1, שני: 2, שתי: 2, שניים: 2, שתיים: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5,
  שש: 6, שישה: 6, שבע: 7, שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9, עשר: 10, עשרה: 10, זוג: 2,
};

export function parseList(text: string): ListLine[] {
  const parts = text
    .split(/\r?\n|[,;،]|(?:\s+-\s+)/)
    .map((s) => s.replace(/^\s*(?:[-*•·▪◦○●✓✔☐☑]+|\d+[.)]\s+|\(\d+\))\s*/, "").trim())
    .filter((s) => s.length > 1 && /[A-Za-z\u05D0-\u05EA]/.test(s));
  const out: ListLine[] = [];
  for (const raw of parts) {
    let s = raw;
    let qty = 1;
    // "x2", "×2", "*2" or "2x" anywhere; a number at the start or end that is not a percent or a size.
    const mult = s.match(/(?:^|\s)[x×*]\s*(\d+(?:\.\d+)?)(?=\s|$)|(?:^|\s)(\d+(?:\.\d+)?)\s*[x×*](?=\s|$)/i);
    if (mult) {
      qty = Number(mult[1] ?? mult[2]);
      s = s.replace(mult[0], " ");
    } else {
      const lead = s.match(/^(\d+(?:\.\d+)?)\s+(?!%|יח|ליטר|ל'|ק"ג|קג|גרם|גר|מ"ל)(.+)$/);
      const tail = s.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*(?:יח'?|יחידות)?$/);
      const word = s.match(/^(\S+)\s+(.+)$/);
      const tailWord = s.match(/^(.+?)\s+(\S+)$/);
      if (lead) {
        qty = Number(lead[1]);
        s = lead[2];
      } else if (word && NUM_WORDS[word[1]]) {
        qty = NUM_WORDS[word[1]];
        s = word[2];
      } else if (tailWord && NUM_WORDS[tailWord[2]]) {
        // "במבה שלושה" — a number word at the end
        qty = NUM_WORDS[tailWord[2]];
        s = tailWord[1];
      } else if (tail && !/%$/.test(tail[2]) && Number(tail[2]) <= 30) {
        qty = Number(tail[2]);
        s = tail[1];
      }
    }
    const query = s.replace(/\s+/g, " ").trim();
    if (query) out.push({ i: out.length, raw, query, qty: qty > 0 && qty < 100 ? qty : 1 });
  }
  return out;
}

export interface LineCandidates {
  line: ListLine;
  types: CatalogType[];
  /** A basket item that this line probably refers to already. */
  existing?: BasketItem;
}

export function candidatesFor(cat: Catalog, lines: ListLine[], basket: BasketItem[], limit = 8): LineCandidates[] {
  return lines.map((line) => {
    let hits = searchTypes(cat, line.query, 40);
    if (!hits.length) {
      // Drop words one by one from the end ("חלב תנובה טרי" -> "חלב תנובה" -> "חלב").
      const words = line.query.split(" ");
      for (let n = words.length - 1; n >= 1 && !hits.length; n--) hits = searchTypes(cat, words.slice(0, n).join(" "), 40);
    }
    const exact = hits.filter((h) => h.exactHead);
    // Options are offered most common first: sold in more stores, then more products.
    const pop = (t: CatalogType) => Object.keys(t.minPrice).length * 10 + Math.min(t.products.length, 9);
    const types = (exact.length ? exact : hits).map((h) => h.type).sort((a, b) => pop(b) - pop(a)).slice(0, limit);
    const sigs = new Set(hits.map((h) => h.type.sig));
    const q = normalize(line.query);
    const existing = basket.find(
      (b) => (b.sig && sigs.has(b.sig)) || (b.mode === "exact" && cat.productSig.has(keyOf(b)) && sigs.has(cat.productSig.get(keyOf(b))!)) || normalize(b.name).startsWith(q),
    );
    return { line, types, existing };
  });
}

const keyOf = (b: Pick<BasketItem, "code" | "codeChain">) => (b.codeChain ? `${b.codeChain}:${b.code}` : b.code);

export type Resolution =
  | { i: number; action: "pick"; typeSig: string; qty: number }
  | { i: number; action: "ask"; question: string; options: string[]; qty: number }
  | { i: number; action: "none"; qty: number };

/** Without the bot: one candidate is a pick, several are a question, none is "not found". */
export function localResolve(c: LineCandidates): Resolution {
  const { line, types } = c;
  if (!types.length) return { i: line.i, action: "none", qty: line.qty };
  if (types.length === 1) return { i: line.i, action: "pick", typeSig: types[0].sig, qty: line.qty };
  return { i: line.i, action: "ask", question: `איזה ${line.query}?`, options: types.slice(0, 4).map((t) => t.sig), qty: line.qty };
}

/** What the bot gets: the list lines, their candidate types and the names already in the basket (rule 5). */
/**
 * Rule 5: what the user pasted may carry a phone number, an email, an address or a long number
 * (a card or an ID). Those are cut before anything leaves the phone; the product words stay.
 */
export function scrubLine(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[…]")
    .replace(/(?:\+?972[-\s]?|0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}\b/g, "[…]")
    .replace(/\d[\d\s-]{7,}\d/g, "[…]")
    .replace(/(?:רחוב|רח'|שדרות|שד'|דירה|קומה|כניסה|ת\.ד|מיקוד)\s*\S+(?:\s+\d+\S*)?/g, "[…]")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function botPayload(cands: LineCandidates[], basket: BasketItem[], address: DeliveryAddress | null = null) {
  return {
    lines: cands.map((c) => ({
      i: c.line.i,
      text: scrubAddressText(scrubLine(c.line.raw), address),
      qty: c.line.qty,
      candidates: c.types.map((t, k) => ({ id: `c${k}`, type: t.label, products: t.products.length, examples: t.products.slice(0, 3).map((p) => p.name) })),
      alreadyInBasket: c.existing ? c.existing.name : null,
    })),
    basket: basket.filter((b) => b.qty > 0).map((b) => ({ name: b.name, qty: b.qty, anyBrand: b.mode === "any" })),
  };
}

export const RESOLVE_TOOL = {
  name: "resolve_list",
  description: "Decide for each shopping-list line whether the product is clear (pick one candidate) or ask the user a short question.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            i: { type: "integer" },
            qty: { type: "number" },
            action: { type: "string", enum: ["pick", "ask", "none"] },
            pick: { type: "string", description: "candidate id, for action pick" },
            question: { type: "string", description: "short Hebrew question, for action ask" },
            options: { type: "array", items: { type: "string" }, description: "2-4 candidate ids, most likely first" },
          },
          required: ["i", "action", "qty"],
        },
      },
    },
    required: ["items"],
  },
} as const;

export const RESOLVE_SYSTEM =
  "You help build a weekly grocery basket in Israel from a pasted list in Hebrew. For each line you get candidate product types " +
  "found in the stores' price files. Choose action 'pick' only when the line clearly means one candidate (for example the fat " +
  "percent, size or variant is written, or only one candidate fits). Otherwise choose 'ask' with a very short Hebrew question " +
  "(up to 6 words, like 'איזה חלב?') and 2-4 candidate ids, the most common choice first. Use 'none' when no candidate fits. " +
  "Never invent ids. Keep qty from the line unless the text clearly says otherwise. Answer only with the tool.";

/** Turns the bot's tool answer into resolutions, keeping only valid ids; anything odd falls back to local rules. */
export function fromBot(cands: LineCandidates[], input: unknown): Resolution[] {
  const items = (input as { items?: any[] })?.items ?? [];
  return cands.map((c) => {
    const a = items.find((x) => x && x.i === c.line.i);
    const idToSig = (id: unknown) => {
      const k = typeof id === "string" ? Number(id.replace(/^c/, "")) : NaN;
      return Number.isInteger(k) && c.types[k] ? c.types[k].sig : null;
    };
    const qty = typeof a?.qty === "number" && a.qty > 0 && a.qty < 100 ? a.qty : c.line.qty;
    if (a?.action === "pick") {
      const sig = idToSig(a.pick);
      if (sig) return { i: c.line.i, action: "pick", typeSig: sig, qty };
    }
    if (a?.action === "ask") {
      const options = (Array.isArray(a.options) ? a.options : []).map(idToSig).filter((x: string | null): x is string => !!x).slice(0, 4);
      if (options.length >= 2) return { i: c.line.i, action: "ask", question: String(a.question || `איזה ${c.line.query}?`).slice(0, 60), options, qty };
    }
    if (a?.action === "none" && !c.types.length) return { i: c.line.i, action: "none", qty };
    return { ...localResolve(c), qty } as Resolution;
  });
}
