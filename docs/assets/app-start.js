/* Welcome screen of the installed app: show that sign-in needs a connection. */
(function () {
  'use strict';
  function update() {
    var offline = !navigator.onLine;
    document.querySelectorAll('[data-offline-note]').forEach(function (n) { n.hidden = !offline; });
    document.querySelectorAll('[data-needs-network] a').forEach(function (a) {
      a.setAttribute('aria-disabled', String(offline));
      a.tabIndex = offline ? -1 : 0;
    });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-needs-network] a');
    if (a && !navigator.onLine) e.preventDefault();
  });
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
})();
