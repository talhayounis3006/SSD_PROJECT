/* Notifications page: each user only ever receives their own. */
(function () {
  "use strict";
  const user = getPageUser(["Applicant", "Recruiter", "Interviewer", "HR Manager", "Admin"]);
  if (!user) return;
  const list = document.getElementById("ntList");
  const count = document.getElementById("ntCount");

  const safeLink = (l) => (/^[a-z-]+\.html([?#][A-Za-z0-9=&#\-_.]*)?$/.test(l) ? l : "");

  async function load() {
    const r = await Api.get("/notifications");
    if (!r.ok) { count.textContent = r.data.error || "Could not load notifications."; return; }
    count.textContent = r.data.unread ? r.data.unread + " unread" : "You're all caught up";
    if (!r.data.notifications.length) { list.innerHTML = '<li class="muted">No notifications yet.</li>'; return; }
    list.innerHTML = r.data.notifications.map(function (n) {
      const link = safeLink(n.link);
      return '<li class="notice' + (n.read ? "" : " is-unread") + '">' +
        '<div><p>' + escapeHtml(n.message) + '</p><span class="muted">' + escapeHtml(timeAgo(n.at)) + "</span></div>" +
        '<div class="notice-actions">' +
          (link ? '<a class="btn btn--outline btn--sm" href="' + escapeHtml(link) + '" data-open="' + escapeHtml(n.id) + '">Open</a>' : "") +
          (n.read ? "" : '<button type="button" class="btn-plain" data-read="' + escapeHtml(n.id) + '">Mark read</button>') +
        "</div></li>";
    }).join("");
  }
  list.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-read]");
    const o = e.target.closest("[data-open]");
    if (b) { await Api.post("/notifications/" + encodeURIComponent(b.dataset.read) + "/read"); load(); }
    if (o) { Api.post("/notifications/" + encodeURIComponent(o.dataset.open) + "/read"); }
  });
  document.getElementById("ntReadAll").addEventListener("click", async function () { await Api.post("/notifications/read-all"); load(); });
  load();
})();
