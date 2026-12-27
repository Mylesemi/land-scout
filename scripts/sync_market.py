"""Non-commercial search index of public land listing facts (no descriptions,
images, seller details or private APIs). Refreshes daily via GitHub Actions.
Each source is independently rate-limited; failures retain its prior snapshot.
"""
import json
import math
import re
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qs, urlencode, quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from urllib.robotparser import RobotFileParser
from lxml import html

DEST = Path("data/market-listings.json")
AGENT = "LandScoutSearch/1.0 (+https://mylesemi.github.io/land-scout/)"
REGION = re.compile(r"^(?:경기도|경기)\s+(?:수원|용인|화성|오산|평택|안성|의왕|이천|광주|군포|성남|안양|과천)시(?:\s|$)")
SOURCES = {
    "gwj": "https://gwj.co.kr/bbs/board.php?" + urlencode({"bo_table":"land","s_sido":"경기도"}),
    "korea": "https://koreadongsan.com/land/",
    "chonzip": "https://chonzip.co.kr/region/" + quote("경기") + "/" + quote("농지"),
}
LABELS = {"gwj":"땅앤땅", "korea":"수원코리아부동산", "chonzip":"촌집땅"}
ROBOTS = {}
LAST_REQUEST = {}
MAX_PAGES = 8
MAX_DETAILS = 30

def clean(value):
    return " ".join(str(value or "").split())

def text(node, xp):
    return clean(" ".join(x.text_content() if hasattr(x, "text_content") else str(x) for x in node.xpath(xp)))

def cls(name):
    return 'contains(concat(" ",normalize-space(@class)," ")," '+name+' ")'

def get(url):
    host = urlsplit(url).netloc
    if host not in {urlsplit(u).netloc for u in SOURCES.values()}:
        raise ValueError("unexpected host")
    if host not in ROBOTS:
        with urlopen(Request("https://"+host+"/robots.txt",headers={"User-Agent":AGENT}), timeout=20) as resp:
            if urlsplit(resp.geturl()).netloc != host:
                raise ValueError("robots redirect")
            raw = resp.read(128_000).decode("utf-8")
        parser = RobotFileParser()
        parser.parse(raw.splitlines())
        if re.search(r"(?im)^Content-Signal:[^\n]*search\s*=\s*no", raw):
            raise ValueError("search indexing not permitted")
        ROBOTS[host] = parser
        LAST_REQUEST[host] = time.monotonic()
    if not ROBOTS[host].can_fetch(AGENT, url):
        raise ValueError("robots disallows page")
    # Gwj explicitly disallows internal search/sort URL parameters.
    if host == "gwj.co.kr" and set(parse_qs(urlsplit(url).query)) & {"stx","sfl","sst","sop"}:
        raise ValueError("search parameters disallowed")
    time.sleep(max(0, 1.5-(time.monotonic()-LAST_REQUEST.get(host,0))))
    try:
        with urlopen(Request(url, headers={"User-Agent":AGENT, "Accept":"text/html"}),timeout=25) as resp:
            if urlsplit(resp.geturl()).netloc != host: raise ValueError("unexpected redirect")
            body = resp.read(2_000_001)
            if len(body)>2_000_000: raise ValueError("oversize page")
            return html.fromstring(body.decode("utf-8"))
    finally:
        LAST_REQUEST[host] = time.monotonic()

def price(text_value):
    s=clean(text_value).replace(",","").replace(" ","").replace("매매","").replace("원","")
    m=re.fullmatch(r"(?:(\d+(?:\.\d+)?)억)?(?:(\d+(?:\.\d+)?)만)?",s)
    if not m or not any(m.groups()): return None
    n=round(float(m[1] or 0)*100_000_000+float(m[2] or 0)*10_000)
    return n if 0<n<=9_007_199_254_740_991 else None

def area(s):
    m=re.search(r"([\d,.]+)\s*㎡",s)
    if not m:return None
    n=float(m[1].replace(",",""))
    return n if math.isfinite(n) and n>0 else None

def normalize_addr(s):
    s=clean(s)
    s=re.sub(r"^경기\s+","경기도 ",s)
    if not s.startswith("경기도 "): s="경기도 "+s
    return s

def closed_label(value):
    return bool(re.search(r"(?:거래|계약|매매|판매|매각)\s*완료|판매\s*종료|거래\s*종료|매물\s*종료|판매됨|거래불가", clean(value)))

