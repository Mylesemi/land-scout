(function(root) {
  'use strict';
  const DAY=86400000;
  const KST=9*3600000;
  function bidTimestamp(value) {
    const text=String(value || '');
    if (!/^\d{12}(?:\d{2})?$/.test(text)) return NaN;
    const [year,month,day,hour,minute,second]=[text.slice(0,4),text.slice(4,6),text.slice(6,8),text.slice(8,10),text.slice(10,12),text.slice(12,14) || '0'].map(Number);
    const time=Date.UTC(year,month-1,day,hour,minute,second);
    const date=new Date(time);
    // Date.UTC normalizes impossible dates; reject them rather than shifting a bid.
    if (date.getUTCFullYear()!==year || date.getUTCMonth()!==month-1 || date.getUTCDate()!==day || date.getUTCHours()!==hour || date.getUTCMinutes()!==minute || date.getUTCSeconds()!==second) return NaN;
    return time-KST;
  }
  function kstDate(now=Date.now()) {
    return new Date(now+KST).toISOString().slice(0,10);
  }
  function dateTimestamp(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? bidTimestamp(value.replaceAll('-','')+'0000') : NaN;
  }
  function validScheduleRange(from='',to='') {
    return (!from || Number.isFinite(dateTimestamp(from))) && (!to || Number.isFinite(dateTimestamp(to))) && (!from || !to || from<=to);
  }
  const CLOSED = /취소|중지|완료|낙찰|유찰|종료|마감|판매됨|매각됨|삭제|거래불가|sold(?:out)?|outofstock|closed|completed|expired|withdrawn|unavailable|inactive/i;
  const closedSale = lot => [lot.status,lot.listing_status,lot.availability].some(value=>CLOSED.test(String(value || '').replace(/\s+/g,''))) || /(?:^|[\[\(])\s*(?:거래|계약|매매|판매|매각)\s*완료(?:\s|[\]\)]|$)/.test(lot.name || '');
  const isClosed = lot => CLOSED.test(lot.status || '');
  function listingArea(lot) {
    const value=lot.property_type==='토지' ? lot.land_area ?? lot.area : lot.building_area ?? lot.area;
    return typeof value==='number' && Number.isFinite(value) ? value : NaN;
  }
  function availableListing(lot,now=Date.now()) {
    if (!(listingArea(lot)>100)) return false;
    return lot.market==='sale' ? !closedSale(lot) : ['active','upcoming','private'].includes(bidPhase(lot,now));
  }
  function bidPhase(lot,now=Date.now()) {
    if (isClosed(lot)) return 'ended';
    if (/수의/.test(lot.status || '')) return 'private';
    const start=bidTimestamp(lot.bid_start),end=bidTimestamp(lot.bid_end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start>end) return 'unknown';
    if (now<start) return 'upcoming';
    return now<=end ? 'active' : 'ended';
  }
  function matchesSchedule(lot,{phase='all',basis='end',from='',to=''}={},now=Date.now()) {
    const state=bidPhase(lot,now);
    if (phase!=='all' && phase!==state) return false;
    if (!validScheduleRange(from,to)) return false;
    if (!from && !to) return true;
    // A private contract's old auction dates do not establish a current deadline.
    if (state==='private' || state==='unknown') return false;
    const time=bidTimestamp(basis==='start' ? lot.bid_start : lot.bid_end);
    return Number.isFinite(time) && (!from || time>=dateTimestamp(from)) && (!to || time<dateTimestamp(to)+DAY);
  }
  function matchesPrice(lot,ranges) {
    return ranges===null || ranges.some(({floor,cap})=>lot.min_price>floor && lot.min_price<=cap);
  }
  function workshopLandKind(value) {
    const category=String(value || '').trim().replace(/^부동산\s+/, '').replace(/^토지\s+/, '');
    if (category==='대' || category==='대지') return '대지';
    return ['전','답','과수원'].includes(category) ? category : '';
  }
  function workshopCandidate(lot,{buildingLandOnly=false,now=Date.now()}={}) {
    const category=workshopLandKind(lot.category);
    const area=lot.land_area ?? lot.area;
    if (lot.property_type!=='토지' || lot.share || !category || buildingLandOnly && category!=='대지'
        || !Number.isFinite(area) || area<165 || area>=1000) return false;
    return lot.market==='sale' || ['upcoming','active','private'].includes(bidPhase(lot,now));
  }
  function normalizeSale(input,{publicIndex=false}={}) {
    if (!input || !/^sale:[\w-]+$/.test(input.lot_id || '')) return null;
    if (!['토지','주택'].includes(input.property_type) || typeof input.address!=='string') return null;
    const address=input.address.trim().replace(/\s+/g,' ').replace(/^경기 /,'경기도 ');
    const price=Number(input.min_price);
    if (!(publicIndex ? /^경기도 \S+(?:시|군)(?: |$)/ : /^경기도 \S+(?:시|군) \S/).test(address) || address.length>140 ||
        !Number.isSafeInteger(price) || price<=0 || (!publicIndex && price>1000000000) ||
        typeof input.url!=='string' || input.url.length>2048) return null;
    try {
      const url=new URL(input.url);
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return null;
      const sale={lot_id:input.lot_id,address,property_type:input.property_type,min_price:price,url:url.href,market:'sale'};
      if (input.property_type==='토지') {
        const category=workshopLandKind(input.category);
        if (category) sale.category=category;
      }
      const area=Number(input.area);
      if (Number.isFinite(area) && area>0) sale.area=area;
      for (const field of ['status','listing_status','availability']) if (typeof input[field]==='string') sale[field]=input[field];
      return sale;
    } catch (_) {
      return null;
    }
  }
  function filterLotsBySchedule(lots,filters={},now=Date.now(),priceRanges=null) {
    const scheduleActive=Boolean((filters.phase && filters.phase!=='all') || filters.from || filters.to);
    if (!scheduleActive && priceRanges===null) return lots;
    const withinBudget=round=>matchesPrice(round,priceRanges);
    return lots.flatMap(lot=>{
      if (!scheduleActive && withinBudget(lot)) return [lot];
      const rounds=Array.isArray(lot.rounds) && lot.rounds.length ? lot.rounds : [lot];
      const matching=rounds.filter(round=>withinBudget(round) && (!scheduleActive || matchesSchedule(round,filters,now)));
      if (!matching.length) return [];
      const chosen=groupLots(matching,now)[0];
      const location={};
      ['pnu','lat','lng','location_precision'].forEach(field=>{if (lot[field]!=null) location[field]=lot[field];});
      return [{...chosen,...location,rounds,matching_round_count:scheduleActive ? matching.length : undefined}];
    });
  }
  function groupLots(items, now=Date.now()) {
    const groups=new Map();
    items.forEach(lot=>{
      if (!groups.has(lot.lot_id)) groups.set(lot.lot_id,[]);
      groups.get(lot.lot_id).push(lot);
    });
    return [...groups.values()].map(rounds=>{
      const active=rounds.filter(round=>!isClosed(round) && (/수의/.test(round.status || '') || !Number.isFinite(bidTimestamp(round.bid_end)) || bidTimestamp(round.bid_end)>=now));
      const eligible=active.length ? active : rounds;
      eligible.sort((a,b)=>{
        // A private-contract record can carry an old deadline from a previous round.
        const aPrivate=/수의/.test(a.status || ''), bPrivate=/수의/.test(b.status || '');
        if (aPrivate!==bPrivate) return aPrivate ? 1 : -1;
        if (aPrivate) return a.min_price-b.min_price;
        const aTime=bidTimestamp(a.bid_end),bTime=bidTimestamp(b.bid_end);
        return (Number.isFinite(aTime)?aTime:Infinity)-(Number.isFinite(bTime)?bTime:Infinity) || a.min_price-b.min_price;
      });
      const chosen=eligible[0];
      // Geometry/location can be confirmed on another round of the same object.
      const located=rounds.find(round=>round.location_precision==='parcel') || rounds.find(round=>round.location_precision==='exact') || rounds.find(round=>round.lat!=null && round.lng!=null);
      return {...chosen,...(located?{pnu:located.pnu,lat:located.lat,lng:located.lng,location_precision:located.location_precision}:{}),rounds:eligible};
    });
  }
  function routeEstimate(lot,routes,now=Date.now()) {
    if (lot.property_type!=='토지' || lot.multiple_parcels || lot.location_precision!=='parcel') return null;
    const entry=Object.hasOwn(routes,lot.pnu) ? routes[lot.pnu] : null;
    if (!entry || !Number.isInteger(entry.seconds) || entry.seconds<0 ||
        !Array.isArray(entry.point) || entry.point.length!==2 || !entry.point.every(Number.isFinite) ||
        !Number.isFinite(lot.lat) || !Number.isFinite(lot.lng) ||
        Math.abs(entry.point[0]-lot.lat)>0.000001 || Math.abs(entry.point[1]-lot.lng)>0.000001) return null;
    const age=now-Date.parse(entry.checked_at);
    return Number.isFinite(age) && age>=0 && age<=30*DAY ? entry : null;
  }
  // A rough locality or stale route is never promoted to verified 30-minute travel.
  function nearbyClass(lot,routes,now=Date.now()) {
    const route=routeEstimate(lot,routes,now);
    if (route) return route.seconds<=1800 ? 'verified' : 'outside';
    return /^경기도 (?:수원|용인|화성|오산|평택|안성|의왕|이천|광주|군포|성남|안양|과천)시(?:\s|$)/.test(lot.address || '') ? 'pending' : 'outside';
  }
  function onbidDestination(lot) {
    const origin='https://www.onbid.co.kr';
    const detail='/op/cltrpbancinf/cltrdtl/CltrDtlController/mvmnCltrDtl.do';
    if (typeof lot.url==='string') {
      try {
        const url=new URL(lot.url);
        const condition=String(lot.condition_id || '');
        if (url.origin===origin && url.pathname===detail &&
            /^\d+$/.test(condition) && url.searchParams.get('pbctCdtnNo')===condition &&
            ['onbidCltrno','onbidPbancNo','pbctNo','cltrPrptDivCd'].every(name=>/^\d+$/.test(url.searchParams.get(name) || '')) &&
            url.searchParams.get('cltrScrnGrpCd')==='0001') return {url:url.href,direct:true};
      } catch (_) { /* Search with the public item number when details are unavailable. */ }
    }
    const search=new URL('/op/cltrpbancinf/cltr/cltrcdtnsrch/CltrCdtnSrchController/mvmnCltrCdtnSrchClg.do',origin);
    search.searchParams.set('srchCltrMnmtNo',String(lot.lot_id));
    return {url:search.href,direct:false};
  }
  function listingSource(lot) {
    if (lot.market!=='sale') {
      const result=onbidDestination(lot);
      return {...result,label:result.direct ? '온비드 물건 상세' : '온비드 물건번호 검색',provider:'온비드'};
    }
    try {
      const url=new URL(lot.url);
      if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return null;
      const provider=lot.publicSale ? 'LH' :
        url.hostname==='realty.daangn.com' && /^\/articles\/[1-9]\d*\/?$/.test(url.pathname) ? '당근' :
        url.hostname==='land.naver.com' || url.hostname.endsWith('.land.naver.com') ? '네이버 부동산' :
        url.hostname==='fbo.or.kr' || url.hostname==='www.fbo.or.kr' ? '농지거래e음' :
        ['gwj.co.kr','www.gwj.co.kr'].includes(url.hostname) ? '땅앤땅' :
        url.hostname==='koreadongsan.com' ? '수원코리아부동산' :
        url.hostname==='chonzip.co.kr' ? '촌집땅' : '';
      return {url:url.href,provider,label:lot.publicSale ? 'LH 매각 공고' : provider ? provider+' 원문' : '등록한 매물 원문'};
    } catch (_) { return null; }
  }
  function showMapPosition(type,locationFilter) {
    return type==='parcel' || type==='exact' || type==='area' && locationFilter==='area';
  }
  const api={listingArea,availableListing,matchesPrice,normalizeSale,workshopLandKind,workshopCandidate,bidTimestamp,groupLots,kstDate,validScheduleRange,bidPhase,matchesSchedule,filterLotsBySchedule,routeEstimate,nearbyClass,onbidDestination,listingSource,showMapPosition};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  else root.LandScoutData=api;
})(typeof window==='undefined'?globalThis:window);
