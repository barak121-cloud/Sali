import json

from build_feed import compact_items, write_feed


def test_compact_items_filters_and_dedupes():
    rows = [
        {"itemcode": "7290000000001", "itemname": "חלב  3%", "itemprice": "6.90", "quantity": "1",
         "unitqty": "ליטר", "manufacturername": "תנובה", "bisweighted": "0", "priceupdatedate": "2026-12-01"},
        {"itemcode": "7290000000001", "itemname": "חלב 3%", "itemprice": "7.10", "quantity": "1",
         "unitqty": "ליטר", "manufacturername": "תנובה", "bisweighted": "0", "priceupdatedate": "2026-12-09"},
        {"itemcode": "100", "itemname": "עגבניה", "itemprice": "7.9", "bisweighted": "1",
         "manufacturername": "לא ידוע"},
        {"itemcode": "200", "itemname": "", "itemprice": "3"},
        {"itemcode": "300", "itemname": "בדיקה", "itemprice": "0"},
    ]
    items = compact_items(rows)
    assert items == [
        ["100", "עגבניה", 7.9, None, "", "", 1],
        ["7290000000001", "חלב 3%", 7.1, 1.0, "ליטר", "תנובה", 0],
    ]


def test_write_feed_keeps_last_good_file(tmp_path):
    ok = ({"chainId": "rami-levy", "chain": "רמי לוי", "storeId": "039", "ok": True, "items": 1},
          [["1", "x", 1.0, None, "", "", 0]])
    first = write_feed(tmp_path, [ok], None)
    stamp = first["stores"][0]["updatedAt"]
    failed = ({"chainId": "rami-levy", "chain": "רמי לוי", "storeId": "039", "ok": False, "error": "timeout"}, None)
    second = write_feed(tmp_path, [failed], first)
    s = second["stores"][0]
    assert s["ok"] is False and s["updatedAt"] == stamp and s["items"] == 1
    data = json.loads((tmp_path / "rami-levy.json").read_text(encoding="utf-8"))
    assert data["items"][0][0] == "1"
