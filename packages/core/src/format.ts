const ils = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", minimumFractionDigits: 2 });

export function formatILS(n: number): string {
  return ils.format(n);
}

export function formatAge(updatedAt: string | undefined, now = Date.now()): string {
  if (!updatedAt) return "לא ידוע";
  const mins = Math.round((now - Date.parse(updatedAt)) / 60_000);
  if (Number.isNaN(mins)) return "לא ידוע";
  if (mins < 2) return "עכשיו";
  if (mins < 60) return `לפני ${mins} דקות`;
  const h = Math.round(mins / 60);
  if (h === 1) return "לפני שעה";
  if (h < 24) return `לפני ${h} שעות`;
  const d = Math.round(h / 24);
  return d === 1 ? "אתמול" : `לפני ${d} ימים`;
}
