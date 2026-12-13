"""M0 spike (a), part 1: can the price-transparency files be downloaded from
GitHub's runners, and which online stores are there?

For each chain it:
  1. downloads the latest Stores file,
  2. lists online-store candidates and the stores in the target city,
  3. downloads one PriceFull file for the first online candidate,
  4. writes a Markdown report and a JSON report.

Only public price data is touched. No personal data is read or written.

usage: python spike_reachability.py --city לוד --out reports
"""
from __future__ import annotations

import argparse
import asyncio
import gzip
import json
import logging
import os
import re
import sys
import time
import traceback
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field, asdict
from pathlib import Path

CHAINS = {
    "RAMI_LEVY": "רמי לוי",
    "SHUFERSAL": "שופרסל",
    "VICTORY_NEW_SOURCE": "ויקטורי",
    "HAZI_HINAM": "חצי חינם",
    "YAYNO_BITAN_AND_CARREFOUR": "קרפור (יינות ביתן)",
    "MESHMAT_YOSEF_1": "משנת יוסף 1",
    "MESHMAT_YOSEF_2": "משנת יוסף 2",
}
ONLINE_WORDS = ("אינטרנט", "אונליין", "online", "on-line", "משלוח", "ליקוט", "e-commerce", "ecommerce", "web")
STEP_TIMEOUT = 600  # seconds per download step


# ---------------------------------------------------------------- parsing
def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def _read_xml(path: Path) -> ET.Element:
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    try:
        return ET.fromstring(raw)
    except ET.ParseError:
        for enc in ("utf-16", "utf-8-sig", "windows-1255"):
            try:
                return ET.fromstring(raw.decode(enc).encode("utf-8"))
            except Exception:  # noqa: BLE001
                continue
        raise


def records(root: ET.Element, key: str) -> list[dict[str, str]]:
    """Every element that has a direct child named `key` (case-insensitive),
    flattened to {child_tag_lower: text}."""
    out = []
    for el in root.iter():
        kids = list(el)
        if not kids:
            continue
        names = {_local(k.tag) for k in kids}
        if key in names:
            out.append({_local(k.tag): (k.text or "").strip() for k in kids if len(k) == 0})
    return out


def parse_stores(path: Path) -> list[dict[str, str]]:
    return records(_read_xml(path), "storeid")


def parse_items(path: Path) -> list[dict[str, str]]:
    return records(_read_xml(path), "itemcode")


def is_online(store: dict[str, str]) -> bool:
    name = (store.get("storename") or "").lower()
    stype = (store.get("storetype") or "").strip()
    return stype in {"2", "3"} or any(w in name for w in ONLINE_WORDS)


def in_city(store: dict[str, str], city: str) -> bool:
    return city in (store.get("city") or "") or city in (store.get("storename") or "")


# ---------------------------------------------------------------- downloading
@dataclass
class ChainReport:
    chain: str
    name: str
    stores_ok: bool = False
    stores_error: str | None = None
    stores_seconds: float | None = None
    store_count: int = 0
    online: list[dict] = field(default_factory=list)
    in_city: list[dict] = field(default_factory=list)
    price_store: str | None = None
    price_ok: bool = False
    price_error: str | None = None
    price_seconds: float | None = None
    price_bytes: int = 0
    item_count: int = 0
    sample: list[dict] = field(default_factory=list)


async def download(chain: str, folder: Path, file_type: str, store_id: int | None = None, limit: int = 1) -> list[Path]:
    from il_supermarket_scarper import ScraperFactory
    from il_supermarket_scarper.utils.file_output import DiskFileOutput

    cls = ScraperFactory.get(chain)
    scraper = cls(file_output=DiskFileOutput(storage_path=str(folder)))
    errors: list[str] = []

    class _Collect(logging.Handler):
        def emit(self, record):
            if record.levelno >= logging.ERROR:
                errors.append(record.getMessage())

    handler = _Collect()
    lib_logger = logging.getLogger("Logger")
    lib_logger.addHandler(handler)
    kwargs = {"limit": limit, "files_types": [file_type]}
    if store_id:
        kwargs["store_id"] = store_id
    try:
        async for res in scraper.scrape(**kwargs):
            if res.error:
                errors.append(str(res.error))
    finally:
        lib_logger.removeHandler(handler)
    files = [p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in {".xml", ".gz"}]
    if not files and errors:
        raise RuntimeError("; ".join(errors)[:500])
    if not files:
        raise RuntimeError("no file downloaded (blocked, empty listing, or none published today)")
    return files


