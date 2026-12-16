/* =============================================================================
 *  편성회의 Agent — 월간 편성표 페이지 로직 (평가 숏리스트 연동)
 *  · 데이터 출처: longlist_data.js(window.LONGLIST_DATASETS) + 평가 입력값
 *    - 평가 입력값은 평가 숏리스트 페이지와 동일한 공통 저장소(localStorage "lle_eval_v2")
 *    - Supabase 가 설정돼 있으면 다른 기기의 점수도 불러와 병합(읽기 전용)
 *  · 각 작품의 시작일(공개일 또는 기간 시작) → n월 m주 로 분류
 *  · n월 m주 안에서 총점(AI + 평가자1·2 평균) 내림차순 → 1·2·3등, 나머지는 대안
 *  · 평가 페이지에서 점수를 바꾸면 이 페이지의 순위도 함께 바뀐다.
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
  function rolesOf(g) { return ER.ids(g); }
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

  /* 시작일 → 월·주차 (평가 페이지 openInfo 와 동일 규칙: 주 = floor((일-1)/7)+1) */
  function openInfo(s) {
    var m = String(s == null ? "" : s).match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
    if (!m) return { month: null, week: null, monthLabel: "미정", weekLabel: "주 미정", sort: 9999990 };
    var month = parseInt(m[2], 10);
    if (!m[3]) return { ym: +m[1] * 100 + month, month: month, week: null, monthLabel: month + "월", weekLabel: "주 미정", sort: month * 100 + 90 };
    var day = parseInt(m[3], 10);
    var wk = Math.floor((day - 1) / 7) + 1;
    return { ym: +m[1] * 100 + month, month: month, week: wk, monthLabel: month + "월", weekLabel: wk + "주", sort: month * 100 + wk };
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
  function avg(vals) {
    vals = vals.filter(function (v) { return v != null; });
    return vals.length ? Math.round((vals.reduce(function (a, b) { return a + b; }, 0) / vals.length) * 100) / 100 : null;
  }
  // 총점 = 내부 평균 · 코치 평균 · AI 의 평균 (숏리스트 페이지와 같은 식)
  function ratingsOf(name, w) {
    var sc = (SAVED[name] && SAVED[name].scores) || {};
    var internal = avg(rolesOf("internal").filter(ER.canSee).map(function (r) { return personRating(sc[r]); }));
    var coach = avg(rolesOf("coach").filter(ER.canSee).map(function (r) { return personRating(sc[r]); }));
    var ai = aiRating(w);
    return { internal: internal, coach: coach, ai: ai, total: avg([internal, coach, ai]) };
  }

  function setSync(text, kind) {
    var el = document.getElementById("syncStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = "sync-status" + (kind ? " " + kind : "");
  }
  function hhmm() { var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; }; return p(d.getHours()) + ":" + p(d.getMinutes()); }

  function supaMerge(done) {
    if (!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient)) { setSync(window.EvalOffline); return done(false); }
    var SB;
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
        FLAT.push({ name: w.콘텐츠명, 분야: window.EvalCats.of(w, ds.key), 카테고리: catLabel(ds, w), date: dv, oi: openInfo(dv), w: w });
      });
    });
  }

  /* ---------- 월→주차 그룹화 ---------- */
  function buildMonths() {
    var map = {}, order = [];
    FLAT.forEach(function (it) {
      var ml = it.oi.monthLabel;
      if (!map[ml]) { map[ml] = { label: ml, monthSort: (it.oi.month == null ? 9999 : it.oi.month), weeks: {} }; order.push(ml); }
      var mo = map[ml];
      mo.ym = Math.max(mo.ym || 0, it.oi.ym || 999999);   // 해를 넘겨도 12월 다음에 1월이 오도록
      var wl = it.oi.weekLabel;
      if (!mo.weeks[wl]) { mo.weeks[wl] = { label: wl, weekSort: (it.oi.week == null ? 99 : it.oi.week), items: [] }; }
      mo.weeks[wl].items.push(it);
    });
    order.sort(function (a, b) { return map[a].ym - map[b].ym; });
    return { map: map, order: order };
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

  /* ---------- 주차 기간(달력 기준) 표기 ---------- */
  function weekPeriod(monthNum, weekNum) {
    if (monthNum == null || weekNum == null) return "";
    var s = (weekNum - 1) * 7 + 1, e = Math.min(weekNum * 7, new Date(new Date().getFullYear(), monthNum, 0).getDate());
    return monthNum + "/" + s + " ~ " + monthNum + "/" + e;
  }

  var monthTabsEl = document.getElementById("monthTabs");
  var weeksEl = document.getElementById("weeks");
  var metaEl = null;
  var MONTHS = { map: {}, order: [] };
  var current = null;

  function renderMonth(label) {
    current = label;
    Array.prototype.forEach.call(monthTabsEl.querySelectorAll(".month-tab"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-m") === label);
    });
    var mo = MONTHS.map[label];
    if (!mo) { weeksEl.innerHTML = '<div class="empty">표시할 편성 데이터가 없습니다.</div>'; return; }

    // 주차 정렬
    var weeks = Object.keys(mo.weeks).map(function (k) { return mo.weeks[k]; })
      .sort(function (a, b) { return a.weekSort - b.weekSort; });

    var totalItems = 0, html = "";
    weeks.forEach(function (wk) {
      // 총점 계산 후 내림차순(빈 총점은 뒤로)
      var ranked = wk.items.map(function (it) { return { it: it, r: ratingsOf(it.name, it.w) }; })
        .sort(function (a, b) {
          var ta = a.r.total, tb = b.r.total;
          if (ta == null && tb == null) return a.it.name.localeCompare(b.it.name, "ko");
          if (ta == null) return 1;
          if (tb == null) return -1;
          if (tb !== ta) return tb - ta;
          return a.it.name.localeCompare(b.it.name, "ko");
        });
      var top = ranked.slice(0, 3);   // 1·2·3등만 (대안 제거)
      totalItems += top.length;

      var period = weekPeriod(mo.monthSort < 9999 ? mo.monthSort : null, wk.weekSort < 99 ? wk.weekSort : null);
      html += '<div class="week"><div class="week-head"><span class="w">' + esc(label + " " + wk.label) +
        '</span><span class="period">' + esc(period) + "</span></div>" +
        '<div class="pick-head">' +
          '<span class="c-rank">등수</span>' +
          '<span class="c-cat">카테고리</span>' +
          '<span class="c-type">유형·분류</span>' +
          '<span class="c-name">콘텐츠명</span>' +
          '<span class="c-date">공개일자</span>' +
          '<span class="c-score">총 평점</span>' +
        "</div>";

      top.forEach(function (row, idx) {
        var it = row.it, r = row.r, w = it.w;
        var rank = String(idx + 1) + "등";
        var sc = SAVED[it.name] || {};
        html += '<div class="pick rank-' + (idx + 1) + '">' +
          '<span class="c-rank"><b class="rank">' + esc(rank) + "</b></span>" +
          '<span class="c-cat">' + esc(it.분야) + "</span>" +
          '<span class="c-type">' + esc(it.카테고리) + "</span>" +
          '<span class="c-name"><button type="button" class="t-btn" aria-expanded="false">' + esc(it.name) + "</button></span>" +
          '<span class="c-date">' + esc(openDisplay(it.date)) + "</span>" +
          '<span class="c-score">' + fmt2(r.total) + "</span>" +
          '<div class="eval-reasons" hidden>' +
            '<div class="score-break">AI ' + fmt2(r.ai) +
              (rolesOf("internal").length && !ER.hidesOthers() ? " · 내부 " + fmt2(r.internal) : "") +
              (rolesOf("coach").length ? " · 코치 " + fmt2(r.coach) : "") + "</div>" +
            '<div class="rz-grid">' +
              '<div class="rz-col"><div class="rz-h ai">AI 평가사유</div>' + aiReasonLines(w.평가사유) + "</div>" +
              ER.ids().filter(function (id) { return ER.canSee(id) && ((sc.scores || {})[id] || (sc.reasons || {})[id]); }).map(function (id) {
                var rs = (sc.reasons || {})[id], ss = (sc.scores || {})[id];
                return '<div class="rz-col"><div class="rz-h">' + esc(roleName(id)) + (ER.isCoach(id) ? " (코치)" : "") + ' 평가사유</div>' + personReasonLines(rs, ss) + "</div>";
              }).join("") +
            "</div>" +
          "</div>" +
        "</div>";
      });
      html += "</div>";
    });

    weeksEl.innerHTML = html || '<div class="empty">표시할 편성 데이터가 없습니다.</div>';
    if (metaEl) metaEl.textContent = label + " · " + totalItems + "개 항목";
  }

  function renderAll() {
    MONTHS = buildMonths();
    if (!MONTHS.order.length) {
      weeksEl.innerHTML = '<div class="empty">평가 데이터가 없습니다. build_eval_from_verified.py 로 longlist_data.js 를 생성했는지 확인하세요.</div>';
      return;
    }
    var tabHtml = "", nowYm = new Date().getFullYear() * 100 + new Date().getMonth() + 1;
    MONTHS.order.forEach(function (m) { tabHtml += '<button type="button" class="month-tab' + (MONTHS.map[m].ym < nowYm ? " past" : "") + '" data-m="' + esc(m) + '">' + esc(m) + "</button>"; });
    monthTabsEl.innerHTML = tabHtml + '<span class="pyeon-meta" id="pyeonMeta"></span>';
    metaEl = document.getElementById("pyeonMeta");

    var nowM = (new Date().getMonth() + 1) + "월";
    var def = (current && MONTHS.map[current]) ? current
      : (MONTHS.order.indexOf(nowM) >= 0 ? nowM : MONTHS.order[0]);
    renderMonth(def);
  }

  function boot() {
    monthTabsEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest(".month-tab") : null;
      if (b) renderMonth(b.getAttribute("data-m"));
    });

    // 행 클릭 → 평가사유(AI·평가자1·2) 펼침/접기 (펼친 영역 내부 클릭은 무시)
    weeksEl.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest(".eval-reasons")) return;
      var pick = e.target.closest ? e.target.closest(".pick") : null;
      if (!pick) return;
      var box = pick.querySelector(".eval-reasons");
      if (!box) return;
      var open = !box.hasAttribute("hidden");
      if (open) box.setAttribute("hidden", ""); else box.removeAttribute("hidden");
      pick.classList.toggle("open", !open);
      pick.querySelector(".t-btn").setAttribute("aria-expanded", !open);
    });

    SAVED = loadLocal();
    buildFlat();
    renderAll();   // 정적 데이터 + 로컬 점수 기준 즉시 표시
    document.getElementById("genFoot").textContent =
      ((DATASETS[0] && DATASETS[0].meta && DATASETS[0].meta.generated_at) ? "데이터 기준: " + DATASETS[0].meta.generated_at + " · " : "") +
      "원본: 평가 숏리스트 연동";

    // 서버에서 올린 작품(shortlist) + 점수(evaluations) 병합 후 갱신
    supaMerge(function () { buildFlat(); renderAll(); });

    // 다른 탭/창에서 평가 점수가 바뀌면 즉시 반영
    window.addEventListener("storage", function (e) {
      if (e.key === SAVE_KEY) { SAVED = loadLocal(); renderAll(); }
    });
    // 페이지 복귀 시 로컬 최신화
    window.addEventListener("focus", function () { SAVED = loadLocal(); renderAll(); });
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
