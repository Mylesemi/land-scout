# LAND SCOUT 데이터 수집과 검증

배포: https://mylesemi.github.io/land-scout/

GitHub Pages는 정적 파일을 표시하고, GitHub Actions가 온비드 매각 후보와 지도 정보를 갱신합니다. 브라우저에는 API 인증키를 전달하지 않습니다.

## 수집 범위

- 온비드 부동산 목록 API에 경기도, 매각, 최저입찰가 구간을 전달합니다. 1억원 이하, 1억원 초과~3억원 이하, 3억원 초과~5억원 이하, 5억원 초과~10억원 이하를 각각 조회합니다.
- 재산유형 9종을 함께 요청하고 입찰·수의계약 가능 물건을 모두 확인합니다.
- 응답의 용도 분류와 토지·건물 면적을 대조해 토지 및 주택만 남깁니다.
- lowstBidPrcIndctCont의 현재 최저입찰가를 사용합니다. 최초 예정가 frstBidPrc로 대체하지 않으며 비공개·해석 불가능한 금액은 게시하지 않습니다.
- 물건관리번호와 공매조건번호를 함께 저장합니다. 화면에서는 같은 물건의 일정을 묶고 가장 가까운 유효 일정을 먼저 보여줍니다. 후속 회차의 가격은 일정표에서 구분합니다.
- 1억원 이하 구간은 경기도 광역 N/Y 각 최대 4페이지, 용인·수원·화성·오산과 각 일반구 N/Y 각 최대 2페이지로 조회합니다(기본 48회 이내). 상위 가격대는 구간별로 경기도 광역 N/Y 각 최대 2페이지와 관심 도시 N/Y 각 1페이지를 조회합니다(구간당 최대 12회). 물건번호·공매조건번호로 중복을 제거합니다.
- `collection.focus_regions`에 1억원 이하 관심 지역 수집 현황, `collection.price_bands`에 각 가격대의 고유 매물 수와 조회 완료 여부를 기록합니다. 페이지가 남거나 조회에 실패하면 `collection.partial=true`로 기록합니다.
- 정상적인 무자료 응답은 빈 목록으로 반영합니다. 오류 응답을 정상적인 빈 목록으로 해석하지 않습니다.

## 실행 순서

.github/workflows/sync-onbid.yml

1. Python 및 JavaScript 회귀 테스트
2. scripts/sync_onbid.py: 공식 목록 수집
3. scripts/sync_parcels.py: 주소·지번·도형 대조
4. scripts/enrich_locations.py: 미확인 위치에 한해 캐시와 OSM 참고 위치 보완
5. scripts/sync_driving.py: 필지 위치가 확인된 단일 필지 토지의 도로망 운전 시간 보완
6. 경매·경계·위치·운전 시간 데이터 커밋 및 GitHub Pages 자동 배포

기존 스케줄은 매일 **한국시간 09:20**입니다. Actions의 **Sync Onbid auctions → Run workflow**로 수동 실행할 수도 있습니다. 화면의 새로고침은 이미 게시된 최신 파일을 다시 가져옵니다.

## 인증 설정

GitHub 저장소 Settings → Secrets and variables → Actions:

| 종류 | 이름 | 용도 |
| --- | --- | --- |
| Secret | DATA_GO_KR_API_KEY | 공공데이터포털 온비드 API 키 |
| Secret | VWORLD_API_KEY | 선택 사항. VWorld 보조 경계·주소 조회 키 |
| Variable | ONBID_LIST_ENDPOINT | 선택 사항. 기본값은 아래 공식 목록 operation |
| Variable | VWORLD_API_DOMAIN | 키에 등록한 도메인. 기본값 https://mylesemi.github.io |

기본 목록 operation:
https://apis.data.go.kr/B010003/OnbidRlstListSrvc2/getRlstCltrList2

ONBID_DETAIL_ENDPOINT는 현재 수집기가 사용하지 않습니다.

## 필지 경계 검증

경기도 공식 경기부동산포털의 공개 연속지적도 REST 서비스에서 먼저 조회합니다. API 키와 로그인 없이 PNU 동등 조건으로 도형과 지번만 요청하며 좌표계는 EPSG:4326입니다. 확인된 PNU와 JIBUN을 매물 지번과 대조하고 출처 및 공식 지적도 링크를 함께 저장합니다. 공개 서비스가 제공하지 않는 도형은 선택적으로 VWorld에서 보완합니다. 주소 검색은 사이트의 일반 공개 검색과 같은 세션·CSRF 검증 절차를 사용하며 로그인 정보나 토큰을 파일에 저장하지 않습니다.

