/* =============================================================================
 *  편성회의 Agent — 평가자(내부·코치) 공용 모듈
 *  index.html(평가 숏리스트) · longlist_new.html(롱리스트) · pyeonseong.html(월 편성)이 함께 쓴다.
 *
 *  · 역할 id: 내부 평가자 = p1, p2 …  코치 = c1, c2 …  저장용 번호일 뿐 화면에는 보이지 않는다(2026-12-16 사용자 결정).
 *  · 사람은 구분(내부 평가자/코치) + 이름 + 비밀번호로 로그인하고, 처음이면 '평가자 등록'에서 가입한다. 번호는 자동으로 붙는다.
 *  · 등록·로그인은 Supabase 함수(evaluator_register / evaluator_login, supabase_평가자.sql)가 서버에서 확인한다.
 *    비밀번호는 서버에 bcrypt 로만 저장되고 웹은 이름 목록(evaluators_public)만 읽는다.
 *    Supabase 주소가 없는 연습용 화면에서는 이 브라우저(localStorage)에만 등록된다.
 *
 *  window.EvalRoles API
 *    group(id) → 'internal'|'coach'     groupLabel(g) → '내부 평가자'|'코치'     label(id) → 위와 같음
 *    name(id) → 등록 이름(없으면 label)   ids(group?) → 알려진 역할 id 목록(정렬)   ensure(id, 이름?) → 목록에 추가
 *    current() → 로그인한 역할 id|null     isCoach(id)
 *    load(SB) → Promise  서버 이름 목록 읽기
 *    signIn(group,이름,비밀번호) · signUp(group,이름,비밀번호) → Promise<에러문구|null>     logout()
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
  var seenName = {};    // id → 점수에 함께 저장된 이름(등록 목록을 읽기 전에 쓴다)
  var serverRec = {};   // id → { name }  (Supabase evaluators_public)
  var serverOK = false; // 서버 목록을 읽었는지 (읽었으면 등록·로그인도 서버 함수로)
  function group(id) { return String(id || "").charAt(0) === "c" ? "coach" : "internal"; }
  function num(id) { return parseInt(String(id).slice(1), 10) || 0; }
  function validId(id) { return /^(p|c)[0-9]+$/.test(String(id || "")); }
  function groupLabel(g) { return g === "coach" ? "코치" : "내부 평가자"; }
  function label(id) { return groupLabel(group(id)); }
  function ensure(id, nm) { if (validId(id)) { known[id] = true; if (nm) seenName[id] = nm; } return id; }
  function ids(g) {
    return Object.keys(known).filter(function (id) { return !g || group(id) === g; })
      .sort(function (a, b) { return (group(a) === group(b)) ? num(a) - num(b) : (group(a) === "internal" ? -1 : 1); });
  }
  // 새 등록자에게 줄 번호: 지금까지 쓰인 번호(등록·점수 기록) 다음 번호
  function nextId(g) {
    return (g === "coach" ? "c" : "p") + (ids(g).reduce(function (m, id) { return Math.max(m, num(id)); }, 0) + 1);
  }
  Object.keys(getUsers()).forEach(function (id) { ensure(id); });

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
    return (u && u.name) || (serverRec[id] && serverRec[id].name) || seenName[id] || label(id);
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
  function same(a, b) { return String(a || "").replace(/\s+/g, "").toLowerCase() === String(b || "").replace(/\s+/g, "").toLowerCase(); }
  var NET = "연결하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.";
  // 등록된 사람 { id: 이름 }. 서버가 있으면 서버 목록만 믿는다
  function members() {
    var src = serverOK ? serverRec : getUsers(), out = {};
    Object.keys(src).forEach(function (id) { if (validId(id) && src[id].name && (serverOK || src[id].pw)) out[id] = src[id].name; });
    return out;
  }
  function finish(id, nm, pw) {
    var users = getUsers();
    ensure(id); users[id] = { name: nm, pw: serverOK ? "" : hash(pw) }; saveUsers(users);
    currentRole = id;
    try { localStorage.setItem(SESSION_KEY, id); } catch (e) {}
    return null;
  }
  function ready() {   // 서버를 쓰는 화면인데 목록을 못 읽었으면 이 브라우저에만 가입되는 일이 없게 막는다
    return load().then(function (ok) { if (!ok && CFG.SUPABASE_URL) throw new Error(NET); });
  }
  function signIn(g, nm, pw) {
    return ready().then(function () {
      var m = members();
      var hit = Object.keys(m).filter(function (id) { return group(id) === g && same(m[id], nm); });
      if (!hit.length) {
        var other = Object.keys(m).some(function (id) { return group(id) !== g && same(m[id], nm); });
        return other ? "'" + nm + "'님은 " + groupLabel(g === "coach" ? "internal" : "coach") + "로 등록돼 있습니다. 구분을 바꿔 주세요."
          : "등록된 이름이 아닙니다. 처음이라면 아래에서 평가자 등록을 해 주세요.";
      }
      var wrong = "비밀번호가 맞지 않습니다.";
      if (!serverOK) {
        var mine = hit.filter(function (id) { return getUsers()[id].pw === hash(pw); })[0];
        return mine ? finish(mine, m[mine], pw) : wrong;
      }
      return hit.reduce(function (chain, id) {   // 같은 이름이 둘이면 비밀번호가 맞는 쪽으로
        return chain.then(function (res) {
          if (res !== wrong) return res;
          return lastSB.rpc("evaluator_login", { p_id: id, p_pw: pw, p_name: null }).then(function (r) {
            if (r.error) throw r.error;
            return r.data === "ok" ? finish(id, m[id], pw) : wrong;
          });
        });
      }, Promise.resolve(wrong));
    }).catch(function (e) { console.error("[로그인]", e); return NET; });
  }
  function signUp(g, nm, pw) {
    return ready().then(function () {
      var m = members();
      if (Object.keys(m).some(function (id) { return group(id) === g && same(m[id], nm); }))
        return "이미 등록된 이름입니다. 본인이면 로그인하고, 이름이 같은 다른 분이면 이름 뒤에 팀을 붙여 주세요.";
      if (!serverOK) return finish(nextId(g), nm, pw);
      // 점수만 있고 등록은 안 된 번호를 새 사람이 물려받지 않도록, 점수 기록에 쓰인 번호도 함께 센다
      return lastSB.from("evaluations").select("evaluator,evaluator_name").then(function (res) {
        if (res.error) throw res.error;
        (res.data || []).forEach(function (r) { ensure(r.evaluator, r.evaluator_name); });
        function attempt(left) {
          var id = nextId(g);
          return lastSB.rpc("evaluator_register", { p_id: id, p_name: nm, p_pw: pw }).then(function (r) {
            if (r.error) throw r.error;
            if (r.data === "ok") { serverRec[id] = { name: nm }; return finish(id, nm, pw); }
            if (r.data === "taken" && left) { ensure(id); return attempt(left - 1); }   // 같은 순간 다른 사람이 등록한 번호
            if (r.data === "short_pw") return "비밀번호는 4자 이상으로 정해 주세요.";
            return r.data === "no_name" ? "이름은 50자까지 넣을 수 있습니다." : NET;
          });
        }
        return attempt(5);
      });
    }).catch(function (e) { console.error("[평가자 등록]", e); return NET; });
  }
  function logout() { currentRole = null; try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }

  /* ---------- 로그인 창 · 로그인 바 ---------- */
  var ui = { onChange: null, SB: null };
  var mode = "in", dlg = null;   // in = 로그인, up = 평가자 등록
  function field(id, text, type, auto, hint) {
    return '<label class="lg-field" for="' + id + '">' + text + (hint ? " <small>" + hint + "</small>" : "") +
      '<input id="' + id + '" name="' + id + '" type="' + type + '" autocomplete="' + auto + '" maxlength="50" /></label>';
  }
  function ensureModal() {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "login-dlg"; dlg.id = "loginDlg"; dlg.setAttribute("aria-labelledby", "loginTitle");
    dlg.innerHTML = '<form id="loginForm" novalidate>' +
      '<button class="login-x" id="loginClose" type="button" aria-label="닫기">&times;</button>' +
      '<h2 id="loginTitle"></h2><p class="lg-sub" id="loginSub"></p>' +
      '<fieldset class="lg-kind"><legend>구분</legend>' +
        '<label><input type="radio" name="loginKind" value="internal" checked /><span>내부 평가자</span></label>' +
        '<label><input type="radio" name="loginKind" value="coach" /><span>코치</span></label></fieldset>' +
      field("loginName", "이름", "text", "username") +
      field("loginPw", "비밀번호", "password", "current-password") +
      '<div id="loginPw2Box">' + field("loginPw2", "비밀번호 확인", "password", "new-password") + "</div>" +
      '<p class="lg-msg" id="loginMsg" role="alert"></p>' +
      '<button class="btn" id="loginBtn" type="submit"></button>' +
      '<p class="lg-switch"><span id="loginAsk"></span> <button class="linkbtn" id="loginSwitch" type="button"></button></p></form>';
    document.body.appendChild(dlg);
    el("loginClose").addEventListener("click", closeLogin);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) closeLogin(); });
    el("loginSwitch").addEventListener("click", function () { setMode(mode === "in" ? "up" : "in"); el("loginName").focus(); });
    el("loginForm").addEventListener("submit", function (e) { e.preventDefault(); submitLogin(); });
    el("loginForm").addEventListener("input", function (e) { e.target.removeAttribute("aria-invalid"); setMsg(""); });
    return dlg;
  }
  function el(id) { return document.getElementById(id); }
  function setMsg(t, at) {
    el("loginMsg").textContent = t || "";
    if (at) { el(at).setAttribute("aria-invalid", "true"); el(at).focus(); }
  }
  function setMode(m) {
    mode = m;
    var up = m === "up";
    el("loginTitle").textContent = up ? "평가자 등록" : "로그인";
    el("loginSub").textContent = up ? "한 번 등록하면 어느 기기에서나 이름과 비밀번호로 로그인할 수 있습니다." : "평가하려면 로그인해 주세요.";
    el("loginPw").setAttribute("autocomplete", up ? "new-password" : "current-password");
    el("loginPw2Box").hidden = !up;
    el("loginBtn").textContent = up ? "등록하기" : "로그인";
    el("loginAsk").textContent = up ? "이미 등록하셨나요?" : "처음이신가요?";
    el("loginSwitch").textContent = up ? "로그인" : "평가자 등록";
    el("loginPw").value = el("loginPw2").value = "";
    ["loginName", "loginPw", "loginPw2"].forEach(function (id) { el(id).removeAttribute("aria-invalid"); });
    setMsg("");
  }
  function openLogin() {
    ensureModal(); setMode("in");
    if (!dlg.open) dlg.showModal();
    el("loginName").focus();
  }
  function closeLogin() { if (dlg && dlg.open) dlg.close(); }
  function submitLogin() {
    var g = dlg.querySelector('[name="loginKind"]:checked').value, up = mode === "up", btn = el("loginBtn");
    var nm = el("loginName").value.trim(), pw = el("loginPw").value;
    if (btn.disabled) return;
    if (!nm) return setMsg("이름을 넣어 주세요.", "loginName");
    if (!pw) return setMsg("비밀번호를 넣어 주세요.", "loginPw");
    if (up && pw.length < 4) return setMsg("비밀번호는 4자 이상으로 정해 주세요.", "loginPw");
    if (up && pw !== el("loginPw2").value) return setMsg("비밀번호 확인이 다릅니다. 다시 넣어 주세요.", "loginPw2");
    btn.disabled = true; btn.textContent = up ? "등록하는 중…" : "확인하는 중…";
    (up ? signUp : signIn)(g, nm, pw).then(function (err) {
      btn.disabled = false; btn.textContent = up ? "등록하기" : "로그인";
      if (err) { setMsg(err, /비밀번호가/.test(err) ? "loginPw" : /이름/.test(err) ? "loginName" : null); return; }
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
      btn.textContent = "로그인";
    }
  }
  var mounted = false;
  function mountUI(opts) {
    opts = opts || {};
    ui.onChange = opts.onChange || null; ui.SB = opts.SB || null; ui.statusNote = opts.statusNote || null; ui.guestNote = opts.guestNote || null;
    if (ui.SB) lastSB = ui.SB;
    if (mounted) { updateAuthBar(); return; }
    mounted = true;
    var authBtn = document.getElementById("authBtn");
    if (authBtn) authBtn.addEventListener("click", function () {
      if (currentRole) { logout(); updateAuthBar(); if (ui.onChange) ui.onChange(null); }
      else openLogin();
    });
    updateAuthBar();
  }

  window.EvalRoles = {
    hash: hash, group: group, groupLabel: groupLabel, label: label, name: name, ids: ids, ensure: ensure,
    validId: validId, current: current, isCoach: isCoach, hidesOthers: hidesOthers, canSee: canSee, blend: blend,
    load: load, signIn: signIn, signUp: signUp, logout: logout, mountUI: mountUI, openLogin: openLogin, closeLogin: closeLogin, updateAuthBar: updateAuthBar
  };
})();
