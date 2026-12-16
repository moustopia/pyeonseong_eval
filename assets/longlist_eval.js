/* =============================================================================
 *  편성회의 Agent — 평가 숏리스트 확인 페이지 로직 (멀티 카테고리)
 *  - 카테고리 탭: 콘텐츠 / 공연·전시 / 스포츠 (window.LONGLIST_DATASETS)
 *  - 작품 1개 = 목록 한 줄(article.wk): 총점 / 작품 정보 / 점수표(AI · 입력한 평가자 · 본인)
 *    평가자 자리는 제한 없음(assets/evaluators.js). 점수를 넣은 사람과 로그인한 본인만 점수표에 보인다.
 *  - 빠른 보기(quickViews)·검색·정렬, 30개씩 더 보기. 로그인은 점수를 넣으려 할 때만 묻는다.
 *  - 평점(행별) = 4축 평균(2자리)
 *    총점(작품별) = 평가자 평균 70% + AI 30% (한쪽만 있으면 있는 쪽)
 *  - 로그인 전과 코치 로그인 때는 다른 평가자 행을 숨기고 평균만 보여 준다 (config.js COACH_SEES_OTHERS 가 true 가 아니면, 편향 방지)
 *  - Supabase evaluations 행: evaluator = 역할 id(p1/c1…), evaluator_type = internal|coach
 *  - 카테고리별 컬럼/상세필드/필터를 동적 구성, 입력은 카테고리별로 분리 저장
 * ========================================================================== */
