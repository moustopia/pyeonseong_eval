/* =============================================================================
 *  편성회의 Agent — 플랫폼별 편성 규칙 (2026-12-16)
 *  · 근거 문서: agent/00_평가자데이터/플랫폼별_편성기준_2026-12-16.md
 *  · 편성 점수 = 총점(평가자 평균 70% + AI 30%) + 자리 적합 가점. 점수가 높은 작품부터 가장 잘 맞는 자리에 넣는다.
 *  · 한 작품은 한 자리만. 그 주 메인 테마만 앱 필모그래피로 한 번 더 이어 간다.
 *  · 이 파일은 공개 저장소에 올라간다. 내부 지표(광고비·평균 조회수 등)는 적지 않는다.
 *  · 레코드의 `플랫폼`(넷플릭스·극장 등 작품 공개처)과 다른 값이다. 여기서는 `편성 자리(slot)`라고 부른다.
 * ========================================================================== */
(function () {
  "use strict";

  var PLATFORMS = [
    { id: "yt", name: "유튜브", sub: "LIFEPLUS TV",
      rule: "TALK에는 작품성을 인정받았거나 사람과 삶을 이야기할 수 있는 작품을 넣습니다. 큰 화제작이 공개되는 주에는 특집으로 다룹니다. 주중에 공개한 작품은 다음 주 월요일 HOT&NEW에, 애니·게임·전시는 딥다이브에 넣습니다." },
    { id: "ig", name: "인스타그램", sub: "@lifeplus_h",
      rule: "사람과 마음에 관한 이야기, 지금 가 볼 수 있는 곳을 고릅니다. 지방 행사는 뺍니다." },
    { id: "app", name: "트라이브", sub: "앱",
      rule: "읽고 저장할 작품을 고릅니다. 칼럼은 작품성, 필모그래피는 그 주 배우와 감독이 기준입니다." }
  ];

  var SLOTS = [
    { id: "yt_talk",  p: "yt",  name: "라플위클리 TALK", when: "금 11시", desc: "3MC 콘텐츠 큐레이션", min: 5, prefer: 6, carry: 8 },
    { id: "yt_hot",   p: "yt",  name: "라플위클리 HOT&NEW", when: "월 5시", desc: "신작·화제작, 인터뷰", monday: true },
    { id: "yt_deep",  p: "yt",  name: "라플위클리 딥다이브", when: "수 5시", desc: "애니·게임·아트의 과학", carry: 4 },
    { id: "yt_art",   p: "yt",  name: "UNLOCK ART", when: "", desc: "전시 쇼츠·미드폼" },
    { id: "ig_inside", p: "ig", name: "콘텐츠 인사이드", when: "", desc: "작품·인물 뒷이야기" },
    { id: "ig_issue", p: "ig",  name: "핫이슈", when: "", desc: "공연·행사 소식" },
    { id: "ig_field", p: "ig",  name: "현장 릴스", when: "", desc: "직접 가서 찍는 전시·행사" },
    { id: "app_trend", p: "app", name: "HOT&TREND", when: "목", desc: "필모그래피 카드뉴스" },
    { id: "app_spot", p: "app", name: "SPOTLIGHT", when: "목", desc: "신작 칼럼" },
    { id: "app_new",  p: "app", name: "NEW", when: "목", desc: "이번 주 신작 10", list: 10 }
  ];
  var BY = {}; SLOTS.forEach(function (s) { BY[s.id] = s; });
  var MIN = 5;          // 총점이 이보다 낮으면 편성하지 않고 빈자리로 둔다
  var CARRY = 2;        // 빈자리는 최근 2주 안에 시작한 작품까지 찾는다
  var CARRY_COST = 0.4; // 한 주 지날 때마다 빼는 점수
  // TALK(carry: 8)는 신작이라서 고르는 자리가 아니다. 공개가 지난 작품도 한 주에 0.1만 빼고, 비면 최근 8주까지 넓혀 채운다
  function lateCost(k) { return Math.min(k, CARRY) * CARRY_COST + Math.max(0, k - CARRY) * 0.1; }

  /* ---------- 작품 성격 읽기 ---------- */
  var CAPITAL = /서울|경기|인천|고양|성남|수원|과천|용인|파주|부천|일산|하남/;
  var LOCAL = /부산|대구|대전|광주|울산|세종|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주|강릉|화천|평창|제천|논산|포항|속초|태백|철원|여수|경주|전주|춘천|인제|홍천|대관령/;
  var KIDS = /키즈|유아|어린이|뽀로로|아기상어|브레드이발소|짱구|앵그리버드|하츄핑|핑크퐁|옥토넛|가족 애니|애니메이션\/가족|애니메이션, 가족/;
  var CONCERT_FILM = /LIVE VIEWING|라이브 ?뷰잉|공연 ?실황|콘서트 실황|인 시네마/i;
  var MIND = /심리|성격|감정|관계|불안|외로|고독|우정|사랑|이별|가족|죽음|상실|위로|행복|성장|자존|마음/;
  var SCI = /SF|과학|우주|인공지능|로봇|공룡|화석|외계|미래|양자|좀비|감염|바이러스|크리처|괴수|뇌과학|(^|[^A-Za-z])AI([^A-Za-z]|$)/;

  // 작품성 신호: 주요 영화제·시상식 이력이나 거장. "수상 이력 없음"처럼 부정하는 문장은 뺀다 (근거: 분석_라플위클리_선정안목_2026-12-16.md)
  var ACCLAIM = /(칸|베를린|베니스|선댄스|로카르노|토론토)(?![^.\n]{0,6}시리즈)[^.\n]{0,16}(수상|경쟁|초청|감독주간|심사위원)|국제영화제[^.\n]{0,16}(수상|경쟁|작품상)|황금(곰|종려|사자)|은사자상|(오스카|아카데미)[^.\n]{0,12}(수상|후보|감독|작품상|각본상|주연상)|에미상[^.\n]{0,16}수상|퓰리처상|노벨문학상|부커상|거장/;
  var MASTERS = /스필버그|리들리 스콧|크리스토퍼 놀란|고레에다|팀 버튼|구아다니노|핀처|그레타 거윅|폴 토마스 앤더슨|코엔|빌뇌브|박찬욱|봉준호|이창동|스코세이지|스콜세지|린클레이터|웨스 앤더슨|하마구치|이냐리투|파라디/;
  var REAL = /실화|실존 ?인물|전기 ?영화|회고록|실제 사건|사회 ?(문제|이슈|고발)|다큐멘터리/;
  function acclaimed(w) {
    if (MASTERS.test(s(w.감독))) return true;
    return [s(w.평가사유), s(w.줄거리), s(w.개요)].join("\n").split(/[.\n]/).some(function (x) { return ACCLAIM.test(x) && !/없|않|아니|미확인|불확실|기대|노린|노릴|역자|번역자|간접|중급 거장|가리킨다/.test(x); });
  }

  function s(v) { return v == null ? "" : String(v); }
  function n(v) { v = Number(v); return isNaN(v) ? 0 : v; }
  function people(w) { return [s(w.감독), s(w.출연진)].join(", ").replace(/미정|미상|미확인|정보 없음|-/g, "").replace(/[,\s]/g, ""); }

  function traits(it) {
    var w = it.w, where = [s(w.장소지역), s(w.개최지)].join(" ");
    var genre = [s(w.장르), s(w.형태장르), s(w.장르형태), s(w.세부유형)].join(" ");
    var story = [s(w.줄거리), s(w.개요)].join(" ");
    var type = s(w.유형 || w.분류 || w.종목);
    return {
      cat: it.분야, total: n(it.total), type: type, genre: genre, name: it.name,
      kids: KIDS.test([it.name, genre].join(" ")) || /아동/.test(type),
      ani: type === "애니메이션" || type === "만화" || /애니/.test(genre),
      game: type === "e스포츠" || it.분야 === "게임" || /게임/.test(genre),
      sci: SCI.test(genre + " " + it.name) || (it.분야 === "전시" && SCI.test(story)) || type === "과학",
      mind: ((story + " " + it.name).match(MIND) || [""])[0],
      acclaim: acclaimed(w), real: REAL.test(story + " " + genre),
      local: /[–—-]\s*(부산|대구|대전|광주|울산|세종|제주|전주|창원|천안|청주)/.test(it.name) || (!CAPITAL.test(where) && LOCAL.test(where)),
      concertFilm: CONCERT_FILM.test([it.name, genre, s(w.세부유형)].join(" ")),
      people: people(w).length > 1,
      korean: /한국|대한민국|국내/.test(s(w.국가)),
      english: /미국|영국|캐나다|호주/.test(s(w.국가)),
      musical: /뮤지컬/.test(genre + " " + it.name),
      buzz: n(w.화제성), uniq: n(w.독창성), near: n(w.근접성), reach: n(w.영향성),
      link: !!s(w.내부연계).replace(/없음|-/g, "").trim()
    };
  }

  /* ---------- 자리별 적합 가점. 맞지 않으면 null ---------- */
  function fit(slotId, t) {
    var b = 0, why = [];
    function add(v, text) { b += v; if (text) why.push(text); }
    var screen = t.cat === "영화" || t.cat === "OTT·드라마";
    if (t.concertFilm && slotId !== "ig_issue" && slotId !== "app_new") return null;

    if (slotId === "yt_talk") {
      if (!screen && t.cat !== "도서") return null;
      if (t.kids || t.type === "예능") return null;
      if (t.cat === "도서") { if (!/소설|에세이|인문|과학/.test(t.type)) return null; if (t.total < 6) return null; add(t.total < 7 ? -1 : -0.5, "책도 TALK에서 꾸준히 소개해 옴"); }
      // 3MC가 실제로 고른 작품의 공통점. 화제성·규모·신작 여부로는 더하지 않는다
      if (t.acclaim) add(1, "영화제·시상식에서 인정받았거나 거장의 작품");
      if (t.mind) add(0.4, "사람의 감정과 관계, 삶을 이야기할 수 있음");
      if (t.real) add(0.3, "실화나 사회 이야기를 다룸");
      else if (t.sci || t.ani || t.game) add(0.3, "과학·만화·게임으로 풀어낼 거리가 있음");
      if (!t.acclaim && !t.mind && !t.real && !t.sci && !t.ani && !t.game) add(-0.5);
    } else if (slotId === "yt_hot") {
      if (!(screen || t.musical || t.cat === "전시") || t.kids || t.local) return null;
      if (screen) add(0.5, "매주 신작을 소개하는 자리와 맞음");
      if (screen && t.buzz >= 8) add(0.4, "지금 가장 화제인 신작");
      if (t.musical) add(0.5, "뮤지컬은 배우·창작진 인터뷰로 자주 다룸");
      if (t.cat === "전시") add(-0.2, "큰 전시만 가끔 다룸");
      if (screen && t.english) add(0.4, "해외 배우·감독 인터뷰를 노릴 수 있음");
      else if (screen && t.people && t.buzz >= 7) add(0.3, "출연진 인터뷰를 노릴 수 있음");
      if (t.type === "예능" || t.type === "다큐멘터리") add(-0.6);
    } else if (slotId === "yt_deep") {
      if (t.kids || t.local) return null;
      if (t.ani) add(1, "애니·만화는 딥다이브에서 가장 자주 다룬 소재");
      else if (t.game) add(1, "게임은 딥다이브에서 자주 다룬 소재");
      else if (screen && t.sci) add(0.7, "과학으로 풀어낼 설정이 있음");
      else if (t.cat === "전시" && t.sci) add(0.8, "과학과 이어지는 전시");
      else if (t.cat === "전시") add(0.5, "전시는 애니 다음으로 딥다이브에서 자주 다룸");
      else if (t.type === "과학") add(0.2, "과학 신간");
      else return null;
    } else if (slotId === "yt_art") {
      if (t.cat !== "전시" || t.local) return null;
      add(0.6, "전시 전용 자리");
      if (t.uniq >= 6) add(0.3, "다른 곳에서 보기 어려운 전시");
    } else if (slotId === "ig_inside") {
      if (!(screen || t.cat === "도서") || t.kids) return null;
      if (t.cat === "도서" && !/소설|에세이|인문|자기계발|만화/.test(t.type)) return null;
      if (t.mind) add(0.7, "사람과 마음 이야기는 우리 릴스에서 반응이 컸음");
      if (t.ani) add(0.4, "캐릭터 이야기는 우리 릴스에서 반응이 컸음");
      if (screen && t.people) add(0.3, "배우·감독 뒷이야기를 만들 수 있음");
      if (t.type === "예능") add(0.4, "짧은 장면으로 나누기 좋음");
    } else if (slotId === "ig_issue") {
      if (t.local) return null;
      if (t.cat === "음악" || t.concertFilm) add(1, "공연·예매 소식은 피드에서 빠르게 전할 수 있음");
      else if (t.cat === "글로벌 이벤트") add(0.6, "지금 가 볼 수 있는 행사");
      else if (t.cat === "공연") add(0.4, "공연 소식");
      else if (t.cat === "스포츠" && /대한민국|한국|국가대표/.test(t.name)) add(-0.3, "대표팀 경기");
      else return null;
    } else if (slotId === "ig_field") {
      if (!(t.cat === "전시" || t.cat === "글로벌 이벤트") || t.local) return null;
      if (t.cat === "전시") add(0.6, "직접 가서 찍을 수 있는 전시");
      else add(0.2, "현장 그림이 나오는 행사");
      if (t.near >= 8) add(0.3, "가기 쉬운 곳");
    } else if (slotId === "app_trend") {
      if (!screen || !t.people || t.kids || t.ani || t.type === "다큐멘터리" || t.type === "예능") return null;
      add(0.4, "배우·감독의 다른 작품을 묶을 수 있음");
      if (t.korean) add(0.3, "국내 배우 필모그래피를 가장 많이 다룸");
    } else if (slotId === "app_spot") {
      if (t.kids || t.type === "예능") return null;
      if (t.cat === "영화") add(0.8, "칼럼은 개봉작이 중심");
      else if (t.cat === "OTT·드라마") add(-0.3, "시리즈 칼럼은 가끔만 다룸");
      else if (t.cat === "도서" && /만화/.test(t.type + t.genre)) add(0.2, "만화 칼럼을 꾸준히 실어 옴");   // 그 밖의 책은 신작 칼럼으로 다룬 적이 없다
      else return null;
      if (t.uniq >= 6) add(0.5, "독창성이 높아 해석할 거리가 있음");
    } else if (slotId === "app_new") {
      if (!screen || t.kids) return null;
    }
    if (t.link) add(0.5, "우리 행사·공간과 이어짐");
    return { bonus: Math.round(b * 100) / 100, why: why };
  }

  /* ---------- 주차: 월~일. 목요일이 속한 달의 주차로 센다(공식 편성안과 같은 방식) ---------- */
  function iso(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function plus(d, k) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + k); }
  function weekOf(date) {
    var mon = plus(date, -((date.getDay() + 6) % 7)), thu = plus(mon, 3), sun = plus(mon, 6);
    return { key: iso(mon), ym: iso(thu).slice(0, 7), no: Math.floor((thu.getDate() - 1) / 7) + 1, mon: mon, sun: sun,
      range: (mon.getMonth() + 1) + "." + mon.getDate() + "–" + (sun.getMonth() + 1) + "." + sun.getDate() };
  }
  function weeksOfMonth(ym) {
    var y = +ym.slice(0, 4), m = +ym.slice(5), out = [], d = new Date(y, m - 1, 1), wk;
    for (var i = -7; i < 38; i += 7) { wk = weekOf(plus(d, i)); if (wk.ym === ym) out.push(wk); }
    return out;
  }
  // 같은 행사·작품이 표기만 다르게 두 번 들어오는 것을 막는다: 연도·괄호·기호를 뗀 이름으로 비교
  function same(name) { var k = s(name).replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/20\d\d(-\d+)?/g, "").replace(/[^0-9A-Za-z가-힣]/g, "").toLowerCase(); return k || s(name); }
  function dayOf(str) { var m = s(str).match(/(\d{4})-(\d{1,2})-(\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }

  /* ---------- 편성 ----------
   * items: [{name, 분야, w, date, total}], weeks: 편성할 주(시간순), over: {"주|자리": {name}|{off:true}} */
  function build(items, weeks, over) {
    over = over || {};
    var byName = {}, pool = {}, used = {}, plan = {};
    var screens = {}; items.forEach(function (it) { if (it.분야 === "영화" || it.분야 === "OTT·드라마") screens[same(it.name)] = 1; });
    items.forEach(function (it) {
      var d = dayOf(it.date); if (!d || (it.분야 === "도서" && screens[same(it.name)])) return;   // 영화와 제목이 같은 원작·특별판은 영화에 양보
      if (byName[it.name] && n(byName[it.name].total) >= n(it.total)) return;   // 같은 이름이 두 번 있으면 높은 쪽만
      it.t = traits(it); it.wk = weekOf(d).key; byName[it.name] = it;
    });
    Object.keys(byName).forEach(function (k) { var it = byName[k]; (pool[it.wk] = pool[it.wk] || []).push(it); });
    Object.keys(over).forEach(function (k) { if (over[k].name) used[same(over[k].name)] = k; });

    function near(wk, carry) {   // 그 주에 시작한 작품 + 최근 2주 안에 시작한 작품(감점)
      var out = [];
      for (var b = 0; b <= carry; b++) (pool[iso(plus(wk.mon, -7 * b))] || []).forEach(function (it) { out.push({ it: it, late: b }); });
      return out;
    }
    function rate(slotId, c) {
      if (c.it.total == null) return null;
      var f = fit(slotId, c.it.t); if (!f) return null;
      var why = f.why.slice(); if (c.late) why.push(slotId === "yt_talk" ? c.late + "주 전에 공개했지만 TALK는 신작이 아니어도 소개함" : c.late + "주 전에 시작했지만 빈자리를 채울 만큼 점수가 높음");
      var cost = slotId === "yt_talk" ? c.late * 0.1 : lateCost(c.late), pre = false;
      if (BY[slotId].monday && dayOf(c.it.date).getDay() !== 1) {   // 월요일 자리: 주중 공개작은 다음 주 월요일이 제때다
        if (c.late === 0) { pre = true; cost = 0.6; why.push("공개 전에 먼저 소개"); }
        else { cost = (c.late - 1) * CARRY_COST; if (c.late === 1) { why.pop(); why.push("지난주 공개작을 다음 월요일에 바로 이어 다룸"); } }
      }
      if (slotId === "yt_deep" && c.late === 0 && c.it.t.buzz >= 8 && (c.it.분야 === "영화" || c.it.분야 === "OTT·드라마") && !c.it.t.ani) pre = true;   // 대작은 HOT&NEW·TALK 먼저, 딥다이브는 그 뒤에
      return { it: c.it, late: c.late, pre: pre, bonus: f.bonus, score: Math.round((c.it.total + f.bonus - cost) * 100) / 100, why: why };
    }
    function order(a, b) { return b.score - a.score || b.it.total - a.it.total || a.it.name.localeCompare(b.it.name, "ko"); }
    function ranked(wk, slotId) {
      return near(wk, BY[slotId].carry || CARRY).map(function (c) { return rate(slotId, c); }).filter(function (r) { return r && r.it.total >= (BY[slotId].min || MIN); }).sort(order);
    }

    weeks.forEach(function (wk) {
      var cells = plan[wk.key] = {};
      SLOTS.forEach(function (sl) {   // 사람이 정한 자리가 먼저
        var o = over[wk.key + "|" + sl.id]; if (!o) return;
        if (o.off) { cells[sl.id] = { off: true, manual: true }; return; }
        var it = byName[o.name]; if (!it) return;
        var f = fit(sl.id, it.t) || { bonus: 0, why: [] };
        cells[sl.id] = { it: it, bonus: f.bonus, score: Math.round((n(it.total) + f.bonus) * 100) / 100, why: f.why, manual: true };
      });
    });
    function free(r) { return !used[same(r.it.name)]; }
    function fill(wk, ids) {   // 이 주의 ids 자리를 점수 높은 조합부터 채운다
      var cells = plan[wk.key], pairs = [];
      ids.forEach(function (id) {
        var sl = BY[id]; if (cells[id] || sl.list) return;
        ranked(wk, id).forEach(function (r) { if (r.late <= CARRY && r.score >= (sl.prefer || 0) && !r.pre) pairs.push({ slot: id, r: r }); });
      });
      pairs.sort(function (a, b) { return order(a.r, b.r); });
      pairs.forEach(function (p) {
        if (cells[p.slot] || !free(p.r)) return;
        cells[p.slot] = p.r; used[same(p.r.it.name)] = wk.key + "|" + p.slot;
      });
      ids.forEach(function (id) {   // 비면 더 넓혀 찾는다: TALK·딥다이브는 지난 작품, HOT&NEW 는 그 주 공개 예정작
        if (!(BY[id].carry || BY[id].monday) || cells[id]) return;
        var r = ranked(wk, id).filter(free)[0];
        if (r) { cells[id] = r; used[same(r.it.name)] = wk.key + "|" + id; }
      });
    }
    // 0) TALK 대작 특집(사용자 결정 12/16): 그 주에 공개하는 영화·드라마 중 화제성 8 이상, 영향성 7 이상에서 가장 화제인 한 편.
    //    2주 연속 특집은 피한다. 붙어 있는 주끼리는 더 화제인 작품(같으면 편성 점수가 높은 쪽)을 남긴다
    function bigger(a, b) { return b.it.t.buzz - a.it.t.buzz || order(a, b); }
    var special = {};
    weeks.map(function (wk, i) {
      if (plan[wk.key].yt_talk) return null;
      var big = (pool[wk.key] || []).filter(function (it) { return (it.분야 === "영화" || it.분야 === "OTT·드라마") && it.t.buzz >= 8 && it.t.reach >= 7 && !used[same(it.name)]; })
        .map(function (it) { return rate("yt_talk", { it: it, late: 0 }); }).filter(function (r) { return r && r.it.total >= 6; }).sort(bigger)[0];
      return big ? { i: i, wk: wk, r: big } : null;
    }).filter(Boolean).sort(function (a, b) { return bigger(a.r, b.r); }).forEach(function (x) {
      if (special[x.i - 1] || special[x.i + 1]) return;
      special[x.i] = true; x.r.special = true; x.r.why = ["이번 주 가장 화제인 대작이라 특집으로 다룸"].concat(x.r.why);
      plan[x.wk.key].yt_talk = x.r; used[same(x.r.it.name)] = x.wk.key + "|yt_talk";
    });
    // 1) 라플위클리 세 자리를 모든 주에서 먼저 정한다(실제 편성도 유튜브 주제가 먼저 서고 앱이 따라간다)
    var LEAD = ["yt_talk", "yt_hot", "yt_deep"];
    weeks.forEach(function (wk) { fill(wk, LEAD); });
    // 2) 메인 테마를 정하고 나머지 자리를 채운다
    weeks.forEach(function (wk) {
      var cells = plan[wk.key], lead = LEAD.map(function (id) { return cells[id]; }).filter(function (c) { return c && c.it; });
      function weight(c) { return n(c.it.total) + (c.manual ? 100 : 0) - (c === cells.yt_deep ? 1 : 0) - (c.it.분야 === "도서" ? 1 : 0) - (c.it.분야 === "전시" ? 0.5 : 0); }
      lead.sort(function (a, b) { return weight(b) - weight(a); });
      var theme = lead[0] ? lead[0].it : null;
      cells.theme = theme; cells.sub = lead[1] ? lead[1].it : null;
      if (theme && !cells.app_trend) {   // 메인 테마만 앱 필모그래피로 한 번 더
        var tr = rate("app_trend", { it: theme, late: 0 });
        if (tr) { tr.linked = true; tr.why = ["이번 주 메인 테마를 앱으로 이어 감"].concat(tr.why); cells.app_trend = tr; }
      }
      fill(wk, SLOTS.map(function (s) { return s.id; }).filter(function (id) { return LEAD.indexOf(id) < 0; }));
      if (!cells.app_new) cells.app_new = { list: (pool[wk.key] || []).map(function (it) { return rate("app_new", { it: it, late: 0 }); }).filter(Boolean).sort(order).slice(0, BY.app_new.list) };
    });
    return { plan: plan, used: used, byName: byName, ranked: ranked, same: same };
  }

  window.PlatformPlan = { same: same, PLATFORMS: PLATFORMS, SLOTS: SLOTS, BY: BY, build: build, weekOf: weekOf, weeksOfMonth: weeksOfMonth, dayOf: dayOf, traits: traits, fit: fit, iso: iso };
})();