def short(store: dict) -> dict:
    return {k: store.get(k, "") for k in ("storeid", "storename", "city", "storetype", "subchainname")}


async def run_chain(chain: str, name: str, city: str, work: Path) -> ChainReport:
    rep = ChainReport(chain=chain, name=name)
    t0 = time.time()
    try:
        files = await asyncio.wait_for(download(chain, work / chain / "stores", "STORE_FILE"), STEP_TIMEOUT)
        stores = []
        for f in files:
            stores.extend(parse_stores(f))
        rep.stores_ok = True
        rep.store_count = len(stores)
        rep.online = [short(s) for s in stores if is_online(s)][:15]
        rep.in_city = [short(s) for s in stores if in_city(s, city)][:15]
    except Exception as e:  # noqa: BLE001
        rep.stores_error = f"{type(e).__name__}: {e}"[:500]
    rep.stores_seconds = round(time.time() - t0, 1)

    target = (rep.online or rep.in_city or [None])[0]
    if target and str(target.get("storeid", "")).isdigit():
        rep.price_store = f'{target["storeid"]} · {target["storename"]}'
        t1 = time.time()
        try:
            files = await asyncio.wait_for(
                download(chain, work / chain / "price", "PRICE_FULL_FILE", int(target["storeid"])), STEP_TIMEOUT
            )
            items = []
            for f in files:
                rep.price_bytes += f.stat().st_size
                items.extend(parse_items(f))
            rep.price_ok = True
            rep.item_count = len(items)
            rep.sample = [
                {
                    "itemcode": it.get("itemcode", ""),
                    "itemname": it.get("itemname") or it.get("itemnm", ""),
                    "itemprice": it.get("itemprice", ""),
                }
                for it in items[:5]
            ]
        except Exception as e:  # noqa: BLE001
            rep.price_error = f"{type(e).__name__}: {e}"[:500]
        rep.price_seconds = round(time.time() - t1, 1)
    return rep


# ---------------------------------------------------------------- report
def to_markdown(reps: list[ChainReport], city: str, runner: str) -> str:
    lines = [
        "# M0 (a) · קובצי שקיפות מהענן",
        "",
        f"הורץ ב: {runner} · עיר: {city} · {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())}",
        "",
        "| רשת | קובץ סניפים | סניפים | מועמדי אונליין | סניפים בעיר | PriceFull | פריטים |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in reps:
        lines.append(
            f"| {r.name} | {'✅' if r.stores_ok else '❌'} {r.stores_seconds}s | {r.store_count} | {len(r.online)} | "
            f"{len(r.in_city)} | {'✅' if r.price_ok else ('❌' if r.price_store else '–')} | {r.item_count} |"
        )
    for r in reps:
        lines += ["", f"## {r.name} (`{r.chain}`)"]
        if r.stores_error:
            lines.append(f"- שגיאה בקובץ הסניפים: `{r.stores_error}`")
        if r.online:
            lines.append("- מועמדי אונליין: " + "; ".join(f'{s["storeid"]} {s["storename"]} ({s["city"]}, סוג {s["storetype"]})' for s in r.online))
        if r.in_city:
            lines.append(f"- סניפים ב{city}: " + "; ".join(f'{s["storeid"]} {s["storename"]}' for s in r.in_city))
        if r.price_store:
            lines.append(f"- PriceFull לסניף {r.price_store}: " + (f"{r.item_count} פריטים, {r.price_bytes // 1024}KB, {r.price_seconds}s" if r.price_ok else f"`{r.price_error}`"))
        for it in r.sample:
            lines.append(f'  - {it["itemcode"]} · {it["itemname"]} · {it["itemprice"]}')
    return "\n".join(lines) + "\n"


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", default="לוד")
    ap.add_argument("--out", default="reports")
    ap.add_argument("--chains", default=",".join(CHAINS))
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    work = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "sali-spike"
    reps = []
    for chain in [c for c in args.chains.split(",") if c]:
        print(f"== {chain}", flush=True)
        try:
            reps.append(await run_chain(chain, CHAINS.get(chain, chain), args.city, work))
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            reps.append(ChainReport(chain=chain, name=CHAINS.get(chain, chain), stores_error="crashed, see log"))
    runner = os.environ.get("RUNNER_NAME", "local") + " / " + os.environ.get("RUNNER_OS", sys.platform)
    md = to_markdown(reps, args.city, runner)
    (out / "price-spike.md").write_text(md, encoding="utf-8")
    (out / "price-spike.json").write_text(json.dumps([asdict(r) for r in reps], ensure_ascii=False, indent=2), encoding="utf-8")
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
