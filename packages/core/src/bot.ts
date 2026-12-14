// The in-app assistant (BOT-1..11). The model sees only what it needs (rule 5): the user's
// message, the basket (names, quantities, mode), the latest comparison and the user's own
// preference notes. Never address, name, phone, email, passwords, order numbers or logs.
// Every tool is closed (rule 6): basket edits run at once and return an undo; anything that
// touches a site (cart fill, saving the site's cart) only returns a card the user must confirm.
import type { BasketItem } from "./models.ts";
import type { QuoteResult } from "./quote.ts";
import { scrubLine } from "./listParse.ts";

export const BOT_MODEL = "claude-sonnet-5-5";

/** What Sali learns about the user, kept only on the phone. */
export interface BotMemory {
  /** Short notes in the user's words ("מעדיף תנובה", "חלב תמיד 3%"). */
  notes: string[];
  /** Substitutes the user approved: chainId -> original code -> the site product chosen. */
  approvedSubs: Record<string, Record<string, { productCode: string; name: string }>>;
}

export const emptyMemory = (): BotMemory => ({ notes: [], approvedSubs: {} });

export const BOT_TOOLS = [
  {
    name: "find_products",
    description: "חיפוש מוצרים וסוגי מוצרים במחירון. מחזיר הפניות (ref) להוספה לסל. השתמש לפני add_item.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "add_item",
    description: "הוספה לסל. ref מתוך find_products: 'type:<sig>' = כל מותג (הזול בכל רשת), 'product:<code>' = בדיוק המוצר הזה.",
    input_schema: { type: "object", properties: { ref: { type: "string" }, qty: { type: "number" } }, required: ["ref"] },
  },
  {
    name: "remove_item",
    description: "הסרת פריט מהסל לפי item_id מ-get_basket.",
    input_schema: { type: "object", properties: { item_id: { type: "string" } }, required: ["item_id"] },
  },
  {
    name: "set_quantity",
    description: "שינוי כמות של פריט בסל. 0 = לא השבוע (הפריט נשאר ברשימה).",
    input_schema: { type: "object", properties: { item_id: { type: "string" }, qty: { type: "number" } }, required: ["item_id", "qty"] },
  },
  {
    name: "set_mode",
    description: "'exact' = בדיוק המוצר הזה; 'any' = כל מותג מאותו סוג (רק לפריט שיש לו סוג).",
    input_schema: { type: "object", properties: { item_id: { type: "string" }, mode: { type: "string", enum: ["exact", "any"] } }, required: ["item_id", "mode"] },
  },
  {
    name: "set_delivery_day",
    description: "יום המשלוח: מספר ימים מהיום (0 = היום, 1 = מחר, עד 7). משפיע על המבצעים.",
    input_schema: { type: "object", properties: { days_from_today: { type: "number" } }, required: ["days_from_today"] },
  },
  {
    name: "get_basket",
    description: "הסל הנוכחי: item_id, שם, כמות, מצב.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "run_compare",
    description: "השוואת הסל בין הרשתות ליום המשלוח. מחזיר סכומים, זוכה, פיצול ומה חסר.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "explain_store",
    description: "פירוט רשת אחת: מחיר כל פריט, מבצעים ומה חסר. לשאלות כמו 'למה רמי לוי?' או 'מה הכי יקר?'.",
    input_schema: { type: "object", properties: { chain_id: { type: "string" } }, required: ["chain_id"] },
  },
  {
    name: "get_fresh_split",
    description: "הסל המפוצל: מה הולך במשלוח (היבש, ברשת הזולה עם דמי המשלוח) ומה נקנה בסופר הקרוב (הטרי), עם הסכומים. ל'סל מיטבי', 'מה לקנות בסופר' וכדומה.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "set_in_store",
    description: "העברת פריט בין החלקים: in_store=true קונים בעצמי בסופר, false במשלוח. להחזרה לברירת המחדל לפי סוג המוצר: reset=true.",
    input_schema: { type: "object", properties: { item_id: { type: "string" }, in_store: { type: "boolean" }, reset: { type: "boolean" } }, required: ["item_id"] },
  },
  {
    name: "remember",
    description: "שמירת העדפה של המשתמש לשיחות הבאות (משפט קצר במילים שלו). רק כשהוא אומר משהו קבוע על עצמו או מבקש לזכור.",
    input_schema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] },
  },
  {
    name: "forget",
    description: "מחיקת העדפה שמורה לפי המספר שלה ברשימה.",
    input_schema: { type: "object", properties: { index: { type: "number" } }, required: ["index"] },
  },
  {
    name: "propose_cart_fill",
    description: "הצעה למלא את העגלה באתר של רשת (רק שופרסל או רמי לוי). מציג כרטיס, והמשתמש מאשר.",
    input_schema: { type: "object", properties: { chain_id: { type: "string" } }, required: ["chain_id"] },
  },
  {
    name: "propose_save_cart",
    description: "הצעה לשמור את העגלה שבאתר של רשת כסל של סלי (אחרי שהמשתמש תיקן אותה שם). מציג כרטיס לאישור.",
    input_schema: { type: "object", properties: { chain_id: { type: "string" } }, required: ["chain_id"] },
  },
  {
    name: "open_screen",
    description: "קישור למסך: basket, add, paste, results, settings.",
    input_schema: { type: "object", properties: { screen: { type: "string", enum: ["basket", "add", "paste", "results", "settings", "address"] } }, required: ["screen"] },
  },
];