def item(source,id,url,address,p,a,category="",share=False,multi=False):
    address=normalize_addr(address)
    if not re.fullmatch(r"\d+",str(id)) or not REGION.match(address) or len(address)>120 or not isinstance(p,int) or p<=0 or type(a) not in (int,float) or not math.isfinite(a) or a<=100:
        return None
    if urlsplit(url).netloc != urlsplit(SOURCES[source]).netloc: return None
    category={"대":"대지"}.get(category,category)
    category=category if category in {"대지","전","답","과수원","임야","목장용지","잡종지","도로","염전"} else "토지"
    return {"lot_id":"sale:"+source+"-"+str(id),"name":address+" · "+category,
            "property_type":"토지","address":address,"category":category,"area":a,"min_price":p,
            "listing_source":LABELS[source],"url":url,"listing_checked_at":datetime.now(timezone(timedelta(hours=9))).date().isoformat(),
            "share":bool(share),"multiple_parcels":bool(multi)}

def gwj_cards(doc):
    if not doc.xpath('//form[.//input[@name="bo_table" and @value="land"]]'): raise ValueError("unexpected list page")
    rows=[]
    for a in doc.xpath('//a['+cls('card-link')+'][@href]'):
        p=price(text(a,'.//*['+cls('card-price')+']'))
        address=text(a,'.//*['+cls('card-location')+']')
        title=text(a,'.//*['+cls('card-title')+']')
        category=text(a,'.//*['+cls('card-jimok')+']')
        if not REGION.match(normalize_addr(address)) or not p or not category or category=="기타" or re.search(r'공장|상가|건물',title) or closed_label(title) or closed_label(text(a,'.//*['+cls('price-type')+']')):continue
        if not a.xpath('.//*['+cls('price-type')+'][normalize-space()="매매"]'): continue
        url=a.get("href"); q=parse_qs(urlsplit(url).query); ident=(q.get("wr_id") or [""])[0]
        if not re.fullmatch(r"\d+",ident):continue
        rows.append((ident,url,address,p,area(text(a,'.//*['+cls('card-detail')+']')),category,title))
    return rows

def collect_gwj():
    rows={}
    url=SOURCES["gwj"]
    pages=set()
    for _ in range(MAX_PAGES):
        if not url or url in pages:break
        pages.add(url)
        doc=get(url)
        for r in gwj_cards(doc): rows[r[0]]=r
        cur=int((parse_qs(urlsplit(url).query).get("page") or ["1"])[0])
        url=None
        for a in doc.xpath('//a['+cls('pg_page')+'][@href]'):
            h=urljoin(SOURCES["gwj"],a.get("href")); q=parse_qs(urlsplit(h).query)
            if q.get("page")==[str(cur+1)] and q.get("s_sido")==["경기도"] and q.get("bo_table")==["land"]:
                url=h;break
    if url: raise ValueError("page limit reached, keep previous snapshot")
    results=[]
    for idx,(ident,url,address,p,a,category,title) in enumerate(rows.values()):
        # Only use more precise explicit source address from public detail.
        if idx<MAX_DETAILS:
            doc=get(url)
            if closed_label(text(doc,'//*['+cls('bv-subject')+'] | //*['+cls('price-type')+']')):continue
            detail=text(doc,'//*['+cls('bv-map-addr')+']')
            if detail and re.search(r"(?:동|리|가)\s*(?:산\s*)?\d+(?:-\d+)?(?:\s|$|외)",detail):
                city=re.match(r"경기도\s+\S+시",normalize_addr(address)).group()
                if detail.startswith(("경기","경기도")):candidate=normalize_addr(detail)
                elif detail.startswith(city.split()[-1]):candidate=normalize_addr(detail)
                else:candidate=city+" "+detail
                if candidate.startswith(city+" "): address=candidate
        multi=bool(re.search(r"(?:[2-9]|\d{2,})\s*필지|일괄|외\s*\d|외\s*필지",title))
        row=item("gwj",ident,url,address,p,a,category,re.search("지분",title),multi)
        if row:results.append(row)
    return results

def collect_korea():
    url=SOURCES["korea"];doc=get(url)
    cards=doc.xpath('//article['+cls('land-row')+']')
    if not cards: raise ValueError("unexpected list page")
    rows=[]
    for card in cards:
        status=text(card,'.//*['+cls('place')+']/small')
        if not status.startswith("매매") or closed_label(status) or "종료" in status:continue
        address=text(card,'.//*['+cls('place')+']/strong')
        info=text(card,'.//*['+cls('place')+']/span')
        p=price(text(card,'.//*['+cls('price')+']/strong'))
        a=area(text(card,'.//*['+cls('area')+']'))
        links=card.xpath('.//a[starts-with(@href,"/land/listing.php?id=")]/@href')
        if len(links)!=1:continue
        link=urljoin(url,links[0]);ident=parse_qs(urlsplit(link).query)["id"][0]
        category=re.search(r"·\s*(대지|대|전|답|임야|과수원|잡종지)\s*$",info)
        row=item("korea",ident,link,address,p,a,category[1] if category else "", "지분" in info, bool(re.search(r"\d+\s*필지|일괄|외\s*\d",info)))
        if row:rows.append(row)
    return rows

