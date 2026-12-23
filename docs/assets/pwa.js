/* BioNuclei installable app: registers the service worker and runs every "Install app" button.
   Chrome and Edge can open their own install window. Safari and Firefox never do, so there the
   button explains the two or three clicks that do it. No tracking, no network calls of its own. */
(function () {
  'use strict';
  var secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if ('serviceWorker' in navigator && secure) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { /* the site works without it */ });
    });
  }

  var deferred = null, dialog = null;
  // Already running as the installed app: nothing to install.
  function inApp() {
    return navigator.standalone === true || ['standalone', 'window-controls-overlay', 'minimal-ui'].some(function (m) { return window.matchMedia('(display-mode: ' + m + ')').matches; });
  }
  function show(on) { document.querySelectorAll('[data-install-app]').forEach(function (b) { (b.closest('[data-install-row]') || b).hidden = !on; b.hidden = !on; }); }

  // The clicks for this browser. Pure, so it can be tested with any browser name.
  function steps(ua, touch) {
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return ['iPhone or iPad', ['Tap the Share button.', 'Choose Add to Home Screen.', 'Tap Add.']];
    if (/Android/.test(ua)) return ['Android', ['Open the browser menu.', 'Choose Install app or Add to Home screen.', 'Confirm.']];
    if (/Firefox\//.test(ua)) return ['Firefox', ['Copy this page’s address.', 'Open it in Chrome or Edge.', 'Press Install app there.']];
    if (/Edg\//.test(ua)) return ['Edge', ['Open the menu (three dots, top right).', 'Choose More tools, then Apps.', 'Choose Install this site as an app.']];
    if (/Chrome\//.test(ua)) return ['Chrome', ['Open the menu (three dots, top right).', 'Choose Cast, save and share.', 'Choose Install page as app.']];
    if (/Macintosh/.test(ua)) return ['Safari on a Mac', ['Open the File menu.', 'Choose Add to Dock.', 'Press Add.']];
    return ['this browser', ['Open this page in Chrome or Edge.', 'Press Install app there.']];
  }
  function explain() {
    if (!dialog) {
      var style = document.createElement('style');
      style.textContent = '.app-install{width:min(400px,calc(100vw - 32px));box-sizing:border-box;padding:20px 22px;border:1px solid #8886;border-radius:12px;background:#fff;color:#17171a;font:15px/1.5 "Red Hat Text",system-ui,sans-serif}'
        + '.app-install::backdrop{background:#0008}.app-install h2{margin:0 0 4px;font-size:18px;color:inherit}.app-install p{margin:0 0 10px;color:inherit}.app-install ol{margin:0 0 12px;padding-left:22px;color:inherit}.app-install li{margin:4px 0}'
        + '.app-install div{display:flex;align-items:center;justify-content:space-between;gap:12px}.app-install a{color:#7b1638}.app-install button{padding:8px 16px;border:0;border-radius:8px;background:#7b1638;color:#fff;font:inherit;font-weight:600;cursor:pointer}'
        + 'html[data-theme="dark"] .app-install{background:#1a1a1d;color:#ececf0}html[data-theme="dark"] .app-install a{color:#f0a3ba}';
      document.head.appendChild(style);
      dialog = document.createElement('dialog');
      dialog.className = 'app-install';
      dialog.setAttribute('aria-labelledby', 'appInstallTitle');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', function (e) { if (e.target === dialog || e.target.closest('button')) dialog.close(); });
    }
    var s = steps(navigator.userAgent, navigator.maxTouchPoints || 0);
    dialog.innerHTML = '<h2 id="appInstallTitle">Install BioNuclei</h2><p>In ' + s[0] + ':</p><ol>' + s[1].map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol>'
      + '<p>If the browser offers Open in app instead, it is already installed.</p><div><a href="bionuclei-use.html#install">Watch how</a><button type="button">Close</button></div>';
    dialog.showModal();
  }

  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; show(true); });
  window.addEventListener('appinstalled', function () { deferred = null; show(false); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-install-app]');
    if (!b) return;
    if (!deferred) { explain(); return; }
    var offer = deferred; deferred = null; // the browser allows each offer to be used once
    offer.prompt();
  });
  if (!inApp()) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { show(true); }); else show(true); }
  window.BioNucleiInstall = { steps: steps };
})();
