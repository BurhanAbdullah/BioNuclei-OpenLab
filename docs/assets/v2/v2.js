// Theme (shared with the workspaces), menu, and videos that pause each other.
(function () {
  var K = 'bionuclei-theme', root = document.documentElement;
  function saved() { try { return localStorage.getItem(K); } catch (e) { return null; } }
  var sys = matchMedia('(prefers-color-scheme: dark)'), s = saved();
  function apply(t) { root.dataset.theme = t; }
  apply(s === 'dark' || s === 'light' ? s : sys.matches ? 'dark' : 'light');
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.querySelector('[data-theme-toggle]'), m = document.querySelector('.menu'), top = document.querySelector('.top');
    function label() { b.textContent = root.dataset.theme === 'dark' ? 'Light' : 'Dark'; b.setAttribute('aria-label', 'Switch to the ' + b.textContent.toLowerCase() + ' theme'); }
    label();
    b.addEventListener('click', function () { apply(root.dataset.theme === 'dark' ? 'light' : 'dark'); try { localStorage.setItem(K, root.dataset.theme); } catch (e) { /* this page only */ } label(); });
    function open(on) { top.classList.toggle('is-open', on); m.setAttribute('aria-expanded', String(on)); }
    m.addEventListener('click', function () { open(!top.classList.contains('is-open')); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') open(false); });
    var v = Array.prototype.slice.call(document.querySelectorAll('video'));
    v.forEach(function (a) { a.addEventListener('play', function () { v.forEach(function (o) { if (o !== a) o.pause(); }); }); });
  });
})();