공개 서비스의 query는 페이지 분할을 지원하지 않으므로 resultRecordCount 등을 붙이지 않습니다. 전체 필지 목록 대신 대상 물건의 PNU 1개만 조회합니다.

- 온비드 원본 식별자는 provider_pnu에 보존합니다.
- 응답에서 관측된 일반/산 구분값을 그대로 신뢰하지 않고 매물명의 지번과 대조해 표준 19자리 PNU 후보를 만듭니다. 본번·부번이 다르면 그 식별자는 사용하지 않습니다.
- 후보가 없는 경우 경기부동산포털의 공개 주소 검색에서 전체 지번이 일치하는 식별자를 찾고, 필요한 경우 VWorld 주소 검색으로 보완합니다. 다른 시·군의 같은 동 이름이나 인근 번지는 허용하지 않습니다.
- 보조 조회에서는 VWorld 연속지적도 LP_PA_CBND_BUBUN에 attrFilter=pnu:=:<PNU>를 전달합니다. 응답 PNU, 주소(제공된 경우), Polygon/MultiPolygon 좌표를 검증한 도형만 게시합니다.
- 경계 중심은 지도 표시용입니다. 도로 진입점이나 실주행 경로의 검증 좌표로 취급하지 않습니다.
- 확인된 도형은 보존합니다. 미확인 필지를 면적에 맞춘 사각형이나 원으로 대신 그리지 않습니다.
- 조회는 기본 150건으로 제한하며 PARCEL_REQUEST_BUDGET 환경변수(기존 VWORLD_REQUEST_BUDGET도 지원)로 1~200 사이에서 조정할 수 있습니다. 조회 이력을 저장해 다음 실행에서는 아직 조회하지 않은 주소부터 이어갑니다.
- 같은 제공처에서 3건의 오류가 발생하면 그 제공처 요청을 중단합니다. VWorld 오류가 경기부동산포털 조회까지 중단시키지 않으며 인증 오류도 무한 재시도하지 않습니다.
- parcels.sync와 auctions.parcels에 조회 상태, 요청 수, 미확인 수, 키를 포함하지 않는 오류 코드를 기록합니다.

| 상태 | 의미 |
| --- | --- |
| complete | 이번 실행의 조회가 끝남. 모든 매물의 경계를 찾았다는 뜻은 아님 |
| pending | 요청 예산에 도달해 다음 실행으로 이어짐 |
| partial | 제공처 오류가 있었으나 확인된 도형이 있음 |
| provider_error | 제공처 연결·응답 오류로 신규 경계를 확인하지 못함 |


2026-11-15 실행에서는 온비드 수집은 성공했으나 VWorld HTTPS 조회에 네트워크 오류와 HTTP 502가 발생했습니다. 이후 경기부동산포털의 공개 도형 조회를 우선 사용하는 경로를 연결했습니다. VWorld 보조 조회가 실패해도 키 없이 확인한 필지 도형을 유지하고 나머지 물건 대조를 이어갑니다.

## 위치·정보 표시

- 청록 구획: 확인된 연속지적도
- 파란 마커: 정확한 지번 위치가 별도로 확인된 좌표. 개별 주소를 독립 자료로 대조한 결과는 `data/verified-locations.json`에 근거와 함께 보관합니다.
- 검증한 지번 좌표는 다음 데이터 갱신 전에도 지도에 반영됩니다. 좌표 파일의 지번이 매물 주소에 일치하고, 검증된 필지 경계가 있다면 경계를 우선 사용합니다.
- 주황색 점선 마커: 행정구역 참고 좌표. 위치 정보에서 지역 참고 위치를 선택했을 때 표시합니다.
- 좌표 없음: 목록과 지번 지도 검색만 제공
- 지분 매각과 여러 필지의 대표 경계를 구분해서 표시

OSM Nominatim은 캐시를 사용하고 1초 이상 간격으로 소량만 조회합니다. VWorld에서 확인한 좌표를 OSM 보완 단계가 지우지 않습니다.

