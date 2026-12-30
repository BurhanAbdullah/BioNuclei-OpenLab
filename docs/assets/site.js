// Site behaviour for the content pages: the mobile menu, the menu groups and the year in the
// footer. The navigation itself is written into each page by scripts/site_chrome.py.
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var links = document.querySelector('.nav-links');
  var toggle = document.querySelector('.nav-toggle');
  var groups = Array.prototype.slice.call(document.querySelectorAll('.nav-group'));

  function closeGroups(except) {
    groups.forEach(function (g) {
      if (g === except) return;
      g.classList.remove('open');
      var b = g.querySelector('.nav-group-label'); if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  groups.forEach(function (g) {
    var b = g.querySelector('.nav-group-label'); if (!b) return;
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var open = !g.classList.contains('open');
      closeGroups(g);
      g.classList.toggle('open', open);
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });
  document.addEventListener('click', function (ev) { if (!ev.target.closest('.nav-group')) closeGroups(null); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var open = document.querySelector('.nav-group.open');
    if (open) { closeGroups(null); var b = open.querySelector('.nav-group-label'); if (b) b.focus(); }
    else if (links && links.classList.contains('open') && toggle) { toggle.click(); toggle.focus(); }
  });
  if (toggle && links) toggle.addEventListener('click', function () {
    var open = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    toggle.textContent = open ? 'Close' : 'Menu';
  });
  document.querySelectorAll('[data-year]').forEach(function (e) { e.textContent = new Date().getFullYear(); });
});

// GoatCounter page-view analytics. This contains only the public site endpoint;
// never place dashboard credentials or API keys in client-side code.
(function () {
  'use strict';
  if (window.__goatCounterLoaded) return;
  window.__goatCounterLoaded = true;
  var script = document.createElement('script');
  script.async = true;
  script.src = 'https://gc.zgo.at/count.js';
  script.dataset.goatcounter = 'https://burhansbionucli.goatcounter.com/count';
  document.head.appendChild(script);
})();
