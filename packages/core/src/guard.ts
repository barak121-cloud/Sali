// The one guard every site action passes through, scripted or AI, in both runners
// (CLAUDE.md rule 1). It never allows payment, order confirmation, account,
// address or payment-settings actions, or any host outside the chain's allowlist.

export const chainHosts: Record<string, string[]> = {
  "rami-levy": ["rami-levy.co.il", "www.rami-levy.co.il", "api-prod.rami-levy.co.il"],
  shufersal: ["shufersal.co.il", "www.shufersal.co.il"],
  carrefour: ["carrefour.co.il", "www.carrefour.co.il"],
  victory: ["victoryonline.co.il", "www.victoryonline.co.il", "api.victoryonline.co.il"],
};

export const BLOCKED_PATH = /(checkout|payment|\/pay(\/|$|\?)|order[-_/]?(confirm|summary|complete|submit)|place[-_]?order|thank[-_]?you|credit|wallet|\/account\/(edit|delete|password|address)|register|signup|terms)/i;
export const PAYMENT_HOSTS = /(creditguard|pelecard|tranzila|cardcom|payplus|meshulam|paypal|bit\.ly|hyp\.co\.il|isracard|cal-online|max\.co\.il)/i;

export const BLOCKED_LABEL = [
  "לתשלום", "תשלום", "שלם", "לקופה", "מעבר לקופה", "אישור הזמנה", "אשר הזמנה", "בצע הזמנה", "ביצוע הזמנה",
  "סיום הזמנה", "סיים הזמנה", "השלמת הזמנה", "שלח הזמנה", "כרטיס אשראי", "פרטי אשראי", "אמצעי תשלום",
  "שינוי סיסמה", "שנה סיסמה", "מחיקת חשבון", "עדכון פרטים", "עריכת פרטים", "שינוי כתובת", "כתובת חדשה",
  "הרשמה", "הירשם", "צור חשבון", "פתיחת חשבון", "אני מסכים", "מאשר את התקנון", "קראתי ואני מסכים",
  "checkout", "pay now", "place order", "confirm order", "submit order", "credit card", "sign up", "register",
  "delete account", "change password", "i agree",
].map((s) => s.toLowerCase());

/** Multi-word phrases match as substrings; single words must be a whole word ("שלם" blocks, "עוף שלם" in a card label is the caller's problem, "שלמים" passes). */
function blockedLabel(label: string): boolean {
  const words = new Set(label.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return BLOCKED_LABEL.some((w) => (w.includes(" ") ? label.includes(w) : words.has(w)));
}

export type SiteActionKind = "navigate" | "click" | "type" | "request";

export interface SiteAction {
  chainId: string;
  kind: SiteActionKind;
  url: string;
  /** Visible label of the control, for clicks and typing. */
  label?: string;
  /** For typing: the field kind the script believes it is typing into. */
  field?: "search" | "quantity" | "username" | "password" | "other";
}

export interface GuardDecision {
  allowed: boolean;
  reason?: string;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedHost(chainId: string, url: string): boolean {
  const host = hostOf(url);
  const allowed = chainHosts[chainId];
  return !!host && !!allowed && allowed.includes(host);
}

export function guard(action: SiteAction): GuardDecision {
  const host = hostOf(action.url);
  if (!host) return { allowed: false, reason: "bad-url" };
  if (!/^https:\/\//i.test(action.url.trim())) return { allowed: false, reason: "not-https" };
  if (PAYMENT_HOSTS.test(host)) return { allowed: false, reason: "payment-host" };
  if (!isAllowedHost(action.chainId, action.url)) return { allowed: false, reason: "host-not-allowed" };
  let path = "";
  try {
    const u = new URL(action.url);
    path = u.pathname + u.search;
  } catch {
    /* host check above already parsed it */
  }
  // Percent-encoded paths ("%63heckout") are checked decoded too; an undecodable path is refused.
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return { allowed: false, reason: "bad-url" };
  }
  if (BLOCKED_PATH.test(path) || BLOCKED_PATH.test(decoded)) return { allowed: false, reason: "blocked-path" };
  const label = (action.label ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (label && blockedLabel(label)) return { allowed: false, reason: "blocked-label" };
  if (action.kind === "type" && action.field === "other") return { allowed: false, reason: "unknown-field" };
  return { allowed: true };
}
