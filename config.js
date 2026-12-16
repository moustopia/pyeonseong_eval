/* =============================================================================
 *  웹페이지 설정. 본인 Supabase 프로젝트 값 입력 필요(웹배포/배포_가이드.md 참고).
 *  · SUPABASE_URL, SUPABASE_ANON_KEY: Supabase Project Settings의 API 메뉴 값. anon 키만 사용, service_role 키 입력 금지.
 *  · SITE_PASSWORD: 사이트 진입 공통 암호. 빈 값이면 암호 없이 입장.
 *  · 값이 비어 있으면 평가 입력은 브라우저에만 저장(개인 테스트용).
 * ========================================================================== */
window.LLE_CONFIG = {
  SUPABASE_URL: "https://ygwqeofkpcndnqixbmen.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable__4lxMgqnXqtGxReEcLPaow_Avtyt4i-",
  SITE_PASSWORD: "",

  /* 평가자 (2026-12-16 코치 평가 추가, assets/evaluators.js)
   *  · 인원 제한 없음. 로그인 창의 "+ 새 자리"로 누구나 다음 번호의 자리를 만든다(내부 p1, p2… / 코치 c1, c2…).
   *  · 아래 숫자는 처음부터 보여 줄 빈 자리 개수일 뿐이다(늘리지 않아도 됨).
   *  · 등록(이름·비밀번호)은 Supabase evaluators 테이블에 저장돼 어느 기기에서나 같은 자리로 로그인한다. */
  INTERNAL_SLOTS: 2,
  COACH_SLOTS: 1,
  /* 코치로 로그인하면 다른 평가자(내부·다른 코치) 점수를 숨긴다(편향 방지). true 면 전부 보임. */
  COACH_SEES_OTHERS: false
};
