// Clickjacking guard. Another site must not show these pages inside a hidden or disguised frame and trick a
// visitor into clicking (sign in, upload, delete). The proper defence is the frame-ancestors header, but
// GitHub Pages cannot send headers and browsers ignore frame-ancestors in a <meta> policy, so the page
// checks for itself. Frames from this same site still work. Loaded first in <head>, before anything is drawn.
(function () {
  'use strict';
  if (window.top === window.self) return;
  try { if (window.top.location.origin === window.location.origin) return; } catch (e) { /* another site: reading its location throws */ }
  document.documentElement.style.display = 'none';
  // Browsers may refuse this without a click (Chrome does); the page then simply stays hidden.
  try { window.top.location.replace(window.location.href); } catch (e) { /* refused: stay hidden */ }
}());
