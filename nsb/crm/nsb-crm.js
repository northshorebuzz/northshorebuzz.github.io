/* ============================================================
   NSB CRM — agency-wide script (old navigation only)
   Loaded in Agency Settings > Company > Custom JS with ONE line:
     <script src="https://northshorebuzz.github.io/nsb/crm/nsb-crm.js"></script>
   Claude edits this file and pushes. Live in ~1–10 min, then hard refresh.

   KILL SWITCH: if anything breaks, delete that one line from the
   Custom JS box (or empty this file) and the CRM goes back to normal.
   ============================================================ */
(function () {
  if (window.__nsbCrmJs) return;
  window.__nsbCrmJs = true;

  /* 1. Calendars button → My Availability (Dec 2, 2026)
     The main sidebar "Calendars" (sb_calendars → /calendars/view) opens
     Settings > Calendars > My availability instead (weekly + date-specific hours).
     Cmd/Ctrl/Shift-click still opens the normal calendar view.
     If HighLevel changes the button, this simply stops working: nothing breaks. */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest &&
      e.target.closest('a[id="sb_calendars"][href$="/calendars/view"]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    var m = (a.getAttribute('href') || '').match(/\/location\/([^/]+)\//);
    if (!m) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var to = '/v2/location/' + m[1] + '/settings/calendars?section=availability';
    var app = document.querySelector('#app');
    var r = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$router;
    if (r) { r.push(to).catch(function () { location.assign(to); }); }
    else { location.assign(to); }
  }, true);
})();
