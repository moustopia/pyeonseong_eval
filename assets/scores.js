/* =============================================================================
 *  편성회의 Agent — 롱리스트에서 쓰는 총점 (숏리스트와 같은 식: 내부 평균 · 코치 평균 · AI 의 평균)
 *  · AI 점수: longlist_data.js(+지난 작품 past_data.js)에서 같은 분야·같은 제목으로 찾는다.
 *  · 사람 점수: 이 브라우저 저장분 + 공용 저장소(읽기만)
 * ========================================================================== */
(function () {
  "use strict";
  var AXES = ["화제성", "독창성", "근접성", "영향성"], ER = window.EvalRoles;
  var byKey = {}, people = {};
  function norm(s) { return String(s == null ? "" : s).replace(/\s+/g, "").toLowerCase(); }
  function score(v) { if (v == null || v === "") return null; v = Number(v); return isNaN(v) || v < 0 || v > 10 ? null : v; }
  function avg(a) { a = a.filter(function (v) { return v != null; }); return a.length ? Math.round(a.reduce(function (x, y) { return x + y; }, 0) / a.length * 100) / 100 : null; }
  function full(sc) { var v = AXES.map(function (a) { return score((sc || {})[a]); }); return v.indexOf(null) >= 0 ? null : avg(v); }
  function ai(w) { var r = score(w.평점); return r != null ? Math.round(r * 100) / 100 : avg(AXES.map(function (a) { return score(w[a]); })); }
  // 롱리스트 구분 → 평가 데이터셋 key (행사는 두 곳에 나뉘어 있어 함께 본다)
  var WHERE = { 영상: ["콘텐츠"], 공연: ["공연전시", "빅이벤트"], 전시: ["공연전시", "빅이벤트"], 빅이벤트: ["빅이벤트", "공연전시"], "문화·축제": ["빅이벤트", "공연전시"] };

  function add(datasets) {
    (datasets || []).forEach(function (ds) {
      ds.works.forEach(function (w) { var k = ds.key + "|" + norm(w.콘텐츠명); if (!byKey[k]) byKey[k] = w; });
    });
  }
  function loadLocal() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem("lle_eval_v3") || "{}") || {}; } catch (e) {}
    Object.keys(o).forEach(function (n) { if (o[n] && o[n].scores) people[n] = Object.assign({}, o[n].scores); });
  }
  function fetchAll(SB) {
    return SB.from("evaluations").select("content_name,evaluator,scores").then(function (res) {
      if (res.error) throw res.error;
      (res.data || []).forEach(function (r) { (people[r.content_name] = people[r.content_name] || {})[r.evaluator] = r.scores; });
    }).catch(function (e) { console.warn("[evaluations] 불러오기 실패:", e); });
  }
  function find(w) {
    var hit = null;
    (WHERE[w.구분] || [w.구분]).some(function (k) { hit = byKey[k + "|" + norm(w.제목)]; return hit; });
    return hit;
  }
  // 점수·숏리스트를 저장할 때 쓰는 이름. 이미 평가된 작품이면 숏리스트에 있는 이름과 똑같이 맞춘다
  function nameOf(w) { var hit = find(w); return String(hit ? hit.콘텐츠명 : w.제목 || "").trim(); }
  function mine(w) { return Object.assign({}, (people[nameOf(w)] || {})[ER.current()]); }
  // 내 점수 저장: 이 브라우저(숏리스트 화면과 같은 저장소) + 화면 계산
  function setMine(name, sc) {
    var id = ER.current(), o = {};
    (people[name] = people[name] || {})[id] = sc;
    try { o = JSON.parse(localStorage.getItem("lle_eval_v3") || "{}") || {}; } catch (e) {}
    var rec = o[name] = o[name] || {};
    rec.scores = rec.scores || {}; rec.reasons = rec.reasons || {}; rec.scores[id] = sc;
    try { localStorage.setItem("lle_eval_v3", JSON.stringify(o)); } catch (e) {}
  }
  function total(w) {
    var hit = find(w);
    var ss = people[nameOf(w)] || {}, g = { internal: [], coach: [] };
    Object.keys(ss).forEach(function (id) { if (ER.validId(id) && ER.canSee(id)) g[ER.isCoach(id) ? "coach" : "internal"].push(full(ss[id])); });
    return avg([avg(g.internal), avg(g.coach), hit ? ai(hit) : null]);
  }
  window.EvalScores = { add: add, loadLocal: loadLocal, fetchAll: fetchAll, total: total, AXES: AXES, score: score, nameOf: nameOf, mine: mine, setMine: setMine };
})();
