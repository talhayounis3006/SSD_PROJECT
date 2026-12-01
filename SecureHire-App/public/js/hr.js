/* HR Manager dashboard : scorecards, final decisions, offers, reports, CSV export. */
(function () {
  "use strict";
  const user = getPageUser(["HR Manager"]);
  if (!user) return;
  const $ = (id) => document.getElementById(id);
  $("hrGreeting").textContent = "Welcome, " + user.name;
  $("hrLede").textContent = "Hiring for " + user.company + ". Review locked interview scorecards, approve final selections, issue offers and follow hiring reports.";
  const iso = (d) => d.toISOString().slice(0, 10);
  const inDays = (n) => iso(new Date(Date.now() + n * 864e5));
  const money = (n) => "PKR " + Number(n).toLocaleString("en-US");

  function scorecard(e) {
    return '<div class="scorecard' + (e.integrityOk ? "" : " is-tampered") + '">' +
      '<div class="scorecard-head"><strong>' + escapeHtml(e.interviewer) + '</strong><span class="muted">' + escapeHtml(fmtWhen(e.scheduledAt)) + " · " + escapeHtml(e.mode) + "</span>" +
      '<span class="rec rec-' + escapeHtml(e.recommendation.toLowerCase().replace(/ /g, "-")) + '">' + escapeHtml(e.recommendation) + "</span></div>" +
      (e.integrityOk ? "" : '<p class="tamper-warning">Warning: this scorecard was changed after it was submitted. Do not rely on it.</p>') +
      '<div class="scores"><span>Technical <b>' + e.technical + "</b></span><span>Communication <b>" + e.communication + "</b></span><span>Problem solving <b>" +
      e.problemSolving + "</b></span><span>Culture fit <b>" + e.cultureFit + "</b></span><span>Average <b>" + e.average + "</b></span></div>" +
      "<p>" + escapeHtml(e.comments) + "</p></div>";
  }

  function offerForm(c) {
    const id = escapeHtml(c.id);
    return '<form class="offer-form form-grid" data-offer="' + id + '" novalidate>' +
      '<div class="field"><label for="os' + id + '">Monthly salary (PKR)</label><input id="os' + id + '" inputmode="numeric" maxlength="9" data-f="salary"><p class="field-error" data-e="salary"></p></div>' +
      '<div class="field"><label for="od' + id + '">Start date</label><input type="date" id="od' + id + '" min="' + inDays(1) + '" max="' + inDays(365) + '" data-f="startDate"><p class="field-error" data-e="startDate"></p></div>' +
      '<div class="field"><label for="oe' + id + '">Offer valid until</label><input type="date" id="oe' + id + '" min="' + inDays(0) + '" max="' + inDays(60) + '" value="' + inDays(7) + '" data-f="expiresOn"><p class="field-error" data-e="expiresOn"></p></div>' +
      '<div class="field field--wide"><label for="on' + id + '">Notes for the candidate (optional)</label><input id="on' + id + '" maxlength="300" data-f="notes"><p class="field-error" data-e="notes"></p></div>' +
      '<div><button type="submit" class="btn btn--brass btn--sm">Issue offer</button></div></form>';
  }

  async function loadCandidates() {
    const r = await Api.get("/hr/candidates");
    const box = $("hrCandidates");
    if (!r.ok) { box.innerHTML = '<div class="posting-empty">' + escapeHtml(r.data.error || "Could not load candidates.") + "</div>"; return; }
    if (!r.data.candidates.length) { box.innerHTML = '<div class="posting-empty">No candidates have reached the interview stage yet.</div>'; return; }
    box.innerHTML = r.data.candidates.map(function (c) {
      let action = "";
      if (c.status === "Interview") {
        action = c.evaluations.length
          ? '<div class="decision"><div class="field"><label for="dn' + escapeHtml(c.id) + '">Decision note (required to reject)</label><input id="dn' + escapeHtml(c.id) + '" maxlength="300" data-note></div>' +
            '<div class="posting-actions"><button type="button" class="btn btn--brass btn--sm" data-decide="Selected">Select candidate</button><button type="button" class="btn btn--outline btn--sm" data-decide="Rejected">Reject</button></div></div>'
          : '<p class="muted">Waiting for the interview scorecard' + (c.pendingInterviews ? " (" + c.pendingInterviews + " interview scheduled)" : "") + ".</p>";
      } else if (c.status === "Selected") {
        action = offerForm(c);
      } else if (c.offer) {
        action = '<div class="offer-box"><strong>Offer ' + escapeHtml(c.offer.status.toLowerCase()) + ":</strong> " + escapeHtml(money(c.offer.salary)) + " / month, start " +
          escapeHtml(c.offer.startDate) + ", valid until " + escapeHtml(c.offer.expiresOn) + (c.offer.notes ? ". " + escapeHtml(c.offer.notes) : "") +
          (c.offer.status === "Issued" ? ' <button type="button" class="btn-plain" data-withdraw="' + escapeHtml(c.offer.id) + '">Withdraw offer</button>' : "") + "</div>";
      }
      return '<article class="posting" data-id="' + escapeHtml(c.id) + '">' +
        '<div class="posting-top"><h3 class="job-title">' + escapeHtml(c.applicantName) + "</h3>" + statusPillHtml(c.status) + "</div>" +
        '<p class="job-company">' + escapeHtml(c.jobTitle) + " · " + escapeHtml(c.ref) + (c.average != null ? " · average score " + escapeHtml(c.average) + " / 5" : "") + "</p>" +
        (c.evaluations.map(scorecard).join("") || "") + action + "</article>";
    }).join("");
  }

  $("hrCandidates").addEventListener("click", async function (e) {
    const card = e.target.closest(".posting");
    const d = e.target.closest("[data-decide]"), w = e.target.closest("[data-withdraw]");
    if (d && card) {
      const note = cleanText(card.querySelector("[data-note]").value);
      const r = await Api.post("/hr/applications/" + encodeURIComponent(card.dataset.id) + "/decision", { decision: d.dataset.decide, note: note });
      showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
      if (r.ok) refresh();
    }
    if (w) {
      const r = await Api.post("/hr/offers/" + encodeURIComponent(w.dataset.withdraw) + "/withdraw");
      showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
      if (r.ok) refresh();
    }
  });
  $("hrCandidates").addEventListener("input", function (e) { if (e.target.dataset.f === "salary") e.target.value = e.target.value.replace(/\D/g, ""); });
  $("hrCandidates").addEventListener("submit", async function (e) {
    const f = e.target.closest("[data-offer]");
    if (!f) return;
    e.preventDefault();
    const val = (k) => f.querySelector('[data-f="' + k + '"]').value;
    const r = await Api.post("/hr/applications/" + encodeURIComponent(f.dataset.offer) + "/offer",
      { salary: val("salary"), startDate: val("startDate"), expiresOn: val("expiresOn"), notes: cleanText(val("notes")) });
    f.querySelectorAll("[data-e]").forEach(function (p) { p.textContent = (r.data.fields || {})[p.dataset.e] || ""; });
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
    if (r.ok) refresh();
  });

  async function loadReports() {
    const r = await Api.get("/hr/reports");
    if (!r.ok) return;
    const d = r.data, f = d.funnel;
    const total = Object.values(f).reduce(function (a, b) { return a + b; }, 0) || 1;
    $("hrStats").innerHTML = [
      [Object.values(f).reduce(function (a, b) { return a + b; }, 0), "applications"], [f.Interview, "at interview"],
      [(d.offers.Issued || 0), "offers open"], [f.Hired, "hired"], [d.averageDaysToHire == null ? "—" : d.averageDaysToHire, "avg. days to hire"]
    ].map(function (x) { return '<div class="stat-card"><strong>' + escapeHtml(x[0]) + "</strong><span>" + escapeHtml(x[1]) + "</span></div>"; }).join("");
    $("hrFunnel").innerHTML = APPLICATION_STATUSES.map(function (s) {
      const pct = Math.round((f[s] || 0) / total * 100);
      return '<div class="bar-row"><span>' + escapeHtml(s) + '</span><div class="bar"><i style="width:' + pct + '%"></i></div><b>' + escapeHtml(f[s] || 0) + "</b></div>";
    }).join("");
    $("hrPerJob").innerHTML = d.perJob.map(function (j) {
      return "<tr><td>" + escapeHtml(j.title) + (j.jobStatus === "pending" ? ' <span class="muted">(pending approval)</span>' : "") + "</td><td>" + escapeHtml(j.applications) + "</td><td>" + escapeHtml(j.hired) + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="3">No jobs.</td></tr>';
  }
  $("hrExport").addEventListener("click", async function () {
    const r = await Api.download("/hr/reports/export");
    if (!r.ok) showToastGlobal(r.data.error || "Export failed.", true);
  });

  function refresh() { loadCandidates(); loadReports(); }
  refresh();
})();
