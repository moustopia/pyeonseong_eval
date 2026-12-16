/* =============================================================================
 *  편성회의 Agent — 평가자(내부·코치) 공용 모듈
 *  index.html(평가 숏리스트) · longlist_new.html(롱리스트) · pyeonseong.html(월 편성)이 함께 쓴다.
 *
 *  · 역할 id: 내부 = p1, p2, p3 …  코치 = c1, c2, c3 …  (앞글자로 그룹을 구분, 번호는 자리 순서)
 *  · 인원 제한 없음. 로그인 창의 "+ 새 자리"로 누구나 다음 번호의 자리를 만든다.
 *  · 등록·로그인은 Supabase 함수(evaluator_register / evaluator_login, supabase_평가자.sql)가 서버에서 확인한다.
 *    비밀번호는 서버에 bcrypt 로만 저장되고 웹은 이름 목록(evaluators_public)만 읽는다.
 *    Supabase 가 없거나 함수가 아직 없으면 이 브라우저(localStorage)에만 등록된다.
 *  · 이미 다른 사람이 등록한 자리는 비밀번호가 맞아야 들어간다 → 자리 겹침 방지.
 *
 *  window.EvalRoles API
 *    group(id) → 'internal'|'coach'     groupLabel(g) → '내부'|'코치'     label(id) → '평가자 3'|'코치 2'
 *    name(id) → 등록 이름(없으면 label)   ids(group?) → 알려진 역할 id 목록(정렬)   ensure(id) → 목록에 추가
 *    nextId(group) → 비어 있는 다음 id    current() → 로그인한 역할 id|null     isCoach(id)
 *    load(SB) → Promise  서버 evaluators 읽기     login(id,name,pw,SB) → Promise<에러문구|null>     logout()
 *    hidesOthers() → 코치 로그인이고 다른 점수를 숨겨야 하면 true
 *    canSee(id) → 이 평가자의 이름·점수·사유를 따로 보여 줘도 되면 true (내부 로그인은 모두, 코치는 본인만, 로그인 전은 없음)
 *    blend(점수들, AI) → { human: 평가자 평균, total: 총점 } (사람 70 : AI 30)
 *    mountUI({ onChange }) → 로그인 창·로그인 바 연결 (페이지에 #authbar 가 있을 때)
 *    openLogin() / closeLogin() / updateAuthBar()
 * ========================================================================== */
