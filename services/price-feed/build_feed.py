"""Daily public price feed for Sali (DAT-1).

Downloads the latest PriceFull file of each online store that serves the
user's area, from the chains whose transparency files are reachable from the
cloud, and writes compact JSON that the app downloads:

  <out>/index.json        list of stores, freshness, item counts
  <out>/<chainId>.json    items of that chain's online store

Only public price data is written. Nothing personal goes into the feed.

Usage: python build_feed.py --out out/public
"""

from __future__ import annotations

import argparse
import re
import asyncio
import json
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from spike_reachability import _local, _read_xml, download, parse_items, parse_stores

# chainId -> (scraper enum name, Hebrew name, online store id)
# Store ids come from the M0 (a) spike run of 2026-12-10.
STORES = {
    "rami-levy": ("RAMI_LEVY", "רמי לוי", "039"),
    "shufersal": ("SHUFERSAL", "שופרסל", "413"),
}
# Other store ids to try, in order, when a store's newest PriceFull is older than MAX_SOURCE_DAYS.
# Rami Levy 039 ("מרלוג אינטרנט", its only online-type store) stopped publishing after 2026-10-12;
# 042 is the Lod store (the user's city). Whether its prices equal the site's for the user's
# address is test P3 (needs the user's login).
FALLBACK_STORES = {"rami-levy": ["042"]}
MAX_SOURCE_DAYS = 3
STEP_TIMEOUT = 600
FEED_VERSION = 1
STAMP = re.compile(r"(20\d{6})[-_]?(\d{4})")


def source_time(names: list[str]) -> str | None:
    """Newest timestamp in transparency file names (local Israel time) as UTC ISO.

    The feed's freshness must be the price file's own time, not the time this job ran:
    on 2026-12-13 Rami Levy's newest PriceFull for store 039 was from 2026-10-12.
    """
    from zoneinfo import ZoneInfo

    best = None
    for n in names:
        m = STAMP.search(n)
        if not m:
            continue
        try:
            t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=ZoneInfo("Asia/Jerusalem"))
        except ValueError:
            continue
        if best is None or t > best:
            best = t
    return best.astimezone(timezone.utc).isoformat(timespec="seconds") if best else None


def _num(text: str | None) -> float | None:
    try:
        return round(float((text or "").strip()), 2)
    except ValueError:
        return None


def parse_promos(path: Path) -> list[dict]:
    """Each <Promotion>: its leaf fields (including nested restrictions), item list and clubs."""
    out = []
    for el in _read_xml(path).iter():
        kids = list(el)
        if not kids or "promotionid" not in {_local(k.tag) for k in kids}:
            continue
        fields: dict[str, str] = {}
        items: list[dict[str, str]] = []
        clubs: list[str] = []

        def walk(node, in_item: bool):
            for ch in node:
                tag = _local(ch.tag)
                if len(ch):
                    sub = {_local(g.tag) for g in ch}
                    if "itemcode" in sub:
                        items.append({_local(g.tag): (g.text or "").strip() for g in ch if not len(g)})
                    else:
                        walk(ch, in_item)
                elif tag == "clubid":
                    clubs.append((ch.text or "").strip())
                elif tag == "itemcode" and not in_item:
                    items.append({"itemcode": (ch.text or "").strip()})
                else:
                    fields.setdefault(tag, (ch.text or "").strip())

        walk(el, False)
        out.append({"fields": fields, "items": items, "clubs": clubs})
    return out


def _date(f: dict, which: str) -> str | None:
    """ISO 'YYYY-MM-DDTHH:MM' from either RL style (date + hour) or Shufersal style (datetime).
    An end time in the small hours (Shufersal writes 02:59) closes the previous day."""
    dt = f.get(f"promotion{which}datetime")
    if dt:
        dt = dt[:16]
        if which == "end" and "T00:00" <= dt[10:] <= "T05:59":
            prev = datetime.fromisoformat(dt[:10]) - timedelta(days=1)
            return prev.strftime("%Y-%m-%d") + "T23:59"
        return dt
    d = f.get(f"promotion{which}date")
    if not d:
        return None
    h = (f.get(f"promotion{which}hour") or ("00:00" if which == "start" else "23:59"))[:5]
    return f"{d[:10]}T{h}"


PRICE_IN_DESC = re.compile(r"ב\s*-?\s*(\d+(?:\.\d+)?)")


