const test=require('node:test');
const assert=require('node:assert/strict');
const {bidTimestamp,groupLots}=require('../app-data.js');
const now=Date.parse('2026-11-15T00:00:00Z');

test('Korean bid dates use Seoul time, regardless of browser timezone',()=>{
  assert.equal(bidTimestamp('202611161000'),Date.parse('2026-11-16T01:00:00Z'));
  assert.ok(Number.isNaN(bidTimestamp('')));
});
test('the next scheduled round is displayed instead of a cheaper future round',()=>{
  const base={lot_id:'A',address:'경기도 군포시 당동 957-2',status:'입찰준비중'};
  const rows=groupLots([
    {...base,condition_id:'later',bid_end:'202704141700',min_price:10000000},
    {...base,condition_id:'next',bid_end:'202611161700',min_price:50000000}
  ],now);
  assert.equal(rows.length,1);
  assert.equal(rows[0].condition_id,'next');
  assert.equal(rows[0].min_price,50000000);
  assert.equal(rows[0].rounds.length,2);
});
test('separate properties on the same parcel remain separate',()=>{
  assert.equal(groupLots([{lot_id:'A',pnu:'same',min_price:1},{lot_id:'B',pnu:'same',min_price:2}],now).length,2);
});
test('expired rounds cannot replace an upcoming round',()=>{
  const rows=groupLots([{lot_id:'A',bid_end:'202601011000',min_price:1},{lot_id:'A',bid_end:'202701011000',min_price:5}],now);
  assert.equal(rows[0].min_price,5);
  assert.equal(rows[0].rounds.length,1);
});
test('private-contract availability survives the original auction end date',()=>{
  const rows=groupLots([{lot_id:'A',bid_end:'202601011000',status:'수의계약가능',min_price:1}],now);
  assert.equal(rows[0].rounds.length,1);
});

const {kstDate,validScheduleRange,bidPhase,matchesSchedule,filterLotsBySchedule}=require('../app-data.js');
const scheduleNow=Date.parse('2026-11-16T01:00:00Z'); // 10:00 KST
const round={lot_id:'schedule',bid_start:'202611161000',bid_end:'202611161700',status:'입찰준비중',min_price:50000000};