운전 시간은 힐스테이트서천 인근 도로(37.238128, 127.075942)에서 필지 근처 도로까지 [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html)으로 계산합니다. 지번과 경계가 대조된 단일 필지 토지에만 적용합니다. 도로와 필지 대표점이 60m보다 떨어지거나 경로가 없으면 시간을 표시하지 않습니다. 실시간 교통과 실제 필지 진입 가능성은 별도로 확인해야 합니다.

`data/driving.json`에 필지 기준점, 소요 초와 조회 시각을 저장합니다. 30일간 재사용하며, 경로가 확인되지 않은 위치는 7일 이후 재조회할 수 있습니다. 일일 작업은 최대 2회 요청하고 요청 사이에 1.1초 이상 대기합니다. 필지 위치가 달라지면 이전 시간은 적용되지 않습니다. 상하수도·일조·전력계통 연계는 별도 검토 항목입니다.

## 검증 명령

저장소 루트에서:

~~~sh
python -m unittest discover -s tests -p "test_*.py" -v
node --check app.js
node --test tests/test_frontend.cjs
~~~

UI 확인 범위: 주소 검색, 종류·지분·가격·위치 필터, 정렬, 일정 묶음, 24건 페이지 이동, 마커 선택 연동, 가상 도형을 사용한 경계 확대. 가상 도형은 테스트 미리보기에만 사용하며 운영 데이터에 포함하지 않습니다.

## 공식 문서

- [공공데이터포털: 차세대 온비드 부동산 물건목록](https://www.data.go.kr/data/15157207/openapi.do)
- [경기부동산포털 지도서비스](https://gris.gg.go.kr/map/main/grisMapView.do)\n- [VWorld 공식 코드 샘플](https://github.com/V-world/V-world_API_sample)
- [Nominatim 사용 정책](https://operations.osmfoundation.org/policies/nominatim/)

## 서천 30분 토지 및 공개 매매 색인 (2026-12-27)

- 기본 화면과 `?nearby=1`은 서천 출발 자동차 도로망 예상 30분 이내 토지를 가격 전체로 표시합니다. 온비드 매각 수집 범위 자체는 기존 10억원 이하입니다. 유효 공매와 매매 후보만 표시합니다. 정확한 단일 필지와 신선한 OSRM 응답이 일치하는 경우에만 30분 이내 탭에 표시합니다.
- 별도 "거리 확인 필요" 탭은 수원, 용인, 화성, 오산 및 인접 도시의 미검증 물건입니다. 30분 이내로 확정하지 않습니다. 정확한 주소나 경로가 없으면 지도에 임의 좌표를 만들지 않습니다.
- `scripts/sync_market.py`는 땅앤땅의 경기도 공개 목록, 수원코리아의 공개 토지 목록, 촌집땅의 경기도 농지 공개 색인을 읽습니다. 원문 링크와 소재지, 호가, 면적, 지목의 사실 정보만 보관하며 사진, 매도자 연락처, 상세 광고 문구는 저장하지 않습니다. 최초 부분 수집, 실패 시 마지막 정상 데이터, HTTP 401/403 수신 시 자동 접근 중단을 구분합니다. 가격 협의 등 숫자 호가가 없는 물건은 원문 검색을 사용하세요.
- 출처별 접근 규칙과 요청 간격을 준수하며 GPT 호출 없이 기존 GitHub Actions 09:20 KST 스케줄에서 갱신합니다. 공급처 페이지 구조 또는 정책이 바뀌면 일부 수집이 중단될 수 있습니다. 다른 플랫폼(땅야·디스코·발품탑 등)은 자동 연동 권한이 확인될 때까지 원문 링크로만 제공합니다.
- 기존 지적도 확인과 OSRM 캐시에 일반 매매를 포함합니다. 필지 확인을 위한 요청에는 기존 요청 예산을 사용하며 매일 여러 후보를 순차 확인합니다. 크롤링 결과는 거래 가능성을 확정하지 않습니다.

### Offline legal-dong candidate resolution
The official Ministry of Land legal-dong edition dated 2026-06-30
([public dataset 15063424](https://www.data.go.kr/data/15063424/fileData.do))
is bundled as an exact-name Gyeonggi lookup. It only generates a candidate PNU
for a complete source address. No fuzzy aliases, historical-name substitution,
or locality-centroid estimates. A matching official cadastral polygon is still
required, and the existing road-network estimate must pass the same time and
road-offset thresholds. Different sale posts at the same parcel remain distinct.
Regenerate from the current official CSV with
`python scripts/legal_dong_codes.py input.csv data/legal-dong-gyeonggi.json`.
