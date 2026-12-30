/* BioNuclei "Check for updates". The app has three parts, each with its own version and its own
   offline copy: the website app shell, Image Studio 1.x and Image Studio 2.0. This dialog compares
   the copy kept on this device with docs/app-versions.json on this site and updates one part, or all,
   without touching the others. It asks only this site for that one file. No tracking, nothing sent. */
(function () {
  'use strict';
  var ORDER = ['studio', 'studio2', 'site'];
  var dialog = null;

  function short(v) { return String(v || '').slice(0, 7); }
  function stored(keys, part) {
    var pre = 'bn-' + part + '-';
    return keys.filter(function (k) { return k.indexOf(pre) === 0 && /^[0-9a-f]{12}$/.test(k.slice(pre.length)); })
      .map(function (k) { return k.slice(pre.length); });
  }
  // Pure, so it can be tested: what to say about one part.
  function state(have, latest) {
    if (!have.length) return { kind: 'none', text: 'No offline copy on this device. When you are online it always loads the newest version (' + short(latest) + ').' };
    if (have.indexOf(latest) >= 0) return { kind: 'current', text: 'Up to date. Version ' + short(latest) + '.' };
    return { kind: 'update', text: 'An update is ready: version ' + short(have[have.length - 1]) + ' on this device, ' + short(latest) + ' on the site.' };
  }

  function latest() {
    return fetch('app-versions.json', { cache: 'no-store', credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('The site answered ' + r.status + '.');
      return r.json();
    }).then(function (j) { return j.parts; });
  }

  async function updatePart(part, info) {
    var name = 'bn-' + part + '-' + info.version;
    var cache = await caches.open(name);
    try {
      await cache.addAll(info.files.map(function (u) { return new Request(u, { cache: 'reload', credentials: 'omit' }); }));
    } catch (err) {
      await caches.delete(name); // a half-made copy is never kept: the old one stays in use
      throw err;
    }
    var keys = await caches.keys();
    await Promise.all(stored(keys, part).filter(function (v) { return v !== info.version; }).map(function (v) { return caches.delete('bn-' + part + '-' + v); }));
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
      var reg = await navigator.serviceWorker.getRegistration();
      if (reg) reg.update().catch(function () {});
    }
  }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function ensureDialog() {
    if (dialog) return dialog;
    var style = document.createElement('style');
    style.textContent = '.app-updates{width:min(460px,calc(100vw - 32px));box-sizing:border-box;padding:20px 22px;border:1px solid #8886;border-radius:12px;background:#fff;color:#17171a;font:15px/1.5 "Red Hat Text",system-ui,sans-serif}'
      + '.app-updates::backdrop{background:#0008}.app-updates h2{margin:0 0 6px;font-size:18px;color:inherit}.app-updates p{margin:0 0 10px;color:inherit}'
      + '.app-updates ul{list-style:none;margin:0 0 12px;padding:0}.app-updates li{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:10px 0;border-top:1px solid #8884}'
      + '.app-updates li b{display:block}.app-updates li span{font-size:13.5px;opacity:.85}.app-updates .foot{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}'
      + '.app-updates button{padding:7px 14px;border:1px solid #7b1638;border-radius:8px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}'
      + '.app-updates button.primary{background:#7b1638;color:#fff}.app-updates button[disabled]{opacity:.5;cursor:default}'
      + 'html[data-theme="dark"] .app-updates{background:#1a1a1d;color:#ececf0}html[data-theme="dark"] .app-updates button{border-color:#f0a3ba}';
    document.head.appendChild(style);
    dialog = document.createElement('dialog');
    dialog.className = 'app-updates';
    dialog.id = 'appUpdates';
    dialog.setAttribute('aria-labelledby', 'appUpdatesTitle');
    document.body.appendChild(dialog);
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    return dialog;
  }

  async function open(here) {
    var d = ensureDialog();
    d.innerHTML = '';
    d.appendChild(el('h2', null, 'Check for updates')).id = 'appUpdatesTitle';
    var note = d.appendChild(el('p', null, 'Checking…'));
    note.setAttribute('role', 'status');
    var list = d.appendChild(el('ul'));
    var foot = d.appendChild(el('div', 'foot'));
    var all = foot.appendChild(el('button', 'primary', 'Update all'));
    all.type = 'button'; all.hidden = true; all.dataset.updateAll = '';
    var close = foot.appendChild(el('button', null, 'Close'));
    close.type = 'button'; close.addEventListener('click', function () { d.close(); });
    if (!d.open) d.showModal();

    if (!('caches' in window) || !window.isSecureContext) {
      note.textContent = 'This browser keeps no offline copy of BioNuclei here, so every visit loads the newest version from the site.';
      return;
    }
    var parts;
    try { parts = await latest(); } catch (err) {
      note.textContent = 'Could not reach the site to check (' + (err && err.message || 'offline') + '). The copy on this device keeps working.';
      return;
    }
    var keys = await caches.keys();
    var pending = [];
    var order = ORDER.slice().sort(function (a, b) { return (b === here) - (a === here); });
    order.forEach(function (part) {
      var info = parts[part];
      if (!info) return;
      var s = state(stored(keys, part), info.version);
      var li = list.appendChild(el('li'));
      li.dataset.part = part; li.dataset.state = s.kind;
      var txt = li.appendChild(el('div'));
      txt.appendChild(el('b', null, info.name + (part === here ? ' (this page)' : '')));
      var line = txt.appendChild(el('span', null, s.text));
      if (s.kind !== 'update') return;
      var b = li.appendChild(el('button', null, 'Update'));
      b.type = 'button'; b.dataset.updatePart = part;
      var run = async function () {
        b.disabled = true; b.textContent = 'Updating…';
        try {
          await updatePart(part, info);
          li.dataset.state = 'current'; line.textContent = 'Updated to version ' + short(info.version) + '.'; b.remove();
          if (part === here) note.textContent = 'This page now has an updated offline copy. Reload to use it.';
        } catch (err) {
          b.disabled = false; b.textContent = 'Try again';
          line.textContent = 'The update did not finish (' + (err && err.message || 'network error') + '). The previous copy is still in use.';
        }
      };
      b.addEventListener('click', run);
      pending.push(run);
    });
    note.textContent = pending.length
      ? 'Each part updates on its own. Updating one leaves the others as they are.'
      : 'Everything on this device is up to date.';
    if (pending.length > 1) {
      all.hidden = false;
      all.addEventListener('click', async function () { all.disabled = true; for (var i = 0; i < pending.length; i++) await pending[i](); all.remove(); });
    }
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-check-updates]');
    if (!b) return;
    e.preventDefault();
    open(b.getAttribute('data-check-updates') || 'site');
  });
  window.BioNucleiUpdates = { state: state, stored: stored, open: open };
})();