def _set_price(dp: float, q: float, lead: dict, full: float) -> float | None:
    """Price of minQty units together. Chains write either that total (Rami Levy: "2 ב-15",
    DiscountedPrice 15) or a per-unit price. Evidence in order: the price in the description,
    the per-unit field, then which reading gives a plausible discount (5%-70%)."""
    plausible = lambda v: 0.05 <= 1 - v / full <= 0.70  # noqa: E731
    if q <= 1:
        return dp if plausible(dp) else None
    desc_prices = [float(m) for m in PRICE_IN_DESC.findall(lead.get("promotiondescription") or "")]
    if any(abs(x - dp) < 0.011 for x in desc_prices) and plausible(dp):
        return dp
    try:
        per = float(lead.get("discountedpricepermida") or 0)
    except ValueError:
        per = 0.0
    if per > 0 and abs(per * q - dp) < 0.02 and plausible(dp):
        return dp
    if per > 0 and abs(per - dp) < 0.011 and plausible(round(dp * q, 2)):
        return round(dp * q, 2)
    if plausible(dp):
        return dp
    if plausible(round(dp * q, 2)):
        return round(dp * q, 2)
    return None


def compact_promos(raw: list[dict], prices: dict[str, float], today: str) -> list[list]:
    """Promotions the quote engine can evaluate, as
    [id, description, start, end, type, minQty, maxQty, value, minBasket, club, codes]
    type "p": `value` is the price of minQty units together; type "%": `value` is percent off.
    Dropped (rule 9 and QUO-2): coupons, gifts, totals, unknown reward types, promos that ended,
    and promos whose items this store does not sell."""
    out = []
    for p in raw:
        f = p["fields"]
        if f.get("additionaliscoupon") == "1" or f.get("additionalistotal") == "1":
            continue
        if (f.get("additionalgiftcount") or "0") not in ("0", ""):
            continue
        start, end = _date(f, "start"), _date(f, "end")
        if not end or end[:10] < today:
            continue
        items = [it for it in p["items"] if it.get("itemcode") in prices and it.get("isgiftitem", "0") in ("0", "")]
        if not items:
            continue
        lead = {**f, **{k: v for k, v in items[0].items() if v not in ("", None)}}  # Shufersal keeps terms per item
        reward = (lead.get("rewardtype") or "").strip()
        try:
            q = float(lead.get("minqty") or 1) or 1.0
            if q < 1:  # weight deals with a fractional MinQty: meaning unclear, skipped (same as feedBuild.ts)
                continue
            mx = float(lead.get("maxqty") or 0)
        except ValueError:
            continue
        basket = 0.0
        for k in ("additionalminbasketamount", "minpurchaseamount"):
            try:
                basket = max(basket, float(f.get(k) or 0))
            except ValueError:
                pass
        clubs = p.get("clubs") or []
        club = 0 if (not clubs or any(c.strip().startswith("0") for c in clubs)) else 1
        codes = sorted({it["itemcode"] for it in items})
        ref = min(prices[c] for c in codes)
        if reward == "1":
            try:
                dp = float(lead.get("discountedprice") or 0)
            except ValueError:
                continue
            if dp <= 0:
                continue
            full = ref * q
            value = _set_price(dp, q, lead, full)
            if value is None:
                continue
            kind = "p"
        elif reward == "2":
            try:
                r = float(lead.get("discountrate") or 0)
            except ValueError:
                continue
            if r > 100:
                r = r / 100
            if not 0 < r < 100:
                continue  # 100% is a gift, usually tied to another purchase
            value, kind = round(r, 2), "%"
        else:
            continue
        desc = " ".join((f.get("promotiondescription") or "").split())[:60]
        out.append([f.get("promotionid", ""), desc, start, end, kind, q, mx, value, basket, club, codes])
    return out


