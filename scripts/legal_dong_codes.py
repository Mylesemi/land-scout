"""Offline exact legal-dong lookup; candidate only, never a verified parcel.

Source: 국토교통부_전국 법정동_20260630 (공공데이터포털 15063424).
Only current Gyeonggi legal-locality names are bundled. No fuzzy matching or
district aliases. A candidate requires a matching official cadastral polygon.
"""
import csv
import json
import re
from collections import defaultdict
from pathlib import Path
from location_utils import parcel_address, valid_pnu

SOURCE="https://www.data.go.kr/data/15063424/fileData.do"
EDITION="2026-06-30"
DATA_NAME="legal-dong-gyeonggi.json"

def compact_district(value):
    s=re.sub(r"\s+","",str(value or ""))
    return re.sub(r"^경기(?!도)","경기도",s)

def make_index(rows):
    codes=defaultdict(set)
    for row in rows:
        if row.get("시도명")!="경기도":continue
        if not str(row.get("읍면동명") or "").strip():continue
        area=compact_district(" ".join(str(row.get(k) or "") for k in ("시도명","시군구명","읍면동명","리명")))
        code=str(row.get("법정동코드") or "").strip()
        if re.fullmatch(r"41\d{8}",code) and area.endswith(("동","가","리")):
            codes[area].add(code)
    # If the source has multiple codes for a name, the exact match is ambiguous.
    return {key:next(iter(values)) for key,values in sorted(codes.items()) if len(values)==1}

def load_index(path):
    try:
        obj=json.loads(Path(path).read_text(encoding="utf-8"))
        if obj.get("source")!=SOURCE or not isinstance(obj.get("codes"),dict):return {}
        return {k:v for k,v in obj["codes"].items() if isinstance(k,str) and isinstance(v,str) and re.fullmatch(r"41\d{8}",v)}
    except (OSError,ValueError,TypeError,AttributeError):
        return {}

def offline_pnu(address,index):
    lot=parcel_address(address)
    if not lot:return None
    code=index.get(compact_district(lot["district"]))
    if not re.fullmatch(r"41\d{8}",str(code or "")):return None
    pnu=code+("2" if lot["mountain"] else "1")+f'{lot["main"]:04d}{lot["sub"]:04d}'
    return pnu if valid_pnu(pnu) else None

if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv",type=Path);p.add_argument("output",type=Path)
    args=p.parse_args()
    with args.csv.open(encoding="utf-8-sig",newline="") as fp:
        index=make_index(csv.DictReader(fp))
    if len(index)<1000:raise SystemExit("Unexpectedly incomplete Gyeonggi legal-dong file")
    args.output.write_text(json.dumps({"source":SOURCE,"edition":EDITION,"codes":index},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(len(index),"exact current legal-locality names")