(function () {
  "use strict";

  var AXES = ["화제성", "독창성", "근접성", "영향성"];
  var esc = (window.Eval && window.Eval.esc) || function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  };

  /* ---------- 데이터셋 (구버전 호환: 단일 LONGLIST_DATA 도 수용) ----------
   * BASE_DATASETS = 정적 빌드 카테고리(영상/공연전시/스포츠).
   * 여기에 Supabase shortlist(롱리스트에서 올린 작품)를 병합한 뒤,
   * assembleDatasets() 가 통합('전체') 탭을 앞에 붙여 최종 DATASETS 를 만든다. */
  var BASE_DATASETS = window.LONGLIST_DATASETS;
  if (!BASE_DATASETS || !BASE_DATASETS.length) {
    BASE_DATASETS = [{
      key: "콘텐츠", label: "영상", nameField: "콘텐츠명",
      country: true, opendate: true, opendateField: "공개일", filterField: "유형",
      cols: [
        { f: "유형", label: "유형" }, { f: "세부유형", label: "세부유형" },
        { f: "콘텐츠명", label: "콘텐츠명" }, { f: "장르", label: "장르" },
        { f: "공개일", label: "공개일" }, { f: "플랫폼", label: "플랫폼" }
      ],
      detail: [{ f: "감독", label: "감독" }, { f: "출연진", label: "출연진" }, { f: "줄거리", label: "줄거리" }],
      meta: window.LONGLIST_META || {}, works: (window.LONGLIST_DATA || []).slice()
    }];
  }
  var DATASETS = [];   // assembleDatasets() 에서 채움

  // 게임 카테고리 — 보통은 categories.js 가 롱리스트 게임을 넣어 둔다. 그 자료가 없을 때만 동적 생성
  function gameTemplate() {
    return {
      key: "게임", label: "게임", nameField: "콘텐츠명",
      country: true, opendate: true, opendateField: "공개일", filterField: "유형",
      cols: [
        { f: "유형", label: "유형" }, { f: "콘텐츠명", label: "콘텐츠명" },
        { f: "장르", label: "장르" }, { f: "공개일", label: "공개일" }, { f: "플랫폼", label: "플랫폼·기종" }
      ],
      detail: [
        { f: "감독", label: "제작·배급" }, { f: "출연진", label: "주요 인물·성우" },
        { f: "줄거리", label: "개요" }, { f: "해시태그", label: "해시태그" }
      ],
      meta: { generated_at: "", source: "롱리스트에서 올린 작품", count: 0, window: {} },
      works: []
    };
  }

  // 정적 빌드에 없는 임의 카테고리(문화·축제 등)가 shortlist 로 올라오면 동적 생성하는 일반 템플릿
  function dynTemplate(key, label) {
    return {
      key: key, label: label || key, nameField: "콘텐츠명",
      country: false, opendate: true, opendateField: "공개일", filterField: "유형",
      cols: [
        { f: "유형", label: "유형" }, { f: "콘텐츠명", label: "제목" },
        { f: "장르", label: "장르" }, { f: "공개일", label: "공개일" }
      ],
      detail: [
        { f: "감독", label: "주최·제작" }, { f: "출연진", label: "참여" },
        { f: "줄거리", label: "개요" }, { f: "해시태그", label: "해시태그" }
      ],
      meta: { generated_at: "", source: "롱리스트에서 올린 작품", count: 0, window: {} },
      works: []
    };
  }

  /* ---------- 통합(전체) 데이터셋 합성 ----------
   * 영상(콘텐츠)·공연전시·스포츠를 한 탭에 모은다.
   * 각 작품의 카테고리·유형/분류·시작일(공개일 또는 기간 시작)을 통합 컬럼으로 노출.
   * 입력 상태는 콘텐츠명 기준 공통 저장소를 쓰므로 개별 탭과 자동 연동된다. */
  function buildAllDataset(dss) {
    var works = [];
    dss.forEach(function (ds) {
      var odf = ds.opendateField || (ds.opendate ? "공개일" : null);
      ds.works.forEach(function (w) {
        var copy = {};
        for (var k in w) { if (Object.prototype.hasOwnProperty.call(w, k)) copy[k] = w[k]; }
        copy.카테고리 = ds.label;
        copy.유형분류 = w.유형 || w.분류 || w.종목 || "";
        // 기간("2026-05-19 ~ 2026-10-25")·공개일 모두 선행 날짜를 시작일로 사용
        var od = odf ? String(w[odf] || "") : "";
        var dm = od.match(/\d{4}-\d{1,2}(?:-\d{1,2})?/);
        copy.시작일 = dm ? dm[0] : od;
        works.push(copy);
      });
    });
    return {
      key: "전체", label: "전체", nameField: "콘텐츠명",
      country: false, opendate: true, opendateField: "시작일", filterField: "카테고리",
      cols: [
        { f: "카테고리", label: "카테고리" }, { f: "유형분류", label: "유형·분류" },
        { f: "콘텐츠명", label: "콘텐츠명" }, { f: "시작일", label: "시작일" }
      ],
      detail: [
        { f: "장르", label: "장르" }, { f: "플랫폼", label: "플랫폼" },
        { f: "감독", label: "감독" }, { f: "출연진", label: "출연진" }, { f: "줄거리", label: "줄거리" },
        { f: "장소지역", label: "장소·지역" }, { f: "개최지", label: "개최지" }, { f: "기간", label: "기간" },
        { f: "주최기획", label: "주최·기획" }, { f: "주최", label: "주최" },
        { f: "출연작가", label: "출연·작가" }, { f: "참가선수", label: "참가·선수" }, { f: "개요", label: "개요" }
      ],
      meta: {
        generated_at: (dss[0] && dss[0].meta && dss[0].meta.generated_at) || "",
        source: "전체 통합", count: works.length, window: {}
      },
      works: works
    };
  }
  // 달: "" = 공개 예정 전체(본 목록), "2026-12" = 그 달 작품 모두(past_data.js + 본 목록)
  var period = "";
  function startMonths() {
    var out = [];
    BASE_DATASETS.forEach(function (ds) { ds.works.forEach(function (w) { out.push(w[ds.opendateField]); }); });
    return out;
  }
  function setPeriod(ym) {
    function go() {
      period = ym; shown = PAGE; openSet = {};
      if (ym && view === "soon" || ym && ym < window.EvalPast.now && view === "new") view = "all";
      assembleDatasets(); buildTabs(); loadDataset(activeIdx < DATASETS.length ? activeIdx : 0);
    }
    if (!ym || ym > window.EvalPast.now) return go();
    countEl.textContent = "불러오는 중…";
    window.EvalPast.load("past_data.js").then(go, function () { countEl.textContent = "지난 작품을 불러오지 못했습니다. 새로고침해 주세요."; });
  }
  // 최종 DATASETS 조립: 수집 데이터셋(BASE_DATASETS)을 편성 카테고리 탭으로 나누고 맨 앞에 '전체'를 붙인다.
  // 작품이 아직 없는 카테고리(음악)도 탭은 둔다. 목록 밖의 작품이 올라오면 그 이름의 탭이 뒤에 생긴다.
  function assembleDatasets() {
    var cats = window.EvalCats, bucket = {}, order = cats.LIST.slice();
    BASE_DATASETS.concat(period && period <= window.EvalPast.now ? window.PAST_DATASETS : []).forEach(function (ds) {
      ds.works.forEach(function (w) {
        if (period && String(w[ds.opendateField] || "").indexOf(period) !== 0) return;
        var c = cats.of(w, ds.key);
        if (order.indexOf(c) < 0) order.push(c);
        var b = bucket[c] = bucket[c] || { ds: ds, works: [] };
        b.works.push(w);
      });
    });
    var tabs = order.map(function (c) {
      var b = bucket[c], out = {};
      var base = b ? b.ds : (BASE_DATASETS.filter(function (d) { return d.key === c; })[0] || dynTemplate(c, c));
      for (var k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
      out.key = c; out.label = c; out.works = b ? b.works : [];
      return out;
    });
    DATASETS = [buildAllDataset(tabs)].concat(tabs);
  }

  // shortlist 행을 카테고리별 BASE_DATASETS 에 동기화한다.
  //  - 더 이상 shortlist 에 없는 '올림' 항목(내려간 작품)은 제거
  //  - 새로 올라온 항목은 추가(콘텐츠명 중복 제거, 게임은 동적 생성)
  //  ※ 정적 빌드 작품(_promoted 아님)과 점수(evaluations)는 건드리지 않는다.
  function mergeShortlist(rows) {
    rows = rows || [];
    var incoming = {};
    rows.forEach(function (r) {
      var n = String(r.content_name || (r.work && r.work.콘텐츠명) || "").trim();
      if (n) incoming[n] = true;
    });
    // 1) 내려간 올림 항목 제거
    BASE_DATASETS.forEach(function (ds) {
      ds.works = ds.works.filter(function (w) {
        return !(w._promoted && !incoming[String(w.콘텐츠명 || "").trim()]);
      });
    });
    // 2) 새로 올라온 항목 추가
    var byKey = {};
    BASE_DATASETS.forEach(function (ds) { byKey[ds.key] = ds; });
    rows.forEach(function (r) {
      var cat = r.category || "콘텐츠";
      var ds = byKey[cat];
      if (!ds) {
        // 빌드에 없는 카테고리는 해당 카테고리 탭을 동적 생성한다(영상으로 떨어뜨리지 않음).
        ds = (cat === "게임") ? gameTemplate() : dynTemplate(cat, cat);
        byKey[cat] = ds; BASE_DATASETS.push(ds);
      }
      if (!ds) return;
      var name = String(r.content_name || (r.work && r.work.콘텐츠명) || "").trim();
      if (!name) return;
      var dup = ds.works.some(function (w) { return String(w.콘텐츠명 || "").trim() === name; });
      if (dup) return;
      var w = r.work || {};
      w.콘텐츠명 = name;
      w._promoted = true;
      w._promoted_by = r.promoted_by || "";
      ds.works.push(w);
    });
  }

  function fetchShortlist() {
    if (!sbEnabled) return Promise.resolve([]);
    return SB.from("shortlist").select("*").then(function (res) {
      if (res.error) throw res.error;
      return res.data || [];
    }).catch(function (err) { console.warn("[shortlist] 불러오기 실패:", err); return []; });
  }

  // 평가 페이지에서 직접 '내리기' — shortlist 에서 삭제 후 재동기화(점수 evaluations 는 보존)
  function demotePromoted(i) {
    if (!sbEnabled) { setSync(window.EvalOffline, "err"); return; }
    var w = DATA[i];
    if (!w || !w._promoted) return;
    var name = String(w.콘텐츠명 || "").trim();
    if (!name) return;
    if (!window.confirm('"' + name + '" 을(를) 숏리스트에서 내릴까요?\n신규 롱리스트에는 그대로 남고, 이 표에서 제외됩니다. (입력한 점수는 보존)')) return;
    setSync("내리는 중…");
    SB.from("shortlist").delete().eq("content_name", name).then(function (res) {
      if (res.error) { console.error("[shortlist] 내리기 실패:", res.error); setSync("내리기 실패", "err"); return; }
      fetchShortlist().then(mergeShortlist).then(function () {
        assembleDatasets(); buildTabs(); loadDataset(activeIdx);
        setSync("내렸습니다 " + hhmm(), "ok");
      });
    });
  }

  /* ---------- 현재 데이터셋 상태 (loadDataset 에서 교체) ---------- */
  var activeIdx = 0;
  var DS, DATA, META, COLS, DETAIL, NAMEFIELD, FILTERFIELD, OPENDATEFIELD, HAS_OPENDATE;
  // 입력 상태는 카테고리와 무관하게 콘텐츠명 기준 공통 저장소에 보관한다.
  // (Supabase 도 content_name 기준이라, 전체↔개별 탭이 같은 작품을 자동 공유한다)
  var LS_KEY = "lle_eval_v3";       // { 콘텐츠명: { scores:{역할:{축:값}}, reasons:{역할:{축:글}} } }
  var LS_KEY_V2 = "lle_eval_v2";    // 이전 형식 { p1,p2,r1,r2 } — 처음 한 번 v3 로 옮긴다
  var NOTE = "주관식", WHY = AXES.concat(NOTE);   // 평가 이유(reasons)에 담는 글: 항목별 이유 + 주관식 평가
  var saved = {}, state = [], indexByName = {}, boundKey = {};

  /* ---------- 평가자 역할 (assets/evaluators.js 공용 모듈) ---------- */
  var CFG = window.LLE_CONFIG || {};
  var ER = window.EvalRoles;
  function isRole(id) { return ER.validId(id); }
  function roleGroup(id) { return ER.group(id); }
  function groupLabel(g) { return ER.groupLabel(g); }
  function allRoles() { return ER.ids(); }
  function roleName(id) { return ER.name(id); }
  // 화면에 보이는 역할(작품별): 본인 + 봐도 되는 사람 중 입력이 있는 사람(ER.canSee)
  function visibleRoles(i) {
    var cur = ER.current();
    var out = [];
    allRoles().forEach(function (r) { if (r === cur || (i != null && ER.canSee(r) && hasInput(i, r))) out.push(r); });
    if (cur && out.indexOf(cur) < 0) out.push(cur);
    return out;
  }
  function hasInput(i, r) {
    var sc = state[i].scores[r], rs = state[i].reasons[r];
    if (sc) for (var k = 0; k < AXES.length; k++) if (sc[AXES[k]] != null && sc[AXES[k]] !== "") return true;
    if (rs) for (var j = 0; j < WHY.length; j++) if (rs[WHY[j]]) return true;
    return false;
  }
  function scoresOf(i, r) { return state[i].scores[r] || (state[i].scores[r] = emptyScores()); }
  function reasonsOf(i, r) { return state[i].reasons[r] || (state[i].reasons[r] = emptyReasons()); }
  function emptyScores() { var r = {}; AXES.forEach(function (a) { r[a] = null; }); return r; }
  function emptyReasons() { var r = {}; WHY.forEach(function (a) { r[a] = ""; }); return r; }
  var countrySel = new Set();   // 국가·지역 다중 선택

  /* ---------- 평가자 로그인: evaluators.js 가 담당 ---------- */
  var serverNames = {};   // evaluations.evaluator_name (등록 전 이름 참고용)

  /* ---------- 이름 토큰 매칭 (build_eval_from_verified.py 의 신규/기존 판정과 동일 규칙) ----------
     배치마다 제목이 연도·회차·라운드·스폰서·괄호부제·띄어쓰기 차이로 약간씩 바뀌어
     콘텐츠명 정확일치가 깨질 수 있다. 핵심 토큰(연도/숫자/스폰서/일반용어 제거)으로
     동일 작품을 다시 이어 붙여 평가자 입력이 끊기지 않게 한다. */
  var NAME_ALIAS = [["에스포츠", "e스포츠"], ["epl", "프리미어리그"], ["프리미어 리그", "프리미어리그"]];
  var NAME_STOP = {};
  ("개막 챔피언십 선수권 본선 정규시즌 토너먼트 플레이오프 결승 준결승 종목 시즌 " +
   "페이즈 그랑프리 gp 인비테이셔널 미드시즌 신한 sol bc카드 한경 aig 카드").split(" ")
    .forEach(function (t) { if (t) NAME_STOP[t] = 1; });
  function coreTokens(name) {
    var s = String(name || "").toLowerCase();
    NAME_ALIAS.forEach(function (p) { s = s.split(p[0]).join(p[1]); });
    s = s.replace(/[()（）〈〉《》\[\]「」『』·\-—–\/,~:.'"‘’“”]/g, " ");
    var out = {};
    s.split(/\s+/).forEach(function (t) {
      if (!t) return;
      if (/^20\d\d(-\d\d)?$/.test(t)) return;   // 연도(2026, 2026-27)
      if (/^제?\d+회$/.test(t)) return;          // 제48회 / 16회
      if (/^\d+강$/.test(t)) return;             // 16강
      if (/^\d+차전$/.test(t)) return;           // 1차전
      if (/^\d+$/.test(t)) return;               // 순수 숫자
      if (/^[a-z]$/.test(t)) return;             // 단일 알파벳
      if (NAME_STOP[t]) return;
      out[t] = 1;
    });
    return Object.keys(out);
  }
  function tokenMatch(cur, hist) {
    if (!cur.length || !hist.length) return false;
    var hs = {}; hist.forEach(function (t) { hs[t] = 1; });
    var inter = cur.filter(function (t) { return hs[t]; });
    if (inter.length >= 2) return true;          // 공통 토큰 2개 이상 → 동일
    if (inter.length >= 1) {                      // 공통 1개 + 한쪽이 부분집합 → 동일
      var cs = {}; cur.forEach(function (t) { cs[t] = 1; });
      var curSub = cur.every(function (t) { return hs[t]; });
      var histSub = hist.every(function (t) { return cs[t]; });
      if (curSub || histSub) return true;
    }
    return false;
  }
  /* ---------- Supabase 공용 저장소 ---------- */
  var SB = null, sbEnabled = false;
  if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient) {
    try { SB = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); sbEnabled = true; } catch (e) { sbEnabled = false; }
  }
  function setSync(text, kind) {
    var el = document.getElementById("syncStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = "sync-status" + (kind ? " " + kind : "");
    if (/^저장(됨| 실패)/.test(text || "")) toast(text, kind);
  }
  // 목록을 내려가며 입력할 때도 저장 여부가 보이도록 화면 아래에 잠깐 띄운다(실패는 길게)
  var toastTimer = null;
  function toast(text, kind) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = text;
    t.className = "toast show" + (kind ? " " + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "toast"; }, kind === "err" ? 6000 : 1600);
  }
  function hhmm() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }
  // 서버의 모든 평가를 가져와 현재 카테고리 state 에 병합 (이름이 현 데이터셋에 있는 행만)
  function fetchAll() {
    if (!sbEnabled) return Promise.resolve(false);
    setSync("불러오는 중…");
    return SB.from("evaluations").select("*").then(function (res) {
      if (res.error) throw res.error;
      var rows = (res.data || []).filter(function (row) { return isRole(row.evaluator); });
      rows.forEach(function (row) { ER.ensure(row.evaluator, row.evaluator_name); if (row.evaluator_name) serverNames[row.evaluator] = row.evaluator_name; });
      function applyRow(i, row) {
        var person = row.evaluator;
        var sc = row.scores || {}, rs = row.reasons || {};
        var S = scoresOf(i, person), R = reasonsOf(i, person);
        AXES.forEach(function (a) {
          if (sc[a] != null && sc[a] !== "") S[a] = String(sc[a]);
        });
        WHY.forEach(function (a) { if (rs[a] != null) R[a] = String(rs[a]); });
        if (row.evaluator_name) serverNames[person] = row.evaluator_name;
      }
      // 1) 콘텐츠명 정확 일치 (기존 동작). 못 맞춘 행은 orphan 으로 모은다.
      var exactBound = {}, orphans = [];
      rows.forEach(function (row) {
        var i = indexByName[row.content_name];
        if (i == null) { orphans.push(row); return; }
        applyRow(i, row);
        exactBound[i + "|" + row.evaluator] = true;
      });
      // 2) 퍼지 재연결 — 이름이 약간 바뀐 행을 토큰 매칭으로 복구한다.
      //    안전장치: 현재 목록에서 '유일하게' 매칭될 때만, 그리고 같은 평가자의
      //    정확 일치(최신 입력)가 이미 있으면 덮어쓰지 않는다(오연결·역행 방지).
      var workTokens = DATA.map(function (w) { return coreTokens(w.콘텐츠명); });
      var reconnected = 0;
      orphans.forEach(function (row) {
        var ct = coreTokens(row.content_name);
        if (!ct.length) return;
        var hit = -1, multi = false;
        for (var i = 0; i < DATA.length; i++) {
          if (tokenMatch(ct, workTokens[i])) {
            if (hit === -1) hit = i; else { multi = true; break; }
          }
        }
        if (hit === -1 || multi) return;                    // 못 찾음 또는 모호 → 건너뜀
        if (exactBound[hit + "|" + row.evaluator]) return;  // 최신 정확 입력 우선
        applyRow(hit, row);
        boundKey[hit] = boundKey[hit] || {};
        boundKey[hit][row.evaluator] = row.content_name;    // 저장은 원래 행으로 보내 중복 방지
        reconnected++;
      });
      persist();
      setSync("동기화됨 " + hhmm() + (reconnected ? " · 이름변경 재연결 " + reconnected : ""), "ok");
      if (reconnected) console.info("[재연결] 이름이 바뀐 평가입력 " + reconnected + "건을 토큰 매칭으로 복구했습니다.");
      return true;
    }).catch(function (err) {
      console.error("[Supabase] fetch 실패:", err);
      setSync("불러오기 실패 · 로컬 데이터 사용", "err");
      return false;
    });
  }
  function pushRow(i, person) {
    if (!sbEnabled) return;
    // 퍼지 재연결된 항목은 DB의 원래(이전 이름) 행을 그대로 갱신해 중복 행을 만들지 않는다.
    var keyName = (boundKey[i] && boundKey[i][person]) || DATA[i].콘텐츠명;
    var row = {
      content_name: keyName,
      evaluator: person,
      evaluator_type: roleGroup(person),
      evaluator_name: roleName(person),
      scores: scoresOf(i, person),
      reasons: reasonsOf(i, person),
      updated_at: new Date().toISOString()
    };
    setSync("저장 중…");
    SB.from("evaluations").upsert(row, { onConflict: "content_name,evaluator" }).then(function (res) {
      if (res.error) { console.error("[Supabase] 저장 실패:", res.error); setSync("저장 실패 · 로컬 보관됨", "err"); }
      else setSync("저장됨 " + hhmm(), "ok");
    });
  }
  var pushTimers = {};
  function schedulePush(i, person) {
    if (!sbEnabled) return;
    var k = i + "|" + person;
    clearTimeout(pushTimers[k]);
    pushTimers[k] = setTimeout(function () { pushRow(i, person); }, 800);
  }

  function persist() {
    // 현 데이터셋(전체 또는 개별)의 작품만 갱신하고 나머지는 보존한다.
    var out = {};
    try { out = JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {}; } catch (e) { out = {}; }
    DATA.forEach(function (w, i) {
      out[w.콘텐츠명] = { scores: state[i].scores, reasons: state[i].reasons };
    });
    try { localStorage.setItem(LS_KEY, JSON.stringify(out)); } catch (e) {}
  }

  /* ---------- 점수 계산 ---------- */
  function parseScore(v) {
    if (v == null || v === "") return { empty: true, valid: true, value: null };
    var n = Number(v);
    if (isNaN(n) || n < 0 || n > 10) return { empty: false, valid: false, value: null };
    return { empty: false, valid: true, value: n };
  }
  function personRating(scores) {
    var sum = 0;
    for (var k = 0; k < AXES.length; k++) {
      var r = parseScore(scores[AXES[k]]);
      if (r.empty || !r.valid) return null;
      sum += r.value;
    }
    return Math.round((sum / AXES.length) * 100) / 100;
  }
  function aiRating(w) {
    if (w.평점 != null && w.평점 !== "") return Math.round(Number(w.평점) * 100) / 100;
    var sum = 0, cnt = 0;
    AXES.forEach(function (a) {
      if (w[a] != null && w[a] !== "") { sum += Number(w[a]); cnt++; }
    });
    return cnt ? Math.round((sum / cnt) * 100) / 100 : null;
  }
  // 평가자 평균 · AI · 총점 (evaluators.js 의 blend). 누가 보든 같은 값이다
  function ratingsOf(i) {
    return ER.blend(allRoles().map(function (r) { return state[i].scores[r] ? personRating(state[i].scores[r]) : null; }), aiRating(DATA[i]));
  }
  function totalOf(i) { return ratingsOf(i).total; }
  function totalCellHTML(i) {
    var g = ratingsOf(i), parts = [];   // 사람 점수가 있을 때만 구성을 풀어 쓴다
    if (g.human != null) parts.push("평가자 평균 " + fmt2(g.human));
    if (parts.length && g.ai != null) parts.push("AI " + fmt2(g.ai));
    return (g.total == null ? "–" : fmt2(g.total)) + '<span class="tot-sub">' + (parts.length ? parts.map(function (t) { return "<span>" + t + "</span>"; }).join("") : g.total == null ? "평가 전" : "AI만") + "</span>";
  }
  function fmt2(n) { return n == null ? "" : Number(n).toFixed(2); }

  /* ---------- 공개일 파싱 (콘텐츠 전용) ---------- */
  function openInfo(s) {
    var m = String(s == null ? "" : s).match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
    if (!m) return { key: "미정", label: "미정", sort: 99999999 };
    var month = parseInt(m[2], 10);
    var ym = parseInt(m[1], 10) * 10000 + month * 100;   // 해를 넘겨도 12월 다음에 1월이 오도록 연도까지 본다
    if (!m[3]) return { key: month + "-0", label: month + "월 (주 미정)", sort: ym + 90 };
    var day = parseInt(m[3], 10);
    var wk = Math.floor((day - 1) / 7) + 1;
    return { key: month + "-" + wk, label: month + "월 " + wk + "주", sort: ym + wk };
  }
  function openDisplay(s) {
    s = String(s == null ? "" : s) || "-";
    s = s.replace(/(\d{4})-(\d{1,2})-(\d{1,2})/g, function (_, y, mm, dd) { return parseInt(mm, 10) + "/" + parseInt(dd, 10); });
    s = s.replace(/(\d{4})-(\d{1,2})/g, function (_, y, mm) { return parseInt(mm, 10) + "월"; });
    return s;
  }

  /* ---------- DOM refs ---------- */
  var rowsEl = document.getElementById("rows");
  var emptyEl = document.getElementById("empty");
  var countEl = document.getElementById("count");
  var typeBtn = document.getElementById("ms-유형-btn");
  var typePanel = document.getElementById("ms-유형-panel");
  var typeLbl = document.getElementById("lbl-유형");
  var omBtn = document.getElementById("ms-공개월-btn");
  var omPanel = document.getElementById("ms-공개월-panel");
  var typeSet = new Set();    // 선택된 유형/분류/종목 (다중 선택)
  var monthSet = new Set();   // 선택된 공개월·주차 key (다중 선택)

  /* ---------- 빠른 보기 · 정렬 · 검색 ---------- */
  var PAGE = 30;                 // 한 번에 보여 줄 개수
  var shown = PAGE;
  var view = "all", sortKey = "total", query = "";
  var openSet = {};              // 펼쳐 둔 작품(콘텐츠명)
  function isoToday(plus) {
    var d = new Date(); d.setDate(d.getDate() + (plus || 0));
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function startOf(w) {   // 시작일 yyyy-mm-dd (일이 없으면 yyyy-mm, 날짜가 없으면 "")
    var m = String(w[OPENDATEFIELD] || w.시작일 || "").match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
    if (!m) return "";
    var p = function (n) { return (n.length < 2 ? "0" : "") + n; };
    return m[1] + "-" + p(m[2]) + (m[3] ? "-" + p(m[3]) : "");
  }
  // 내 평가 완료 = 네 축을 모두 채움(일부만 채운 작품은 아직 평가 안 한 것으로 센다)
  function isMine(i) {
    var cur = ER.current();
    return !!cur && !!state[i].scores[cur] && personRating(state[i].scores[cur]) != null;
  }
  var VIEWS = [
    { key: "all", label: "모두", test: function () { return true; } },
    { key: "new", label: "이번에 새로 들어온 것", test: function (i) { return DATA[i]._diff === "new"; } },
    { key: "todo", label: "내가 아직 평가 안 한 것", mine: true, test: function (i) { return !isMine(i); } },
    { key: "done", label: "내가 평가한 것", mine: true, test: function (i) { return isMine(i); } },
    { key: "soon", label: "2주 안에 시작", test: function (i) {
      var d = startOf(DATA[i]); return d.length === 10 && d >= isoToday() && d <= isoToday(14);
    } }
  ];
  function viewOf(key) { return VIEWS.filter(function (v) { return v.key === key; })[0] || VIEWS[0]; }
  function buildViews() {
    var base = filteredIndices(), logged = !!ER.current();
    document.getElementById("periods").innerHTML = window.EvalPast.chipsHTML(period, startMonths());
    document.getElementById("quickViews").innerHTML = VIEWS.map(function (v) {
      if (period && (v.key === "soon" || v.key === "new" && period < window.EvalPast.now)) return "";
      if (v.key === "done" && !logged) return "";
      var n = (v.mine && !logged) ? "" : base.filter(v.test).length;
      return '<button type="button" class="qv' + (view === v.key ? " on" : "") + '" data-view="' + v.key + '" aria-pressed="' + (view === v.key) + '">' +
        esc(v.label) + (n === "" ? "" : ' <span class="qv-n">' + n + "</span>") + "</button>";
    }).join("");
    // 내 진행 상황(현재 카테고리)
    var pr = document.getElementById("progress");
    var done = logged ? DATA.filter(function (_, i) { return isMine(i); }).length : 0;
    pr.hidden = !logged;
    if (logged) {
      pr.querySelector("b").textContent = done + " / " + DATA.length;
      pr.querySelector("i").style.width = (DATA.length ? done / DATA.length * 100 : 0) + "%";
    }
  }
  // 로그인이 필요한 동작: 로그인 창을 열고, 로그인하면 하려던 일을 이어서 한다
  var afterLogin = null;
  function needLogin(then) {
    if (ER.current()) { then(); return; }
    afterLogin = then;
    ER.openLogin();
  }
  function setView(key) {
    var v = viewOf(key);
    function go() { view = key; shown = PAGE; render(); }
    if (v.mine) needLogin(go); else go();
  }

  /* ---------- 필터 옵션 빌드 (데이터셋 전환 시 재구성) ---------- */
  function buildFilters() {
    // 유형/분류/종목 다중 필터
    typeLbl.textContent = FILTERFIELD;
    var vals = Array.from(new Set(DATA.map(function (w) { return (w[FILTERFIELD] || "").trim(); }).filter(Boolean)))
      .sort(function (a, b) { return a.localeCompare(b, "ko"); });
    typePanel.innerHTML = vals.map(function (v) {
      return '<label class="ms-opt"><input type="checkbox" value="' + esc(v) + '" /> ' + esc(v) + "</label>";
    }).join("");
    typeSet.clear();
    typeBtn.textContent = "전체"; typeBtn.classList.remove("on");
    // 고를 것이 하나뿐이거나 위 탭과 겹치면(전체 탭의 카테고리) 숨긴다
    document.getElementById("fg-유형").hidden = DS.key === "전체" || vals.length < 2;

    // 국가 다중 선택 (콘텐츠 전용)
    var fgCountry = document.getElementById("fg-국가");
    var panel = document.getElementById("ms-국가-panel");
    var btn = document.getElementById("ms-국가-btn");
    countrySel.clear();
    var named = DATA.some(function (w) { return window.EvalPlaces.of(w)[0] !== window.EvalPlaces.NONE; });
    fgCountry.style.display = named ? "" : "none";
    panel.innerHTML = named ? window.EvalPlaces.optionsHTML(DATA) : "";
    btn.textContent = "전체"; btn.classList.remove("on");

    // 공개월·주차 다중 선택
    var fgOpen = document.getElementById("fg-공개월");
    monthSet.clear();
    omBtn.textContent = "전체"; omBtn.classList.remove("on");
    if (HAS_OPENDATE) {
      fgOpen.style.display = "";
      var map = {};
      DATA.forEach(function (w) { var o = openInfo(w[OPENDATEFIELD]); map[o.key] = { label: o.label, sort: o.sort }; });
      var entries = Object.keys(map)
        .map(function (k) { return { key: k, label: map[k].label, sort: map[k].sort }; })
        .sort(function (a, b) { return a.sort - b.sort; });
      omPanel.innerHTML = entries.map(function (e) {
        return '<label class="ms-opt"><input type="checkbox" value="' + esc(e.key) + '" /> ' + esc(e.label) + "</label>";
      }).join("");
    } else {
      fgOpen.style.display = "none";
      omPanel.innerHTML = "";
    }
  }

  function clearMS(set, btnId, panelId) {
    set.clear();
    var p = document.getElementById(panelId);
    if (p) Array.prototype.forEach.call(p.querySelectorAll("input[type=checkbox]"), function (c) { c.checked = false; });
    var b = document.getElementById(btnId);
    if (b) { b.textContent = "전체"; b.classList.remove("on"); }
  }
  function resetFilters() {
    clearMS(typeSet, "ms-유형-btn", "ms-유형-panel");
    clearMS(monthSet, "ms-공개월-btn", "ms-공개월-panel");
    clearMS(countrySel, "ms-국가-btn", "ms-국가-panel");
    var ai = document.getElementById("f-ai");
    ai.value = "0";
    document.getElementById("f-ai-val").textContent = "전체";
    query = ""; document.getElementById("f-q").value = "";
    view = "all"; shown = PAGE;
  }
  // 휴대폰에서 접혀 있는 '필터' 버튼에 적용 중인 개수를 보여 준다
  function updateFilterBtn() {
    var n = typeSet.size + monthSet.size + countrySel.size + (parseFloat(document.getElementById("f-ai").value) > 0 ? 1 : 0);
    document.getElementById("filterN").textContent = n || "";
    document.getElementById("resetBtn").hidden = !(n || query || view !== "all");
  }

  function visibleIndices() { return filteredIndices().filter(viewOf(view).test); }
  var SEARCH_FIELDS = ["콘텐츠명", "감독", "출연진", "출연작가", "주요참가", "참가선수", "저자역자", "출판사", "장르", "플랫폼", "장소지역", "개최지", "주최", "주최기획", "주최주관"];
  function filteredIndices() {
    var q = query.trim().toLowerCase();
    var aiMin = parseFloat(document.getElementById("f-ai").value) || 0;
    var out = [];
    DATA.forEach(function (w, i) {
      if (typeSet.size && !typeSet.has((w[FILTERFIELD] || "").trim())) return;
      if (countrySel.size && !window.EvalPlaces.matches(w, countrySel)) return;
      if (HAS_OPENDATE && monthSet.size && !monthSet.has(openInfo(w[OPENDATEFIELD]).key)) return;
      if (aiMin > 0) {
        var r = aiRating(w);
        if (r == null || r < aiMin) return;
      }
      if (q && SEARCH_FIELDS.map(function (f) { return w[f] || ""; }).join(" ").toLowerCase().indexOf(q) < 0) return;
      out.push(i);
    });
    return out;
  }

  /* ---------- 렌더 ---------- */
  var MINE_LABEL = "내 점수";
  function inputCell(i, person, axis) {
    var v = scoresOf(i, person)[axis];
    return '<span class="mx-v"><input class="score-in" type="number" min="0" max="10" step="0.5" inputmode="decimal" ' +
      'aria-label="' + esc(DATA[i].콘텐츠명 + " " + axis + " 점수") + '" data-i="' + i + '" data-p="' + person + '" data-a="' + axis + '"' +
      ' value="' + (v == null ? "" : esc(v)) + '" /></span>';
  }
  function rateText(r) { return r == null ? "–" : fmt2(r); }
  // 점수표: AI → 다른 평가자 → 내 점수(입력칸). 로그인 전에는 마지막 줄이 '평가' 버튼
  function matrixHTML(i, w) {
    var cur = ER.current(), html = '<div class="mx-row mx-head"><span></span>';
    AXES.forEach(function (a) { html += '<span class="mx-v">' + a + "</span>"; });
    html += '<span class="mx-r">평점</span></div>';
    html += '<div class="mx-row ai"><span class="mx-who">AI</span>';
    AXES.forEach(function (a) { html += '<span class="mx-v">' + esc(w[a] == null || w[a] === "" ? "–" : w[a]) + "</span>"; });
    html += '<span class="mx-r">' + rateText(aiRating(w)) + "</span></div>";
    visibleRoles(i).forEach(function (p) {
      if (p === cur) return;
      html += '<div class="mx-row ' + roleGroup(p) + '"><span class="mx-who" title="' + esc(groupLabel(roleGroup(p))) + '">' + esc(roleName(p)) + "</span>";
      AXES.forEach(function (a) { var v = scoresOf(i, p)[a]; html += '<span class="mx-v">' + (v == null ? "–" : esc(v)) + "</span>"; });
      html += '<span class="mx-r">' + rateText(personRating(scoresOf(i, p))) + "</span></div>";
    });
    if (cur) {
      html += '<div class="mx-row mine"><span class="mx-who">' + MINE_LABEL + "</span>";
      AXES.forEach(function (a) { html += inputCell(i, cur, a); });
      html += '<span class="mx-r" id="rate-' + i + "-" + cur + '">' + rateText(personRating(scoresOf(i, cur))) + "</span></div>" +
        '<label class="mx-note"><span>주관식 평가</span><textarea class="reason-in" rows="2" placeholder="자유롭게 적어 주세요" data-i="' + i + '" data-r="' + cur + '" data-a="' + NOTE + '">' +
        esc(reasonsOf(i, cur)[NOTE] || "") + "</textarea></label>";
    } else {
      html += '<button type="button" class="mx-add" data-i="' + i + '" aria-label="' + esc(w.콘텐츠명) + ' 평가">평가</button>';
    }
    return html;
  }
  function cmpTotal(a, b) {
    var ta = totalOf(a), tb = totalOf(b);
    if (ta == null && tb == null) return a - b;
    if (ta == null) return 1;
    if (tb == null) return -1;
    if (tb !== ta) return tb - ta;
    return a - b;
  }
  // 시작일 빠른 순: 앞으로 시작할 것 → 이미 시작한 것 → 날짜 미정
  function dateRank(i) {
    if (period) { var p = startOf(DATA[i]); return p.length === 7 ? p + "-99" : p || "9"; }   // 달을 고르면 1일부터 차례로
    var d = startOf(DATA[i]), today = isoToday();
    if (!d) return "3";
    if (d.length === 7) return (d < today.slice(0, 7) ? "2" : "1") + d + "-99";
    return (d < today ? "2" : "1") + d;
  }
  function sorted(idxs) {
    if (sortKey === "date") return idxs.sort(function (a, b) { var x = dateRank(a), y = dateRank(b); return x < y ? -1 : x > y ? 1 : cmpTotal(a, b); });
    if (sortKey === "name") return idxs.sort(function (a, b) { return window.EvalCats.byName(DATA[a].콘텐츠명, DATA[b].콘텐츠명); });
    return idxs.sort(cmpTotal);
  }

  function reasonsHTML(i) {
    var cur = ER.current(), html = "";
    visibleRoles(i).forEach(function (p) {
      if (p === cur) return;
      var rs = reasonsOf(i, p);
      var rows = [NOTE].concat(AXES).filter(function (a) { return rs[a]; });
      if (!rows.length) return;
      html += '<div class="dt-sec"><h4>' + esc(roleName(p)) + " 평가</h4>" + rows.map(function (a) {
        return '<div class="rsn-sec"><div class="rsn-label">' + (a === NOTE ? "주관식 평가" : a) + '</div><div class="rsn-body">' + esc(rs[a]) + "</div></div>";
      }).join("") + "</div>";
    });
    if (cur) {
      html += '<div class="dt-sec"><h4>항목별 이유 <small>쓰지 않아도 됩니다</small></h4><div class="rz-grid2">' + AXES.map(function (a) {
        return '<label class="rz-row">' + a + '<textarea class="reason-in" rows="2" data-i="' + i + '" data-r="' + cur + '" data-a="' + a + '">' +
          esc(reasonsOf(i, cur)[a] || "") + "</textarea></label>";
      }).join("") + "</div></div>";
    }
    return html;
  }

  function reasonBlocks(text) {
    text = String(text == null ? "" : text).trim();
    if (!text) return "";
    var re = /\[([^\]]+)\]\s*([\s\S]*?)(?=\s*\[[^\]]+\]|$)/g;
    var m, out = "", any = false;
    while ((m = re.exec(text))) {
      var label = m[1].trim();
      var body = m[2].trim();
      if (!label && !body) continue;
      any = true;
      out += '<div class="rsn-sec"><div class="rsn-label">' + esc(label) + '</div>' +
        '<div class="rsn-body">' + esc(body) + "</div></div>";
    }
    return any ? out : '<div class="rsn-body">' + esc(text) + "</div>";
  }

  function safeURL(u) { return /^https?:\/\//i.test(String(u || "")) ? String(u) : ""; }
  function detailHTML(i) {
    var w = DATA[i], dl = "", url = safeURL(w.URL);
    DETAIL.forEach(function (d) {
      var dv = w[d.f];
      if (dv == null || dv === "") return;  // 통합 탭처럼 카테고리별로 비는 필드는 숨김
      dl += "<dt>" + esc(d.label) + "</dt><dd>" + esc(dv) + "</dd>";
    });
    if (url) dl += '<dt>링크</dt><dd><a href="' + esc(url).replace(/"/g, "&quot;") + '" target="_blank" rel="noopener">원문 보기</a></dd>';
    return (dl ? '<dl class="dl">' + dl + "</dl>" : "") +
      (w.평가사유 ? '<div class="dt-sec ai"><h4>AI 평가 이유</h4>' + reasonBlocks(w.평가사유) + "</div>" : "") +
      reasonsHTML(i) +
      (w._promoted ? '<p class="dt-prom">롱리스트에서 올린 작품입니다' + (w._promoted_by ? " (" + esc(w._promoted_by) + ")" : "") +
        '. <button type="button" class="prom-down" data-i="' + i + '" title="신규 롱리스트에는 남고 점수도 보존됩니다">숏리스트에서 내리기</button></p>' : "");
  }

  function workHTML(i) {
    var w = DATA[i], opened = !!openSet[w.콘텐츠명];
    var date = "", meta = "";
    COLS.forEach(function (c) {
      if (c.f === NAMEFIELD || c.f === "카테고리") return;
      var v = String(w[c.f] == null ? "" : w[c.f]).trim();
      if (!v || v === "-") return;
      if (c.f === OPENDATEFIELD || c.f === "기간") { date = openDisplay(v); return; }
      meta += "<span>" + esc(v) + "</span>";
    });
    return '<article class="wk' + (isMine(i) ? " done" : "") + (opened ? " open" : "") + '" data-work="' + i + '">' +
      '<div class="wk-total" id="total-' + i + '">' + totalCellHTML(i) + "</div>" +
      '<div class="wk-info">' +
        '<h2><button type="button" class="wk-name" aria-expanded="' + opened + '" aria-controls="detail-' + i + '" data-i="' + i + '">' + esc(w.콘텐츠명 || "-") + "</button></h2>" +
        '<div class="wk-meta">' +
          (w._diff === "new" ? '<em class="tg new">신규</em>' : "") +
          (w._promoted ? '<em class="tg prom">추가</em>' : "") +
          (DS.key === "전체" ? '<em class="tg">' + esc(w.카테고리) + "</em>" : "") +
          (date ? "<b>" + esc(date) + "</b>" : "") + meta +
        "</div>" +
      "</div>" +
      '<div class="wk-mx">' + matrixHTML(i, w) + "</div>" +
      '<div class="wk-detail" id="detail-' + i + '"' + (opened ? "" : " hidden") + ">" + (opened ? detailHTML(i) : "") + "</div>" +
      "</article>";
  }

  var order = [];      // 지금 보기의 작품 순서. 점수를 넣는 동안에는 줄이 움직이지 않게 다시 정렬하지 않는다
  function render() {
    order = sorted(visibleIndices());
    rowsEl.innerHTML = order.slice(0, shown).map(workHTML).join("");
    buildViews();
    updateFilterBtn();
    updateMore();
    var none = !order.length;
    emptyEl.style.display = none ? "block" : "none";
    if (none) emptyEl.querySelector("p").textContent =
      view === "todo" && !filteredIndices().some(function (i) { return !isMine(i); }) && filteredIndices().length ? "이 목록은 모두 평가했습니다." :
      !DATA.length ? DS.label + " 작품은 다음 수집부터 들어옵니다." :
      view === "done" ? "아직 평가한 작품이 없습니다." : "조건에 맞는 작품이 없습니다.";
    document.getElementById("emptyReset").hidden = !DATA.length;
    countEl.textContent = order.length + "개";
  }
  function updateMore() {
    var left = order.length - shown, btn = document.getElementById("moreBtn");
    btn.hidden = left <= 0;
    btn.textContent = Math.min(PAGE, left) + "개 더 보기 (남은 " + left + "개)";
  }
  function showMore() {
    var from = shown; shown += PAGE;
    rowsEl.insertAdjacentHTML("beforeend", order.slice(from, shown).map(workHTML).join(""));
    updateMore();
  }
  function focusScore(i) {
    var el = rowsEl.querySelector('.score-in[data-i="' + i + '"]');
    if (el) { el.focus(); el.select(); }
  }

  /* ---------- CSV 내보내기 ---------- */
  function csvCell(v) {
    var s = (v == null) ? "" : String(v);
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function exportCSV() {
    var idxs = visibleIndices();
    var leadLabels = COLS.map(function (c) { return c.label; });
    var detailLabels = DETAIL.map(function (d) { return d.label; });
    var head = ["순위"].concat(leadLabels);
    if (HAS_OPENDATE) head.push("공개월주차");
    head = head.concat(["평가자 구분", "평가자", "화제성", "독창성", "근접성", "영향성", "평점", "평가자 평균", "총점",
      "주관식 평가", "화제성사유", "독창성사유", "근접성사유", "영향성사유"], detailLabels, ["AI평가사유"]);
    var lines = [head.map(csvCell).join(",")];

    idxs.forEach(function (i) {
      var w = DATA[i];
      var g = ratingsOf(i), tot = g.total;
      var leadVals = COLS.map(function (c) { return w[c.f]; });
      var omLabel = HAS_OPENDATE ? openInfo(w[OPENDATEFIELD]).label : null;
      var detailVals = DETAIL.map(function (d) { return w[d.f]; });
      var rows = allRoles().filter(function (r) { return ER.canSee(r) && hasInput(i, r); }).map(function (r) {
        return { who: roleName(r), grp: groupLabel(roleGroup(r)), sc: scoresOf(i, r), rate: personRating(scoresOf(i, r)), rsn: reasonsOf(i, r) };
      });
      rows.push({ who: "AI", grp: "AI", sc: { 화제성: w.화제성, 독창성: w.독창성, 근접성: w.근접성, 영향성: w.영향성 }, rate: aiRating(w), rsn: null });
      rows.forEach(function (rw) {
        var rsn = rw.rsn || {};
        var line = [w.순위].concat(leadVals);
        if (HAS_OPENDATE) line.push(omLabel);
        line = line.concat([
          rw.grp, rw.who,
          rw.sc.화제성, rw.sc.독창성, rw.sc.근접성, rw.sc.영향성,
          (rw.rate == null ? "" : fmt2(rw.rate)),
          fmt2(g.human), (tot == null ? "" : fmt2(tot)),
          rsn[NOTE] || "", rsn.화제성 || "", rsn.독창성 || "", rsn.근접성 || "", rsn.영향성 || ""
        ], detailVals, [w.평가사유]);
        lines.push(line.map(csvCell).join(","));
      });
    });

    var csv = "﻿" + lines.join("\r\n");
    var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);
    var d = new Date();
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var fname = "평가숏리스트_" + DS.label + "_" + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + ".csv";
    var a = document.createElement("a");
    a.href = url; a.download = fname;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ---------- 데이터셋 로드/전환 ---------- */
  function loadDataset(idx) {
    activeIdx = idx;
    DS = DATASETS[idx];
    DATA = DS.works.slice();
    META = DS.meta || {};
    COLS = DS.cols;
    DETAIL = DS.detail;
    NAMEFIELD = DS.nameField || "콘텐츠명";
    FILTERFIELD = DS.filterField || "유형";
    OPENDATEFIELD = DS.opendateField || "공개일";
    HAS_OPENDATE = !!DS.opendate;

    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {}; } catch (e) { saved = {}; }
    // 이전 형식(v2: p1/p2/r1/r2)만 있으면 한 번 옮긴다
    if (!Object.keys(saved).length) {
      try {
        var old = JSON.parse(localStorage.getItem(LS_KEY_V2) || "{}") || {};
        Object.keys(old).forEach(function (name) {
          var o = old[name] || {};
          saved[name] = { scores: { p1: o.p1, p2: o.p2 }, reasons: { p1: o.r1, p2: o.r2 } };
        });
        if (Object.keys(saved).length) localStorage.setItem(LS_KEY, JSON.stringify(saved));
      } catch (e) {}
    }
    state = DATA.map(function (w) {
      var s = saved[w.콘텐츠명] || {};
      var ss = s.scores || {}, rr = s.reasons || {};
      function pickScore(o) { var r = {}; AXES.forEach(function (a) { r[a] = (o && o[a] != null && o[a] !== "") ? String(o[a]) : null; }); return r; }
      function pickReason(o) { var r = {}; WHY.forEach(function (a) { r[a] = (o && o[a] != null) ? String(o[a]) : ""; }); return r; }
      var st = { scores: {}, reasons: {} };
      Object.keys(ss).forEach(function (r) { if (isRole(r)) { ER.ensure(r); st.scores[r] = pickScore(ss[r]); } });
      Object.keys(rr).forEach(function (r) { if (isRole(r)) { ER.ensure(r); st.reasons[r] = pickReason(rr[r]); } });
      return st;
    });
    indexByName = {};
    boundKey = {};
    DATA.forEach(function (w, i) { indexByName[w.콘텐츠명] = i; });

    // 헤더 텍스트
    var win = META.window || {};
    document.getElementById("meta").textContent =
      (win.start ? "평가기간 " + openDisplay(win.start) + "~" + openDisplay(win.end) + " · " : "") +
      DATA.length + "개 · 10점 만점";
    document.getElementById("genFoot").textContent =
      (META.generated_at ? "데이터 기준: " + META.generated_at + " · " : "") + "원본: " + (META.source || "");

    buildFilters();
    render();
    if (sbEnabled) { fetchAll().then(function () { if (!typing()) render(); }); }
  }

  // 점수·사유를 쓰는 중이면 화면을 다시 그리지 않는다(입력 중인 칸이 사라지지 않게)
  function typing() {
    var a = document.activeElement;
    return !!(a && a.classList && (a.classList.contains("score-in") || a.classList.contains("reason-in")));
  }

  /* ---------- 카테고리 탭 ---------- */
  function buildTabs() {
    var el = document.getElementById("catTabs");
    if (!el) return;
    el.innerHTML = DATASETS.map(function (d, idx) {
      return '<button type="button" class="cat-tab' + (idx === activeIdx ? " active" : "") + '" data-idx="' + idx + '">' +
        esc(d.label) + ' <span class="cat-n">' + d.works.length + "</span></button>";
    }).join("");
    Array.prototype.forEach.call(el.querySelectorAll(".cat-tab"), function (t) { t.classList.toggle("active", +t.getAttribute("data-idx") === activeIdx); });
  }

  /* ---------- 일회성 이벤트 와이어링 ---------- */
  function wireOnce() {
    // 다중 선택 드롭다운(유형/분류·공개월·국가) 공통 토글
    function wireMS(boxId, btnId, panelId, set) {
      var btn = document.getElementById(btnId);
      var panel = document.getElementById(panelId);
      var box = document.getElementById(boxId);
      if (!btn || !panel) return;
      function syncLabel() {
        btn.textContent = set.size === 0 ? "전체" : (set.size + "개 선택");
        btn.classList.toggle("on", set.size > 0);
      }
      function open(o) { panel.hidden = !o; btn.setAttribute("aria-expanded", o ? "true" : "false"); }
      btn.addEventListener("click", function () { open(panel.hidden); });   // 클릭을 막지 않아야 다른 메뉴가 닫힌다
      box.addEventListener("keydown", function (e) { if (e.key === "Escape" && !panel.hidden) { open(false); btn.focus(); } });
      panel.addEventListener("change", function (e) {
        var cb = e.target;
        if (!cb || cb.type !== "checkbox") return;
        if (cb.checked) set.add(cb.value); else set.delete(cb.value);
        shown = PAGE;
        syncLabel();
        render();
      });
      document.addEventListener("click", function (e) { if (box && !box.contains(e.target)) open(false); });
    }
    wireMS("ms-유형", "ms-유형-btn", "ms-유형-panel", typeSet);
    wireMS("ms-공개월", "ms-공개월-btn", "ms-공개월-panel", monthSet);
    wireMS("ms-국가", "ms-국가-btn", "ms-국가-panel", countrySel);

    // AI 평점 슬라이더
    (function () {
      var slider = document.getElementById("f-ai");
      var valEl = document.getElementById("f-ai-val");
      slider.addEventListener("input", function () {
        valEl.textContent = parseFloat(slider.value) === 0 ? "전체" : slider.value;
        shown = PAGE;
        render();
      });
    })();

    document.getElementById("resetBtn").addEventListener("click", function () { resetFilters(); render(); });
    document.getElementById("exportBtn").addEventListener("click", exportCSV);
    document.getElementById("emptyReset").addEventListener("click", function () { resetFilters(); render(); });
    document.getElementById("moreBtn").addEventListener("click", showMore);
    document.getElementById("quickViews").addEventListener("click", function (e) {
      var b = e.target.closest(".qv"); if (b) setView(b.getAttribute("data-view"));
    });
    document.getElementById("f-sort").addEventListener("change", function () { sortKey = this.value; shown = PAGE; render(); });
    var qTimer;
    document.getElementById("f-q").addEventListener("input", function () {
      var v = this.value; clearTimeout(qTimer);
      qTimer = setTimeout(function () { query = v; shown = PAGE; render(); }, 180);
    });
    var fb = document.getElementById("filterBtn");
    fb.addEventListener("click", function () {
      var on = document.getElementById("filterbar").classList.toggle("open");
      fb.setAttribute("aria-expanded", on);
    });
    // 위쪽 로그인 버튼으로 직접 여는 경우에는 이전에 하려던 동작을 잇지 않는다
    document.getElementById("authBtn").addEventListener("click", function () { afterLogin = null; }, true);

    // 카테고리 탭 전환
    var tabsEl = document.getElementById("catTabs");
    if (tabsEl) {
      tabsEl.addEventListener("click", function (e) {
        var t = e.target.closest ? e.target.closest(".cat-tab") : null;
        if (!t) return;
        var idx = +t.getAttribute("data-idx");
        if (idx === activeIdx) return;
        activeIdx = idx;
        buildTabs();
        var keep = view;           // 빠른 보기는 카테고리를 옮겨도 유지한다
        resetFilters();
        view = keep;
        loadDataset(idx);
      });
    }

    /* 행 입력 이벤트 (위임) */
    rowsEl.addEventListener("input", function (e) {
      var el = e.target;
      if (!el.classList) return;
      if (el.classList.contains("reason-in")) {
        var ri = +el.getAttribute("data-i");
        var rk = el.getAttribute("data-r");
        var ra = el.getAttribute("data-a");
        if (!isRole(rk)) return;
        reasonsOf(ri, rk)[ra] = el.value;
        persist();
        schedulePush(ri, rk);
        return;
      }
      if (!el.classList.contains("score-in")) return;
      var i = +el.getAttribute("data-i");
      var p = el.getAttribute("data-p");
      var a = el.getAttribute("data-a");
      var pr = parseScore(el.value);
      var bad = !pr.valid || (el.validity && el.validity.badInput);
      el.classList.toggle("invalid", bad);
      el.setAttribute("aria-invalid", bad);
      if (!isRole(p)) return;
      if (bad) { toast("점수는 0~10 사이로 넣어 주세요. 이 값은 저장되지 않았습니다.", "err"); return; }
      if (document.getElementById("toast").classList.contains("err")) document.getElementById("toast").className = "toast";   // 고쳤으면 오류 안내를 바로 치운다
      scoresOf(i, p)[a] = (el.value === "") ? null : el.value;
      persist();
      schedulePush(i, p);
      var rcell = document.getElementById("rate-" + i + "-" + p);
      if (rcell) rcell.textContent = rateText(personRating(scoresOf(i, p)));
      var tcell = document.getElementById("total-" + i);
      if (tcell) tcell.innerHTML = totalCellHTML(i);
      var art = el.closest(".wk");
      if (art) art.classList.toggle("done", isMine(i));
      buildViews();
    });

    // 엔터: 다음 칸으로. 네 축을 다 채우면 다음 작품의 첫 칸으로 간다
    rowsEl.addEventListener("keydown", function (e) {
      var el = e.target;
      if (!el.classList || !el.classList.contains("score-in") || e.key !== "Enter") return;
      e.preventDefault();
      var inputs = Array.prototype.slice.call(rowsEl.querySelectorAll("input.score-in"));
      var idx = inputs.indexOf(el);
      if (idx === inputs.length - 1 && order.length > shown) {
        showMore();
        inputs = Array.prototype.slice.call(rowsEl.querySelectorAll("input.score-in"));
      }
      if (idx >= 0 && idx < inputs.length - 1) { inputs[idx + 1].focus(); inputs[idx + 1].select(); }
      else el.blur();
    });

    rowsEl.addEventListener("click", function (e) {
      var down = e.target.closest(".prom-down");
      if (down) { demotePromoted(+down.getAttribute("data-i")); return; }
      var add = e.target.closest(".mx-add");
      if (add) { var ai = +add.getAttribute("data-i"); needLogin(function () { render(); focusScore(ai); }); return; }
      // 작품 정보 쪽(총점·제목·메타)을 누르면 펼친다. 점수표와 펼친 내용은 제외
      if (e.target.closest(".wk-mx, .wk-detail")) return;
      var art = e.target.closest(".wk");
      if (!art || String(window.getSelection())) return;
      var i = +art.getAttribute("data-work"), name = DATA[i].콘텐츠명, box = document.getElementById("detail-" + i);
      var on = box.hidden;
      if (on) { openSet[name] = true; box.innerHTML = detailHTML(i); } else delete openSet[name];
      box.hidden = !on;
      art.classList.toggle("open", on);
      art.querySelector(".wk-name").setAttribute("aria-expanded", on);
    });

    document.getElementById("periods").addEventListener("click", function (e) {
      var b = e.target.closest(".pr"); if (b && b.getAttribute("data-ym") !== period) setPeriod(b.getAttribute("data-ym"));
    });
    wireLoginUI();
    document.getElementById("syncBtn").addEventListener("click", function () {
      if (!sbEnabled) { setSync(window.EvalOffline, "err"); return; }
      // 새로 올라온 shortlist 항목까지 반영(재조립 후 점수 동기화)
      fetchShortlist().then(mergeShortlist).then(function () {
        assembleDatasets(); buildTabs(); loadDataset(activeIdx);
      });
    });
  }

  /* ---------- 로그인 UI ---------- */
  function wireLoginUI() {
    ER.mountUI({
      SB: SB,
      statusNote: function () { return ER.hidesOthers() ? "다른 평가자 점수는 평균으로만 보입니다" : ""; },
      onChange: function (role) {
        if (!role && viewOf(view).mine) view = "all";
        var then = afterLogin; afterLogin = null;
        if (role && then) then(); else render();
      }
    });
  }

  // 홈에서 카테고리나 작품을 누르고 들어온 경우 (#영화, #영화/new, #영화/작품 이름)
  function jump() {
    var j = window.EvalJump();
    DATASETS.forEach(function (d, i) { if (d.label === j.cat) activeIdx = i; });
    if (j.isNew) view = "new";
    if (j.q) { query = j.q; document.getElementById("f-q").value = j.q; }
  }

  /* ---------- boot (게이트 통과 후 실행) ---------- */
  function boot() {
    wireOnce();
    wireLoginUI();
    function finish() {
      assembleDatasets();
      jump();
      buildTabs();
      loadDataset(activeIdx);          // loadDataset 내부에서 fetchAll(점수)까지 수행
      if (!sbEnabled) setSync(window.EvalOffline);
      ER.load(SB).then(function () { ER.updateAuthBar(); if (!typing()) render(); });   // 로그인 창은 자동으로 띄우지 않는다
    }
    // 롱리스트에서 올린 작품(shortlist)을 먼저 병합한 뒤 화면 구성
    if (sbEnabled) fetchShortlist().then(mergeShortlist).then(finish).catch(finish);
    else finish();
  }

  /* ---------- 접근 암호 게이트 ---------- */
  var GATE_KEY = "lle_gate_v1";
  var hash = window.EvalRoles.hash;
  (function setupGate() {
    var pw = CFG.SITE_PASSWORD || "";
    var gateBack = document.getElementById("gateBack");
    if (!pw) { gateBack.classList.add("hide"); boot(); return; }
    try {
      if (sessionStorage.getItem(GATE_KEY) === hash(pw)) { gateBack.classList.add("hide"); boot(); return; }
    } catch (e) {}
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
