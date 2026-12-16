/* =============================================================================
 *  편성회의 Agent — 편성 카테고리 10개 (2026-12-16 사용자 결정, 같은 날 애니메이션·게임 추가). 롱리스트·숏리스트·월 편성이 함께 쓴다.
 *  · 애니메이션은 자료에 영화·OTT·드라마로 적혀 있어도 따로 모은다. build_home.py 의 is_ani 와 같은 규칙.
 *  · 게임은 AI 평가 자료가 없어 롱리스트 게임(home_data.js)을 점수 없이 숏리스트에 넣는다.
 *  · 데이터에 `편성카테고리`가 있으면 그 값을 그대로 쓴다(build_eval_from_verified.py).
 *  · 없으면(이전 배포본, 롱리스트에서 올린 작품) 기존 분류로 나눈다.
 *  · 수집 데이터셋 키(콘텐츠·공연전시·스포츠·도서·빅이벤트)는 바꾸지 않는다. 화면에서만 나눈다.
 * ========================================================================== */
(function () {
  "use strict";
  var LIST = ["영화", "OTT·드라마", "애니메이션", "공연", "전시", "음악", "도서", "스포츠", "게임", "글로벌 이벤트"];
  // 영상 가운데 애니메이션. 실사에 애니메이션을 섞은 영화(수퍼 소닉)는 영화로 둔다. 애니 원작 공연·전시·OST 는 해당 없음
  // 롱리스트에 애니메이션 표시가 없는 작품은 숏리스트에서 애니메이션인 같은 제목을 따른다
  function same(s) { return String(s || "").replace(/\s+/g, "").toLowerCase(); }
  var aniCat = ((window.HOME_DATA || {}).cats || []).filter(function (c) { return c.name === "애니메이션"; })[0];
  var aniNames = new Set(aniCat ? aniCat.all.map(same) : []);
  function isAni(w, source) {
    if (source !== "콘텐츠" && source !== "영상") return false;
    if (/실사/.test(w.세부유형 || "") || /^[수슈]퍼\s*소닉/.test(w.콘텐츠명 || w.제목 || "")) return false;
    return /애니/.test([w.유형, w.카테고리, w.세부유형].join(" ")) || /애니메이션/.test(w.장르 || "") || aniNames.has(same(w.콘텐츠명 || w.제목));
  }
  function of(w, source) {   // source = 데이터셋 키 또는 롱리스트 구분
    return isAni(w, source) ? "애니메이션" : base(w, source);
  }
  function base(w, source) {   // 애니메이션을 나누기 전 분류. 월 편성 배정 규칙(platform_plan.js)이 쓴다
    var given = String(w.편성카테고리 || "").trim();
    if (given && given !== "기타") return given;
    var type = String(w.유형 || w.분류 || w.카테고리 || "");
    if (source === "콘텐츠" || source === "영상") {
      if (type === "영화") return "영화";
      if (type === "드라마" || type === "예능" || type === "시리즈") return "OTT·드라마";
      // 애니메이션·다큐멘터리는 극장에서 여는 것만 영화로 본다
      var where = [w.세부유형, w.플랫폼, w.편성].join(" ");
      if (/극장|공연실황|영화관|CGV|메가박스|롯데시네마/.test(where)) return "영화";
      return /OTT|넷플릭스|티빙|디즈니|웨이브|쿠팡|왓챠|프라임|애플|TV|시리즈|방영|채널/.test(where) ? "OTT·드라마" : "영화";
    }
    if (source === "공연전시" && type === "전시") return "전시";
    if (source === "공연전시" || source === "공연") {   // 대중음악 공연은 음악으로(build_eval_from_verified.py 의 pcat_of 와 같은 규칙)
      var g = source === "공연" ? type + " " + (w.장르 || "") : String(w.형태장르 || "");
      return /콘서트|내한|페스티벌|투어|팬미팅|팬콘|쇼케이스|단독공연|리사이틀|재즈|힙합|록|K-?POP|케이팝|대중음악|밴드/i.test(g) &&
        !/뮤지컬|연극|클래식|오페라|발레|무용|서커스|넌버벌|아이스쇼|매직/.test(g) ? "음악" : "공연";
    }
    if (source === "빅이벤트" || source === "문화·축제") return "글로벌 이벤트";
    return source;             // 공연·전시·음악·도서·스포츠 그대로. 10개 밖이면 그 이름으로 탭이 하나 더 생긴다
  }
  // 이름순: 앞에 붙은 [기관명]·(머리말)·따옴표는 빼고 실제 제목으로 줄 세운다
  function nameKey(s) {
    s = String(s || "").trim();
    var t = s.replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+/, "").replace(/^[^0-9A-Za-z\u3131-\uD7A3]+/, "");
    return t || s;
  }
  function byName(a, b) { return nameKey(a).localeCompare(nameKey(b), "ko", { numeric: true }); }
  window.EvalCats = { LIST: LIST, of: of, base: base, byName: byName };

  /* ---------- "신규" = 이번 발행에서 새로 들어온 작품 ----------
   * 자료에 적힌 _diff 는 바로 앞 배포와 비교한 값이라 같은 주에 다시 배포하면 지워진다.
   * 홈과 같은 기준(home_data.js, build_home.py)으로 바꿔 끼운다. 자료를 만든 시각이 다르면 건드리지 않는다. */
  var HD = window.HOME_DATA, L = window.LONGLIST, DS = window.LONGLIST_DATASETS;
  // 게임: 평가 자료에 게임이 없을 때만 롱리스트 게임을 넣는다(나중에 게임 평가가 생기면 그 자료를 쓴다)
  if (DS && HD && HD.games && HD.games.length && !DS.some(function (d) { return d.key === "게임"; })) {
    DS.push({
      key: "게임", label: "게임", nameField: "콘텐츠명", country: true, opendate: true, opendateField: "공개일", filterField: "유형",
      cols: [{ f: "유형", label: "유형" }, { f: "콘텐츠명", label: "콘텐츠명" }, { f: "장르", label: "장르" }, { f: "공개일", label: "공개일" }, { f: "플랫폼", label: "플랫폼·기종" }],
      detail: [{ f: "감독", label: "제작·배급" }, { f: "출연진", label: "주요 인물·성우" }, { f: "줄거리", label: "개요" }, { f: "해시태그", label: "해시태그" }],
      meta: { generated_at: HD.built, source: "롱리스트 게임(AI 평가 전)", count: HD.games.length, window: {} }, works: HD.games
    });
  }
  function mark(works, set, key) { works.forEach(function (w) { w._diff = set.has(w[key]) ? "new" : ""; }); }
  if (HD && HD.base) {
    if (DS && DS.some(function (d) { return d.meta.generated_at === HD.built; })) {
      var fresh = new Set([].concat.apply([], HD.cats.map(function (c) { return c.works.map(function (w) { return w.name; }); })));
      DS.forEach(function (d) { mark(d.works, fresh, "콘텐츠명"); });
    }
    if (L && L.generated_at === HD.built) mark(L.works, new Set(HD.longIds), "번호");
  }
  // 홈에서 넘어온 주소: #카테고리 또는 #카테고리/작품 이름 또는 #카테고리/new
  window.EvalJump = function () {
    var a = location.hash.slice(1).split("/").map(function (x) { try { return decodeURIComponent(x); } catch (e) { return ""; } });
    return { cat: a[0] || "", isNew: a[1] === "new", q: a[1] && a[1] !== "new" ? a[1] : "" };
  };

  /* ---------- 지난 작품 (이번 달 어제까지 + 앞의 두 달) ----------
   * 공개일이 지나면 본 목록에서 빠지므로 build_past.py 가 따로 만든 파일에서 읽는다. 고를 때만 불러온다. */
  var now = new Date(), got = {};
  function ymOf(back) { var d = new Date(now.getFullYear(), now.getMonth() - back, 1); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2); }
  window.EvalPast = {
    now: ymOf(0),
    // 달 고르기: 공개 예정 전체 | 10월 11월 12월 1월 … (앞의 두 달 + 자료가 있는 앞으로의 달). 이번 달은 이미 나온 것까지 모두 보여 준다
    chipsHTML: function (cur, dates) {
      var ms = [ymOf(2), ymOf(1), ymOf(0)];
      dates.forEach(function (d) { d = String(d || "").replace(/\./g, "-").slice(0, 7); if (/^\d{4}-\d{2}$/.test(d) && d > ymOf(0) && ms.indexOf(d) < 0) ms.push(d); });
      function btn(ym, label) {
        return '<button type="button" class="pr' + (ym === cur ? " on" : "") + '" data-ym="' + ym + '" aria-pressed="' + (ym === cur) + '">' + label + "</button>";
      }
      return btn("", "공개 예정 전체") + '<span class="pr-group">' + ms.sort().map(function (m) { return btn(m, +m.slice(5) + "월"); }).join("") + "</span>";
    },
    load: function (file) {
      return got[file] = got[file] || new Promise(function (ok, no) {
        var s = document.createElement("script");
        s.src = file + "?d=" + ymOf(0) + "-" + now.getDate();
        s.onload = ok; s.onerror = function () { delete got[file]; no(new Error(file)); };
        document.head.appendChild(s);
      });
    }
  };
  // 공용 저장소가 연결되지 않았을 때 보여 주는 말
  window.EvalOffline = (window.LLE_CONFIG || {}).SUPABASE_URL ? "저장소에 연결되지 않았습니다. 새로고침해 주세요." : "연습용 화면이라 이 컴퓨터에만 저장됩니다";

  /* ---------- 국가·지역 묶음 ----------
   * 원본은 "예술의전당 콘서트홀, 서울 서초구"처럼 장소 문장이라 그대로는 고를 수 없다.
   * 국내는 권역, 해외는 나라로 묶는다. 여러 곳이면 모두에 들어간다. 원문은 상세에 그대로 보인다. */
  var HOME = [
    ["서울", /서울|코엑스|세종문화회관|예술의전당 콘서트홀/],
    ["경기·인천", /경기(?!장)|인천|고양|수원|성남|용인|부천|안양|킨텍스/],
    ["강원", /강원|강릉|평창/],
    ["충청", /충북|충남|충청|대전|세종시|청주|제천/],
    ["전라", /전북|전남|전라|전주|광주 |광주광역|국립광주/],
    ["경상", /부산|대구|울산|경북|경남|포항|통영|벡스코/],
    ["제주", /제주/]
  ];
  var AWAY = [
    ["미국", /미국/], ["일본", /일본|도쿄|오사카|교토|고베/], ["중국·홍콩", /중국|홍콩/],
    ["영국", /(?<!통)영국|잉글랜드|스코틀랜드|런던|트위크넘|에든버러|카디프/],
    ["독일", /독일/], ["프랑스", /프랑스|파리(?!아)/], ["이탈리아", /이탈리아|로마 /], ["스페인", /스페인/],
    ["그 밖의 유럽", /유럽|오스트리아|스위스|네덜란드|폴란드|포르투갈|아일랜드|더블린|덴마크|노르웨이|스웨덴|핀란드|에스토니아|슬로베니아|불가리아|모나코|벨기에|체코|헝가리|그리스|우크라이나/],
    ["중동", /사우디|카타르|UAE|아랍에미리트|두바이|바레인|튀르키예|서아시아/],
    ["그 밖의 아시아", /동아시아|동남아|^아시아|태국|싱가포르|베트남|말레이시아|인도|카자흐스탄|대만|필리핀/],
    ["호주", /호주/], ["캐나다", /캐나다/],
    ["그 밖의 나라", /멕시코|브라질|콜롬비아|아르헨티나|북중미|남미|모로코|아프리카|뉴질랜드/]
  ];
  var NONE = "정보 없음";
  function rawPlace(w) { return String(w.국가 || w.장소지역 || w.개최지 || w.원작국가 || "").trim(); }
  function places(w) {
    var s = rawPlace(w), out = [];
    if (!s || s === "-" || /^(미정|미상|미발표)/.test(s)) return [NONE];
    HOME.forEach(function (r) { if (r[1].test(s)) out.push(r[0]); });
    if (!out.length && /한국|대한민국|^국내/.test(s)) out.push("국내(지역 표시 없음)");
    AWAY.forEach(function (r) { if (r[1].test(s)) out.push(r[0]); });
    return out.length ? out : [NONE];
  }
  var HOME_ALL = HOME.map(function (r) { return r[0]; }).concat("국내(지역 표시 없음)");
  var AWAY_ALL = AWAY.map(function (r) { return r[0]; });
  // 필터에 걸리는 값: 각 지역 + 묶음("국내 전체"·"해외 전체")
  function placeKeys(w) {
    var p = w._places || (w._places = places(w)), keys = p.slice();
    if (p.some(function (x) { return HOME_ALL.indexOf(x) >= 0; })) keys.push("국내 전체");
    if (p.some(function (x) { return AWAY_ALL.indexOf(x) >= 0; })) keys.push("해외 전체");
    return keys;
  }
  function matches(w, set) { return placeKeys(w).some(function (k) { return set.has(k); }); }
  // 필터 목록 HTML: 작품이 있는 지역만, 개수와 함께
  function optionsHTML(works) {
    var n = {};
    works.forEach(function (w) { placeKeys(w).forEach(function (k) { n[k] = (n[k] || 0) + 1; }); });
    function opt(k, cls) {
      return n[k] ? '<label class="ms-opt' + (cls ? " " + cls : "") + '"><input type="checkbox" value="' + k + '" /> ' + k + ' <span class="ms-n">' + n[k].toLocaleString("ko") + "</span></label>" : "";
    }
    return opt("국내 전체", "top") + HOME_ALL.map(function (k) { return opt(k, "sub"); }).join("") +
      opt("해외 전체", "top") + AWAY_ALL.map(function (k) { return opt(k, "sub"); }).join("") + opt(NONE, "top");
  }
  function label(w) {
    var p = w._places || (w._places = places(w));
    if (p[0] === NONE) return "-";
    return p.slice(0, 2).map(function (x) { return x.indexOf("국내(") === 0 ? "국내" : x; }).join(", ") + (p.length > 2 ? " 외" : "");
  }
  window.EvalPlaces = { of: places, matches: matches, optionsHTML: optionsHTML, label: label, NONE: NONE };
})();
