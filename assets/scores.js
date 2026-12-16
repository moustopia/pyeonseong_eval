/* =============================================================================
 *  편성회의 Agent — 롱리스트에서 쓰는 총점 (숏리스트와 같은 식: evaluators.js 의 blend)
 *  · AI 점수: longlist_data.js(+지난 작품 past_data.js)에서 같은 분야·같은 제목으로 찾는다.
 *  · 사람 점수: 이 브라우저 저장분 + 공용 저장소(읽기만)
 * ========================================================================== */
(function () {
  "use strict";
  var AXES = ["화제성", "독창성", "근접성", "영향성"], NOTE = "주관식", ER = window.EvalRoles;   // NOTE: 평가 이유에 함께 담는 주관식 평가
  var byKey = {}, people = {}, why = {}, edited = {};   // people: 점수, why: 평가 이유 { 작품: { 평가자: {축: 값} } }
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
    Object.keys(o).forEach(function (n) { if (o[n] && o[n].scores) people[n] = Object.assign({}, o[n].scores); if (o[n] && o[n].reasons) why[n] = Object.assign({}, o[n].reasons); });
  }
  function fetchAll(SB) {
    return SB.from("evaluations").select("content_name,evaluator,evaluator_name,scores,reasons").then(function (res) {
      if (res.error) throw res.error;
      (res.data || []).forEach(function (r) {
        ER.ensure(r.evaluator, r.evaluator_name);
        if (edited[r.content_name] && r.evaluator === ER.current()) return;   // 불러오는 사이에 고친 내 점수를 덮어쓰지 않는다
        (people[r.content_name] = people[r.content_name] || {})[r.evaluator] = r.scores || {};
        (why[r.content_name] = why[r.content_name] || {})[r.evaluator] = r.reasons || {};
      });
    }).catch(function (e) { console.warn("[evaluations] 불러오기 실패:", e); });
  }
  function find(w) {
    var hit = null;
    (WHERE[w.구분] || [w.구분]).some(function (k) { hit = byKey[k + "|" + norm(w.제목)]; return hit; });
    return hit;
  }
  // 점수·숏리스트를 저장할 때 쓰는 이름. 이미 평가된 작품이면 숏리스트에 있는 이름과 똑같이 맞춘다
  function nameOf(w) { var hit = find(w); return String(hit ? hit.콘텐츠명 : w.제목 || "").trim(); }
  function of(box, w, id) { return Object.assign({}, (box[nameOf(w)] || {})[id]); }
  function scoresOf(w, id) { return of(people, w, id); }
  function reasonsOf(w, id) { return of(why, w, id); }
  // 점수나 글을 넣은 평가자
  function evaluators(w) {
    var ss = people[nameOf(w)] || {}, ws = why[nameOf(w)] || {};
    return Object.keys(Object.assign({}, ws, ss)).filter(function (id) {
      return ER.validId(id) && (AXES.some(function (a) { return score((ss[id] || {})[a]) != null; }) || AXES.concat(NOTE).some(function (a) { return (ws[id] || {})[a]; }));
    });
  }
  // 내 점수(people)나 평가 이유(why) 한 칸 저장: 화면 계산 + 이 브라우저(숏리스트 화면과 같은 저장소)
  function setMine(w, kind, axis, value) {
    var id = ER.current(), name = nameOf(w), box = kind === "reasons" ? why : people, o = {};
    var rec = Object.assign({}, (box[name] = box[name] || {})[id]); rec[axis] = value; box[name][id] = rec; edited[name] = true;
    try { o = JSON.parse(localStorage.getItem("lle_eval_v3") || "{}") || {}; } catch (e) {}
    var r = o[name] = o[name] || {};
    r.scores = r.scores || {}; r.reasons = r.reasons || {}; r[kind][id] = rec;
    try { localStorage.setItem("lle_eval_v3", JSON.stringify(o)); } catch (e) {}
  }
  function ratings(w) {
    var hit = find(w), ss = people[nameOf(w)] || {};
    return ER.blend(Object.keys(ss).filter(ER.validId).map(function (id) { return full(ss[id]); }), hit ? ai(hit) : null);
  }
  function total(w) { return ratings(w).total; }
  window.EvalScores = { add: add, loadLocal: loadLocal, fetchAll: fetchAll, total: total, ratings: ratings, AXES: AXES, score: score, full: full, find: find, nameOf: nameOf, evaluators: evaluators, scoresOf: scoresOf, reasonsOf: reasonsOf, setMine: setMine, NOTE: NOTE };
})();