test('bid timestamps preserve seconds and reject impossible calendar values',()=>{
  assert.equal(bidTimestamp('20261116235959'),Date.parse('2026-11-16T14:59:59Z'));
  for (const value of ['202602300900','202613010900','202611162400','202611160060','20261116100060']) assert.ok(Number.isNaN(bidTimestamp(value)),value);
  assert.equal(bidTimestamp('202802290900'),Date.parse('2028-02-29T00:00:00Z'));
});
test('schedule state respects both boundaries, cancellations, and missing dates',()=>{
  assert.equal(bidPhase(round,scheduleNow-1),'upcoming');
  assert.equal(bidPhase(round,scheduleNow),'active');
  assert.equal(bidPhase(round,bidTimestamp(round.bid_end)),'active');
  assert.equal(bidPhase(round,bidTimestamp(round.bid_end)+1),'ended');
  assert.equal(bidPhase({...round,status:'입찰취소'},scheduleNow),'ended');
  assert.equal(bidPhase({...round,bid_start:''},scheduleNow),'unknown');
  assert.equal(bidPhase({...round,bid_start:'202611181000'},scheduleNow),'unknown');
});
test('calendar presets and one-day ranges use Korean midnight',()=>{
  const midnight=Date.parse('2026-11-15T15:00:00Z');
  assert.equal(kstDate(midnight-1),'2026-11-15');
  assert.equal(kstDate(midnight),'2026-11-16');
  assert.equal(kstDate(Date.parse('2026-12-31T15:00:00Z')),'2027-01-01');
  const filters={basis:'end',from:'2026-11-16',to:'2026-11-16'};
  assert.equal(matchesSchedule({...round,bid_end:'20261116235959'},filters,scheduleNow),true);
  assert.equal(matchesSchedule({...round,bid_end:'20261117000000'},filters,scheduleNow),false);
});
test('start-date and closing-date filters use the chosen event, with open bounds',()=>{
  const lot={...round,bid_start:'202611151000',bid_end:'202611171700'};
  assert.equal(matchesSchedule(lot,{basis:'start',from:'2026-11-16'},scheduleNow),false);
  assert.equal(matchesSchedule(lot,{basis:'end',from:'2026-11-16'},scheduleNow),true);
  assert.equal(matchesSchedule(lot,{basis:'start',to:'2026-11-16'},scheduleNow),true);
  assert.equal(matchesSchedule(lot,{basis:'end',to:'2026-11-16'},scheduleNow),false);
});
test('invalid or reversed date ranges never silently broaden the result',()=>{
  assert.equal(validScheduleRange(),true);
  assert.equal(validScheduleRange('2026-11-16','2026-11-16'),true);
  assert.equal(validScheduleRange('2026-11-17','2026-11-16'),false);
  assert.equal(validScheduleRange('2026-02-30',''),false);
  assert.equal(matchesSchedule(round,{from:'2026-11-17',to:'2026-11-16'},scheduleNow),false);
});
test('filtering a later round displays its corresponding price and keeps verified geometry',()=>{
  const items=[
    {...round,condition_id:'next',pnu:'verified',lat:37.2,lng:127.1,location_precision:'parcel'},
    {...round,condition_id:'later',bid_start:'202612011000',bid_end:'202612011700',min_price:30000000,pnu:null,lat:null,lng:null,location_precision:'unknown'}
  ];
  const grouped=groupLots(items,scheduleNow);
  const result=filterLotsBySchedule(grouped,{phase:'upcoming',basis:'start',from:'2026-12-01',to:'2026-12-01'},scheduleNow);
  assert.equal(result.length,1);
  assert.equal(result[0].condition_id,'later');
  assert.equal(result[0].min_price,30000000);
  assert.equal(result[0].bid_start,'202612011000');
  assert.equal(result[0].pnu,'verified');
  assert.equal(result[0].location_precision,'parcel');
  assert.equal(result[0].rounds.length,2);
  assert.equal(result[0].matching_round_count,1);
  assert.equal(grouped[0].condition_id,'next');
  assert.equal(filterLotsBySchedule(grouped,{},scheduleNow),grouped);
});
test('running-only filtering selects an active round even if an earlier one ended after load',()=>{
  const grouped=groupLots([
    {...round,condition_id:'first',bid_end:'202611161100'},
    {...round,condition_id:'second',bid_start:'202611161200',bid_end:'202611161700',min_price:40000000}
  ],scheduleNow);
  const result=filterLotsBySchedule(grouped,{phase:'active'},Date.parse('2026-11-16T04:00:00Z'));
  assert.equal(result[0].condition_id,'second');
  assert.equal(result[0].min_price,40000000);
});
test('private contracts remain discoverable without treating old auction dates as deadlines',()=>{
  const lot={...round,status:'수의계약가능',bid_start:'202601011000',bid_end:'202601011700'};
  assert.equal(bidPhase(lot,scheduleNow),'private');
  assert.equal(matchesSchedule(lot,{phase:'private'},scheduleNow),true);
  assert.equal(matchesSchedule(lot,{phase:'active'},scheduleNow),false);
  assert.equal(matchesSchedule(lot,{from:'2026-01-01',to:'2026-01-01'},scheduleNow),false);
  assert.equal(matchesSchedule({...lot,status:'입찰준비중',bid_start:'',bid_end:''},{phase:'unknown'},scheduleNow),true);
});

test('an upcoming auction takes precedence over a retired or private-contract deadline',()=>{
  const upcoming={...round,condition_id:'upcoming',bid_start:'202611171000',bid_end:'202611171700'};
  const cancelled={...round,condition_id:'cancelled',status:'입찰취소'};
  const privateContract={...round,condition_id:'private',status:'수의계약가능',bid_end:'202601011000'};
  assert.equal(groupLots([cancelled,privateContract,upcoming],scheduleNow)[0].condition_id,'upcoming');
  assert.equal(bidPhase({...privateContract,status:'수의계약 완료'},scheduleNow),'ended');
});

test('the price cap and schedule both apply before picking a matching round',()=>{
  const first={...round,condition_id:'first'};
  const later={...round,condition_id:'later',bid_start:'202611171000',bid_end:'202611171700',min_price:30000000};
  const lots=groupLots([first,later],scheduleNow-1);
  const budget=[{floor:0,cap:40000000}];
  const matches=filterLotsBySchedule(lots,{phase:'upcoming',to:'2026-11-17'},scheduleNow-1,budget);
  assert.equal(matches[0].condition_id,'later');
  assert.equal(matches[0].matching_round_count,1);
  assert.deepEqual(filterLotsBySchedule(lots,{phase:'upcoming',to:'2026-11-16'},scheduleNow-1,budget),[]);
});

test('price bands pick the matching auction round even without a schedule filter',()=>{
  const lots=groupLots([
    {...round,condition_id:'first',min_price:300000000,pnu:'verified',location_precision:'parcel'},
    {...round,condition_id:'second',min_price:100000000,bid_end:'202611171700'},
    {...round,condition_id:'third',min_price:1000000000,bid_end:'202611181700'}
  ],scheduleNow);
  const filter=(floor,cap)=>filterLotsBySchedule(lots,{},scheduleNow,[{floor,cap}]);
  const low=filter(0,100000000);
  assert.equal(low[0].condition_id,'second');
  assert.equal(low[0].pnu,'verified');
  assert.equal(filter(100000000,300000000)[0].condition_id,'first');
  assert.deepEqual(filter(300000000,500000000),[]);
  assert.equal(filter(500000000,1000000000)[0].condition_id,'third');
  assert.equal(filter(0,1000000000)[0].condition_id,'first');
});

