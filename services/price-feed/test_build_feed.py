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


from build_feed import compact_promos


def _rl(pid, desc, minqty, price, codes, end="2026-12-31", start="2026-12-01", **extra):
    f = {"promotionid": pid, "promotiondescription": desc, "promotionstartdate": start, "promotionstarthour": "00:00:00",
         "promotionenddate": end, "promotionendhour": "23:59:00", "rewardtype": "1", "minqty": minqty,
         "discountedprice": price, "additionaliscoupon": "0", "additionalgiftcount": "0", "additionalistotal": "0"}
    f.update(extra)
    return {"fields": f, "items": [{"itemcode": c, "isgiftitem": "0"} for c in codes], "clubs": ["0"]}


def test_rami_levy_x_for_y_and_filters():
    prices = {"1": 10.0, "2": 9.0, "3": 5.0}
    raw = [
        _rl("a", "2 ב-15", "2", "15", ["1", "2", "9"]),          # group, unknown item dropped
        _rl("b", "ended", "1", "4", ["3"], end="2026-12-01"),     # ended before today
        _rl("c", "coupon", "1", "4", ["3"], additionaliscoupon="1"),
        _rl("d", "not a discount", "1", "6", ["3"]),             # 6 > regular 5: dropped
        {**_rl("e", "club", "1", "4", ["3"]), "clubs": ["2"]},
    ]
    out = compact_promos(raw, prices, "2026-12-13")
    assert [p[0] for p in out] == ["a", "e"]
    a = out[0]
    assert a[4:8] == ["p", 2.0, 0.0, 15.0] and a[10] == ["1", "2"] and a[9] == 0
    assert out[1][9] == 1


def test_shufersal_terms_per_item_and_percent():
    prices = {"10": 20.0, "11": 8.0}
    raw = [
        {"fields": {"promotionid": "s1", "promotiondescription": "3 ב-15", "promotionstartdatetime": "2026-12-01T00:00:00.000",
                    "promotionenddatetime": "2026-12-20T23:59:00.000", "additionaliscoupon": "0", "minpurchaseamount": "100.00"},
         "items": [{"itemcode": "11", "rewardtype": "1", "minqty": "3.00", "discountedprice": "5.00"}],  # per unit -> 15 for 3
         "clubs": ["0 - כלל הלקוחות"]},
        {"fields": {"promotionid": "s2", "promotiondescription": "25%", "promotionstartdatetime": "2026-12-01T00:00:00.000",
                    "promotionenddatetime": "2026-12-20T23:59:00.000", "additionaliscoupon": "0"},
         "items": [{"itemcode": "10", "rewardtype": "2", "minqty": "1", "discountrate": "25"}], "clubs": ["0 - כלל הלקוחות"]},
        {"fields": {"promotionid": "s3", "promotiondescription": "gift", "promotionenddatetime": "2026-12-20T23:59:00.000",
                    "additionaliscoupon": "0"},
         "items": [{"itemcode": "10", "rewardtype": "2", "minqty": "1", "discountrate": "100"}], "clubs": ["0 - כלל הלקוחות"]},
        {"fields": {"promotionid": "s4", "promotionenddatetime": "2026-12-20T23:59:00.000", "additionaliscoupon": "0"},
         "items": [{"itemcode": "10", "rewardtype": "7", "minqty": "1"}], "clubs": ["0"]},  # unknown type
    ]
    out = compact_promos(raw, prices, "2026-12-13")
    assert [p[0] for p in out] == ["s1", "s2"]
    assert out[0][4:9] == ["p", 3.0, 0.0, 15.0, 100.0] and out[0][2] == "2026-12-01T00:00"
    assert out[1][4] == "%" and out[1][7] == 25.0


def test_set_price_reading_and_shufersal_end_of_day():
    prices = {"1": 21.9}
    rl = _rl("x", "צלחות פרל 2 יח' ב-19.90 ש\"ח", "2", "19.9", ["1"], discountedpricepermida="9.95")
    assert compact_promos([rl], prices, "2026-12-13")[0][7] == 19.9  # total for 2, not 39.8
    sh = {"fields": {"promotionid": "s", "promotiondescription": "x", "promotionstartdatetime": "2026-12-01T00:00:00.000",
                     "promotionenddatetime": "2026-12-14T02:59:00.000", "additionaliscoupon": "0"},
          "items": [{"itemcode": "1", "rewardtype": "1", "minqty": "1", "discountedprice": "15"}], "clubs": ["0 - כלל הלקוחות"]}
    out = compact_promos([sh], prices, "2026-12-13")
    assert out[0][3] == "2026-12-13T23:59"


def test_source_time_reads_file_names_in_israel_time():
    from build_feed import source_time
    assert source_time(["pricefull7290058140886-039-202610120515.gz"]) == "2026-10-12T02:15:00+00:00"
    assert source_time(["PriceFull7290027600007-413-202612130300.xml", "x-202612131100.gz"]) == "2026-12-13T09:00:00+00:00"
    assert source_time(["Stores7290058140886-000-20261211-050501.xml"]) == "2026-12-11T03:05:00+00:00"
    assert source_time(["readme.txt"]) is None