(function () {
  "use strict";
  var CFG = window.LLE_CONFIG || {};
  var USERS_KEY = "lle_users_v1";     // { id: { name, pw } }   (이 브라우저 캐시)
  var SESSION_KEY = "lle_session_v1"; // 로그인한 역할 id
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h) + s.charCodeAt(i); h |= 0; } return String(h >>> 0); }

  /* ---------- 역할 목록 ---------- */
  var known = {};       // id → true
  var serverRec = {};   // id → { name }  (Supabase evaluators_public)
  var serverOK = false; // 서버 목록을 읽었는지 (읽었으면 등록·로그인도 서버 함수로)
  function group(id) { return String(id || "").charAt(0) === "c" ? "coach" : "internal"; }
  function num(id) { return parseInt(String(id).slice(1), 10) || 0; }
  function validId(id) { return /^(p|c)[0-9]+$/.test(String(id || "")); }
  function groupLabel(g) { return g === "coach" ? "코치" : "내부"; }
  function label(id) { return (group(id) === "coach" ? "코치 " : "평가자 ") + num(id); }
  function ensure(id) { if (validId(id)) known[id] = true; return id; }
  function ids(g) {
    return Object.keys(known).filter(function (id) { return !g || group(id) === g; })
      .sort(function (a, b) { return (group(a) === group(b)) ? num(a) - num(b) : (group(a) === "internal" ? -1 : 1); });
  }
  function nextId(g) {
    var prefix = g === "coach" ? "c" : "p", n = 1;
    while (known[prefix + n]) n++;
    return prefix + n;
  }
  // 기본 자리: config 의 INTERNAL_SLOTS / COACH_SLOTS (없으면 내부 2 · 코치 1). 예전 EVALUATORS 배열도 받아들인다.
  (function seed() {
    var nI = CFG.INTERNAL_SLOTS != null ? CFG.INTERNAL_SLOTS : 2, nC = CFG.COACH_SLOTS != null ? CFG.COACH_SLOTS : 1;
    for (var i = 1; i <= nI; i++) ensure("p" + i);
    for (var j = 1; j <= nC; j++) ensure("c" + j);
    var EV = CFG.EVALUATORS || {};
    (EV.internal || []).concat(EV.coach || []).forEach(function (r) { if (r && r.id) ensure(r.id); });
    Object.keys(getUsers()).forEach(ensure);
  })();

  /* ---------- 등록·세션 (로컬 캐시) ---------- */
  function getUsers() { try { return JSON.parse(localStorage.getItem(USERS_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function saveUsers(u) { try { localStorage.setItem(USERS_KEY, JSON.stringify(u)); } catch (e) {} }
  var currentRole = null;
  try { currentRole = localStorage.getItem(SESSION_KEY) || null; } catch (e) {}
  if (currentRole && !validId(currentRole)) currentRole = null;
  if (currentRole) ensure(currentRole);
  function current() { return currentRole; }
  function isCoach(id) { return group(id) === "coach"; }
  function hidesOthers() { return !!currentRole && isCoach(currentRole) && CFG.COACH_SEES_OTHERS !== true; }
  // 이 평가자의 이름·점수·사유를 따로 보여 줘도 되는지(화면·엑셀 공통). 평균과 총점은 누구에게나 같다
  function canSee(id) { return !!currentRole && (!hidesOthers() || id === currentRole); }
  // 총점 = 평가자 평균 70% + AI 30% (2026-12-16 사용자 결정: 사람 점수 비중을 높인다). 한쪽만 있으면 있는 쪽 점수
  var HUMAN_WEIGHT = 0.7;
  function round2(n) { return Math.round((n + 1e-9) * 100) / 100; }
  function blend(ratings, ai) {
    var v = ratings.filter(function (x) { return x != null; });
    var h = v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null;
    var t = h == null ? ai : ai == null ? h : h * HUMAN_WEIGHT + ai * (1 - HUMAN_WEIGHT);
    return { human: h == null ? null : round2(h), ai: ai, total: t == null ? null : round2(t) };
  }
  function name(id) {
    var u = getUsers()[id];
    return (u && u.name) || (serverRec[id] && serverRec[id].name) || label(id);
  }
  function registeredByOther(id) {  // 서버에 등록돼 있고 이 브라우저에는 기록이 없는 자리
    return !!serverRec[id] && !getUsers()[id];
  }

  /* ---------- Supabase evaluators 테이블 ---------- */
  var lastSB = null;
  function load(SB) {
    lastSB = SB || lastSB;
    if (!lastSB) return Promise.resolve(false);
    return lastSB.from("evaluators_public").select("id,evaluator_type,name").then(function (res) {
      if (res.error) throw res.error;
      serverRec = {};
      (res.data || []).forEach(function (r) { if (validId(r.id)) { serverRec[r.id] = { name: r.name || "" }; ensure(r.id); } });
      serverOK = true;
      return true;
    }).catch(function (err) {
      serverOK = false;
      console.warn("[evaluators] 목록 조회 실패(supabase_평가자.sql 미실행?) — 이 브라우저에만 등록됩니다:", err && err.message);
      return false;
    });
  }
  // 로그인/등록.
  //  · 서버 목록을 읽은 상태(serverOK)면 서버 함수로 확인한다(비밀번호는 서버에서만 비교).
  //  · 서버가 없으면 이 브라우저의 기록(djb2 해시)으로만 확인한다(개인 테스트용).
  function login(id, nm, pw, SB) {
    lastSB = SB || lastSB;
    if (!validId(id)) return Promise.resolve("자리를 선택하세요.");
    nm = (nm || "").trim();
    pw = pw || "";
    var users = getUsers();
    function finish(finalName) {
      ensure(id);
      users[id] = { name: finalName || nm || (users[id] && users[id].name) || "", pw: serverOK ? "" : hash(pw) };
      saveUsers(users);
      currentRole = id;
      try { localStorage.setItem(SESSION_KEY, id); } catch (e) {}
      return null;
    }
    if (serverOK && lastSB) {
      if (!pw) return Promise.resolve("비밀번호를 입력하세요.");
      if (serverRec[id]) {
        return lastSB.rpc("evaluator_login", { p_id: id, p_pw: pw, p_name: nm || null }).then(function (res) {
          if (res.error) return "로그인 실패 — " + (res.error.message || "네트워크/권한 확인");
          if (res.data === "ok") { if (nm) serverRec[id].name = nm; return finish(serverRec[id].name); }
          if (res.data === "wrong_pw") return "비밀번호가 일치하지 않습니다. 이 자리는 '" + (serverRec[id].name || "") + "'님이 등록한 자리입니다.";
          if (res.data === "not_found") return load().then(function () { return "자리 정보가 바뀌었습니다. 다시 시도하세요."; });
          return "로그인 실패 (" + res.data + ")";
        }, function (err) { return "로그인 실패 — " + (err && err.message || "네트워크 확인"); });
      }
      if (!nm) return Promise.resolve("이름을 입력하세요.");
      if (pw.length < 4) return Promise.resolve("비밀번호는 4자 이상으로 정하세요.");
      return lastSB.rpc("evaluator_register", { p_id: id, p_name: nm, p_pw: pw }).then(function (res) {
        if (res.error) return "등록 실패 — " + (res.error.message || "네트워크/권한 확인");
        if (res.data === "ok") { serverRec[id] = { name: nm }; return finish(nm); }
        if (res.data === "taken") return load().then(function () { return "이 자리는 방금 '" + name(id) + "'님이 등록했습니다. 다른 자리를 고르세요."; });
        if (res.data === "short_pw") return "비밀번호는 4자 이상으로 정하세요.";
        if (res.data === "no_name") return "이름을 입력하세요.";
        return "등록 실패 (" + res.data + ")";
      }, function (err) { return "등록 실패 — " + (err && err.message || "네트워크 확인"); });
    }
    // 로컬 전용
    var rec = users[id];
    if (rec && rec.pw) {
      if (!pw) return Promise.resolve("비밀번호를 입력하세요.");
      if (hash(pw) !== rec.pw) return Promise.resolve("비밀번호가 일치하지 않습니다.");
      return Promise.resolve(finish(nm || rec.name));
    }
    if (!nm) return Promise.resolve("이름을 입력하세요.");
    if (!pw) return Promise.resolve("비밀번호를 입력하세요.");
    return Promise.resolve(finish(nm));
  }
  function logout() { currentRole = null; try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }

  /* ---------- 로그인 창 · 로그인 바 ---------- */
  var ui = { onChange: null, SB: null };
  var selectedRole = null;
  var MODAL_HTML =
    '<div class="login-box" role="dialog" aria-modal="true">' +
      '<button class="login-x" id="loginClose" aria-label="닫기">&times;</button>' +
      '<h2>평가자 로그인</h2>' +
      '<p class="login-sub">본인 자리를 고르고 이름·비밀번호를 입력하세요.<br />처음이면 <b>+ 새 자리</b>로 자리를 만들고 등록합니다. 한 번 등록하면 어느 기기에서나 같은 자리로 로그인됩니다.</p>' +
      '<div class="role-groups" id="roleGroups"></div>' +
      '<label class="login-field">이름<input id="loginName" type="text" autocomplete="off" placeholder="평가자 이름" /></label>' +
      '<label class="login-field">비밀번호<input id="loginPw" type="password" autocomplete="off" placeholder="비밀번호" /></label>' +
      '<div class="login-msg" id="loginMsg"></div>' +
      '<button class="btn" id="loginBtn" type="button">로그인</button>' +
      '<button class="login-skip" id="loginSkip" type="button">로그인하지 않고 계속 보기</button>' +
    "</div>";
  function ensureModal() {
    var back = document.getElementById("loginBack");
    if (back) { if (!back.querySelector("#roleGroups")) back.innerHTML = MODAL_HTML; return back; }
    back = document.createElement("div");
    back.className = "login-back"; back.id = "loginBack"; back.innerHTML = MODAL_HTML;
    document.body.appendChild(back);
    return back;
  }
  function buildRoleTabs() {
    var box = document.getElementById("roleGroups");
    if (!box) return;
    var users = getUsers(), html = "";
    ["internal", "coach"].forEach(function (g) {
      html += '<div class="role-group"><span class="rg-label">' + groupLabel(g) + "</span>" + '<div class="role-tabs">';
      ids(g).forEach(function (id) {
        var mine = users[id] && users[id].name;
        var other = registeredByOther(id);
        var nm = mine || (serverRec[id] && serverRec[id].name) || "";
        html += '<button type="button" class="role-tab' + (other ? " taken" : "") + '" data-role="' + id + '" title="' + esc(label(id) + (other ? " · 등록됨" : "")) + '">' +
          esc(nm || label(id)) + (nm ? "<small>" + esc(label(id)) + "</small>" : "<small>빈 자리</small>") + "</button>";
      });
      html += '<button type="button" class="role-tab role-new" data-new="' + g + '" title="다음 번호로 새 자리를 만듭니다">+ 새 자리</button>';
      html += "</div></div>";
    });
    box.innerHTML = html;
  }
  function selectRole(id) {
    selectedRole = id;
    Array.prototype.forEach.call(document.querySelectorAll(".role-tab"), function (t) { t.classList.toggle("active", t.getAttribute("data-role") === id); });
    var u = getUsers()[id], sv = serverRec[id];
    var nameEl = document.getElementById("loginName"), pwEl = document.getElementById("loginPw");
    nameEl.value = (u && u.name) || (sv && sv.name) || "";
    nameEl.readOnly = !!sv && !u;   // 남이 등록한 자리는 이름을 바꾸지 못한다(비밀번호 확인 뒤 가능)
    pwEl.placeholder = (u || sv) ? "비밀번호" : "새 비밀번호 (등록)";
    pwEl.value = "";
  }
  function setMsg(t) { var m = document.getElementById("loginMsg"); if (m) m.textContent = t || ""; }
  function openLogin() {
    ensureModal();
    load().then(function () {
      buildRoleTabs();
      selectRole(selectedRole || currentRole || ids("internal")[0] || ids()[0]);
      setMsg("");
      document.getElementById("loginBack").classList.add("show");
      document.getElementById("loginName").focus();
    });
  }
  function closeLogin() { var b = document.getElementById("loginBack"); if (b) b.classList.remove("show"); }
  function doLogin() {
    var nm = document.getElementById("loginName").value.trim();
    var pw = document.getElementById("loginPw").value;
    setMsg("확인 중…");
    login(selectedRole, nm, pw, ui.SB).then(function (err) {
      if (err) { setMsg(err); return; }
      closeLogin(); updateAuthBar();
      if (ui.onChange) ui.onChange(currentRole);
    });
  }
  function updateAuthBar() {
    var bar = document.getElementById("authbar"), st = document.getElementById("authStatus"), btn = document.getElementById("authBtn");
    if (!bar || !st || !btn) return;
    if (currentRole) {
      bar.classList.add("on");
      st.innerHTML = "<b>" + esc(name(currentRole)) + "</b> " + esc(label(currentRole)) +
        (ui.statusNote && ui.statusNote(currentRole) ? " · " + ui.statusNote(currentRole) : "");
      btn.textContent = "로그아웃";
    } else {
      bar.classList.remove("on");
      st.textContent = ui.guestNote || "보기만 하는 중입니다. 점수를 넣을 때 로그인하면 됩니다.";
      btn.textContent = "평가자 로그인";
    }
  }
  var mounted = false;
  function mountUI(opts) {
    opts = opts || {};
    ui.onChange = opts.onChange || null; ui.SB = opts.SB || null; ui.statusNote = opts.statusNote || null; ui.guestNote = opts.guestNote || null;
    if (ui.SB) lastSB = ui.SB;
    if (mounted) { updateAuthBar(); return; }
    mounted = true;
    var back = ensureModal();
    back.addEventListener("click", function (e) {
      if (e.target === back) { closeLogin(); return; }
      var t = e.target.closest ? e.target.closest("button") : null;
      if (!t) return;
      if (t.id === "loginClose" || t.id === "loginSkip") { closeLogin(); return; }
      if (t.id === "loginBtn") { doLogin(); return; }
      if (t.getAttribute("data-new")) { var nid = nextId(t.getAttribute("data-new")); ensure(nid); buildRoleTabs(); selectRole(nid); setMsg(label(nid) + " 자리를 만들었습니다. 이름과 새 비밀번호를 입력하세요."); return; }
      if (t.getAttribute("data-role")) { selectRole(t.getAttribute("data-role")); setMsg(""); }
    });
    back.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      if (e.target.id === "loginName") { e.preventDefault(); document.getElementById("loginPw").focus(); }
      else if (e.target.id === "loginPw") { e.preventDefault(); doLogin(); }
    });
    var authBtn = document.getElementById("authBtn");
    if (authBtn) authBtn.addEventListener("click", function () {
      if (currentRole) { logout(); updateAuthBar(); if (ui.onChange) ui.onChange(null); }
      else openLogin();
    });
    updateAuthBar();
  }

  window.EvalRoles = {
    hash: hash, group: group, groupLabel: groupLabel, label: label, name: name, ids: ids, ensure: ensure, nextId: nextId,
    validId: validId, current: current, isCoach: isCoach, hidesOthers: hidesOthers, canSee: canSee, blend: blend, registeredByOther: registeredByOther,
    load: load, login: login, logout: logout, mountUI: mountUI, openLogin: openLogin, closeLogin: closeLogin, updateAuthBar: updateAuthBar
  };
})();