def compact_items(rows: list[dict[str, str]]) -> list[list]:
    """[code, name, price, quantity, unit, manufacturer, weighted] per item.

    Items without a positive price or a name are dropped. Duplicate codes keep
    the latest PriceUpdateDate.
    """
    best: dict[str, tuple[str, list]] = {}
    for r in rows:
        code = (r.get("itemcode") or "").strip()
        name = " ".join((r.get("itemname") or r.get("itemnm") or "").split())
        price = _num(r.get("itemprice"))
        if not code or not name or not price or price <= 0:
            continue
        qty = _num(r.get("quantity"))
        unit = (r.get("unitqty") or r.get("unitofmeasure") or "").strip()
        maker = " ".join((r.get("manufacturername") or "").split())
        if maker in {"לא ידוע", "כללי", "unknown"}:
            maker = ""
        weighted = (r.get("bisweighted") or "0").strip() == "1"
        updated = (r.get("priceupdatedate") or "").strip()
        row = [code, name, price, qty, unit, maker, 1 if weighted else 0]
        if code not in best or updated >= best[code][0]:
            best[code] = (updated, row)
    return [v[1] for v in sorted(best.values(), key=lambda t: t[1][0])]


def _too_old(iso: str | None) -> bool:
    if not iso:
        return False
    return datetime.now(timezone.utc) - datetime.fromisoformat(iso) > timedelta(days=MAX_SOURCE_DAYS)


async def build_store(chain_id: str, work: Path) -> tuple[dict, list[list] | None]:
    """The configured store first; a fallback store when its files are stale; the freshest wins."""
    enum, name, first = STORES[chain_id]
    tried: list[dict] = []
    best: tuple[dict, list[list] | None] | None = None
    for sid in [first, *FALLBACK_STORES.get(chain_id, [])]:
        meta, items = await build_one(chain_id, work / sid, enum, name, sid)
        tried.append({"storeId": sid, "ok": meta["ok"], "sourceAt": meta.get("sourceAt"), "items": meta.get("items"),
                      "error": meta.get("error")})
        if meta["ok"] and (best is None or (meta.get("sourceAt") or "") > (best[0].get("sourceAt") or "")):
            best = (meta, items)
        if meta["ok"] and not _too_old(meta.get("sourceAt")):
            break
    meta, items = best if best else (meta, items)
    meta["tried"] = tried
    meta["stale"] = _too_old(meta.get("sourceAt"))
    try:
        # Diagnostics: every store of the chain with its name and type, to pick the online store.
        sfiles = await asyncio.wait_for(download(enum, work / f"{chain_id}-allstores", "STORE_FILE"), 120)
        (work / f"stores-{chain_id}.json").write_text(json.dumps(
            [{k: s.get(k, "") for k in ("storeid", "storename", "storetype", "address", "city")} for s in parse_stores(sfiles[0])],
            ensure_ascii=False), encoding="utf-8")
        meta["_storesFile"] = str(work / f"stores-{chain_id}.json")
    except Exception:  # noqa: BLE001 - diagnostics only
        pass
    return meta, items


async def build_one(chain_id: str, work: Path, enum: str, name: str, store_id: str) -> tuple[dict, list[list] | None]:
    meta: dict = {"chainId": chain_id, "chain": name, "storeId": store_id, "ok": False}
    started = time.monotonic()
    try:
        files = await asyncio.wait_for(
            download(enum, work / chain_id, "PRICE_FULL_FILE", int(store_id)), STEP_TIMEOUT
        )
        rows: list[dict[str, str]] = []
        for f in files:
            rows.extend(parse_items(f))
        items = compact_items(rows)
        if not items:
            raise RuntimeError("PriceFull had no usable items")
        meta.update(ok=True, items=len(items), seconds=round(time.monotonic() - started, 1))
        meta["sourceFile"] = files[0].name
        meta["sourceAt"] = source_time([f.name for f in files])
        try:
            # Diagnostics: are partial Price files newer than the PriceFull being published?
            dfiles = await asyncio.wait_for(
                download(enum, work / f"{chain_id}-delta", "PRICE_FILE", int(store_id), limit=3), 300
            )
            meta["deltaFiles"] = sorted(f.name for f in dfiles)
            meta["deltaAt"] = source_time([f.name for f in dfiles])
        except Exception as e:  # noqa: BLE001 - diagnostics only
            meta["deltaError"] = f"{type(e).__name__}: {e}"[:200]
        promos_raw: list[dict] = []
        try:
            pfiles = await asyncio.wait_for(
                download(enum, work / f"{chain_id}-promo", "PROMO_FULL_FILE", int(store_id)), STEP_TIMEOUT
            )
            for f in pfiles:
                promos_raw.extend(parse_promos(f))
            meta["promosRaw"] = len(promos_raw)
        except Exception as e:  # noqa: BLE001 - prices still publish without promotions
            meta["promoError"] = f"{type(e).__name__}: {e}"[:300]
        meta["_promos_raw"] = promos_raw
        prices = {row[0]: row[2] for row in items}
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        meta["_promos"] = compact_promos(promos_raw, prices, today)
        meta["promos"] = len(meta["_promos"])
        try:
            stores = await asyncio.wait_for(download(enum, work / f"{chain_id}-stores", "STORE_FILE"), 120)
            for s in parse_stores(stores[0]):
                if s.get("storeid", "").lstrip("0") == store_id.lstrip("0"):
                    meta["storeName"] = s.get("storename", "")
                    break
        except Exception:  # noqa: BLE001 - the store name is optional
            pass
        return meta, items
    except Exception as e:  # noqa: BLE001
        meta["error"] = f"{type(e).__name__}: {e}"[:300]
        return meta, None


