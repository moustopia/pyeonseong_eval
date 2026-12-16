/* =============================================================================
 *  편성회의 Agent — 월 편성(플랫폼별) 화면 (2026-12-16 개편)
 *  · 대상: 평가된 작품(longlist_data.js) + 지난 작품(past_data.js) + 롱리스트에서 올린 작품(shortlist 테이블)
 *  · 총점(평가자 평균 70% + AI 30%, evaluators.js 의 blend)이 높은 작품부터 유튜브·인스타그램·트라이브 자리에 넣는다. 배정 규칙은 platform_plan.js
 *  · 사람이 바꾼 자리(PLAN_KEY)는 자동 편성보다 먼저다. 공용 저장(plan_overrides 표, supabase_월편성.sql)이 있으면 팀이 함께 보고, 없으면 이 브라우저에만 저장된다.
 * ========================================================================== */
(function () {
  "use strict";

  var CFG = window.LLE_CONFIG || {};
  var DATASETS = window.LONGLIST_DATASETS || [];
  var AXES = ["화제성", "독창성", "근접성", "영향성"];
  var SAVE_KEY = "lle_eval_v3";   // 평가 숏리스트 페이지와 공유하는 공통 저장소 { 콘텐츠명: { scores:{역할:…}, reasons:{역할:…} } }
  /* 평가자 역할 (assets/evaluators.js, 숏리스트 페이지와 동일) */
  var ER = window.EvalRoles;
  var ROLE_NAMES = {};   // 서버 evaluator_name
  function roleName(id) { var n = ER.name(id); return (n === ER.label(id) && ROLE_NAMES[id]) ? ROLE_NAMES[id] : n; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h) + s.charCodeAt(i); h |= 0; } return String(h >>> 0); }
  function fmt2(n) { return n == null ? "—" : Number(n).toFixed(2); }

  /* 공개일/기간 압축 표기 (YYYY-MM-DD → M/D) */
  function openDisplay(s) {
    s = String(s == null ? "" : s) || "-";
    s = s.replace(/(\d{4})-(\d{1,2})-(\d{1,2})/g, function (_, y, m, d) { return parseInt(m, 10) + "/" + parseInt(d, 10); });
    s = s.replace(/(\d{4})-(\d{1,2})/g, function (_, y, m) { return parseInt(m, 10) + "월"; });
    return s;
  }

  /* ---------- 점수 계산 (평가 숏리스트와 동일) ---------- */
  function parseScore(v) {
    if (v == null || v === "") return null;
    var n = Number(v);
    if (isNaN(n) || n < 0 || n > 10) return null;
    return n;
  }
  function personRating(scores) {
    if (!scores) return null;
    var sum = 0;
    for (var k = 0; k < AXES.length; k++) {
      var r = parseScore(scores[AXES[k]]);
      if (r == null) return null;   // 4축 모두 입력돼야 평점 산출
      sum += r;
    }
    return Math.round((sum / AXES.length) * 100) / 100;
  }
  function aiRating(w) {
    if (w.평점 != null && w.평점 !== "") return Math.round(Number(w.평점) * 100) / 100;
    var sum = 0, cnt = 0;
    AXES.forEach(function (a) { if (w[a] != null && w[a] !== "") { sum += Number(w[a]); cnt++; } });
    return cnt ? Math.round((sum / cnt) * 100) / 100 : null;
  }

  /* ---------- 평가 입력값 저장소 (localStorage + Supabase) ---------- */
  var SAVED = {};
  function loadLocal() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(SAVE_KEY) || "{}") || {}; } catch (e) { o = {}; }
    Object.keys(o).forEach(function (n) { Object.keys((o[n] && o[n].scores) || {}).forEach(function (id) { if (ER.validId(id)) ER.ensure(id); }); });
    return o;
  }
  // 숏리스트 페이지와 같은 식 (evaluators.js 의 blend)
  function ratingsOf(name, w) {
    var sc = (SAVED[name] && SAVED[name].scores) || {};
    return ER.blend(Object.keys(sc).filter(ER.validId).map(function (r) { return personRating(sc[r]); }), aiRating(w));
  }

  function setSync(text, kind) {
    var el = document.getElementById("syncStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = "sync-status" + (kind ? " " + kind : "");
  }
  function hhmm() { var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; }; return p(d.getHours()) + ":" + p(d.getMinutes()); }

  var SB = null;
  function supaMerge(done) {
    if (!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient)) { setSync(window.EvalOffline); return done(false); }
    try { SB = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); } catch (e) { setSync("동기화 불가", "err"); return done(false); }
    setSync("불러오는 중…");
    // 1) shortlist(롱리스트에서 올린 작품) → DATASETS 병합 (실패해도 점수 병합은 진행)
    SB.from("shortlist").select("*").then(function (res) {
      if (!res.error) mergeShortlist(res.data || []);
      else console.warn("[shortlist] 불러오기 실패:", res.error);
    }, function (e) { console.warn("[shortlist] 불러오기 실패:", e); }).then(function () {
      // 2) evaluations(점수·사유) → SAVED 병합
      return SB.from("evaluations").select("*").then(function (res) {
        if (res.error) throw res.error;
        (res.data || []).forEach(function (row) {
          var name = row.content_name, person = row.evaluator;
          if (!ER.validId(person)) return;
          ER.ensure(person);
          if (!SAVED[name]) SAVED[name] = { scores: {}, reasons: {} };
          SAVED[name].scores = SAVED[name].scores || {}; SAVED[name].reasons = SAVED[name].reasons || {};
          if (row.scores) SAVED[name].scores[person] = row.scores;     // 점수
          if (row.reasons) SAVED[name].reasons[person] = row.reasons;  // 평가사유
          if (row.evaluator_name) ROLE_NAMES[person] = row.evaluator_name;
        });
        setSync("동기화됨 " + hhmm(), "ok");
        done(true);
      });
    }).catch(function (err) {
      console.error("[Supabase] fetch 실패:", err);
      setSync("불러오기 실패 · 로컬 사용", "err");
      done(false);
    });
  }

  /* ---------- 롱리스트에서 올린 작품(shortlist) 병합 ----------
   * 평가 페이지와 동일하게 shortlist 테이블의 작품을 카테고리별 DATASETS 에 더해
   * 월 편성 순위 계산 대상(FLAT)에 포함시킨다. (점수는 evaluations 로 별도 병합) */
  function gameTemplate() {
    return { key: "게임", label: "게임", nameField: "콘텐츠명", opendateField: "공개일", works: [] };
  }
  function mergeShortlist(rows) {
    if (!rows || !rows.length) return;
    var byKey = {};
    DATASETS.forEach(function (ds) { byKey[ds.key] = ds; });
    rows.forEach(function (r) {
      var cat = r.category || "콘텐츠";
      var ds = byKey[cat];
      if (!ds) {
        if (cat === "게임") { ds = gameTemplate(); byKey[cat] = ds; DATASETS.push(ds); }
        else { ds = byKey["콘텐츠"] || DATASETS[0]; }
      }
      if (!ds) return;
      if (!ds.works) ds.works = [];
      var name = String(r.content_name || (r.work && r.work.콘텐츠명) || "").trim();
      if (!name) return;
      var dup = ds.works.some(function (w) { return String(w.콘텐츠명 || "").trim() === name; });
      if (dup) return;
      var w = r.work || {}; w.콘텐츠명 = name; w._promoted = true;
      ds.works.push(w);
    });
  }

  /* ---------- 작품 평탄화 (카테고리 → 단일 목록) ---------- */
  function catLabel(ds, w) { return (w.유형 || w.분류 || w.종목 || "") || "-"; }
  function dateVal(ds, w) { return w[ds.opendateField || "공개일"] || ""; }

  var FLAT = [];
  function buildFlat() {
    FLAT = [];
    DATASETS.concat(window.PAST_DATASETS || []).forEach(function (ds) {
      (ds.works || []).forEach(function (w) {
        var dv = dateVal(ds, w);
        FLAT.push({ name: w.콘텐츠명, 분야: window.EvalCats.base(w, ds.key), 탭: window.EvalCats.of(w, ds.key), 카테고리: catLabel(ds, w), date: dv, w: w });
      });
    });
  }

  /* ---------- AI 평가사유: "[화제성 9] …" 블록을 항목별 줄바꿈 ---------- */
  function aiReasonLines(text) {
    text = String(text == null ? "" : text).trim();
    if (!text) return '<div class="rz-empty">평가사유 없음</div>';
    var re = /\[([^\]]+)\]\s*([\s\S]*?)(?=\s*\[[^\]]+\]|$)/g, m, out = "", any = false;
    while ((m = re.exec(text))) {
      var label = m[1].trim(), body = m[2].trim();
      if (!label && !body) continue;
      any = true;
      out += '<div class="rz-line"><b>[' + esc(label) + "]</b> " + esc(body) + "</div>";
    }
    return any ? out : '<div class="rz-line">' + esc(text) + "</div>";
  }
  /* ---------- 평가자 평가사유: 축별 [축 점수] + 사유 (AI 양식과 동일) ---------- */
  function personReasonLines(reasonObj, scoreObj) {
    reasonObj = reasonObj || {};
    scoreObj = scoreObj || {};
    var out = "", any = false;
    AXES.forEach(function (a) {
      var sv = (scoreObj[a] == null) ? "" : String(scoreObj[a]).trim();
      var rv = (reasonObj[a] == null) ? "" : String(reasonObj[a]).trim();
      if (!sv && !rv) return;                       // 점수·사유 모두 없으면 생략
      any = true;
      var label = sv ? (a + " " + sv) : a;          // [화제성 8] 형태
      out += '<div class="rz-line"><b>[' + esc(label) + "]</b>" + (rv ? " " + esc(rv) : "") + "</div>";
    });
    return any ? out : '<div class="rz-empty">입력 없음</div>';
  }

  var PP = window.PlatformPlan;
  var PLAN_KEY = "pyeon_plan_v1";   // { "주 시작일|자리": {name} 또는 {off:true} }
  var OVER = {};
  function loadPlan() { try { OVER = JSON.parse(localStorage.getItem(PLAN_KEY) || "{}") || {}; } catch (e) { OVER = {}; } }
  function savePlan() { try { localStorage.setItem(PLAN_KEY, JSON.stringify(OVER)); return true; } catch (e) { return false; } }

  /* ---------- 공용 저장 (Supabase plan_overrides) ---------- */
  var SHARED = false, pending = 0;
  function planNote() {
    document.getElementById("planNote").textContent = (window.ACTUAL_PLAN ? "실제 편성은 팀 편성표를 " + openDisplay(window.ACTUAL_PLAN.asOf) + "에 옮긴 것입니다. 인스타그램은 확정 편성표가 없어 AI 추천만 보여 줍니다. " : "") + (SHARED ? "바꾼 편성은 팀 모두의 화면에 함께 반영됩니다." : "직접 바꾼 내용은 지금 이 브라우저에만 저장됩니다.");
  }
  function pullPlan() {   // 서버 값으로 맞춘다. 표가 아직 없거나 실패하면 쓰던 값을 그대로 둔다
    if (!SB || pending) return Promise.resolve(false);
    return SB.from("plan_overrides").select("*").order("updated_at", { ascending: true }).then(function (res) {
      if (res.error) throw res.error;
      if (pending) return false;
      var next = {}, at = {};
      (res.data || []).forEach(function (r) {
        var key = String(r.week_start).slice(0, 10) + "|" + r.slot;
        if (!PP.BY[r.slot]) return;
        if (r.is_off) { next[key] = { off: true, by: r.updated_by || "" }; return; }
        var s = PP.same(r.content_name); if (at[s]) delete next[at[s]];   // 같은 작품을 두 사람이 동시에 다른 자리에 넣었으면 나중 것만
        at[s] = key; next[key] = { name: r.content_name, by: r.updated_by || "" };
      });
      var changed = JSON.stringify(next) !== JSON.stringify(OVER);
      SHARED = true; OVER = next; savePlan(); planNote();
      return changed;
    }).catch(function (err) { console.warn("[plan_overrides] 불러오기 실패:", err && err.message); if (SHARED) setSync("편성 불러오기 실패", "err"); return false; });
  }
  function pushPlan(prev) {   // 달라진 자리만 보낸다
    var ups = [], dels = [], me = ER.current && ER.current();
    Object.keys(OVER).forEach(function (k) {
      var o = OVER[k], p = prev[k]; if (p && p.name === o.name && !!p.off === !!o.off) return;
      var a = k.split("|"); ups.push({ week_start: a[0], slot: a[1], content_name: o.off ? null : o.name, is_off: !!o.off, updated_by: me ? roleName(me).slice(0, 50) : null, updated_at: new Date().toISOString() });
    });
    Object.keys(prev).forEach(function (k) { if (!OVER[k]) dels.push(k.split("|")); });
    function need(res) { if (res.error) throw res.error; }
    var job = ups.length ? SB.from("plan_overrides").upsert(ups, { onConflict: "week_start,slot" }).then(need) : Promise.resolve();
    dels.forEach(function (d) { job = job.then(function () { return SB.from("plan_overrides").delete().eq("week_start", d[0]).eq("slot", d[1]).then(need); }); });
    return job;
  }
  function store(prev, msg) {   // 화면은 먼저 바꾸고, 저장에 실패하면 서버 값으로 되돌린다
    if (!SHARED) { toast(savePlan() ? msg : "저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요."); return; }
    pending++; setSync("저장 중…");
    pushPlan(prev).then(function () {
      pending--; savePlan(); setSync("저장됨 " + hhmm(), "ok"); toast(msg);
    }, function (err) {
      pending--; console.error("[plan_overrides] 저장 실패:", err);
      OVER = prev; savePlan(); if (!dlg.open) refresh();
      setSync("저장 실패", "err"); toast("저장하지 못해 원래대로 되돌렸습니다. 인터넷 연결을 확인하고 다시 해 주세요.");
      pullPlan().then(function (c) { if (c && !dlg.open) refresh(); });
    });
  }
  function copyPlan() { return JSON.parse(JSON.stringify(OVER)); }
  function monthKeys() { var ks = PP.weeksOfMonth(ym).map(function (w) { return w.key; }); return Object.keys(OVER).filter(function (k) { return ks.indexOf(k.split("|")[0]) >= 0; }); }

  var monthTabsEl = document.getElementById("monthTabs"), platTabsEl = document.getElementById("platTabs"), weekTabsEl = document.getElementById("weekTabs"), modeTabsEl = document.getElementById("modeTabs");
  var mode = "month", NARROW = window.matchMedia("(max-width: 820px)");   // 보기: month | week
  var gridEl = document.getElementById("grid"), undatedEl = document.getElementById("undated"), dlg = document.getElementById("cellDlg"), dlgBody = document.getElementById("cellBody");
  var RES = null, WEEKS = [], MONTHS = [], ym = "", plat = "all", wkIdx = -1, openKey = null;
  var THIS_WEEK = PP.weekOf(new Date()).key, NOW_YM = PP.weekOf(new Date()).ym;

  function attr(s) { return esc(s).replace(/"/g, "&quot;"); }
  function mLabel(m) { return +m.slice(5) + "월"; }
  function wkLabel(k) { return mLabel(k.ym) + " " + k.no + "주"; }
  function weekByKey(key) { return WEEKS.filter(function (w) { return w.key === key; })[0]; }
  function toast(msg) {
    var el = document.getElementById("toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  /* ---------- 계산 ---------- */
  function compute() {
    FLAT.forEach(function (it) { it.r = ratingsOf(it.name, it.w); it.total = it.r.total; });
    var set = {};
    FLAT.forEach(function (it) { var d = PP.dayOf(it.date); if (d && it.total != null) set[PP.weekOf(d).ym] = 1; });
    var first = new Date(); first = PP.iso(new Date(first.getFullYear(), first.getMonth() - 2, 1)).slice(0, 7);
    MONTHS = Object.keys(set).filter(function (m) { return m >= first; }).sort();
    WEEKS = []; MONTHS.forEach(function (m) { WEEKS = WEEKS.concat(PP.weeksOfMonth(m)); });
    RES = PP.build(FLAT, WEEKS, OVER);
    if (MONTHS.indexOf(ym) < 0) ym = MONTHS.indexOf(NOW_YM) >= 0 ? NOW_YM : MONTHS[0] || "";
  }

  /* ---------- 실제 편성 (actual_plan.js) ---------- */
  var ACTUAL = (window.ACTUAL_PLAN && window.ACTUAL_PLAN.weeks) || {};
  function norm(s) { return String(s || "").replace(/[^0-9A-Za-z가-힣]/g, "").toLowerCase(); }
  function sameAsActual(a, it) {   // AI 추천이 실제 편성과 같은 작품(또는 같은 인물의 작품)인지
    if (!a || !it || it.분야 === "도서" || it.분야 === "음악") return false;
    var cast = String(it.w.출연진 || "") + " " + String(it.w.감독 || "");
    return (a.m || []).some(function (m) { return m.charAt(0) === "=" ? norm(it.name) === norm(m) : norm(it.name).indexOf(norm(m)) >= 0; }) ||
      (a.p || []).some(function (p) { return cast.indexOf(p) >= 0; });
  }
  // 구분 태그: 검정 = 팀이 확정한 실제 편성, 파랑 = AI 추천(사람이 바꾼 칸은 "직접 고름")
  var TAG_REAL = '<span class="pp-src real">실제 편성</span>', TAG_AI = '<span class="pp-src ai">AI 추천</span>', TAG_HAND = '<span class="pp-src hand">직접 고름</span>';
  function aiTag(c) { return c && (c.manual || c.off) ? TAG_HAND : TAG_AI; }
  function realHTML(a, same) {   // 실제 편성 한 칸. 그 주에 정해진 것이 없으면 –
    if (!a) return '<div class="pp-act is-off"><span aria-hidden="true">–</span><span class="sr-only">실제 편성 없음</span></div>';
    return '<div class="pp-act' + (a.off ? " is-off" : "") + '"><b>' + (a.off ? "휴방" : esc(a.t)) + "</b>" + (same ? '<span class="pp-same">AI 추천과 같음</span>' : "") + "</div>";
  }

  /* ---------- 표 ---------- */
  function cellHTML(wk, slot, c) {
    var key = wk.key + "|" + slot.id, label = wkLabel(wk) + " " + slot.name;
    if (c && c.list) {
      if (!c.list.length) return '<span class="pp-none">신작 없음</span>';
      var names = c.list.slice(0, 3).map(function (r) { return "<li>" + esc(r.it.name) + "</li>"; }).join("");
      return '<button type="button" class="pp-cell is-list" data-k="' + key + '" aria-haspopup="dialog" aria-label="' + attr(label + " 신작 " + c.list.length + "편 보기") + '"><ul>' + names + "</ul>" +
        (c.list.length > 3 ? '<span class="pp-meta">외 ' + (c.list.length - 3) + "편</span>" : "") + "</button>";
    }
    if (c && c.off) return '<button type="button" class="pp-cell is-off" data-k="' + key + '" aria-haspopup="dialog" aria-label="' + attr(label + " 쉬어 감, 바꾸기") + '">쉬어 감<span class="pp-tag hand">직접 고름</span></button>';
    if (!c) return '<button type="button" class="pp-cell is-empty" data-k="' + key + '" aria-haspopup="dialog" aria-label="' + attr(label + " 빈자리, 작품 고르기") + '">빈자리</button>';
    return '<button type="button" class="pp-cell" data-k="' + key + '" aria-haspopup="dialog">' +
      '<span class="pp-name" title="' + attr(c.it.name) + '">' + esc(c.it.name) + "</span>" +
      '<span class="pp-meta"><b>' + fmt2(c.it.total) + "</b><span>" + esc(c.it.탭) + "</span><span>" + esc(openDisplay(String(c.it.date).slice(0, 10))) + "</span></span>" +
      (c.manual ? '<span class="pp-tag hand">직접 고름</span>' : "") + (c.special && !c.manual ? '<span class="pp-tag">특집</span>' : "") + (c.linked && !c.manual ? '<span class="pp-tag">메인 테마 이어 가기</span>' : "") + "</button>";
  }
  function render() {
    if (!MONTHS.length) { gridEl.innerHTML = '<div class="empty">평가된 작품이 없습니다. 숏리스트 데이터를 먼저 만들어 주세요.</div>'; return; }
    var weeks = PP.weeksOfMonth(ym);
    if (wkIdx < 0 || wkIdx >= weeks.length) { wkIdx = 0; weeks.forEach(function (w, i) { if (w.key === THIS_WEEK) wkIdx = i; }); }
    monthTabsEl.innerHTML = MONTHS.map(function (m) { return '<button type="button" class="month-tab' + (m === ym ? " active" : "") + (m < NOW_YM ? " past" : "") + '" aria-pressed="' + (m === ym) + '" data-m="' + m + '">' + mLabel(m) + "</button>"; }).join("");
    platTabsEl.innerHTML = [{ id: "all", name: "전체" }].concat(PP.PLATFORMS).map(function (p) { return '<button type="button" class="qv' + (p.id === plat ? " on" : "") + '" aria-pressed="' + (p.id === plat) + '" data-p="' + p.id + '">' + esc(p.name) + "</button>"; }).join("");
    weekTabsEl.innerHTML = weeks.map(function (w, i) { return '<button type="button" class="pp-wt" aria-pressed="' + (i === wkIdx) + '" data-i="' + i + '"><b>' + w.no + "주</b><span>" + w.range + "</span></button>"; }).join("");

    function wc(i, w) { return (i === wkIdx ? " cur" : "") + (w.key === THIS_WEEK ? " now" : ""); }
    /* 카드 한 장 = 표 하나.
     * 한 달 보기: 첫 줄에 이름과 주차, 자리마다 실제 편성 줄과 AI 추천 줄(실제 편성이 이 달에 하나도 없는 자리는 AI 추천 줄만)
     * 한 주 보기: 자리 | 실제 편성 | AI 추천 을 좌우로 나란히. 휴대폰은 한 달 보기 표에서 고른 주만 보인다 */
    var side = mode === "week" && !NARROW.matches, wk1 = weeks[wkIdx];
    weekTabsEl.classList.toggle("show", side);
    modeTabsEl.innerHTML = [["month", "한 달 보기"], ["week", "한 주 보기"]].map(function (x) { return '<button type="button" class="qv' + (x[0] === mode ? " on" : "") + '" aria-pressed="' + (x[0] === mode) + '" data-v="' + x[0] + '">' + x[1] + "</button>"; }).join("");
    function card(cls, name, sub, body) {
      return '<div class="pp-card ' + cls + (side ? " pp-side" : "") + '"><table class="pp-table"><caption class="sr-only">' + (side ? wkLabel(wk1) : mLabel(ym)) + " " + esc(name) + "</caption><colgroup><col class=\"c-slot\">" + (side ? "" : '<col class="c-kind">') + "</colgroup>" +
        '<thead><tr><th class="pp-title"' + (side ? "" : ' colspan="2"') + ' scope="col"><b>' + esc(name) + "</b>" + (sub ? "<span>" + esc(sub) + "</span>" : "") + "</th>" +
        (side ? '<th scope="col">' + TAG_REAL + '</th><th scope="col">' + TAG_AI + "</th>" :
          weeks.map(function (w, i) { return '<th scope="col" class="pp-wk' + wc(i, w) + '"><b>' + w.no + "주</b><span>" + w.range + "</span>" + (w.key === THIS_WEEK ? "<em>이번 주</em>" : "") + "</th>"; }).join("")) + "</tr></thead>" + body + "</table></div>";
    }
    function rows(head, real, ai) {   // real·ai: 주차 → 칸 HTML
      if (side) return '<tbody><tr><th scope="row" class="pp-slot">' + head + '</th><td class="cur">' + (real ? real(wk1) : realHTML(null)) + '</td><td class="cur pp-aicol">' + ai(wk1) + "</td></tr></tbody>";
      function line(kind, label, f, first) {
        return '<tr class="pp-' + kind + '">' + (first ? '<th scope="rowgroup" rowspan="' + (real ? 2 : 1) + '" class="pp-slot">' + head + "</th>" : "") +
          '<th scope="row" class="pp-kind">' + label + "</th>" + weeks.map(function (w, i) { return '<td class="' + wc(i, w) + '">' + f(w) + "</td>"; }).join("") + "</tr>";
      }
      return "<tbody>" + (real ? line("real", TAG_REAL, real, true) : "") + line("ai", TAG_AI, ai, !real) + "</tbody>";
    }
    function anyReal(id) { return weeks.some(function (w) { return (ACTUAL[w.key] || {})[id]; }); }
    // 테마는 전체에서만. 플랫폼을 고르면 그 플랫폼 표가 맨 위에 온다
    var h = plat !== "all" ? "" : card("pp-themes", "이 달의 테마", "", [["theme", "메인 테마"], ["sub", "서브 테마"]].map(function (x) {
      return rows("<b>" + x[1] + "</b>", anyReal(x[0]) && function (w) { var a = (ACTUAL[w.key] || {})[x[0]]; return realHTML(a && { t: a }); },
        function (w) { var it = RES.plan[w.key][x[0]]; return '<div class="pp-th-ai"' + (it ? ' title="' + attr(it.name) + '"' : "") + ">" + (it ? esc(it.name) : '<span class="pp-none">정해지지 않음</span>') + "</div>"; });
    }).join(""));
    PP.PLATFORMS.forEach(function (p) {
      if (plat !== "all" && plat !== p.id) return;
      h += card("pp-plat", p.name, p.sub, PP.SLOTS.filter(function (s) { return s.p === p.id; }).map(function (s) {
        return rows("<b>" + esc(s.name) + "</b><span>" + esc(s.desc) + "</span>" + (s.when ? "<span>" + esc(s.when) + "</span>" : ""),
          anyReal(s.id) && function (w) { var a = (ACTUAL[w.key] || {})[s.id], c = RES.plan[w.key][s.id]; return realHTML(a, a && c && c.it && sameAsActual(a, c.it)); },
          function (w) { var c = RES.plan[w.key][s.id]; return cellHTML(w, s, c); });
      }).join(""));
    });
    gridEl.innerHTML = h;
    var und = FLAT.filter(function (it) { return !it.w._past && !PP.dayOf(it.date) && String(it.date).slice(0, 7) === ym && it.total >= 6; }).sort(function (a, b) { return b.total - a.total; }).slice(0, 8);
    undatedEl.hidden = !und.length;
    undatedEl.innerHTML = und.length ? "<h2>" + mLabel(ym) + " 공개, 날짜 미정</h2><p>날짜가 나오면 자동으로 편성됩니다.</p><ul>" + und.map(function (it) { return "<li><b>" + fmt2(it.total) + "</b>" + esc(it.name) + "<span>" + esc(it.분야) + "</span></li>"; }).join("") + "</ul>" : "";
    document.getElementById("resetBtn").hidden = !monthKeys().length;
  }
  function refresh() { compute(); render(); }
  // 보던 월·플랫폼을 주소에 남긴다(새로고침·링크 공유용). 예: #2026-12/ig
  function readHash() { var a = location.hash.slice(1).split("/"); if (/^\d{4}-\d{2}$/.test(a[0])) ym = a[0]; if (PP.PLATFORMS.some(function (p) { return p.id === a[1]; })) plat = a[1]; }
  function writeHash() { try { history.replaceState(null, "", "#" + ym + (plat === "all" ? "" : "/" + plat)); } catch (e) {} }

  /* ---------- 칸 자세히 ---------- */
  function placeOf(name) {
    var k = RES.used[PP.same(name)]; if (!k) return "";
    var a = k.split("|"), w = weekByKey(a[0]); return w ? wkLabel(w) + " " + PP.BY[a[1]].name : "";
  }
  function openCell(key) {
    openKey = key;
    var a = key.split("|"), wk = weekByKey(a[0]), slot = PP.BY[a[1]], c = RES.plan[a[0]][a[1]];
    var pl = PP.PLATFORMS.filter(function (p) { return p.id === slot.p; })[0];
    var h = '<div class="pd-top"><p>' + esc(pl.name + " " + slot.name) + "<span>" + wkLabel(wk) + " (" + wk.range + ')</span></p><button type="button" class="linkbtn" data-act="close">닫기</button></div>';
    if (c && c.list) {
      h += '<h2 id="cellTitle">이번 주 신작 ' + c.list.length + '편</h2><ol class="pd-list">' + c.list.map(function (r) { return "<li><b>" + fmt2(r.it.total) + "</b><span>" + esc(r.it.name) + "</span><em>" + esc(r.it.탭 + " " + openDisplay(String(r.it.date).slice(0, 10))) + "</em></li>"; }).join("") + "</ol>";
      dlgBody.innerHTML = h; show(); return;
    }
    var it = c && c.it;
    var act = (ACTUAL[wk.key] || {})[slot.id];
    if (act) h += '<p class="pd-act">' + TAG_REAL + "<b>" + (act.off ? "휴방" : esc(act.t)) + "</b></p>";
    h += '<div class="pd-src">' + aiTag(c) + '</div><h2 id="cellTitle">' + (it ? esc(it.name) : c && c.off ? "쉬어 감" : "빈자리") + "</h2>";
        if (it) {
      h += '<p class="pd-meta"><b>총점 ' + fmt2(it.total) + "</b><span>" + (it.r.human != null ? "평가자 평균 " + fmt2(it.r.human) + "</span><span>" : "") + "AI " + fmt2(it.r.ai) + "</span>" +
        "<span>" + esc(it.탭) + "</span><span>" + esc(openDisplay(it.date)) + "</span></p>";
      h += "<h3>이 자리에 넣은 이유</h3><ul class=\"pd-why\">" + (c.manual ? "<li>" + (OVER[key] && OVER[key].by ? esc(OVER[key].by) + " 님이 골라 넣음" : "직접 골라 넣음") + "</li>" : "") + (c.why || []).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + (!c.manual && !(c.why || []).length ? "<li>이 자리에 맞는 작품 중 총점이 가장 높음</li>" : "") + "</ul>";
      h += "<details><summary>AI 평가사유</summary>" + aiReasonLines(it.w.평가사유) + "</details>";
    } else if (!c) h += '<p class="pd-empty">이 주에는 기준(총점 ' + (slot.min || 5) + "점 이상)에 맞는 작품이 없습니다. 아래에서 고르거나 쉬어 가세요.</p>";

    var alts = RES.ranked(wk, slot.id).filter(function (r) { return !it || r.it.name !== it.name; }).slice(0, 6);
    h += "<h3>다른 후보</h3>" + (alts.length ? '<ul class="pd-alts">' + alts.map(function (r) {
      var at = placeOf(r.it.name);
      return '<li><b>' + fmt2(r.it.total) + '</b><div><span class="pd-n">' + esc(r.it.name) + "</span><span>" + esc(r.it.탭 + " " + openDisplay(String(r.it.date).slice(0, 10))) + (at ? ", 지금은 " + esc(at) : "") + '</span></div><button type="button" class="btn ghost" data-act="pick" data-n="' + attr(r.it.name) + '" aria-label="' + attr(r.it.name + " 넣기") + '">넣기</button></li>';
    }).join("") + "</ul>" : '<p class="pd-empty">이 자리에 맞는 다른 작품이 없습니다.</p>');

    h += '<div class="pd-acts">';
    if (it) {
      var i = WEEKS.map(function (w) { return w.key; }).indexOf(wk.key);
      h += '<label>다른 주로 옮기기 <select id="moveSel"><option value="">주 고르기</option>' + WEEKS.slice(Math.max(0, i - 4), i + 6).filter(function (w) { return w.key !== wk.key; }).map(function (w) { return '<option value="' + w.key + '">' + wkLabel(w) + " (" + w.range + ")</option>"; }).join("") + "</select></label>";
    }
    if (!(c && c.off)) h += '<button type="button" class="btn ghost" data-act="off">이 주는 쉬어 감</button>';
    if (OVER[key]) h += '<button type="button" class="btn ghost" data-act="auto">자동 편성으로 되돌리기</button>';
    dlgBody.innerHTML = h + "</div>"; show();
  }
  function show() { if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
  function commit(msg, prev) {
    var key = openKey; dlg.close(); refresh();
    var el = gridEl.querySelector('[data-k="' + key + '"]'); if (el) el.focus();
    store(prev, msg);
  }
  function put(key, name) {   // 한 작품은 한 자리: 직접 고른 다른 자리가 있으면 비운다
    Object.keys(OVER).forEach(function (k) { if (OVER[k].name && PP.same(OVER[k].name) === PP.same(name)) delete OVER[k]; });
    OVER[key] = { name: name };
  }

  function boot() {
    monthTabsEl.addEventListener("click", function (e) { var b = e.target.closest(".month-tab"); if (!b) return; ym = b.getAttribute("data-m"); wkIdx = -1; render(); writeHash(); if (!e.detail) monthTabsEl.querySelector('[data-m="' + ym + '"]').focus(); });
    platTabsEl.addEventListener("click", function (e) { var b = e.target.closest(".qv"); if (!b) return; plat = b.getAttribute("data-p"); render(); writeHash(); if (!e.detail) platTabsEl.querySelector('[data-p="' + plat + '"]').focus(); });
    weekTabsEl.addEventListener("click", function (e) { var b = e.target.closest(".pp-wt"); if (!b) return; wkIdx = +b.getAttribute("data-i"); render(); if (!e.detail) weekTabsEl.querySelector('[data-i="' + wkIdx + '"]').focus(); });
    modeTabsEl.addEventListener("click", function (e) { var b = e.target.closest(".qv"); if (!b) return; mode = b.getAttribute("data-v"); render(); if (!e.detail) modeTabsEl.querySelector('[data-v="' + mode + '"]').focus(); });
    NARROW.addEventListener("change", render);
    gridEl.addEventListener("click", function (e) { var b = e.target.closest(".pp-cell"); if (b) openCell(b.getAttribute("data-k")); });
    dlg.addEventListener("click", function (e) {
      if (e.target === dlg) { dlg.close(); return; }
      var b = e.target.closest("[data-act]"); if (!b) return;
      var act = b.getAttribute("data-act"), name = b.getAttribute("data-n"), prev = copyPlan();
      if (act === "close") dlg.close();
      else if (act === "pick") { put(openKey, name); commit("바꿨습니다", prev); }
      else if (act === "off") { OVER[openKey] = { off: true }; commit("쉬어 가는 주로 바꿨습니다", prev); }
      else if (act === "auto") { delete OVER[openKey]; commit("자동 편성으로 되돌렸습니다", prev); }
    });
    dlg.addEventListener("change", function (e) {
      if (e.target.id !== "moveSel" || !e.target.value) return;
      var a = openKey.split("|"), name = RES.plan[a[0]][a[1]].it.name, to = weekByKey(e.target.value), prev = copyPlan();
      delete OVER[openKey]; put(to.key + "|" + a[1], name); commit(wkLabel(to) + "로 옮겼습니다", prev);
    });
    document.getElementById("resetBtn").addEventListener("click", function () {
      if (this.getAttribute("data-sure") !== "1") { this.setAttribute("data-sure", "1"); this.textContent = "한 번 더 누르면 " + mLabel(ym) + (SHARED ? " 편성을 팀 전체에서 되돌립니다" : " 편성을 되돌립니다"); var b = this; setTimeout(function () { b.removeAttribute("data-sure"); b.textContent = "이 달 바꾼 것 모두 되돌리기"; }, 4000); return; }
      var prev = copyPlan(); monthKeys().forEach(function (k) { delete OVER[k]; }); refresh(); store(prev, mLabel(ym) + "을 자동 편성으로 되돌렸습니다");
    });
    document.getElementById("rules").innerHTML = PP.PLATFORMS.map(function (p) { return "<div><dt>" + esc(p.name) + "</dt><dd>" + esc(p.rule) + "</dd></div>"; }).join("");

    SAVED = loadLocal(); loadPlan(); readHash(); buildFlat(); refresh();
    document.getElementById("genFoot").textContent = (DATASETS[0] && DATASETS[0].meta && DATASETS[0].meta.generated_at) ? "데이터 기준: " + DATASETS[0].meta.generated_at : "";
    planNote();
    function redraw() { if (!dlg.open) refresh(); else dlg.addEventListener("close", refresh, { once: true }); }
    supaMerge(function () { buildFlat(); pullPlan().then(redraw); });
    // 다른 사람이 바꾼 편성 가져오기: 화면으로 돌아올 때, 그리고 켜 둔 동안 30초마다
    function sync() { if (SHARED && !document.hidden) pullPlan().then(function (c) { if (c) redraw(); }); }
    document.addEventListener("visibilitychange", sync); setInterval(sync, 30000);
    // 다른 탭에서 점수나 편성을 바꾸면 바로 반영
    window.addEventListener("storage", function (e) { if (e.key === SAVE_KEY || e.key === PLAN_KEY) { if (e.key === SAVE_KEY) SAVED = loadLocal(); loadPlan(); if (!dlg.open) refresh(); } });
  }

  /* ---------- 접근 암호 게이트 (평가 페이지와 세션 공유) ---------- */
  var GATE_KEY = "lle_gate_v1";
  (function setupGate() {
    var pw = CFG.SITE_PASSWORD || "";
    var gateBack = document.getElementById("gateBack");
    if (!pw) { gateBack.classList.add("hide"); boot(); return; }
    try { if (sessionStorage.getItem(GATE_KEY) === hash(pw)) { gateBack.classList.add("hide"); boot(); return; } } catch (e) {}
    var inp = document.getElementById("gatePw");
    var msg = document.getElementById("gateMsg");
    function tryGate() {
      if (inp.value === pw) {
        try { sessionStorage.setItem(GATE_KEY, hash(pw)); } catch (e) {}
        gateBack.classList.add("hide");
        boot();
      } else { msg.textContent = "암호가 일치하지 않습니다."; inp.value = ""; inp.focus(); }
    }
    document.getElementById("gateBtn").addEventListener("click", tryGate);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") tryGate(); });
    inp.focus();
  })();
})();
