/* Mobile header menu for welcome.html — the hamburger (<=820px) opens the nav drawer.
   Served as a file because the pages ship CSP script-src 'self' (no inline scripts). Matches pills.js / android-cta.js.
   Esc, a link click, an outside click, or resizing above 820px all close it; focus moves into the drawer on open and back to the button on close. */
(function () {
  var b = document.getElementById('navBurger'), m = document.getElementById('navMenu');
  if (!b || !m) return;
  function open() { m.hidden = false; b.setAttribute('aria-expanded', 'true'); var a = m.querySelector('a'); if (a) a.focus(); }
  function close(back) { m.hidden = true; b.setAttribute('aria-expanded', 'false'); if (back) b.focus(); }
  b.addEventListener('click', function () { m.hidden ? open() : close(true); });
  m.addEventListener('click', function (e) { if (e.target.closest('a')) close(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !m.hidden) close(true); });
  document.addEventListener('click', function (e) { if (!m.hidden && !m.contains(e.target) && !b.contains(e.target)) close(false); });
  window.addEventListener('resize', function () { if (!m.hidden && window.innerWidth > 820) close(false); });
})();
