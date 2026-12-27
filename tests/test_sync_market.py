import sys, unittest
from pathlib import Path
from unittest.mock import patch
from lxml import html
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"scripts"))
import sync_market as m

class MarketTests(unittest.TestCase):
    def test_price_area(self):
        self.assertEqual(m.price("3억 1,500만원"),315000000)
        self.assertEqual(m.price("2.90억원"),290000000)
        self.assertEqual(m.price("가격 협의"),None)
        self.assertEqual(m.price("7억원"),700000000)
        self.assertEqual(m.area("1,053.0㎡ · 318평"),1053.0)
    def test_public_candidate_never_invents_route_or_copies_contact(self):
        good=m.item("chonzip","123","https://chonzip.co.kr/listing/123","경기 수원시 장안구 조원동 28",800000000,2644.6)
        self.assertEqual(good["address"],"경기도 수원시 장안구 조원동 28")
        self.assertNotIn("lat",good)
        self.assertNotIn("phone",good)
        self.assertIsNone(m.item("chonzip","1","https://evil.example/listing/1","경기 수원시",100,10))
        self.assertIsNone(m.item("chonzip","1","https://chonzip.co.kr/listing/1","경기 포천시",100,10))
    def test_korea_only_sale_numeric(self):
        fixture=html.fromstring("""<html><article class="land-row"><div class="place"><small>매매 · 매물</small><strong>수원시 영통구 영통동</strong><span>대지 · 대</span></div><div class="area">250㎡</div><div class="price"><strong>12억원</strong></div><a href="/land/listing.php?id=1">상세</a></article><article class="land-row"><div class="place"><small>임대</small><strong>수원시 영통구</strong></div><div class="area">150㎡</div><div class="price"><strong>1억원</strong></div><a href="/land/listing.php?id=2">상세</a></article></html>""")
        with patch.object(m,"get",return_value=fixture):
            rows=m.collect_korea()
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["min_price"],1200000000)
        self.assertEqual(rows[0]["category"],"대지")
    def test_exclude_small_or_sold(self):
        args=("chonzip","1","https://chonzip.co.kr/listing/1","경기 수원시",100000000)
        for a in [None,0,99.99,100]:
            self.assertIsNone(m.item(*args,a))
        self.assertIsNotNone(m.item(*args,100.01))
        for label in ["거래 완료","계약완료","판매 종료","매매완료"]:
            self.assertTrue(m.closed_label(label))
        self.assertFalse(m.closed_label("건물 철거 완료"))
if __name__=="__main__":unittest.main()
