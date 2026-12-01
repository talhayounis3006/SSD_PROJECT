/* Applicant dashboard extras: interview invitations and job offers (accept / decline) */
function renderApplicantExtras(apps) {
  "use strict";
  const ivBox = document.getElementById("myInterviews");
  const ofBox = document.getElementById("myOffers");
  if (!ivBox || !ofBox) return;

  const ivs = [];
  apps.forEach(function (a) { (a.interviews || []).forEach(function (i) { ivs.push({ a: a, i: i }); }); });
  ivs.sort(function (x, y) { return x.i.scheduledAt < y.i.scheduledAt ? 1 : -1; });
  ivBox.innerHTML = ivs.length ? ivs.map(function (x) {
    const link = /^https:\/\//.test(x.i.location) ? '<a href="' + escapeHtml(x.i.location) + '" rel="noopener noreferrer" target="_blank">' + escapeHtml(x.i.location) + "</a>" : escapeHtml(x.i.location);
    return '<li class="notice"><div><p><strong>' + escapeHtml(x.a.jobTitle) + "</strong> at " + escapeHtml(x.a.company) + " · " + escapeHtml(x.a.ref) + "</p>" +
      '<span class="muted">' + escapeHtml(fmtWhen(x.i.scheduledAt)) + " · " + escapeHtml(x.i.mode) + " · " + link + "</span></div>" + statusPillHtml(x.i.status) + "</li>";
  }).join("") : '<li class="muted">No interviews yet. When a recruiter invites you, it appears here and in your notifications.</li>';

  const offers = apps.filter(function (a) { return a.offer; });
  ofBox.innerHTML = offers.length ? offers.map(function (a) {
    const o = a.offer;
    const open = o.status === "Issued";
    return '<article class="posting offer-card" data-app="' + escapeHtml(a.id) + '"><div class="posting-top"><h3 class="job-title">' + escapeHtml(a.jobTitle) + "</h3>" + statusPillHtml(o.status) + "</div>" +
      '<p class="job-company">' + escapeHtml(a.company) + " · " + escapeHtml(a.ref) + "</p>" +
      '<div class="job-meta"><span>PKR ' + escapeHtml(Number(o.salary).toLocaleString("en-US")) + " / month</span><span>Start " + escapeHtml(o.startDate) + "</span><span>Respond by " + escapeHtml(o.expiresOn) + "</span></div>" +
      (o.notes ? '<p class="job-blurb">' + escapeHtml(o.notes) + "</p>" : "") +
      (open ? '<div class="posting-actions"><button type="button" class="btn btn--brass btn--sm" data-offer="accept">Accept offer</button><button type="button" class="btn btn--outline btn--sm" data-offer="decline">Decline</button></div>' : "") +
      "</article>";
  }).join("") : '<div class="posting-empty">No offers yet.</div>';
}

(function () {
  "use strict";
  const ofBox = document.getElementById("myOffers");
  if (!ofBox || !SessionStore.get() || SessionStore.get().role !== "Applicant") return;
  Api.get("/applications").then(function (r) {
    if (r.ok) renderApplicantExtras(r.data.applications);
    else ofBox.innerHTML = '<div class="posting-empty">' + escapeHtml(r.data.error || "Could not load offers.") + "</div>";
  });
  ofBox.addEventListener("click", async function (e) {
    const b = e.target.closest("[data-offer]");
    if (!b) return;
    const card = b.closest("[data-app]");
    if (b.dataset.confirm !== "1") {
      card.querySelectorAll("[data-offer]").forEach(function (x) { delete x.dataset.confirm; x.textContent = x.dataset.offer === "accept" ? "Accept offer" : "Decline"; });
      b.dataset.confirm = "1"; b.textContent = b.dataset.offer === "accept" ? "Click again to accept" : "Click again to decline";
      return;
    }
    const r = await Api.post("/applications/" + encodeURIComponent(card.dataset.app) + "/offer", { decision: b.dataset.offer });
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
    if (r.ok) setTimeout(function () { location.reload(); }, 900);
  });
})();
