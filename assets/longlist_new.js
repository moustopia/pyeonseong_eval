/* =============================================================================
 *  신규 작품 롱리스트 (평가 X) — 렌더 로직
 *  데이터: window.LONGLIST (build_longlist.py 산출)
 *  공통 컴포넌트(style.css / longlist_eval.css / common.js)를 그대로 사용해
 *  다른 페이지와 톤앤매너·레이아웃·버튼·게이트·다중선택 UX를 통일한다.
 *  - 그룹 탭 / 출처·카테고리·국가·공개월 다중선택 / 검색 / 제목·공개일 정렬
 *  - 행 클릭 → 상세 펼침(detail-grid) / 페이지네이션 / CSV 내보내기
 * ========================================================================== */
(function () {
  "use strict";

  var esc = (window.Eval && window.Eval.esc) || function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  };
  var CFG = window.LLE_CONFIG || {};
  var DATA = window.LONGLIST || { works: [], groups: [], summary: {}, generated_at: "", base: "", window: {} };
  var WORKS = DATA.works || [];
  var PAGE_SIZE = 50;

  // 다중선택 상태 — 빈 Set = 전체
  var srcSet = new Set(), catSet = new Set(), natSet = new Set(), monthSet = new Set();
  var state = { group: "전체", q: "", sortKey: "점수", sortDir: 1, page: 1, open: {}, view: "all", period: "" };

  // 숏리스트 올리기 상태
  var selSet = new Set();          // 선택된 작품(번호)
  var promotedSet = new Set();     // 이미 Supabase shortlist 에 올라간 작품(제목)
  var promotedBy = {};             // 제목 → 올린 사람 표시명
  var ER = window.EvalRoles;
  var WORK_BY_ID = {};             // 번호 → work
  var GROUPS = window.EvalCats.LIST.slice();   // 편성 카테고리 탭 순서(8개 + 그 밖에 있으면 뒤에)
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
      WORKS = list; state.period = ym; state.page = 1; state.open = {}; selSet.clear();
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
  // 빠른 보기
  var VIEWS = [
    { key: "all", label: "모두", test: function () { return true; } },
    { key: "new", label: "이번에 새로 들어온 것", test: function (w) { return w._diff === "new"; } },
    { key: "none", label: "아직 평가 전", test: function (w) { return w._score == null; } },
    { key: "web", label: "웹 검색으로 찾은 것", test: function (w) { return sourceOf(w) === "웹 검색"; } },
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
      msLabel(boxId, set); state.page = 1; render();
    });
    document.addEventListener("click", function (e) { if (!box.contains(e.target)) open(false); });
  }

  /* ---------- 그룹 탭 (.cat-tab — 다른 페이지와 동일) ---------- */
  function renderTabs() {
    var tabs = document.getElementById("grpTabs");
    var groups = GROUPS.map(function (g) { return { key: g, count: WORKS.filter(function (w) { return w._cat === g; }).length }; })
      .filter(function (g) { return g.count || g.key === state.group || window.EvalCats.LIST.indexOf(g.key) >= 0; });   // 8개 밖의 탭은 작품이 있을 때만
    var html = '<button type="button" class="cat-tab' + (state.group === "전체" ? " active" : "") +
      '" data-g="전체">전체 <span class="cat-n">' + WORKS.length + "</span></button>";
    groups.forEach(function (g) {
      html += '<button type="button" class="cat-tab' + (state.group === g.key ? " active" : "") +
        '" data-g="' + esc(g.key) + '">' + esc(g.key) + ' <span class="cat-n">' + g.count + "</span></button>";
    });
    tabs.innerHTML = html;
    [].slice.call(tabs.querySelectorAll(".cat-tab")).forEach(function (b) {
      b.addEventListener("click", function () {
        state.group = b.getAttribute("data-g"); state.page = 1;
        rebuildFilterOptions(); renderTabs(); render();
      });
    });
  }

  /* ---------- 행 상세 (공통 .detail-grid / .kv / .cast-list) ---------- */
  function detailHTML(w) {
    var kv = "";
    function row(label, val) { if (val) kv += "<dt>" + esc(label) + "</dt><dd>" + esc(val) + "</dd>"; }
    row("카테고리", w.카테고리);
    row("국가·지역", w.국가);
    row("공개·개막", w.공개일);
    row("장르·유형", w.장르);
    row("편성·형태", w.편성);
    row("제작·주최", w.감독);
    row("출처", w.출처);
    if (w.URL) kv += '<dt>링크</dt><dd><a href="' + esc(w.URL) + '" target="_blank" rel="noopener">바로가기 ↗</a></dd>';

    var cast = String(w.출연 || "").split(/[,/·]| - /).map(function (s) { return s.trim(); }).filter(Boolean);
    var castHTML = cast.length
      ? '<div class="cast-list">' + cast.map(function (c) { return "<span>" + esc(c) + "</span>"; }).join("") + "</div>"
      : '<span class="muted-note">출연·참여 정보 없음</span>';

    var tags = String(w.해시태그 || "").split(/[\s,#]+/).filter(Boolean);
    var tagHTML = tags.length
      ? '<h4>해시태그</h4><div class="tag-chips">' + tags.map(function (t) { return "<span>#" + esc(t) + "</span>"; }).join("") + "</div>"
      : "";

    return '<div class="detail-inner"><div class="detail-grid">' +
      '<div><h4>줄거리·개요</h4><p class="synopsis">' + esc(w.줄거리 || "정보 없음") + "</p>" +
      "<h4>출연·참여·저자</h4>" + castHTML + tagHTML + "</div>" +
      '<div><h4>기본 정보</h4><dl class="kv">' + kv + "</dl></div>" +
      "</div></div>";
  }

  function renderSortArrows() {
    [].slice.call(document.querySelectorAll("[data-arw]")).forEach(function (el) {
      var k = el.getAttribute("data-arw");
      el.textContent = state.sortKey === k ? ((state.sortDir === 1) === (k !== "점수") ? "▲" : "▼") : "";
    });
  }

  /* ---------- 렌더 ---------- */
  function render() {
    var filtered = applyFilters();
    var total = filtered.length;
    var pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * PAGE_SIZE;
    var slice = filtered.slice(start, start + PAGE_SIZE);

    var tbody = document.getElementById("rows");
    var emptyEl = document.getElementById("empty");
    emptyEl.style.display = total ? "none" : "";
    emptyEl.textContent = groupPool().length ? (srcSet.size === 1 && srcSet.has("보도자료") ? "보도자료 수집은 준비 중입니다." : "조건에 맞는 작품이 없습니다.") : state.group + " 작품은 다음 수집부터 들어옵니다.";

    // 화면 폭에 따라 숨은 칸은 빼고 센다(안 빼면 펼쳤을 때 표가 좁아진다)
    var span = [].filter.call(document.querySelectorAll("table.long th"), function (th) { return th.offsetWidth; }).length || 10;
    var html = "";
    slice.forEach(function (w, n) {
      var id = w.번호;
      var isOpen = !!state.open[id];
      var isFresh = w._diff === "new";            // 직전 배포에 없던 신규 항목(배포 원칙 2)
      var gcls = "gp";
      var pid = SC.nameOf(w);
      var isProm = promotedSet.has(pid);
      var isSel = selSet.has(id);
      var selCell = w._past ? '<td class="c-sel"></td>' : isProm
        ? '<td class="c-sel"><button type="button" class="prom-chip" data-id="' + id + '" title="' + esc((promotedBy[pid] ? promotedBy[pid] + " 올림 · " : "") + "클릭하면 숏리스트에서 내립니다") + '">올림 ✕</button>' +
            (promotedBy[pid] ? '<span class="prom-by">' + esc(promotedBy[pid]) + "</span>" : "") + "</td>"
        : '<td class="c-sel"><input type="checkbox" class="row-sel" aria-label="' + esc(pid) + ' 선택" data-id="' + id + '"' + (isSel ? " checked" : "") + " /></td>";
      html += '<tr class="row' + (isOpen ? " open" : "") + (isProm ? " promoted" : "") + '" data-id="' + id + '">' +
        selCell +
        '<td class="c-no">' + (start + n + 1) + "</td>" +
        '<td class="c-grp"><span class="' + esc(gcls) + '">' + esc(w._cat || "-") + "</span></td>" +
        '<td class="c-cat t-cat">' + esc(w.카테고리 || "-") + "</td>" +
        '<td class="c-title t-title"><button type="button" class="t-btn" aria-expanded="' + isOpen + '">' + esc(w.제목 || "-") + "</button>" +
          (isFresh ? '<span class="new-badge" title="직전 배포에 없던 신규 항목">신규</span>' : "") + "</td>" +
        '<td class="c-score">' + (w._score == null ? '<span class="none">평가 전</span>' : w._score.toFixed(2)) + "</td>" +
        '<td class="c-nat">' + esc(window.EvalPlaces.label(w)) + "</td>" +
        '<td class="c-date">' + esc(dayText(w)) + "</td>" +
        '<td class="c-genre">' + esc(w.장르 || "-") + "</td>" +
        '<td class="c-src"><span class="src-tag">' + sourceOf(w) + "</span></td>" +
        "</tr>";
      if (isOpen) html += '<tr class="detail"><td colspan="' + span + '">' + detailHTML(w) + "</td></tr>";
    });
    tbody.innerHTML = html;
    document.querySelector("table.long").classList.toggle("no-sel", !!state.period && state.period < window.EvalPast.now);

    [].slice.call(tbody.querySelectorAll("tr.row")).forEach(function (tr) {
      tr.addEventListener("click", function (e) {
        if (e.target.closest && e.target.closest(".c-sel")) return;  // 체크박스 칸 클릭은 상세 토글 제외
        var id = tr.getAttribute("data-id");
        var byTitle = document.activeElement && document.activeElement.className === "t-btn";
        state.open[id] = !state.open[id];
        render();
        if (byTitle) { var again = tbody.querySelector('tr.row[data-id="' + id + '"] .t-btn'); if (again) again.focus(); }
      });
    });
    // 행 선택 체크박스 (상세 토글과 분리)
    [].slice.call(tbody.querySelectorAll("input.row-sel")).forEach(function (cb) {
      cb.addEventListener("click", function (e) { e.stopPropagation(); });
      cb.addEventListener("change", function () {
        var id = +cb.getAttribute("data-id");
        if (cb.checked) selSet.add(id); else selSet.delete(id);
        syncSelAll(slice);
        updatePromoteBar();
      });
    });
    // '올림 ✕' 버튼 → 숏리스트에서 내리기
    [].slice.call(tbody.querySelectorAll("button.prom-chip")).forEach(function (b) {
      b.addEventListener("click", function (e) { e.stopPropagation(); doDemote(+b.getAttribute("data-id")); });
    });
    syncSelAll(slice);
    updatePromoteBar();

    document.getElementById("count").textContent = total.toLocaleString("ko") + "개";
    renderViews();
    renderSortArrows();
    renderPager(total, pages, start, slice.length);
  }

  // 현재 페이지의 '올리기 가능'(미등록) 행 기준으로 전체선택 체크 상태 동기화
  function syncSelAll(slice) {
    var box = document.getElementById("selAll");
    if (!box) return;
    var selectable = slice.filter(function (w) { return !w._past && !promotedSet.has(SC.nameOf(w)); });
    var chosen = selectable.filter(function (w) { return selSet.has(w.번호); });
    box.checked = selectable.length > 0 && chosen.length === selectable.length;
    box.indeterminate = chosen.length > 0 && chosen.length < selectable.length;
  }

  function renderPager(total, pages, start, shown) {
    var pager = document.getElementById("pager");
    if (total <= PAGE_SIZE) {
      pager.innerHTML = total ? '<span class="pg-info">전체 ' + total.toLocaleString("ko") + "건</span>" : "";
      return;
    }
    var from = total ? start + 1 : 0, to = start + shown;
    pager.innerHTML =
      '<button class="btn ghost" id="pgPrev" type="button"' + (state.page <= 1 ? " disabled" : "") + ">← 이전</button>" +
      '<span class="pg-info">' + from.toLocaleString("ko") + "–" + to.toLocaleString("ko") +
      " / 전체 " + total.toLocaleString("ko") + "건 · " + state.page + "/" + pages + " 쪽</span>" +
      '<button class="btn ghost" id="pgNext" type="button"' + (state.page >= pages ? " disabled" : "") + ">다음 →</button>";
    var prev = document.getElementById("pgPrev"), next = document.getElementById("pgNext");
    if (prev) prev.addEventListener("click", function () { if (state.page > 1) { state.page--; window.scrollTo(0, 0); render(); } });
    if (next) next.addEventListener("click", function () { if (state.page < pages) { state.page++; window.scrollTo(0, 0); render(); } });
  }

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
    state.q = ""; state.sortKey = "점수"; state.sortDir = 1; state.page = 1; state.view = "all";
    document.getElementById("f-q").value = "";
    rebuildFilterOptions(); render();
  }

  /* ---------- 숏리스트 올리기 ---------- */
  function setPbStatus(text, kind) {
    var el = document.getElementById("pbStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = "pb-status" + (kind ? " " + kind : "");
  }
  function updatePromoteBar() {
    var n = selSet.size;
    var cnt = document.getElementById("pbCount");
    var btn = document.getElementById("promoteBtn");
    document.getElementById("promoteBar").hidden = !!state.period && state.period < window.EvalPast.now;   // 지난 작품은 올리지 않는다
    if (cnt) cnt.textContent = n ? (n.toLocaleString("ko") + "개 선택") : "올릴 작품을 골라 주세요";
    document.getElementById("promoteBar").classList.toggle("on", n > 0);
    if (btn) btn.disabled = n === 0 || !(sbEnabled || PRACTICE);
  }
  // 이미 올라간 작품 목록을 Supabase 에서 가져와 표시(중복 등록 방지)
  function fetchPromoted() {
    if (!sbEnabled) return Promise.resolve();
    return SB.from("shortlist").select("content_name,promoted_by").then(function (res) {
      if (res.error) throw res.error;
      promotedSet = new Set((res.data || []).map(function (r) { return (r.content_name || "").trim(); }));
      promotedBy = {};
      (res.data || []).forEach(function (r) { if (r.promoted_by) promotedBy[(r.content_name || "").trim()] = r.promoted_by; });
    }).catch(function (err) {
      console.warn("[shortlist] 목록 조회 실패:", err);
    });
  }
  function promoterLabel() {
    var cur = ER && ER.current();
    return cur ? ER.name(cur) + " (" + ER.groupLabel(ER.group(cur)) + " · " + ER.label(cur) + ")" : "";
  }
  /* 점수를 매기고 올리기: 고른 작품마다 네 항목을 모두 채워야 올라간다 (2026-12-16 사용자 결정) */
  var PRACTICE = !CFG.SUPABASE_URL;     // 연습용 화면: 저장소에 보내지 않고 이 브라우저에서만 흉내 낸다
  var draft = {};                       // 창을 닫아도 남겨 두는 입력값 { 번호: {축: 값} }
  var dlg = document.getElementById("scoreDlg"), dlgMsg = document.getElementById("sdMsg"), dlgGo = document.getElementById("sdGo");
  // 고른 작품. 같은 작품이 두 줄로 들어와 있으면 한 번만 매긴다
  function picked() {
    var seen = {};
    return Array.from(selSet).map(function (id) { return WORK_BY_ID[id]; }).filter(function (w) {
      if (!w) return false;
      var n = SC.nameOf(w); if (seen[n]) return false; seen[n] = 1; return true;
    });
  }
  function doPromote() {
    if (!sbEnabled && !PRACTICE) { setPbStatus(window.EvalOffline, "err"); return; }
    if (!selSet.size) return;
    if (!ER.current()) { wantScore = true; ER.openLogin(); return; }
    openScore();
  }
  var wantScore = false;                // 로그인하면 이어서 점수 창을 연다
  function openScore() {
    var list = picked();
    document.getElementById("sdList").innerHTML = list.map(function (w) {
      var d = draft[w.번호] = draft[w.번호] || SC.mine(w);
      return '<fieldset class="sd-item" data-id="' + w.번호 + '"><legend>' + esc(w.제목) + '</legend><p class="sd-meta">' + esc(w._cat) + " " + esc(dayText(w)) + "</p>" +
        '<div class="sd-axes">' + SC.AXES.map(function (a) {
          return "<label><span>" + a + '</span><input class="score-in" type="number" min="0" max="10" step="0.5" inputmode="decimal" autocomplete="off" data-a="' + a + '" value="' + esc(d[a] == null ? "" : d[a]) + '" /></label>';
        }).join("") + '<span class="sd-avg"><span>내 평점</span><b></b></span></div></fieldset>';
    }).join("");
    dlgMsg.className = "sd-msg";
    checkScore();
    if (!dlg.open) dlg.showModal();
    var first = [].filter.call(dlg.querySelectorAll(".score-in"), function (x) { return x.value === ""; })[0] || dlg.querySelector(".score-in");
    if (first) first.focus();
  }
  // 작품마다 네 칸이 모두 0~10이면 완료. 하나라도 덜 채우면 올리기 버튼이 눌리지 않는다
  function checkScore() {
    var left = 0, bad = 0, items = dlg.querySelectorAll(".sd-item");
    [].forEach.call(items, function (f) {
      var sum = 0, ok = 0, d = draft[f.getAttribute("data-id")];
      [].forEach.call(f.querySelectorAll(".score-in"), function (x) {
        var v = SC.score(x.value), wrong = !x.validity.valid && x.validity.badInput || x.value !== "" && v == null;
        x.classList.toggle("invalid", wrong); x.setAttribute("aria-invalid", wrong);
        if (wrong) bad++;
        d[x.getAttribute("data-a")] = wrong || v == null ? null : String(x.value);
        if (v != null) { sum += v; ok++; }
      });
      f.classList.toggle("done", ok === 4);
      f.querySelector(".sd-avg b").textContent = ok === 4 ? (sum / 4).toFixed(2) : "–";
      if (ok < 4) left++;
    });
    dlgGo.disabled = left > 0 || !items.length;
    dlgGo.textContent = items.length > 1 ? items.length + "개 숏리스트로 올리기" : "숏리스트로 올리기";
    dlgMsg.className = "sd-msg" + (bad ? " err" : "");
    dlgMsg.textContent = bad ? "점수는 0부터 10 사이로 넣어 주세요." : left ? (items.length > 1 ? "네 항목을 다 채우지 않은 작품이 " + left + "개 남았습니다." : "네 항목을 모두 채우면 올릴 수 있습니다.") : "";
  }
  function submitScore() {
    checkScore();
    if (dlgGo.disabled) return;
    var cur = ER.current(), now = new Date().toISOString();
    if (!cur) return;
    var evals = [], rows = [];
    picked().forEach(function (w) {
      var name = SC.nameOf(w), m = toEvalWork(w), sc = {};
      SC.AXES.forEach(function (a) { sc[a] = draft[w.번호][a]; });
      m.work.콘텐츠명 = name;
      // reasons 는 보내지 않는다. 이미 써 둔 평가사유가 지워지지 않게 하기 위함
      evals.push({ content_name: name, evaluator: cur, evaluator_type: ER.group(cur), evaluator_name: ER.name(cur), scores: sc, updated_at: now });
      rows.push({ content_name: name, category: m.category, work: m.work, promoted_by: promoterLabel() });
    });
    dlgGo.disabled = true; dlgMsg.className = "sd-msg"; dlgMsg.textContent = "올리는 중…";
    function need(res) { if (res.error) throw res.error; }
    // 점수를 먼저 저장하고 나서 올린다. 점수 없이 올라가는 일이 없게 한다
    var scored = false;
    var saved = PRACTICE ? Promise.resolve() :
      SB.from("evaluations").upsert(evals, { onConflict: "content_name,evaluator" }).then(need).then(function () {
        scored = true;
        return SB.from("shortlist").upsert(rows, { onConflict: "content_name" }).then(need);
      });
    saved.then(function () {
      evals.forEach(function (e) { SC.setMine(e.content_name, e.scores); });
      rows.forEach(function (r) { promotedSet.add(r.content_name); promotedBy[r.content_name] = r.promoted_by; });
      picked().forEach(function (w) { delete draft[w.번호]; });
      selSet.clear(); rescore(CURRENT); dlg.close(); render();
      setPbStatus(rows.length.toLocaleString("ko") + "개를 점수와 함께 올렸습니다" + (PRACTICE ? " (연습용이라 실제로는 저장되지 않음)" : ""), "ok");
    }).catch(function (err) {
      console.error("[숏리스트 올리기] 저장 실패:", err);
      dlgGo.disabled = false; dlgMsg.className = "sd-msg err";
      dlgMsg.textContent = scored ? "점수는 저장됐지만 숏리스트로 올리지 못했습니다. 다시 눌러 주세요." : "저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 입력한 점수는 그대로 있습니다.";
    });
  }

  // 숏리스트에서 내리기(해당 작품 행 삭제) — 점수 데이터(evaluations)는 별도 테이블이라 건드리지 않음
  function doDemote(id) {
    if (!sbEnabled && !PRACTICE) { setPbStatus(window.EvalOffline, "err"); return; }
    var w = WORK_BY_ID[id];
    if (!w) return;
    var name = SC.nameOf(w);
    if (!name) return;
    if (PRACTICE) { promotedSet.delete(name); render(); return; }
    if (!window.confirm('"' + name + '" 을(를) 숏리스트에서 내릴까요?\n(롱리스트에는 그대로 남고, 평가 페이지에서 제외됩니다)')) return;
    setPbStatus("내리는 중…");
    SB.from("shortlist").delete().eq("content_name", name).then(function (res) {
      if (res.error) throw res.error;
      promotedSet.delete(name);
      selSet.delete(id);
      setPbStatus('"' + name + '" 을(를) 내렸습니다 ✓', "ok");
      render();
    }).catch(function (err) {
      console.error("[shortlist] 내리기 실패:", err);
      setPbStatus("내리기 실패 — " + (err.message || "네트워크/권한 확인"), "err");
    });
  }

  /* ---------- 부트 ---------- */
  function boot() {
    var s = DATA.summary || {};
    document.getElementById("meta").textContent = (s.total || WORKS.length).toLocaleString("ko") + "개 · " + (DATA.generated_at || "-") + " 기준";
    var foot = document.getElementById("genFoot");
    if (foot) foot.textContent = "신규 작품 롱리스트 · 입력 베이스 " + (DATA.base || "-") + " · 생성 " + (DATA.generated_at || "-");

    renderTabs();
    rebuildFilterOptions();
    wireMS("ms-src", srcSet); wireMS("ms-cat", catSet); wireMS("ms-nat", natSet); wireMS("ms-month", monthSet);
    render();

    var qIn = document.getElementById("f-q"), t;
    qIn.addEventListener("input", function () { clearTimeout(t); t = setTimeout(function () { state.q = qIn.value; state.page = 1; render(); }, 180); });
    [].slice.call(document.querySelectorAll("th.sortable")).forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-sort");
        if (state.sortKey === k) state.sortDir = k === "점수" ? 1 : -state.sortDir; else { state.sortKey = k; state.sortDir = 1; }
        state.page = 1; render();
      });
    });
    document.getElementById("quickViews").addEventListener("click", function (e) {
      var b = e.target.closest(".qv"); if (b) { state.view = b.getAttribute("data-view"); state.page = 1; render(); }
    });
    document.getElementById("periods").addEventListener("click", function (e) {
      var b = e.target.closest(".pr"); if (b && b.getAttribute("data-ym") !== state.period) setPeriod(b.getAttribute("data-ym"));
    });
    document.getElementById("f-sort").addEventListener("change", function () { state.sortKey = this.value; state.sortDir = 1; state.page = 1; render(); });
    var fb = document.getElementById("filterBtn");
    fb.addEventListener("click", function () { fb.setAttribute("aria-expanded", document.getElementById("filterbar").classList.toggle("open")); });
    document.getElementById("resetBtn").addEventListener("click", resetFilters);
    document.getElementById("exportBtn").addEventListener("click", exportCSV);

    // 올리기 바
    var selAll = document.getElementById("selAll");
    if (selAll) selAll.addEventListener("change", function () {
      var slice = applyFilters().slice((state.page - 1) * PAGE_SIZE, (state.page - 1) * PAGE_SIZE + PAGE_SIZE);
      slice.forEach(function (w) {
        if (w._past || promotedSet.has(SC.nameOf(w))) return;
        if (selAll.checked) selSet.add(w.번호); else selSet.delete(w.번호);
      });
      render();
    });
    document.getElementById("selClearBtn").addEventListener("click", function () { selSet.clear(); setPbStatus(""); render(); });
    document.getElementById("promoteBtn").addEventListener("click", doPromote);
    document.getElementById("authBtn").addEventListener("click", function () { wantScore = false; }, true);
    dlg.addEventListener("input", checkScore);
    document.getElementById("sdForm").addEventListener("submit", function (e) { e.preventDefault(); submitScore(); });
    document.getElementById("sdCancel").addEventListener("click", function () { dlg.close(); });

    // 평가자 로그인 바 (index.html 과 같은 등록·세션을 쓴다)
    if (ER) ER.mountUI({ SB: SB, guestNote: "보기만 하는 중입니다. 작품을 올릴 때 로그인하고 점수를 넣으면 됩니다.", statusNote: function () { return "올린 작품과 점수가 이 이름으로 기록됩니다"; }, onChange: function () { rescore(CURRENT); if (window.PAST_LONGLIST) rescore(window.PAST_LONGLIST); draft = {}; render(); if (wantScore && ER.current() && selSet.size) { wantScore = false; openScore(); } } });
    // 이미 올라간 항목을 불러와 표시(없으면 무시) — Supabase 비활성 시 안내
    if (sbEnabled) {
      fetchPromoted().then(render);
      SC.fetchAll(SB).then(function () { rescore(CURRENT); if (window.PAST_LONGLIST) rescore(window.PAST_LONGLIST); render(); });
    }
    else { setPbStatus(CFG.SUPABASE_URL ? window.EvalOffline : "연습용 화면이라 실제로는 저장되지 않습니다"); }
    updatePromoteBar();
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