test('disjoint price bands exclude the gap and show one matching round per property',()=>{
  const ranges=[{floor:0,cap:100000000},{floor:300000000,cap:500000000}];
  const records=[
    {...round,condition_id:'gap',min_price:300000000},
    {...round,condition_id:'high',min_price:500000000,bid_end:'202611171700'},
    {...round,condition_id:'low',min_price:100000000,bid_end:'202611181700'},
    {...round,lot_id:'gap-only',condition_id:'other',min_price:200000000},
    {...round,lot_id:'upper-only',condition_id:'upper',min_price:500000001}
  ];
  const lots=groupLots(records,scheduleNow);
  const combined=filterLotsBySchedule(lots,{},scheduleNow,ranges);
  assert.deepEqual(combined.map(lot=>lot.condition_id),['high']);
  const scheduled=filterLotsBySchedule(lots,{from:'2026-11-18',to:'2026-11-18'},scheduleNow,ranges);
  assert.deepEqual(scheduled.map(lot=>lot.condition_id),['low']);
  assert.equal(scheduled[0].matching_round_count,1);
});

test('driving estimates only match current verified single-parcel land coordinates',()=>{
  const {routeEstimate}=require('../app-data.js');
  const pnu='4146311000108010000', point=[37.238128,127.075942];
  const routes={[pnu]:{seconds:1800,point,checked_at:'2026-11-15T00:00:00Z'}};
  const lot={pnu,property_type:'토지',location_precision:'parcel',lat:point[0],lng:point[1]+0.0000004};
  assert.equal(routeEstimate(lot,routes,now)?.seconds,1800);
  for (const change of [{location_precision:'area'},{lng:127.5},{multiple_parcels:true},{property_type:'주택'}]) {
    assert.equal(routeEstimate({...lot,...change},routes,now),null);
  }
  assert.equal(routeEstimate(lot,routes,now+31*86400000),null);
  assert.equal(routeEstimate(lot,{[pnu]:{...routes[pnu],seconds:null}},now),null);
});

test('an Onbid link opens the selected round or searches by the exact item number',()=>{
  const {onbidDestination}=require('../app-data.js');
  const direct='https://www.onbid.co.kr/op/cltrpbancinf/cltrdtl/CltrDtlController/mvmnCltrDtl.do?onbidCltrno=2020222&onbidPbancNo=889949&pbctNo=10066700&pbctCdtnNo=6015431&cltrScrnGrpCd=0001&cltrPrptDivCd=0010';
  const lot={lot_id:'2026-0600-029773',condition_id:'6015431',url:direct};
  assert.deepEqual(onbidDestination(lot),{url:direct,direct:true});
  for (const change of [{url:null},{condition_id:'10000'},{url:direct.replace('www.onbid.co.kr','invalid.example')}]) {
    const fallback=onbidDestination({...lot,...change});
    assert.equal(fallback.direct,false);
    const href=new URL(fallback.url);
    assert.equal(href.host,'www.onbid.co.kr');
    assert.equal(href.searchParams.get('srchCltrMnmtNo'),lot.lot_id);
  }
});

test('neighborhood reference points only appear on the map when explicitly selected',()=>{
  const {showMapPosition}=require('../app-data.js');
  assert.equal(showMapPosition('area','all'),false);
  assert.equal(showMapPosition('area','area'),true);
  assert.equal(showMapPosition('exact','all'),true);
  assert.equal(showMapPosition('parcel','all'),true);
  assert.equal(showMapPosition('unknown','all'),false);
});

test('personal sales keep their exact asking price and reject unsafe source links',()=>{
  const {matchesPrice,normalizeSale}=require('../app-data.js');
  const input={lot_id:'sale:sample',address:' 경기 화성시 병점동 100 ',property_type:'토지',
    min_price:'300000000',url:'https://land.naver.com/'};
  const sale=normalizeSale(input);
  assert.equal(sale.address,'경기도 화성시 병점동 100');
  assert.equal(sale.market,'sale');
  assert.ok(matchesPrice(sale,[{floor:100000000,cap:300000000}]));
  assert.ok(!matchesPrice(sale,[{floor:300000000,cap:500000000}]));
  assert.equal(normalizeSale({...input,min_price:1000000001}),null);
  assert.equal(normalizeSale({...input,url:'javascript:alert(1)'}),null);
  assert.equal(normalizeSale({...input,url:'https://user:secret@example.com/'}),null);
});

