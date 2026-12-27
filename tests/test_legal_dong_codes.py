import contextlib,io,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from legal_dong_codes import make_index,offline_pnu,load_index,SOURCE,EDITION,DATA_NAME
import sync_parcels as parcels

class LegalDongTests(unittest.TestCase):
    def test_exact_name_ignores_spaces_and_not_aliases(self):
        idx={"경기도수원시장안구조원동":"4111113600","경기도용인시처인구모현읍왕산리":"4146125321"}
        self.assertEqual(offline_pnu("경기도 수원시 장안구 조원동 28",idx),"4111113600100280000")
        self.assertEqual(offline_pnu("경기 용인시 처인구 모현읍 왕산리 산695-13",idx),"4146125321206950013")
        self.assertIsNone(offline_pnu("경기도 용인시 처인구 모현면 왕산리 695-13",idx))
        self.assertIsNone(offline_pnu("경기도 수원시 장안구 조원동",idx))
        self.assertIsNone(offline_pnu("경기도 평택시 조원동 28",idx))
    def test_ambiguous_official_records_not_indexed(self):
        base={"시도명":"경기도","시군구명":"수원시장안구","읍면동명":"조원동","리명":""}
        self.assertEqual(make_index([{**base,"법정동코드":"4111113600"}]),{"경기도수원시장안구조원동":"4111113600"})
        self.assertEqual(make_index([{**base,"법정동코드":"4111113600"},{**base,"법정동코드":"4111113700"}]),{})
    def test_same_lot_different_listings_stay_separate_and_require_geometry(self):
        address="경기도 수원시 장안구 조원동 28";pnu="4111113600100280000"
        rows=[{"lot_id":"sale:a","address":address,"area":113,"min_price":80000000},
              {"lot_id":"sale:b","address":address,"area":790,"min_price":550000000},
              {"lot_id":"sale:c","address":"경기도 수원시 장안구 조원동 29","area":200,"min_price":90000000}]
        f={"type":"Feature","properties":{"pnu":pnu,"address":address,"source":"test geometry"},"geometry":{"type":"Polygon","coordinates":[[[127.0,37.3],[127.001,37.3],[127.001,37.301],[127.0,37.3]]]}}
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);src=root/"auctions.json";dst=root/"parcels.geojson";market=root/"market-listings.json"
            src.write_text('{"items":[]}');market.write_text(json.dumps({"items":rows}));(root/DATA_NAME).write_text(json.dumps({"source":SOURCE,"edition":EDITION,"codes":{"경기도수원시장안구조원동":"4111113600"}}))
            with patch.multiple(parcels,INPUT=src,OUTPUT=dst,KEY=""),patch.object(parcels,"resolve_gyeonggi_pnu",side_effect=AssertionError("offline match must avoid address search")),patch.object(parcels,"fetch_gyeonggi_parcel",side_effect=lambda code,_: f if code==pnu else None) as fetch,contextlib.redirect_stdout(io.StringIO()):
                parcels.main()
            items=json.loads(market.read_text())["items"]
            self.assertEqual(len(items),3);self.assertEqual((items[0]["area"],items[1]["area"]),(113,790))
            self.assertEqual(items[0]["parcel_status"],"verified");self.assertEqual(items[1]["parcel_status"],"verified")
            self.assertNotIn("location_precision",items[2]);self.assertEqual(fetch.call_count,2)
            self.assertEqual(json.loads(dst.read_text())["sync"]["offline_legal_dong_candidates"],3)
if __name__=="__main__":unittest.main()
