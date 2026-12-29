// Phones get the new pages. Until the wide design is ready, a laptop, tablet or open foldable
// keeps the previous pages (kept unchanged in /wide/).
//
// "Phone" = the shorter side of the window is under 560 px, so a phone held sideways and a
// closed foldable count as phones. This is decided once, when the page opens: folding,
// unfolding or turning the phone later never swaps pages, so nothing typed or shown is lost.
// Add ?phone to the address to see the phone pages on any screen.
(function () {
  const wide = { "/": "/wide/", "/index.html": "/wide/", "/judge": "/wide/judge", "/judge.html": "/wide/judge", "/admin": "/wide/admin", "/admin.html": "/wide/admin" }[location.pathname];
  if (!wide || /[?&]phone\b/.test(location.search)) return;
  if (Math.min(window.innerWidth, window.innerHeight) < 560) return;
  location.replace(wide + location.search + location.hash);
})();
