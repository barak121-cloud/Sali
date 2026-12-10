import gzip
from pathlib import Path

from spike_reachability import in_city, is_online, parse_items, parse_stores, to_markdown, ChainReport

STORES = """<?xml version="1.0" encoding="utf-8"?>
<Root><ChainId>1</ChainId><SubChains><SubChain><Stores>
<Store><StoreId>11</StoreId><StoreName>סניף העיר</StoreName><City>לוד</City><StoreType>1</StoreType></Store>
<Store><StoreId>90</StoreId><StoreName>חנות אינטרנט</StoreName><City>אשדוד</City><StoreType>2</StoreType></Store>
<Store><StoreId>12</StoreId><StoreName>סניף אחר</StoreName><City>חיפה</City><StoreType>1</StoreType></Store>
</Stores></SubChain></SubChains></Root>"""

ITEMS = """<root><Items>
<Item><ItemCode>7290000000001</ItemCode><ItemName>חלב 3%</ItemName><ItemPrice>6.90</ItemPrice></Item>
<Item><ItemCode>7290000000002</ItemCode><ItemName>קוטג׳ 5%</ItemName><ItemPrice>5.90</ItemPrice></Item>
</Items></root>"""


def test_parse_stores_plain_and_gz(tmp_path: Path):
    plain = tmp_path / "Stores.xml"
    plain.write_text(STORES, encoding="utf-8")
    gz = tmp_path / "Stores.gz"
    gz.write_bytes(gzip.compress(STORES.encode("utf-16")))
    for f in (plain, gz):
        stores = parse_stores(f)
        assert [s["storeid"] for s in stores] == ["11", "90", "12"]


def test_online_and_city_filters(tmp_path: Path):
    f = tmp_path / "Stores.xml"
    f.write_text(STORES, encoding="utf-8")
    stores = parse_stores(f)
    assert [s["storeid"] for s in stores if is_online(s)] == ["90"]
    assert [s["storeid"] for s in stores if in_city(s, "לוד")] == ["11"]


def test_parse_items(tmp_path: Path):
    f = tmp_path / "PriceFull.xml"
    f.write_text(ITEMS, encoding="utf-8")
    items = parse_items(f)
    assert len(items) == 2 and items[0]["itemprice"] == "6.90"


def test_markdown_has_one_row_per_chain():
    md = to_markdown([ChainReport(chain="A", name="א"), ChainReport(chain="B", name="ב", stores_ok=True)], "לוד", "test")
    assert md.count("\n| א |") == 1 and md.count("\n| ב |") == 1
