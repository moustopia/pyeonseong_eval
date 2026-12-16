/* =============================================================================
 *  편성회의 Agent — 홈: 이번 발행에서 새로 들어온 작품 + 평가 활동
 *  · 새 작품: home_data.js (build_home.py. 지난주까지의 공개본과 비교)
 *  · 평가 활동: 공용 저장소에서 발행일 이후 기록만 센다. 읽기만 하고 아무것도 저장하지 않는다.
 *  · 평가자 이름은 EvalRoles.canSee 규칙을 따른다(로그인 전 = 인원수만, 코치 = 본인만, 내부 평가자 = 모두).
 * ========================================================================== */
(function () {
  "use strict";
  var HD = window.HOME_DATA, CFG = window.LLE_CONFIG || {}, ER = window.EvalRoles, SC = window.EvalScores, SB = null;
  var DAY = ["일", "월", "화", "수", "목", "금", "토"], TOP = 3;
  var rows = null, raised = [], asks = [], failed = false;   // rows: 전체 평가 기록(총점용)
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function n(x) { return x.toLocaleString("ko"); }
  function norm(s) { return String(s || "").replace(/\s+/g, "").toLowerCase(); }
  function day(s) { var a = s.split("-"); return new Date(+a[0], a[1] - 1, +a[2]); }
  function md(d) { return (d.getMonth() + 1) + "월 " + d.getDate() + "일"; }
  function when(iso) { var d = new Date(iso), h = d.getHours(); return md(d) + " " + (h < 12 ? "오전 " : "오후 ") + (h % 12 || 12) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function openDay(s) { var a = String(s || "").split("-"); return a.length < 2 ? a[0] : a[2] ? +a[1] + "월 " + +a[2] + "일" : +a[1] + "월 중"; }
  function link(page, cat, rest) { return page + "#" + encodeURIComponent(cat) + (rest ? "/" + encodeURIComponent(rest) : ""); }

  if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient) {
    try { SB = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); } catch (e) {}
  }

  /* ---------- 발행일 ---------- */
  function renderHead() {
    var issued = day(HD.issued), next = new Date(issued), today = new Date(); today.setHours(0, 0, 0, 0);
    do { next.setDate(next.getDate() + 1); } while (next.getDay() !== 1 || next < today);   // 발행은 매주 월요일
    $("issue").textContent = md(issued) + " 발행";
    $("meta").textContent = "다음 발행 " + md(next) + "(" + DAY[next.getDay()] + ")";
  }

  /* ---------- 새로 들어온 작품 ---------- */
  function totalOf(w) {
    var mine = (rows || []).filter(function (r) { return r.content_name === w.name && ER.validId(r.evaluator); });
    return ER.blend(mine.map(function (r) { return SC.full(r.scores); }), w.ai).total;
  }
  function renderCats() {
    var all = 0;
    $("cats").innerHTML = HD.cats.map(function (c) {
      var known = new Set(c.all.map(norm));
      var total = c.total + raised.filter(function (r) { return r.category === c.name && !known.has(norm(r.content_name)); }).length;
      var top = c.works.map(function (w) { return { w: w, t: totalOf(w) }; })
        .sort(function (a, b) { return (b.t == null ? -1 : b.t) - (a.t == null ? -1 : a.t); }).slice(0, TOP);
      all += c.works.length;
      return '<article class="hm-cat"><h3><a href="' + link("shortlist.html", c.name, c.works.length ? "new" : "") + '">' + esc(c.name) +
        ' <span class="hm-new' + (c.works.length ? "" : " zero") + '">' + (c.works.length ? "신규 " + n(c.works.length) : "신규 없음") + "</span></a>" +
        '<span class="hm-all">전체 ' + n(total) + "</span></h3>" +
        (top.length ? "<ol>" + top.map(function (x) {
          return '<li><a href="' + link("shortlist.html", c.name, x.w.name) + '"><span class="hm-t">' + esc(x.w.name) + '</span><span class="hm-s">' +
            (x.t == null ? "–" : x.t.toFixed(2)) + '</span><span class="hm-d">' + esc(openDay(x.w.date)) + "</span></a></li>";
        }).join("") + "</ol>" : '<p class="hm-none">이번 발행에는 새 작품이 없습니다.</p>') +
        (c.longNew ? '<a class="hm-long" href="' + link("longlist_new.html", c.name, "new") + '">롱리스트 신규 ' + n(c.longNew) + "편 보기</a>" : "") + "</article>";
    }).join("");
    $("newNote").textContent = HD.base ? "숏리스트에 " + n(all) + "편이 새로 들어왔습니다. 카테고리마다 총점이 높은 " + TOP + "편을 보여 줍니다." : "비교할 지난 발행이 없습니다.";
  }
  function renderSources() {
    var sum = HD.sources.reduce(function (a, s) { return a + s[1]; }, 0);
    $("sources").textContent = sum ? "롱리스트에 새로 들어온 " + n(sum) + "편이 온 곳: " + HD.sources.map(function (s) { return s[0] + " " + n(s[1]); }).join(", ") : "";
  }

  /* ---------- 평가 활동 ---------- */
  function since(t) { return t && new Date(t) >= day(HD.issued); }
  function names(list) {
    return list.length ? '<p class="hm-names">' + list.slice(0, TOP).map(esc).join("<br>") + (list.length > TOP ? "<br>외 " + n(list.length - TOP) + "편" : "") + "</p>" : "";
  }
  function renderActivity() {
    var box = $("activity");
    $("actNote").textContent = md(day(HD.issued)) + "부터 지금까지";
    if (!SB || failed) {
      $("actNote").textContent = "";
      box.innerHTML = '<p class="hm-wait">' + (CFG.SUPABASE_URL ? "평가 기록을 불러오지 못했습니다. 새로고침해 주세요." : "연습용 화면이라 평가 기록이 나오지 않습니다. 공개 사이트에서는 여기에 평가한 사람과 작품 수가 나옵니다.") + "</p>";
      return;
    }
    if (!rows) return;
    var by = {}, works = {};
    rows.forEach(function (r) {
      if (!ER.validId(r.evaluator) || !since(r.updated_at) || SC.full(r.scores) == null) return;   // 네 항목을 모두 채운 것만 평가로 센다
      var p = by[r.evaluator] = by[r.evaluator] || { id: r.evaluator, n: 0, last: "" };
      p.n++; works[r.content_name] = true;
      if (!p.last || new Date(r.updated_at) > new Date(p.last)) p.last = r.updated_at;
    });
    var people = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return new Date(b.last) - new Date(a.last); });
    var seen = people.filter(function (p) { return ER.canSee(p.id); }), hidden = people.length - seen.length;
    var up = raised.filter(function (r) { return since(r.created_at); }), ask = asks.filter(function (r) { return since(r.created_at); });
    box.innerHTML = '<div class="hm-who"><h3>평가한 사람 <b>' + n(people.length) + "명</b></h3>" +
      (people.length ? "<p>작품 " + n(Object.keys(works).length) + "편에 점수를 넣었습니다.</p>" : '<p>아직 없습니다. <a href="shortlist.html">숏리스트에서 평가 시작하기</a></p>') +
      (seen.length ? "<ul>" + seen.map(function (p) {
        return "<li><b>" + esc(ER.name(p.id)) + "</b><span>" + esc(ER.label(p.id)) + "</span><span>" + n(p.n) + "편</span><span>" + when(p.last) + "</span></li>";
      }).join("") + "</ul>" : "") +
      (hidden ? '<p class="hm-hint">' + (ER.current() ? "다른 평가자 이름은 내부 평가자에게만 보입니다." : "이름은 내부 평가자로 로그인하면 보입니다.") + "</p>" : "") + "</div>" +
      '<div><h3><a href="shortlist.html">숏리스트로 올린 작품 <b>' + n(up.length) + "편</b></a></h3>" + names(up.map(function (r) { return r.content_name; })) + "</div>" +
      '<div><h3><a href="geonui.html">실무자 건의 <b>' + n(ask.length) + "건</b></a></h3></div>";
  }
  function render() { renderCats(); renderActivity(); }

  function need(res) { if (res.error) throw res.error; return res.data || []; }
  function load() {
    if (!SB) return;
    Promise.all([
      SB.from("evaluations").select("content_name,evaluator,evaluator_name,scores,updated_at").then(need),
      SB.from("shortlist").select("content_name,category,created_at").then(need),
      SB.from("suggestions").select("created_at").then(need),
      ER.load(SB)
    ]).then(function (r) {
      r[0].forEach(function (x) { ER.ensure(x.evaluator, x.evaluator_name); });
      rows = r[0]; raised = r[1]; asks = r[2]; ER.updateAuthBar(); render();
    }).catch(function (e) { console.warn("[홈] 평가 기록 불러오기 실패:", e); failed = true; renderActivity(); });
  }

  function boot() {
    if (!HD) { $("cats").innerHTML = '<p class="hm-wait">발행 자료를 불러오지 못했습니다. 새로고침해 주세요.</p>'; $("activity").textContent = ""; return; }
    renderHead(); renderSources(); render();
    $("genFoot").textContent = "데이터 기준: " + HD.built + (HD.base ? " · 신규 비교 기준: " + HD.base + " 공개본" : "");
    ER.mountUI({ SB: SB, guestNote: "보기만 하는 중입니다.", onChange: render });
    load();
  }

  /* ---------- 접근 암호 (다른 페이지와 같은 규칙, 세션 공유) ---------- */
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h) + s.charCodeAt(i); h |= 0; } return String(h >>> 0); }
  (function gate() {
    var pw = CFG.SITE_PASSWORD || "", KEY = "lle_gate_v1", back = $("gateBack"), ok = false;
    function enter() { back.classList.add("hide"); boot(); }
    try { ok = sessionStorage.getItem(KEY) === hash(pw); } catch (e) {}
    if (!pw || ok) { enter(); return; }
    function attempt() {
      if ($("gatePw").value !== pw) { $("gateMsg").textContent = "암호가 올바르지 않습니다."; return; }
      try { sessionStorage.setItem(KEY, hash(pw)); } catch (e) {}
      enter();
    }
    $("gateBtn").addEventListener("click", attempt);
    $("gatePw").addEventListener("keydown", function (e) { if (e.key === "Enter") attempt(); });
    $("gatePw").focus();
  })();
})();
