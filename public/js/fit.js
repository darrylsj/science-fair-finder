// Which layout this screen gets. Decided once, when the page opens: folding, unfolding or
// turning the phone later never swaps layouts, so nothing typed or shown is lost.
//   Phone: the shorter side of the window is under 560 px (a phone held sideways and a
//          closed foldable count as phones). The pages as they are.
//   "w2s": a laptop or a big tablet (1000 px wide or more): the same pages in a column on the
//          left, and the map always in its own pane on the right (js/widepane.js).
//   "w2f": an open foldable or a tablet held upright: the same pages in one wide column, the
//          map drawn the way the room stands, fitted to the screen.
// Add ?phone to the address to see the phone pages on any screen. The previous wide pages stay
// at /wide/ for now.
(function () {
  if (/[?&]phone\b/.test(location.search)) return;
  if (Math.min(window.innerWidth, window.innerHeight) < 560) return;
  document.documentElement.classList.add("w2", window.innerWidth >= 1000 ? "w2s" : "w2f");
})();