def write_feed(out: Path, results: list[tuple[dict, list[list] | None]], previous: dict | None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    prev_by_chain = {s["chainId"]: s for s in (previous or {}).get("stores", [])}
    stores = []
    for meta, items in results:
        stores_file = meta.pop("_storesFile", None)
        if stores_file and Path(stores_file).exists():
            (out / f'stores-{meta["chainId"]}.json').write_text(Path(stores_file).read_text(encoding="utf-8"), encoding="utf-8")
        promos = meta.pop("_promos", None)
        raw = meta.pop("_promos_raw", None)
        if raw:
            # Diagnostics while promotions are being built: field stats and a small sample.
            from collections import Counter
            stats = {k: Counter(p["fields"].get(k, "") for p in raw).most_common(12)
                     for k in ("rewardtype", "discounttype", "minqty", "allowmultiplediscounts", "additionaliscoupon",
                               "additionalgiftcount", "additionalistotal", "isweightedpromo", "minnoofitemofered")}
            stats["clubs"] = Counter(",".join(p["clubs"]) for p in raw).most_common(12)
            stats["itemsPerPromo"] = Counter(min(len(p["items"]), 10) for p in raw).most_common(11)
            stats["fieldNames"] = Counter(k for p in raw for k in p["fields"]).most_common(60)
            stats["itemFieldNames"] = Counter(k for p in raw for it in p["items"][:1] for k in it).most_common(30)
            nc = [p for p in raw if p["fields"].get("additionaliscoupon") != "1"]
            sample = [p for p in nc if 0 < len(p["items"]) <= 3][:20] + [p for p in nc if len(p["items"]) > 3][:6]
            for p in sample:
                p["items"] = p["items"][:5]
            (out / f'promo-sample-{meta["chainId"]}.json').write_text(
                json.dumps({"stats": stats, "sample": sample}, ensure_ascii=False, indent=1), encoding="utf-8")
        if items is not None:
            # Freshness = the price file's own time (falls back to the build time when the name has none).
            meta["builtAt"] = now
            meta["updatedAt"] = meta.get("sourceAt") or now
            (out / f'{meta["chainId"]}.json').write_text(
                json.dumps({"v": FEED_VERSION, "chainId": meta["chainId"], "storeId": meta["storeId"],
                            "updatedAt": meta["updatedAt"], "fields": ["code", "name", "price", "qty", "unit", "maker", "weighted"],
                            "items": items,
                            "promoFields": ["id", "desc", "start", "end", "type", "minQty", "maxQty", "value", "minBasket", "club", "codes"],
                            "promos": promos or []}, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
        elif meta["chainId"] in prev_by_chain and (out / f'{meta["chainId"]}.json').exists():
            # Keep the last good file and its timestamp; the app shows it as stale.
            old = prev_by_chain[meta["chainId"]]
            meta.update({k: old[k] for k in ("updatedAt", "items", "storeName") if k in old})
        stores.append(meta)
    index = {"v": FEED_VERSION, "generatedAt": now, "stores": stores}
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    return index


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()
    previous = None
    idx = args.out / "index.json"
    if idx.exists():
        previous = json.loads(idx.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as tmp:
        results = [await build_store(c, Path(tmp)) for c in STORES]
        index = write_feed(args.out, results, previous)
    for s in index["stores"]:
        print(f'{s["chainId"]}: ok={s["ok"]} items={s.get("items")} {s.get("error", "")}')
    return 0 if any(s["ok"] for s in index["stores"]) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