test('the weekend workshop search uses cadastral type, usable area and live auction phase',()=>{
  const {workshopLandKind,workshopCandidate}=require('../app-data.js');
  const base={property_type:'토지',category:'부동산 토지 대',area:361,market:'sale'};
  assert.equal(workshopLandKind('토지 대지'),'대지');
  assert.equal(workshopLandKind('부동산 토지 도로'),'');
  assert.equal(workshopCandidate(base,{buildingLandOnly:true}),true);
  assert.equal(workshopCandidate({...base,category:'전'},{buildingLandOnly:true}),false);
  assert.equal(workshopCandidate({...base,area:1000}),false);
  assert.equal(workshopCandidate({...base,area:164}),false);
  assert.equal(workshopCandidate({...base,area:300,land_area:1000}),false);
  assert.equal(workshopCandidate({...base,category:'도로'}),false);
  assert.equal(workshopCandidate({...base,share:true}),false);
  assert.equal(workshopCandidate({...base,market:'auction',status:'유찰'},{now}),false);
  assert.equal(workshopCandidate({...base,market:'auction',bid_start:'202611161400',bid_end:'202611181700'},{now}),true);
});

test('optional land details survive saving and older personal sales still load',()=>{
  const {normalizeSale,workshopCandidate}=require('../app-data.js');
  const input={lot_id:'sale:example',address:'경기도 화성시 향남읍 갈천리 51',property_type:'토지',
    min_price:105000000,url:'https://land.naver.com/'};
  const old=normalizeSale(input);
  assert.ok(old);
  assert.ok(!Object.hasOwn(old,'area'));
  const updated=normalizeSale({...input,category:'대',area:'361'});
  assert.equal(updated.area,361);
  assert.ok(workshopCandidate(updated));
  assert.ok(!workshopCandidate(normalizeSale({...input,area:'-8',category:'임야'})));
});

test('nearby mode never calls a missing or approximate route confirmed',()=>{
  const {nearbyClass}=require('../app-data.js');
  const a={property_type:'토지',address:'경기도 용인시 기흥구 서천동 1',pnu:'p',lat:37.2,lng:127.1,location_precision:'parcel'};
  const routes={p:{seconds:1800,point:[37.2,127.1],checked_at:new Date(now).toISOString()}};
  assert.equal(nearbyClass(a,routes,now),'verified');
  assert.equal(nearbyClass({...a,location_precision:'area'},routes,now),'pending');
  assert.equal(nearbyClass({...a,multiple_parcels:true},routes,now),'pending');
  assert.equal(nearbyClass(a,{p:{...routes.p,seconds:1801}},now),'outside');
  assert.equal(nearbyClass(a,{},now),'pending');
  assert.equal(nearbyClass({...a,address:'경기도 포천시 군내면'}, {},now),'outside');
});
test('public market index permits higher asking prices and city-only locations without inventing coordinates',()=>{
  const {normalizeSale,listingSource}=require('../app-data.js');
  const x={lot_id:'sale:korea-8',address:'경기도 수원시',property_type:'토지',min_price:1800000000,area:230,url:'https://koreadongsan.com/land/listing.php?id=8'};
  assert.equal(normalizeSale(x),null);
  const v=normalizeSale(x,{publicIndex:true});assert.equal(v.min_price,1800000000);
  assert.equal(v.lat,undefined);assert.equal(listingSource(v).provider,'수원코리아부동산');
  assert.equal(listingSource({...v,url:'https://chonzip.co.kr/listing/123'}).provider,'촌집땅');
});

test('global listing eligibility excludes <=100, unknown area, and completed sales',()=>{
  const {availableListing,listingArea}=require('../app-data.js');
  const sale={market:'sale',property_type:'토지',area:100.01};
  assert.equal(availableListing(sale,scheduleNow),true);
  for(const area of [100,99.99,0,undefined,NaN]) assert.equal(availableListing({...sale,area},scheduleNow),false);
  assert.equal(availableListing({...sale,area:500,land_area:100},scheduleNow),false);
  for(const status of ['거래 완료','계약완료','판매 종료','sold','unavailable','OutOfStock']) {
    assert.equal(availableListing({...sale,status},scheduleNow),false,status);
  }
  assert.equal(availableListing({...sale,name:'[거래 완료] 부지'},scheduleNow),false);
  assert.equal(availableListing({...sale,name:'철거 완료한 대지'},scheduleNow),true);
  assert.equal(listingArea({property_type:'주택',area:120,land_area:50}),120);
  assert.equal(availableListing({...round,property_type:'토지',area:150},scheduleNow),true);
  assert.equal(availableListing({...round,property_type:'토지',area:150},bidTimestamp(round.bid_end)+1),false);
  assert.equal(availableListing({...round,property_type:'토지',area:150,status:'수의계약가능'},bidTimestamp(round.bid_end)+1),true);
  assert.equal(availableListing({...round,property_type:'토지',area:150,status:'낙찰'},scheduleNow),false);
});
