// Homepage specimen viewer: drag across the BBBC039 field to compare expert outlines (left)
// with BioNuclei outlines (right), or show the stained signal alone. The range input is the
// accessible control. Pointer dragging on the image moves the same input.
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var view = document.querySelector('[data-specimen]');
  var range = document.querySelector('[data-specimen-range]');
  var rawBtn = document.querySelector('[data-specimen-raw]');
  if (!view || !range) return;
  var raw = view.querySelector('.specimen-raw');

  function set(v) {
    v = Math.max(0, Math.min(100, Math.round(v)));
    range.value = v;
    view.style.setProperty('--split', v + '%');
    range.setAttribute('aria-valuetext', 'Divider at ' + v + ' percent. Expert outlines to the left, BioNuclei outlines to the right.');
  }
  range.addEventListener('input', function () { set(+range.value); });

  var dragging = false;
  function fromPointer(ev) { var r = view.getBoundingClientRect(); set((ev.clientX - r.left) / r.width * 100); }
  view.addEventListener('pointerdown', function (ev) { dragging = true; view.setPointerCapture(ev.pointerId); fromPointer(ev); });
  view.addEventListener('pointermove', function (ev) { if (dragging) fromPointer(ev); });
  view.addEventListener('pointerup', function () { dragging = false; });
  view.addEventListener('pointercancel', function () { dragging = false; });

  if (rawBtn && raw) rawBtn.addEventListener('click', function () {
    var on = rawBtn.getAttribute('aria-pressed') !== 'true';
    rawBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    raw.hidden = !on;
    view.classList.toggle('is-raw', on);
    range.disabled = on;
  });
  set(+range.value);

  // One orchestrated moment: on first view the divider sweeps across the field once,
  // showing expert outlines, then BioNuclei outlines, and settles in the middle.
  // Skipped for reduced motion, and stopped the moment the visitor touches the control.
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var touched = false;
  ['pointerdown', 'keydown', 'input'].forEach(function (e) { (e === 'pointerdown' ? view : range).addEventListener(e, function () { touched = true; }); });
  if (!reduce && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      var keys = [[0, 50], [900, 96], [2000, 4], [2900, 50]], t0 = null;
      function ease(x) { return x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
      function step(ts) {
        if (touched) return;
        if (t0 === null) t0 = ts;
        var t = ts - t0, i = 1;
        while (i < keys.length - 1 && t > keys[i][0]) i++;
        var a = keys[i - 1], b = keys[i], f = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
        set(a[1] + (b[1] - a[1]) * ease(f));
        if (t < keys[keys.length - 1][0]) requestAnimationFrame(step);
      }
      setTimeout(function () { requestAnimationFrame(step); }, 700);
    }, { threshold: .5 });
    io.observe(view);
  }
});
