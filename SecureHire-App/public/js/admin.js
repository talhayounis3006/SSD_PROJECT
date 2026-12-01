/* Admin dashboard : users & roles, recruiter approval, job approval,
   reported jobs, audit log with integrity verification. */

(function () {
  "use strict";
  const user = getPageUser(["Admin"]);
  if (!user) return;
  const $ = (id) => document.getElementById(id);
  $("adminGreeting").textContent = "Welcome, " + user.name;

  /* ---------- tabs ---------- */
  function showTab(name) {
    document.querySelectorAll("#adTabs .chip").forEach(function (c) { c.setAttribute("aria-pressed", String(c.dataset.tab === name)); });
    document.querySelectorAll(".tab-panel").forEach(function (p) { p.hidden = p.id !== "tab-" + name; });
    ({ users: loadUsers, jobs: loadJobs, reports: loadReports, audit: loadAudit })[name]();
  }
  $("adTabs").addEventListener("click", function (e) { const c = e.target.closest(".chip"); if (c) { history.replaceState(null, "", "#" + c.dataset.tab); showTab(c.dataset.tab); } });

  /* ---------- stats ---------- */
  async function loadStats() {
    const r = await Api.get("/admin/stats");
    if (!r.ok) return;
    const s = r.data, total = Object.values(s.users).reduce(function (a, b) { return a + b; }, 0);
    const card = (n, label, tab) => '<button type="button" class="stat-card" data-goto="' + tab + '"><strong>' + escapeHtml(n) + "</strong><span>" + escapeHtml(label) + "</span></button>";
    $("adStats").innerHTML = card(total, "users", "users") + card(s.pendingRecruiters, "recruiters to approve", "users") +
      card(s.pendingJobs, "jobs to approve", "jobs") + card(s.openReports, "open job reports", "reports") + card(s.auditEntries, "audit entries", "audit");
  }
  $("adStats").addEventListener("click", function (e) { const c = e.target.closest("[data-goto]"); if (c) showTab(c.dataset.goto); });

  /* ---------- users ---------- */
  async function loadUsers() {
    const q = new URLSearchParams();
    if ($("adRoleFilter").value) q.set("role", $("adRoleFilter").value);
    if ($("adStatusFilter").value) q.set("status", $("adStatusFilter").value);
    const r = await Api.get("/admin/users" + (q.toString() ? "?" + q : ""));
    const tb = $("adUsers");
    if (!r.ok) { tb.innerHTML = '<tr class="empty-row"><td colspan="6">' + escapeHtml(r.data.error || "Could not load users.") + "</td></tr>"; return; }
    tb.innerHTML = r.data.users.map(function (u) {
      const self = u.email === user.email;
      const acts = [];
      if (!self) {
        if (u.status === "pending") acts.push(btn("approve", u.id, "Approve", true));
        if (u.status === "active") acts.push(btn("suspend", u.id, "Suspend"));
        if (u.status === "suspended") acts.push(btn("activate", u.id, "Reactivate"));
        if (u.locked) acts.push(btn("unlock", u.id, "Unlock"));
        if (u.mfaEnabled) acts.push(btn("resetmfa", u.id, "Reset MFA"));
        if (u.role !== "Applicant") {
          acts.push('<select class="status-select" data-role="' + u.id + '" aria-label="Change role of ' + escapeHtml(u.name) + '">' +
            ["Recruiter", "Interviewer", "HR Manager", "Admin"].map(function (r) { return '<option' + (r === u.role ? " selected" : "") + ">" + r + "</option>"; }).join("") + "</select>");
        }
      }
      return "<tr><td><strong>" + escapeHtml(u.name) + '</strong><div class="muted">' + escapeHtml(u.email) + "</div></td>" +
        "<td>" + escapeHtml(u.role) + "</td><td>" + escapeHtml(u.company || "—") + "</td>" +
        "<td>" + statusPillHtml(u.status) + "</td>" +
        '<td class="muted">' + (u.mfaEnabled ? "MFA on" : "MFA off") + (u.locked ? " · locked" : "") + (u.mustChangePassword ? " · temp password" : "") + "</td>" +
        '<td class="actions-cell">' + (self ? '<span class="muted">This is you</span>' : acts.join(" ")) + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="6">No users match.</td></tr>';
  }
  function btn(act, id, label, primary) {
    return '<button type="button" class="btn btn--sm ' + (primary ? "btn--brass" : "btn--outline") + '" data-act="' + act + '" data-id="' + escapeHtml(id) + '">' + label + "</button>";
  }
  $("adRoleFilter").addEventListener("change", loadUsers);
  $("adStatusFilter").addEventListener("change", loadUsers);
  $("adUsers").addEventListener("click", async function (e) {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const id = encodeURIComponent(b.dataset.id);
    const calls = {
      approve: () => Api.patch("/admin/users/" + id, { status: "active" }),
      activate: () => Api.patch("/admin/users/" + id, { status: "active" }),
      suspend: () => Api.patch("/admin/users/" + id, { status: "suspended" }),
      unlock: () => Api.post("/admin/users/" + id + "/unlock"),
      resetmfa: () => Api.post("/admin/users/" + id + "/reset-mfa")
    };
    b.disabled = true;
    const r = await calls[b.dataset.act]();
    showToastGlobal(r.ok ? (r.data.message || "Done.") : (r.data.error || "Failed."), !r.ok);
    loadUsers(); loadStats();
  });
  $("adUsers").addEventListener("change", async function (e) {
    const s = e.target.closest("[data-role]");
    if (!s) return;
    const r = await Api.patch("/admin/users/" + encodeURIComponent(s.dataset.role), { role: s.value });
    showToastGlobal(r.ok ? "Role changed. The user's sessions were ended." : (r.data.error || "Failed."), !r.ok);
    loadUsers();
  });

  $("adCreate").addEventListener("submit", async function (e) {
    e.preventDefault();
    const f = { name: $("cuName"), email: $("cuEmail"), role: $("cuRole"), company: $("cuCompany") };
    const r = await Api.post("/admin/users", { name: cleanText(f.name.value), email: cleanText(f.email.value), role: f.role.value, company: cleanText(f.company.value) });
    showFieldErrors(r.data.fields, { name: [f.name, $("cuNameError")], email: [f.email, $("cuEmailError")], role: [f.role, $("cuRoleError")], company: [f.company, $("cuCompanyError")] });
    const st = $("cuStatus");
    if (!r.ok) { formStatus(st, r.data.error || "Could not create the account.", "error"); return; }
    st.textContent = "";
    st.classList.remove("is-error"); st.classList.add("is-visible", "is-success");
    st.append(document.createTextNode(r.data.message + " Temporary password for " + r.data.user.email + ": "));
    const code = document.createElement("code"); code.className = "mfa-secret"; code.textContent = r.data.temporaryPassword;
    st.append(code);
    e.target.reset();
    loadUsers(); loadStats();
  });

  /* ---------- job approvals ---------- */
  async function loadJobs() {
    const r = await Api.get("/admin/jobs?status=pending");
    const box = $("adJobs");
    if (!r.ok) { box.innerHTML = '<div class="posting-empty">' + escapeHtml(r.data.error || "Could not load jobs.") + "</div>"; return; }
    if (!r.data.jobs.length) { box.innerHTML = '<div class="posting-empty">No jobs waiting for approval.</div>'; return; }
    box.innerHTML = r.data.jobs.map(function (j) {
      const sal = j.salaryMin ? "PKR " + Number(j.salaryMin).toLocaleString() + " – " + Number(j.salaryMax).toLocaleString() : "Salary not stated";
      return '<article class="posting" data-id="' + escapeHtml(j.id) + '">' +
        '<div class="posting-top"><h3 class="job-title">' + escapeHtml(j.title) + "</h3>" + statusPillHtml("pending") + "</div>" +
        '<p class="job-company">' + escapeHtml(j.company) + " · posted by " + escapeHtml(j.postedBy) + (j.updatedAt ? " · edited " + escapeHtml(timeAgo(j.updatedAt)) : "") + "</p>" +
        '<div class="job-meta"><span>' + escapeHtml(j.category) + "</span><span>" + escapeHtml(j.location) + "</span><span>" + escapeHtml(j.type) + "</span><span>" + escapeHtml(sal) + "</span><span>Apply by " + escapeHtml(j.deadline || "—") + "</span></div>" +
        '<p class="job-blurb">' + escapeHtml(j.blurb) + "</p>" +
        "<ul>" + j.responsibilities.map(function (x) { return "<li>" + escapeHtml(x) + "</li>"; }).join("") + "</ul>" +
        '<div class="field"><label for="rj' + escapeHtml(j.id) + '">Reason (required to reject)</label><input id="rj' + escapeHtml(j.id) + '" maxlength="300" data-reason></div>' +
        '<div class="posting-actions"><button type="button" class="btn btn--brass btn--sm" data-approve>Approve and publish</button><button type="button" class="btn btn--outline btn--sm" data-reject>Reject</button></div>' +
        "</article>";
    }).join("");
  }
  $("adJobs").addEventListener("click", async function (e) {
    const card = e.target.closest(".posting");
    if (!card) return;
    const approve = e.target.closest("[data-approve]"), reject = e.target.closest("[data-reject]");
    if (!approve && !reject) return;
    const reason = cleanText(card.querySelector("[data-reason]").value);
    const r = await Api.post("/admin/jobs/" + encodeURIComponent(card.dataset.id) + (approve ? "/approve" : "/reject"), { reason: reason });
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
    if (r.ok) { loadJobs(); loadStats(); }
  });

  /* ---------- reported jobs ---------- */
  async function loadReports() {
    const r = await Api.get("/admin/reports");
    const tb = $("adReports");
    if (!r.ok) { tb.innerHTML = '<tr class="empty-row"><td colspan="5">' + escapeHtml(r.data.error || "Could not load reports.") + "</td></tr>"; return; }
    tb.innerHTML = r.data.reports.map(function (x) {
      return "<tr><td><strong>" + escapeHtml(x.jobTitle) + '</strong><div class="muted">' + escapeHtml(x.company) + " · job " + escapeHtml(x.jobStatus) + "</div></td>" +
        "<td>" + escapeHtml(x.reason) + (x.details ? '<div class="muted">' + escapeHtml(x.details) + "</div>" : "") + "</td>" +
        "<td>" + escapeHtml(x.reporter) + '<div class="muted">' + escapeHtml(timeAgo(x.createdAt)) + "</div></td>" +
        "<td>" + statusPillHtml(x.status) + "</td>" +
        '<td class="actions-cell">' + (x.status === "Open"
          ? '<button type="button" class="btn btn--brass btn--sm" data-resolve="remove" data-id="' + escapeHtml(x.id) + '">Remove job</button> <button type="button" class="btn btn--outline btn--sm" data-resolve="dismiss" data-id="' + escapeHtml(x.id) + '">Dismiss</button>'
          : '<span class="muted">Handled</span>') + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="5">No reports.</td></tr>';
  }
  $("adReports").addEventListener("click", async function (e) {
    const b = e.target.closest("[data-resolve]");
    if (!b) return;
    const r = await Api.post("/admin/reports/" + encodeURIComponent(b.dataset.id) + "/resolve", { action: b.dataset.resolve });
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
    loadReports(); loadStats();
  });

  /* ---------- audit log ---------- */
  let offset = 0; const LIMIT = 25; let total = 0;
  async function loadAudit() {
    const f = cleanText($("auFilter").value).toLowerCase();
    const r = await Api.get("/admin/audit?limit=" + LIMIT + "&offset=" + offset + (f ? "&action=" + encodeURIComponent(f) : ""));
    const tb = $("auBody");
    if (!r.ok) { tb.innerHTML = '<tr class="empty-row"><td colspan="7">' + escapeHtml(r.data.error || "Could not load the log.") + "</td></tr>"; return; }
    total = r.data.total;
    tb.innerHTML = r.data.entries.map(function (x) {
      return "<tr><td>" + escapeHtml(x.id) + '</td><td class="muted">' + escapeHtml(new Date(x.at).toLocaleString()) + "</td><td>" + escapeHtml(x.actor) +
        '<div class="muted">' + escapeHtml(x.role) + "</div></td><td><code>" + escapeHtml(x.action) + "</code></td><td>" + escapeHtml(x.target) +
        '</td><td class="audit-details">' + escapeHtml(x.details) + '</td><td><code class="muted">' + escapeHtml(x.hash) + "…</code></td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="7">No entries.</td></tr>';
    $("auPage").textContent = total ? (offset + 1) + "–" + Math.min(offset + LIMIT, total) + " of " + total : "";
    $("auPrev").disabled = offset === 0; $("auNext").disabled = offset + LIMIT >= total;
  }
  let t = null;
  $("auFilter").addEventListener("input", function () { clearTimeout(t); t = setTimeout(function () { offset = 0; loadAudit(); }, 300); });
  $("auPrev").addEventListener("click", function () { offset = Math.max(0, offset - LIMIT); loadAudit(); });
  $("auNext").addEventListener("click", function () { offset += LIMIT; loadAudit(); });
  $("auVerify").addEventListener("click", async function () {
    const r = await Api.get("/admin/audit/verify");
    if (!r.ok) { formStatus($("auResult"), r.data.error || "Check failed.", "error"); return; }
    formStatus($("auResult"), r.data.ok
      ? "Integrity verified: all " + r.data.count + " entries are intact and correctly chained."
      : "TAMPERING DETECTED at entry #" + r.data.brokenAt + ": " + r.data.reason + ".", r.data.ok ? "success" : "error");
    loadAudit(); loadStats();
  });

  loadStats();
  const fromHash = function () {
    const t = (location.hash || "#users").slice(1);
    showTab(["users", "jobs", "reports", "audit"].includes(t) ? t : "users");
  };
  window.addEventListener("hashchange", function () { fromHash(); loadStats(); });
  fromHash();
})();
