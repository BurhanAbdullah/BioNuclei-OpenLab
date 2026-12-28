// Lab page: analyse the chosen file in Studio on this device, and say plainly when a file is larger
// than the analysis server accepts. The file goes to the Studio tab in memory (postMessage); it is
// never uploaded or written to browser storage.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const FALLBACK_LIMIT = 25 * 1024 * 1024; // the server's default; replaced by what /health reports
  let limit = FALLBACK_LIMIT, chosen = null;
  const mib = n => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0) + ' MB';
  const isTiff = f => /\.(ome\.)?tiff?$|\.nd2$|\.czi$|\.lif$/i.test(f.name); // what Studio reads

  const api = (window.BIONUCLEI_API_URL || window.BIONUCLEI_API || 'https://bionuclei-community-analyzer.onrender.com').replace(/\/$/, '');
  fetch(api + '/health', { cache: 'no-store' }).then(r => r.json()).then(h => {
    if (Number(h.max_upload_bytes) > 0) { limit = Number(h.max_upload_bytes); update(); }
  }).catch(() => { /* the server may be asleep; the default limit stands */ });

  function box() {
    let el = $('labHandoff');
    if (el) return el;
    el = document.createElement('div'); el.id = 'labHandoff'; el.className = 'lab-handoff';
    el.innerHTML = '<p id="labHandoffMsg" class="ws-fine" role="status"></p>' +
      '<button id="labStudio" class="ws-btn" type="button">Analyse in Studio on this device</button>' +
      '<p class="ws-fine">Studio runs in this browser: outlines, foci, chromatin, tracking and batch, with no upload and no size limit beyond this computer\'s memory.</p>';
    const auto = $('aiLink').closest('.lab-mode');
    auto.insertBefore(el, $('aiMsg'));
    $('labStudio').addEventListener('click', handOff);
    return el;
  }

  function update() {
    if (!chosen) return;
    const el = box(), msg = $('labHandoffMsg'), tiff = isTiff(chosen), big = chosen.size > limit;
    $('labStudio').disabled = !tiff;
    if (big) {
      msg.textContent = `This file is ${mib(chosen.size)}. The analysis server accepts files up to ${mib(limit)}, so automated mode will refuse it.` +
        (tiff ? ' Analyse it in Studio on this device instead.' : ' Studio reads TIFF, OME-TIFF, ND2, CZI and LIF; save this file as OME-TIFF to analyse it on this device.');
      $('aiLink').classList.remove('primary');
    } else {
      msg.textContent = tiff ? 'Or analyse it on this device, with no upload:' : 'Studio reads TIFF, OME-TIFF, ND2, CZI and LIF. Other formats: save as OME-TIFF in Fiji.';
      $('aiLink').classList.add('primary');
    }
    el.hidden = false;
  }

  function handOff() {
    if (!chosen) return;
    const file = chosen, w = window.open('bionuclei-studio2.html?from=lab', '_blank');
    if (!w) { $('labHandoffMsg').textContent = 'The browser blocked the new tab. Allow pop-ups for this site, or open Studio and choose the file there.'; return; }
    const ready = e => {
      if (e.origin !== location.origin || e.source !== w || e.data?.type !== 'bionuclei-ready') return;
      window.removeEventListener('message', ready);
      w.postMessage({ type: 'bionuclei-file', files: [file] }, location.origin);
    };
    window.addEventListener('message', ready);
    $('labHandoffMsg').textContent = `Opening ${file.name} in Studio in a new tab…`;
  }

  function pick(f) {
    if (!f) return; chosen = f; update();
    // A CZI file is refused by the server check above, but Studio reads it: say so instead of "not usable".
    const local = /\.czi$/i.test(f.name) ? 'Zeiss CZI' : /\.lif$/i.test(f.name) ? 'Leica LIF' : null;
    if (local) setTimeout(() => { const b = document.querySelector('#empty b'); if (b) b.textContent = `${local}: opens in Studio on this device`; }, 300);
  }
  $('file').addEventListener('change', () => pick($('file').files && $('file').files[0]));
  $('stage').addEventListener('drop', e => pick(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]));
  const manual = document.querySelector('.lab-mode:not(.primary) .ws-actions');
  if (manual) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ws-btn ghost'; b.textContent = 'Inspect in Studio instead';
    b.title = 'Studio is BioNuclei\'s own image workstation; it opens the file you chose above, on this device';
    b.addEventListener('click', () => { if (chosen) handOff(); else $('file').click(); });
    manual.appendChild(b);
  }
})();