def json_ld(doc,kind):
    for s in doc.xpath('//script[@type="application/ld+json"]/text()'):
        try:j=json.loads(s)
        except ValueError:continue
        for node in j if isinstance(j,list) else [j]:
            if isinstance(node,dict) and node.get("@type")==kind:yield node

def collect_chonzip():
    url=SOURCES["chonzip"];doc=get(url)
    if not list(json_ld(doc,"CollectionPage")):raise ValueError("unexpected list page")
    candidates={}
    for a in doc.xpath('//a['+cls('card')+'][starts-with(@href,"/listing/")]'):
        title=text(a,'.//b')
        if REGION.match(normalize_addr(title)) and "농지·토지 매매" in title:
            link=urljoin(url,a.get("href"));ident=urlsplit(link).path.split("/")[-1]
            if re.fullmatch(r"\d+",ident):candidates[ident]=link
    if len(candidates)>MAX_DETAILS: raise ValueError("detail limit reached")
    rows=[]
    for ident,link in candidates.items():
        d=get(link); l=next(json_ld(d,"RealEstateListing"),None)
        if not l:raise ValueError("malformed listing")
        o=l.get("offers") or {}
        if o.get("availability")!="https://schema.org/InStock" or not str(o.get("description","")).startswith("매매") or o.get("priceCurrency")!="KRW":continue
        p=o.get("price")
        if type(p) not in (int,float) or not math.isfinite(p) or p<=0 or int(p)!=p:continue
        address=(l.get("address") or {}).get("streetAddress","")
        a=(l.get("floorSize") or {}).get("value")
        if type(a) not in (int,float) or not math.isfinite(a) or a<=0:continue
        # Only use public factual structured attributes. Check for multi-lot wording
        # in the description solely to avoid asserting a single precise parcel.
        desc=clean(l.get("description"))+" "+text(d,'//section[./h2[normalize-space()="매물 설명"]]')
        row=item("chonzip",ident,link,address,int(p),a,"",bool(re.search("지분",desc)),bool(re.search(r"(?:[2-9]|\d{2,})\s*필지|일괄|외\s*\d|\d+[-\d]*\s*[·,]\s*\d+[-\d]*",desc)))
        if row:rows.append(row)
    return rows

def main():
    old=json.loads(DEST.read_text()) if DEST.exists() else {"items":[],"sources":{}}
    new=[];status={}
    now=datetime.now(timezone.utc).isoformat()
    for name,fn in [("gwj",collect_gwj),("korea",collect_korea),("chonzip",collect_chonzip)]:
        prior=[x for x in old.get("items",[]) if x.get("lot_id","").startswith("sale:"+name+"-") and type(x.get("area")) in (int,float) and x["area"]>100 and not closed_label(x.get("name")) and not closed_label(x.get("status"))]
        if old.get("sources",{}).get(name,{}).get("status")=="blocked":
            new.extend(prior);status[name]={**old["sources"][name],"count":len(prior),"checked_at":now}
            continue
        try:
            parsed=fn()
            # Valid source layouts can legitimately contain no eligible listings.
            # Retain independently verified location only when full address unchanged.
            previous={r["lot_id"]:r for r in prior}
            for row in parsed:
                p=previous.get(row["lot_id"],{})
                if p.get("address")==row["address"] and p.get("location_precision")=="parcel":
                    for k in ("pnu","lat","lng","location_precision","parcel_status","geocode_source"):
                        if k in p:row[k]=p[k]
            new.extend(parsed);status[name]={"status":"ok","count":len(parsed),"checked_at":now,"url":SOURCES[name]}
        except Exception as exc:
            new.extend(prior);status[name]={"status":"blocked" if isinstance(exc,HTTPError) and exc.code in (401,403) else "unavailable","count":len(prior),"checked_at":now,
                "last_success":old.get("sources",{}).get(name,{}).get("last_success") or old.get("sources",{}).get(name,{}).get("checked_at"),
                "url":SOURCES[name]}
            print(name, type(exc).__name__, getattr(exc,"code",""), "- retained previous snapshot")
    DEST.write_text(json.dumps({"updated":now,"sources":status,"items":sorted(new,key=lambda x:x["lot_id"])},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("market index:",{k:(v["status"],v["count"]) for k,v in status.items()})

if __name__=="__main__":main()
