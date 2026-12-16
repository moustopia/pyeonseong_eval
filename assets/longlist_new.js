/* =============================================================================
 *  롱리스트: 모은 작품 전체. 숏리스트(longlist_eval.js)와 같은 모양으로 보고 평가한다(2026-12-16 사용자 결정).
 *  데이터: window.LONGLIST (build_longlist.py 산출)
 *  - 점수는 넣는 즉시 저장된다. 숏리스트에 없는 작품은 네 항목을 모두 채우면 '숏리스트로 올리기'가 나타난다.
 *  - 그룹 탭 / 출처·세부·국가 다중선택 / 검색 / 정렬 / 30개씩 더 보기 / CSV 내보내기
 * ========================================================================== */
(function () {
  "use strict";

  var esc = (window.Eval && window.Eval.esc) || function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  };
  var CFG = window.LLE_CONFIG || {};
  var DATA = window.LONGLIST || { works: [], groups: [], summary: {}, generated_at: "", base: "", window: {} };
  var WORKS = DATA.works || [];
  var PAGE = 30;                 // 한 번에 보여 줄 개수

  // 다중선택 상태 — 빈 Set = 전체
  var srcSet = new Set(), catSet = new Set(), natSet = new Set(), monthSet = new Set();
  var state = { group: "전체", q: "", sortKey: "점수", sortDir: 1, shown: PAGE, open: {}, view: "all", period: "" };

  var promotedSet = new Set();     // 이미 Supabase shortlist 에 올라간 작품(제목)
  var promotedBy = {};             // 제목 → 올린 사람 표시명
  var ER = window.EvalRoles;
  var WORK_BY_ID = {};             // 번호 → work
  var GROUPS = window.EvalCats.LIST.slice();   // 편성 카테고리 탭 순서(그 밖에 있으면 뒤에)
  var CURRENT = WORKS, SC = window.EvalScores;
  function register(list) {
    list.forEach(function (w) {
      WORK_BY_ID[w.번호] = w;
      w._cat = window.EvalCats.of(w, w.구분);
      if (GROUPS.indexOf(w._cat) < 0) GROUPS.push(w._cat);
    });
  }
  function rescore(list) { list.forEach(function (w) { w._score = SC.total(w); }); }
  register(WORKS);
  SC.add(window.LONGLIST_DATASETS); SC.loadLocal(); rescore(WORKS);

  // 달 전환: "" = 공개 예정 전체, "2026-12" = 그 달 작품 모두(지난 작품 파일 + 본 목록)
  function setPeriod(ym) {
    function go(list) {
      WORKS = list; state.period = ym; state.shown = PAGE; state.open = {};
      monthSet.clear(); if (ym && ym < window.EvalPast.now && state.view === "new") state.view = "all";
      rebuildFilterOptions(); renderTabs(); render();
    }
    var mine = CURRENT.filter(function (w) { return !ym || w.공개월 === ym; });
    if (!ym || ym > window.EvalPast.now) return go(mine);
    document.getElementById("count").textContent = "불러오는 중…";
    Promise.all([window.EvalPast.load("past_longlist.js"), window.EvalPast.load("past_data.js")]).then(function () {
      if (!window.PAST_LONGLIST._ready) {
        register(window.PAST_LONGLIST); SC.add(window.PAST_DATASETS); rescore(window.PAST_LONGLIST); window.PAST_LONGLIST._ready = true;
      }
      go(window.PAST_LONGLIST.filter(function (w) { return w.공개월 === ym; }).concat(mine));
    }).catch(function () { render(); document.getElementById("count").textContent = "지난 작품을 불러오지 못했습니다. 새로고침해 주세요."; });
  }

  /* ---------- Supabase (평가 페이지와 동일 설정 공유) ---------- */
  var SB = null, sbEnabled = false;
  if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient) {
    try { SB = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); sbEnabled = true; } catch (e) { sbEnabled = false; }
  }

  // 롱리스트 구분 → 평가 페이지 카테고리 키 (숏리스트 데이터셋 key 와 일치시킴)
  function evalCategory(group) {
    switch (group) {
      case "영상": return "콘텐츠";
      case "공연": case "전시": return "공연전시";
      case "스포츠": return "스포츠";
      case "도서": return "도서";
      case "게임": return "게임";
      // 문화·축제 등 매핑되지 않은 그룹은 그룹명 그대로 전달 → 평가 페이지에서 해당 카테고리 탭 생성
      default: return group || "콘텐츠";
    }
  }
  // 날짜 문자열에서 시작일(선행 yyyy-mm[-dd]) 추출
  function startDate(s) {
    var m = String(s || "").match(/\d{4}[.\-]\d{1,2}(?:[.\-]\d{1,2})?/);
    return m ? m[0].replace(/\./g, "-") : "";
  }
  // 롱리스트 work → 평가 페이지 카테고리별 행(work) 형식으로 매핑
  function toEvalWork(w) {
    var cat = evalCategory(w.구분);
    var base = {
      콘텐츠명: (w.제목 || "").trim(), 편성카테고리: w._cat,
      국가: w.국가 || "", 장르: w.장르 || "", 공개일: w.공개일 || "",
      해시태그: w.해시태그 || "", URL: w.URL || "", 출처: w.출처 || "",
      _promoted: true, _promoted_src: w.출처 || ""
    };
    if (cat === "공연전시") {
      base.분류 = w.카테고리 || ""; base.형태장르 = w.장르 || "";
      base.장소지역 = w.국가 || ""; base.기간 = w.공개일 || ""; base.시작일 = startDate(w.공개일);
      base.주최기획 = w.감독 || ""; base.출연작가 = w.출연 || ""; base.개요 = w.줄거리 || "";
    } else if (cat === "스포츠") {
      base.종목 = w.카테고리 || ""; base.대회유형 = w.장르 || "";
      base.개최지 = w.국가 || ""; base.시작일 = startDate(w.공개일) || w.공개일 || "";
      base["세부/리그"] = ""; base.중계 = w.편성 || ""; base.주최 = w.감독 || "";
      base.주요참가 = w.출연 || ""; base.개요 = w.줄거리 || "";
    } else if (cat === "도서") {
      // 롱리스트 도서 행: 카테고리=분류, 장르=장르형태, 편성=출간형태, 공개일=출간일,
      //                  감독=출판사, 출연=저자·역자, 줄거리=개요
      base.분류 = w.카테고리 || ""; base.장르형태 = w.장르 || "";
      base.출간형태 = w.편성 || ""; base.출간일 = startDate(w.공개일) || w.공개일 || "";
      base.출판사 = w.감독 || ""; base.원작국가 = w.국가 || "";
      base.저자역자 = w.출연 || ""; base.개요 = w.줄거리 || "";
    } else {  // 콘텐츠 / 게임 / 기타 — 동일 컬럼 구성
      base.유형 = w.카테고리 || ""; base.세부유형 = "";
      base.플랫폼 = w.편성 || ""; base.감독 = w.감독 || "";
      base.출연진 = w.출연 || ""; base.줄거리 = w.줄거리 || "";
    }
    return { category: cat, content_name: base.콘텐츠명, work: base };
  }

  /* ---------- 유틸 ---------- */
  function uniqSorted(arr) {
    var seen = {}, out = [];
    arr.forEach(function (v) { v = (v || "").trim(); if (v && !seen[v]) { seen[v] = 1; out.push(v); } });
    return out.sort(function (a, b) { return a.localeCompare(b, "ko"); });
  }

  /* ---------- 필터/정렬 ---------- */
  function groupPool() {
    return state.group === "전체" ? WORKS : WORKS.filter(function (w) { return w._cat === state.group; });
  }
  // 이미 숏리스트에 있는지: AI 평가를 거쳐 자동으로 들어갔거나 사람이 올린 작품
  function inShort(w) { return !!SC.find(w) || promotedSet.has(SC.nameOf(w)); }
  // 내 평가 완료 = 네 항목을 모두 채움
  function isMine(w) { var cur = ER.current(); return !!cur && SC.full(SC.scoresOf(w, cur)) != null; }
  // 빠른 보기
  var VIEWS = [
    { key: "all", label: "모두", test: function () { return true; } },
    { key: "new", label: "이번에 새로 들어온 것", test: function (w) { return w._diff === "new"; } },
    { key: "none", label: "숏리스트에 없는 것", test: function (w) { return !inShort(w); } },
    { key: "todo", label: "내가 아직 평가 안 한 것", mine: true, test: function (w) { return !isMine(w); } },
    { key: "done", label: "내가 평가한 것", mine: true, test: function (w) { return isMine(w); } },
    { key: "up", label: "숏리스트에 올린 것", test: function (w) { return promotedSet.has(SC.nameOf(w)); } }
  ];
  function viewTest() { return VIEWS.filter(function (v) { return v.key === state.view; })[0].test; }
  function renderViews() {
    var base = applyFilters(true);
    document.getElementById("periods").innerHTML = window.EvalPast.chipsHTML(state.period, CURRENT.map(function (w) { return w.공개월; }));
    document.getElementById("quickViews").innerHTML = VIEWS.map(function (v) {
      if (state.period && state.period < window.EvalPast.now && v.key === "new") return "";
      var on = state.view === v.key;
      return '<button type="button" class="qv' + (on ? " on" : "") + '" data-view="' + v.key + '" aria-pressed="' + on + '">' + v.label +
        ' <span class="qv-n">' + base.filter(v.test).length.toLocaleString("ko") + "</span></button>";
    }).join("");
    var n = srcSet.size + catSet.size + natSet.size + monthSet.size;
    document.getElementById("filterN").textContent = n || "";
    document.getElementById("resetBtn").hidden = !(n || state.q || state.view !== "all");
    document.getElementById("f-sort").value = state.sortKey;
  }
  // 날짜 비교용: 일이 정해지지 않은 작품은 그 달의 맨 뒤, 날짜가 없으면 맨 끝
  function dayKey(w) {
    var m = String(w.공개일 || "").match(/(\d{4})[.\-](\d{1,2})(?:[.\-](\d{1,2}))?/);
    return m ? +m[1] * 10000 + +m[2] * 100 + (m[3] ? +m[3] : 99) : 99999999;
  }
  function dayCmp(a, b) { return dayKey(a) - dayKey(b); }
  function scoreCmp(a, b) { return (b._score == null ? -1 : b._score) - (a._score == null ? -1 : a._score); }
  function dayText(w) {
    var k = dayKey(w);
    if (k === 99999999) return "미정";
    var mm = Math.floor(k / 100) % 100, dd = k % 100;
    return dd === 99 ? mm + "월 (일 미정)" : mm + "/" + dd;
  }
  function applyFilters(anyView) {
    var inView = anyView === true ? null : viewTest();
    var q = state.q.trim().toLowerCase();
    var out = groupPool().filter(function (w) {
      if (inView && !inView(w)) return false;
      if (srcSet.size && !srcSet.has(sourceOf(w))) return false;
      if (catSet.size && !catSet.has(w.카테고리)) return false;
      if (natSet.size && !window.EvalPlaces.matches(w, natSet)) return false;
      if (monthSet.size && !monthSet.has(w.공개월)) return false;
      if (q) {
        var hay = (w.제목 + " " + w.출연 + " " + w.감독 + " " + w.줄거리 + " " + w.장르 + " " + (w.해시태그 || "")).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    if (state.sortKey) {
      var k = state.sortKey, dir = state.sortDir;
      out = out.slice().sort(function (a, b) {
        if (k === "점수") {   // 높은 순. 평가 전은 항상 뒤로, 점수가 같으면 공개일 빠른 순
          if (a._score == null || b._score == null) { if (a._score !== b._score) return a._score == null ? 1 : -1; }
          else if (a._score !== b._score) return b._score - a._score;
          return dayCmp(a, b) || window.EvalCats.byName(a.제목, b.제목);
        }
        if (k === "정렬일") return dayCmp(a, b) * dir || scoreCmp(a, b) || window.EvalCats.byName(a.제목, b.제목);   // 같은 날이면 점수 높은 순
        return window.EvalCats.byName(a.제목, b.제목) * dir;
      });
    }
    return out;
  }

  // 출처 4가지(소재 수집 구조: API · 크롤링 · 보도자료 + 발굴 단계의 웹 검색). 데이터의 출처·출처구분 값은 바꾸지 않는다.
  //  보도자료는 수집이 시작되면 출처 또는 출처구분에 "보도자료"가 들어온다. 그 전에는 0개로 보인다.
  var SOURCES = ["API", "크롤링", "보도자료", "웹 검색"];
  var API_SRC = /국립중앙도서관|KOPIS|KOBIS|TMDB|KMDb|Steam|서울 열린데이터|^culture_/;
  function sourceOf(w) {
    var src = String(w.출처 || "");
    if (/보도자료/.test(src + " " + (w.출처구분 || ""))) return "보도자료";
    if (w.출처구분 !== "수집") return "웹 검색";
    return API_SRC.test(src) ? "API" : "크롤링";   // 크롤링: 네이버·넷플릭스·티빙·디즈니+·알라딘 웹
  }

  /* ---------- 다중선택 (.ms — 평가 페이지와 동일 UX) ---------- */
  function buildPanel(panelId, values, labelFn) {
    document.getElementById(panelId).innerHTML = values.map(function (v) {
      var lbl = labelFn ? labelFn(v) : v;
      return '<label class="ms-opt"><input type="checkbox" value="' + esc(v) + '" /> ' + esc(lbl) + "</label>";
    }).join("");
  }
  // 현재 그룹 풀 기준으로 옵션 재구성(선택값 중 풀에 남은 것만 유지)
  function rebuildFilterOptions() {
    var pool = groupPool();
    buildPanel("ms-src-panel", SOURCES, function (v) { return v + " " + pool.filter(function (w) { return sourceOf(w) === v; }).length.toLocaleString("ko"); });
    buildPanel("ms-cat-panel", uniqSorted(pool.map(function (w) { return w.카테고리; })));
    document.getElementById("ms-nat-panel").innerHTML = window.EvalPlaces.optionsHTML(pool);
    buildPanel("ms-month-panel", uniqSorted(pool.map(function (w) { return w.공개월; })));
    pruneToPanel("ms-src-panel", srcSet); pruneToPanel("ms-cat-panel", catSet);
    pruneToPanel("ms-nat-panel", natSet); pruneToPanel("ms-month-panel", monthSet);
    syncPanelChecks("ms-src", srcSet); syncPanelChecks("ms-cat", catSet);
    syncPanelChecks("ms-nat", natSet); syncPanelChecks("ms-month", monthSet);
  }
  function pruneToPanel(panelId, set) {
    var avail = {};
    [].slice.call(document.getElementById(panelId).querySelectorAll("input")).forEach(function (c) { avail[c.value] = 1; });
    Array.from(set).forEach(function (v) { if (!avail[v]) set.delete(v); });
  }
  function syncPanelChecks(boxId, set) {
    var box = document.getElementById(boxId);
    [].slice.call(box.querySelectorAll("input[type=checkbox]")).forEach(function (c) { c.checked = set.has(c.value); });
    msLabel(boxId, set);
  }
  function msLabel(boxId, set) {
    var btn = document.getElementById(boxId + "-btn");
    btn.textContent = set.size === 0 ? "전체" : (set.size + "개 선택");
    btn.classList.toggle("on", set.size > 0);
  }
  function wireMS(boxId, set) {
    var box = document.getElementById(boxId);
    var btn = document.getElementById(boxId + "-btn");
    var panel = document.getElementById(boxId + "-panel");
    function open(o) { panel.hidden = !o; btn.setAttribute("aria-expanded", o ? "true" : "false"); }
    btn.addEventListener("click", function () { open(panel.hidden); });   // 클릭을 막지 않아야 다른 메뉴가 닫힌다
    box.addEventListener("keydown", function (e) { if (e.key === "Escape" && !panel.hidden) { open(false); btn.focus(); } });
    panel.addEventListener("change", function (e) {
      var c = e.target; if (!c || c.type !== "checkbox") return;
      if (c.checked) set.add(c.value); else set.delete(c.value);
      msLabel(boxId, set); state.shown = PAGE; render();
    });
    document.addEventListener("click", function (e) { if (!box.contains(e.target)) open(false); });
  }

  /* ---------- 그룹 탭 (.cat-tab — 다른 페이지와 동일) ---------- */
  function renderTabs() {
    var tabs = document.getElementById("grpTabs");
    var groups = GROUPS.map(function (g) { return { key: g, count: WORKS.filter(function (w) { return w._cat === g; }).length }; })
      .filter(function (g) { return g.count || g.key === state.group || window.EvalCats.LIST.indexOf(g.key) >= 0; });   // 목록 밖의 탭은 작품이 있을 때만
    var html = '<button type="button" class="cat-tab' + (state.group === "전체" ? " active" : "") +
      '" data-g="전체">전체 <span class="cat-n">' + WORKS.length + "</span></button>";
    groups.forEach(function (g) {
      html += '<button type="button" class="cat-tab' + (state.group === g.key ? " active" : "") +
        '" data-g="' + esc(g.key) + '">' + esc(g.key) + ' <span class="cat-n">' + g.count + "</span></button>";
    });
    tabs.innerHTML = html;
    [].slice.call(tabs.querySelectorAll(".cat-tab")).forEach(function (b) {
      b.addEventListener("click", function () {
        state.group = b.getAttribute("data-g"); state.shown = PAGE;
        rebuildFilterOptions(); renderTabs(); render();
      });
    });
  }

  /* ---------- 작품 한 줄 (숏리스트와 같은 .wk 구조) ---------- */
  function fmt2(n) { return n == null ? "–" : Number(n).toFixed(2); }
  function totalHTML(w) {
    var g = SC.ratings(w);
    if (g.total == null) return '<span class="wk-none">평가 전</span>';
    return fmt2(g.total) + '<span class="tot-sub">' + (g.human == null ? "AI만" :
      "<span>평가자 평균 " + fmt2(g.human) + "</span>" + (g.ai == null ? "" : "<span>AI " + fmt2(g.ai) + "</span>")) + "</span>";
  }
  function rowHTML(cls, who, sc) {
    return '<div class="mx-row ' + cls + '"><span class="mx-who">' + esc(who) + "</span>" +
      SC.AXES.map(function (a) { return '<span class="mx-v">' + (sc[a] == null || sc[a] === "" ? "–" : esc(sc[a])) + "</span>"; }).join("") +
      '<span class="mx-r">' + fmt2(SC.full(sc)) + "</span></div>";
  }
  function matrixHTML(w) {
    var cur = ER.current(), hit = SC.find(w);
    var html = '<div class="mx-row mx-head"><span></span>' + SC.AXES.map(function (a) { return '<span class="mx-v">' + a + "</span>"; }).join("") + '<span class="mx-r">평점</span></div>';
    if (hit) html += rowHTML("ai", "AI", hit).replace(/(<span class="mx-r">)[^<]*/, "$1" + fmt2(SC.score(hit.평점) != null ? hit.평점 : SC.full(hit)));
    SC.evaluators(w).forEach(function (id) { if (id !== cur && ER.canSee(id)) html += rowHTML(ER.group(id), ER.name(id), SC.scoresOf(w, id)); });
    if (!cur) return html + '<button type="button" class="mx-add" aria-label="' + esc(w.제목) + ' 평가">평가</button>';
    var sc = SC.scoresOf(w, cur);
    html += '<div class="mx-row mine"><span class="mx-who">내 점수</span>' + SC.AXES.map(function (a) {
      return '<span class="mx-v"><input class="score-in" type="number" min="0" max="10" step="0.5" inputmode="decimal" aria-label="' + esc(w.제목 + " " + a + " 점수") +
        '" data-a="' + a + '" value="' + esc(sc[a] == null ? "" : sc[a]) + '" /></span>';
    }).join("") + '<span class="mx-r">' + fmt2(SC.full(sc)) + "</span></div>" +
      '<label class="mx-note"><span>주관식 평가</span><textarea class="reason-in" rows="2" placeholder="자유롭게 적어 주세요" data-a="' + SC.NOTE + '">' + esc(SC.reasonsOf(w, cur)[SC.NOTE] || "") + "</textarea></label>";
    return html + '<div class="wk-up">' + upHTML(w) + "</div>";
  }
  // 숏리스트에 없는 작품만: 채우는 중이면 안내, 네 항목을 다 채우면 올리기 버튼
  function upHTML(w) {
    if (inShort(w) || w._past) return "";
    if (isMine(w)) return '<button type="button" class="btn up-btn">숏리스트로 올리기</button>';
    var sc = SC.scoresOf(w, ER.current());
    return SC.AXES.some(function (a) { return SC.score(sc[a]) != null; }) ? "<span>네 항목을 모두 채우면 숏리스트로 올릴 수 있습니다</span>" : "";
  }
  function reasonBlocks(text) {
    var out = "", re = /\[([^\]]+)\]\s*([\s\S]*?)(?=\s*\[[^\]]+\]|$)/g, m;
    text = String(text || "").trim();
    while ((m = re.exec(text))) out += '<div class="rsn-sec"><div class="rsn-label">' + esc(m[1].trim()) + '</div><div class="rsn-body">' + esc(m[2].trim()) + "</div></div>";
    return out || '<div class="rsn-body">' + esc(text) + "</div>";
  }
  function detailHTML(w) {
    var dl = "", cur = ER.current(), hit = SC.find(w), url = /^https?:\/\//i.test(String(w.URL || "")) ? w.URL : "", name = SC.nameOf(w);
    [["줄거리·개요", w.줄거리], ["출연·저자", w.출연], ["제작·주최", w.감독], ["세부", w.카테고리], ["장르·유형", w.장르], ["편성·형태", w.편성], ["국가·지역", w.국가], ["공개·개막", w.공개일],
      ["해시태그", w.해시태그], ["출처", w.출처]].forEach(function (r) { if (r[1]) dl += "<dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd>"; });
    if (url) dl += '<dt>링크</dt><dd><a href="' + esc(url) + '" target="_blank" rel="noopener">원문 보기</a></dd>';
    var html = '<dl class="dl">' + dl + "</dl>";
    if (hit && hit.평가사유) html += '<div class="dt-sec ai"><h4>AI 평가 이유</h4>' + reasonBlocks(hit.평가사유) + "</div>";
    SC.evaluators(w).forEach(function (id) {
      var rs = SC.reasonsOf(w, id), rows = [SC.NOTE].concat(SC.AXES).filter(function (a) { return rs[a]; });
      if (id === cur || !ER.canSee(id) || !rows.length) return;
      html += '<div class="dt-sec"><h4>' + esc(ER.name(id)) + " 평가</h4>" + rows.map(function (a) { return '<div class="rsn-sec"><div class="rsn-label">' + (a === SC.NOTE ? "주관식 평가" : a) + '</div><div class="rsn-body">' + esc(rs[a]) + "</div></div>"; }).join("") + "</div>";
    });
    if (cur) {
      var mine = SC.reasonsOf(w, cur);
      html += '<div class="dt-sec"><h4>항목별 이유 <small>쓰지 않아도 됩니다</small></h4><div class="rz-grid2">' + SC.AXES.map(function (a) {
        return '<label class="rz-row">' + a + '<textarea class="reason-in" rows="2" data-a="' + a + '">' + esc(mine[a] || "") + "</textarea></label>";
      }).join("") + "</div></div>";
    }
    if (promotedSet.has(name)) html += '<p class="dt-prom">롱리스트에서 올린 작품입니다' + (promotedBy[name] ? " (" + esc(promotedBy[name]) + ")" : "") + '. <button type="button" class="prom-down">숏리스트에서 내리기</button></p>';
    return html;
  }
  function workHTML(w) {
    var open = !!state.open[w.번호], id = w.번호;
    var meta = [w.카테고리, window.EvalPlaces.label(w), w.장르].filter(function (v, i, a) { return v && v !== "-" && v !== w._cat && a.indexOf(v) === i; });
    return '<article class="wk' + (isMine(w) ? " done" : "") + (open ? " open" : "") + '" data-id="' + id + '">' +
      '<div class="wk-total">' + totalHTML(w) + "</div>" +
      '<div class="wk-info"><h2><button type="button" class="wk-name" aria-expanded="' + open + '" aria-controls="detail-' + id + '">' + esc(w.제목 || "-") + "</button></h2>" +
        '<div class="wk-meta">' + (w._diff === "new" ? '<em class="tg new">신규</em>' : "") +
          '<em class="tg">' + esc(w._cat) + "</em>" + (inShort(w) ? '<em class="tg in">숏리스트</em>' : "") +
          "<b>" + esc(dayText(w)) + "</b>" + meta.map(function (v) { return "<span>" + esc(v) + "</span>"; }).join("") + "</div></div>" +
      '<div class="wk-mx">' + matrixHTML(w) + "</div>" +
      '<div class="wk-detail" id="detail-' + id + '"' + (open ? "" : " hidden") + ">" + (open ? detailHTML(w) : "") + "</div></article>";
  }

  /* ---------- 렌더 ---------- */
  var rowsEl = document.getElementById("rows"), order = [];   // 점수를 넣는 동안에는 줄이 움직이지 않게 다시 정렬하지 않는다
  function render() {
    order = applyFilters();
    rowsEl.innerHTML = order.slice(0, state.shown).map(workHTML).join("");
    var emptyEl = document.getElementById("empty");
    emptyEl.style.display = order.length ? "none" : "";
    emptyEl.textContent = !groupPool().length ? state.group + " 작품은 다음 수집부터 들어옵니다." :
      srcSet.size === 1 && srcSet.has("보도자료") ? "보도자료로 들어온 작품이 아직 없습니다." :
      state.view === "done" ? "아직 평가한 작품이 없습니다." : "조건에 맞는 작품이 없습니다.";
    document.getElementById("count").textContent = order.length.toLocaleString("ko") + "개";
    renderViews(); updateMore();
  }
  function updateMore() {
    var left = order.length - state.shown, btn = document.getElementById("moreBtn");
    btn.hidden = left <= 0;
    btn.textContent = Math.min(PAGE, left) + "개 더 보기 (남은 " + left.toLocaleString("ko") + "개)";
  }
  function showMore() {
    var from = state.shown; state.shown += PAGE;
    rowsEl.insertAdjacentHTML("beforeend", order.slice(from, state.shown).map(workHTML).join(""));
    updateMore();
  }
  function workOf(node) { var art = node.closest(".wk"); return art ? WORK_BY_ID[art.getAttribute("data-id")] : null; }
  function artOf(w) { return rowsEl.querySelector('.wk[data-id="' + w.번호 + '"]'); }
  function refreshRow(w) {   // 입력 칸은 그대로 두고 총점·평점·올리기 버튼만 바꾼다
    var art = artOf(w); if (!art) return;
    art.querySelector(".wk-total").innerHTML = totalHTML(w);
    art.classList.toggle("done", isMine(w));
    var r = art.querySelector(".mx-row.mine .mx-r"), up = art.querySelector(".wk-up");
    if (r) r.textContent = fmt2(SC.full(SC.scoresOf(w, ER.current())));
    if (up) up.innerHTML = upHTML(w);
  }
  function typing() { var a = document.activeElement; return !!(a && a.classList && (a.classList.contains("score-in") || a.classList.contains("reason-in"))); }
  function focusScore(w) { var art = artOf(w), x = art && art.querySelector(".score-in"); if (x) { x.focus(); x.select(); } }

  /* ---------- CSV (현재 필터 결과 전체) ---------- */
  function exportCSV() {
    var cols = ["번호", "구분", "카테고리", "제목", "총점", "국가", "공개일", "장르", "편성", "출연", "감독", "해시태그", "줄거리", "URL", "출처", "출처구분", "직전배포대비"];
    var rows = [cols.join(",")];
    applyFilters().forEach(function (w) {
      rows.push(cols.map(function (c) {
        var v = c === "직전배포대비" ? (w._diff === "new" ? "신규" : "기존")
              : c === "총점" ? (w._score == null ? "" : w._score.toFixed(2))
              : (w[c] == null ? "" : String(w[c]));
        if (/[",\n]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
        return v;
      }).join(","));
    });
    var blob = new Blob(["﻿" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "신규작품_롱리스트_" + (DATA.generated_at || "").replace(/[^\d]/g, "").slice(0, 8) + ".csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }

  function resetFilters() {
    srcSet.clear(); catSet.clear(); natSet.clear(); monthSet.clear();
    state.q = ""; state.sortKey = "점수"; state.sortDir = 1; state.shown = PAGE; state.view = "all";
    document.getElementById("f-q").value = "";
    rebuildFilterOptions(); render();
  }

  /* ---------- 저장 · 숏리스트 올리기 ---------- */
  var PRACTICE = !CFG.SUPABASE_URL;     // 연습용 화면: 저장소에 보내지 않고 이 브라우저에서만 흉내 낸다
  var toastTimer = null;
  function toast(text, kind) {
    var t = document.getElementById("toast");
    t.textContent = text; t.className = "toast show" + (kind ? " " + kind : "");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = "toast"; }, kind === "err" ? 6000 : 1800);
  }
  function need(res) { if (res.error) throw res.error; }
  var pending = {}, whyTouched = {};
  function evalRow(w) {
    var cur = ER.current(), name = SC.nameOf(w), sc = SC.scoresOf(w, cur), row;
    row = { content_name: name, evaluator: cur, evaluator_type: ER.group(cur), evaluator_name: ER.name(cur), scores: {}, updated_at: new Date().toISOString() };
    SC.AXES.forEach(function (a) { row.scores[a] = sc[a] == null || sc[a] === "" ? null : String(sc[a]); });
    if (whyTouched[name]) row.reasons = SC.reasonsOf(w, cur);   // 이유를 고쳤을 때만 보낸다(써 둔 이유가 지워지지 않게)
    return row;
  }
  function saveRow(row) { return SB.from("evaluations").upsert(row, { onConflict: "content_name,evaluator" }).then(need); }
  function schedule(w) {
    if (!sbEnabled) return;
    var name = SC.nameOf(w), row = evalRow(w);   // 저장하기 전에 로그아웃해도 넣은 사람 이름으로 남도록 지금 만든다
    if (pending[name]) clearTimeout(pending[name]);
    pending[name] = setTimeout(function () {
      delete pending[name];
      saveRow(row).then(function () { toast("저장됨"); }, function (e) { console.error("[점수 저장]", e); toast("저장하지 못했습니다. 인터넷 연결을 확인하고 점수를 다시 넣어 주세요.", "err"); });
    }, 800);
  }
  // 이미 올라간 작품 목록
  function fetchPromoted() {
    return SB.from("shortlist").select("content_name,promoted_by").then(function (res) {
      need(res); promotedSet = new Set(); promotedBy = {};
      (res.data || []).forEach(function (r) { var n = (r.content_name || "").trim(); promotedSet.add(n); if (r.promoted_by) promotedBy[n] = r.promoted_by; });
    }).catch(function (err) { console.warn("[shortlist] 목록 조회 실패:", err); });
  }
  // 점수를 먼저 저장하고 나서 올린다. 점수 없이 올라가는 일이 없게 한다
  function promote(w, btn) {
    if (!isMine(w) || inShort(w)) return;
    if (!sbEnabled && !PRACTICE) { toast(window.EvalOffline, "err"); return; }
    var cur = ER.current(), name = SC.nameOf(w), m = toEvalWork(w), by = ER.name(cur) + " (" + ER.label(cur) + ")", scored = false;
    m.work.콘텐츠명 = name;
    btn.disabled = true; btn.textContent = "올리는 중…";
    clearTimeout(pending[name]); delete pending[name];
    (PRACTICE ? Promise.resolve() : saveRow(evalRow(w)).then(function () {
      scored = true;
      return SB.from("shortlist").upsert({ content_name: name, category: m.category, work: m.work, promoted_by: by }, { onConflict: "content_name" }).then(need);
    })).then(function () {
      promotedSet.add(name); promotedBy[name] = by;
      redraw(w); renderViews();
      toast("숏리스트로 올렸습니다" + (PRACTICE ? " (연습용)" : ""));
    }).catch(function (err) {
      console.error("[숏리스트 올리기]", err);
      btn.disabled = false; btn.textContent = "숏리스트로 올리기";
      toast(scored ? "점수는 저장됐지만 올리지 못했습니다. 다시 눌러 주세요." : "저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.", "err");
    });
  }
  function redraw(w) { var art = artOf(w); if (!art) return; art.outerHTML = workHTML(w); artOf(w).querySelector(".wk-name").focus(); }
  // 숏리스트에서 내리기: 점수는 따로 저장돼 있어 그대로 남는다
  function demote(w) {
    var name = SC.nameOf(w);
    if (!sbEnabled && !PRACTICE) { toast(window.EvalOffline, "err"); return; }
    if (!window.confirm('"' + name + '"을(를) 숏리스트에서 내릴까요?\n롱리스트와 점수는 그대로 남습니다.')) return;
    (PRACTICE ? Promise.resolve() : SB.from("shortlist").delete().eq("content_name", name).then(need)).then(function () {
      promotedSet.delete(name); delete promotedBy[name];
      redraw(w); renderViews(); toast("숏리스트에서 내렸습니다");
    }).catch(function (err) { console.error("[shortlist] 내리기 실패:", err); toast("내리지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.", "err"); });
  }

  /* ---------- 로그인 ---------- */
  var afterLogin = null;
  function needLogin(then) { if (ER.current()) { then(); return; } afterLogin = then; ER.openLogin(); }
  function rescoreAll() { rescore(CURRENT); if (window.PAST_LONGLIST) rescore(window.PAST_LONGLIST); }

  function wireRows() {
    rowsEl.addEventListener("input", function (e) {
      var x = e.target, w = workOf(x), a = x.getAttribute("data-a"); if (!w || !a || !ER.current()) return;
      if (x.classList.contains("reason-in")) { whyTouched[SC.nameOf(w)] = true; SC.setMine(w, "reasons", a, x.value); schedule(w); return; }
      var bad = x.validity.badInput || (x.value !== "" && SC.score(x.value) == null);
      x.classList.toggle("invalid", bad); x.setAttribute("aria-invalid", bad);
      if (bad) { toast("점수는 0~10 사이로 넣어 주세요. 이 값은 저장되지 않았습니다.", "err"); return; }
      if (document.getElementById("toast").classList.contains("err")) document.getElementById("toast").className = "toast";   // 고쳤으면 오류 안내를 바로 치운다
      SC.setMine(w, "scores", a, x.value === "" ? null : x.value);
      rescoreAll(); refreshRow(w); renderViews(); schedule(w);
    });
    // 엔터: 다음 칸으로. 네 항목을 채워 올리기 버튼이 나오면 그 버튼으로 간다
    rowsEl.addEventListener("keydown", function (e) {
      var x = e.target; if (e.key !== "Enter" || !x.classList.contains("score-in")) return;
      e.preventDefault();
      var list = [].slice.call(rowsEl.querySelectorAll(".score-in, .up-btn")), i = list.indexOf(x);
      if (i === list.length - 1 && order.length > state.shown) { showMore(); list = [].slice.call(rowsEl.querySelectorAll(".score-in, .up-btn")); }
      var n = list[i + 1]; if (!n) { x.blur(); return; }
      n.focus(); if (n.select) n.select();
    });
    rowsEl.addEventListener("click", function (e) {
      var w = workOf(e.target); if (!w) return;
      if (e.target.closest(".mx-add")) { needLogin(function () { render(); focusScore(w); }); return; }
      var up = e.target.closest(".up-btn"); if (up) { promote(w, up); return; }
      if (e.target.closest(".prom-down")) { demote(w); return; }
      if (e.target.closest(".wk-mx, .wk-detail") || String(window.getSelection())) return;
      var art = artOf(w), box = art.querySelector(".wk-detail"), on = box.hidden;
      if (on) { state.open[w.번호] = true; box.innerHTML = detailHTML(w); } else delete state.open[w.번호];
      box.hidden = !on; art.classList.toggle("open", on); art.querySelector(".wk-name").setAttribute("aria-expanded", on);
    });
  }

  /* ---------- 부트 ---------- */
  function boot() {
    var s = DATA.summary || {};
    document.getElementById("meta").textContent = (s.total || WORKS.length).toLocaleString("ko") + "개 · " + (DATA.generated_at || "-") + " 기준";
    var foot = document.getElementById("genFoot");
    if (foot) foot.textContent = "신규 작품 롱리스트 · 입력 베이스 " + (DATA.base || "-") + " · 생성 " + (DATA.generated_at || "-");

    var j = window.EvalJump();   // 홈에서 카테고리를 누르고 들어온 경우
    if (window.EvalCats.LIST.indexOf(j.cat) >= 0) state.group = j.cat;
    if (j.isNew) state.view = "new";
    renderTabs();
    rebuildFilterOptions();
    wireMS("ms-src", srcSet); wireMS("ms-cat", catSet); wireMS("ms-nat", natSet); wireMS("ms-month", monthSet);
    render();

    var qIn = document.getElementById("f-q"), t;
    qIn.addEventListener("input", function () { clearTimeout(t); t = setTimeout(function () { state.q = qIn.value; state.shown = PAGE; render(); }, 180); });
    document.getElementById("quickViews").addEventListener("click", function (e) {
      var b = e.target.closest(".qv"); if (!b) return;
      var key = b.getAttribute("data-view"), go = function () { state.view = key; state.shown = PAGE; render(); };
      if (VIEWS.filter(function (v) { return v.key === key; })[0].mine) needLogin(go); else go();
    });
    document.getElementById("periods").addEventListener("click", function (e) {
      var b = e.target.closest(".pr"); if (b && b.getAttribute("data-ym") !== state.period) setPeriod(b.getAttribute("data-ym"));
    });
    document.getElementById("f-sort").addEventListener("change", function () { state.sortKey = this.value; state.sortDir = 1; state.shown = PAGE; render(); });
    var fb = document.getElementById("filterBtn");
    fb.addEventListener("click", function () { fb.setAttribute("aria-expanded", document.getElementById("filterbar").classList.toggle("open")); });
    document.getElementById("resetBtn").addEventListener("click", resetFilters);
    document.getElementById("exportBtn").addEventListener("click", exportCSV);

    document.getElementById("moreBtn").addEventListener("click", showMore);
    wireRows();

    // 위쪽 로그인 버튼으로 직접 여는 경우에는 이전에 하려던 동작을 잇지 않는다
    document.getElementById("authBtn").addEventListener("click", function () { afterLogin = null; }, true);
    ER.mountUI({ SB: SB, statusNote: function () { return ER.hidesOthers() ? "다른 평가자 점수는 평균으로만 보입니다" : ""; }, onChange: function (role) {
      if (!role && VIEWS.some(function (v) { return v.mine && v.key === state.view; })) state.view = "all";
      var then = afterLogin; afterLogin = null;
      rescoreAll(); if (role && then) then(); else render();
    } });
    if (sbEnabled) Promise.all([fetchPromoted(), SC.fetchAll(SB)]).then(function () { rescoreAll(); if (!typing()) render(); });
  }

  /* ---------- 접근 암호 게이트 (다른 페이지와 동일 규약 · 세션 공유) ---------- */
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h) + s.charCodeAt(i); h |= 0; } return String(h >>> 0); }
  var GATE_KEY = "lle_gate_v1";
  function setupGate() {
    var pw = CFG.SITE_PASSWORD || "";
    var gateBack = document.getElementById("gateBack");
    if (!pw) { gateBack.classList.add("hide"); boot(); return; }
    try { if (sessionStorage.getItem(GATE_KEY) === hash(pw)) { gateBack.classList.add("hide"); boot(); return; } } catch (e) {}
    var inp = document.getElementById("gatePw"), msg = document.getElementById("gateMsg");
    function tryGate() {
      if (inp.value === pw) {
        try { sessionStorage.setItem(GATE_KEY, hash(pw)); } catch (e) {}
        gateBack.classList.add("hide"); boot();
      } else { msg.textContent = "암호가 일치하지 않습니다."; inp.value = ""; inp.focus(); }
    }
    document.getElementById("gateBtn").addEventListener("click", tryGate);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") tryGate(); });
    inp.focus();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setupGate);
  else setupGate();
})();