export const BOT_SYSTEM = `אתה העוזר של סלי, אפליקציה אישית לקניות סופר אונליין בישראל. ענה בעברית, קצר וברור.
מה סלי עושה: שומר סל שבועי, משווה אותו בין רשתות (שופרסל, רמי לוי, ויקטורי, קרפור, חצי חינם) ליום המשלוח כולל מבצעים, דמי משלוח ומינימום, מציע רשת או פיצול לשתיים, וממלא את העגלה באתר של הרשת (שופרסל ורמי לוי) ועוצר לפני התשלום.
כללים:
- כל פעולה בסל עושים בכלים. לפני הוספה מחפשים ב-find_products. אם יש כמה אפשרויות סבירות ואין העדפה ידועה, שאל שאלה קצרה עם 2–4 אפשרויות ואל תוסיף.
- "בלי העדפת מותג" / "הכי זול" = ref מסוג type. מותג מסוים = product.
- "סל מיטבי" או פיצול בין משלוח לסופר: get_fresh_split; להעברת פריט בין החלקים: set_in_store (עם ביטול). המחיר בסופר הוא הערכה לפי מחירון האונליין של הרשת, וכך אומרים.
- מספרים ומחירים רק מתוך run_compare, explain_store או get_fresh_split. בלי השוואה עדכנית: הרץ run_compare קודם.
- מילוי עגלה ושמירת עגלה מהאתר: רק בהצעה (propose_*), המשתמש מאשר בכרטיס.
- אסור: תשלום, אישור הזמנה, סיסמאות, חשבונות באתרים. בקשה כזו: הסבר קצר שזה נעשה באתר של הרשת.
- את כתובת המשלוח אינך רואה ואינך משנה; לשינוי שלה פתח את מסך הכתובת (open_screen address).
- כשהמשתמש אומר משהו קבוע על עצמו (מותג מועדף, מה לא קונה, כמויות רגילות) שמור ב-remember. השתמש בהעדפות השמורות בהחלטות.
- שאלה שלא קשורה לקניות ולסלי: תשובה קצרה שאתה עוסק בסלי.
- אחרי פעולות, סכם במשפט אחד מה נעשה.`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The latest comparison, compact, for the model (no personal data exists in it). */
export function summarizeQuote(q: QuoteResult | null) {
  if (!q) return null;
  return {
    winner: q.winner ? { chain: q.winner.chainId, name: q.winner.name, total: round2(q.winner.total), fallback: q.winnerIsFallback } : null,
    stores: q.stores.map((s) => ({
      chain: s.chainId,
      name: s.name,
      total: round2(s.total),
      subtotal: round2(s.subtotal),
      delivery: s.deliveryFee,
      promoSaving: round2(s.promoSaving),
      missing: s.missingCount,
      belowMinBy: round2(s.belowMinBy),
      eligible: s.eligible,
    })),
    split: q.split ? { total: round2(q.split.total), saving: round2(q.split.saving), parts: q.split.parts.map((p) => ({ chain: p.chainId, items: p.itemIds.length })) } : null,
    unpriced: q.unpriced.map((b) => b.name),
  };
}

/** Everything the model gets besides the conversation (BOT-8). */
export function botContext(input: { basket: BasketItem[]; quote: QuoteResult | null; memory: BotMemory; deliveryDay: string; screen?: string }) {
  return {
    screen: input.screen ?? "basket",
    deliveryDay: input.deliveryDay,
    basket: input.basket.map((b) => ({ id: b.id, name: b.name, qty: b.qty, mode: b.mode })),
    compare: summarizeQuote(input.quote),
    preferences: input.memory.notes.map((n, i) => `${i}. ${scrubLine(n)}`),
  };
}

/** The user's own text goes to the model only after the same cut as a pasted list (rule 5). */
export function scrubMessage(text: string): string {
  return text.split("\n").map(scrubLine).join("\n").slice(0, 2000);
}
