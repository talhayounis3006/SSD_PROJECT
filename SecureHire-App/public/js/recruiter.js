/* Recruiter dashboard: applicants (shortlist / reject only — HR decides), CVs,
   interview scheduling with an interviewer from the same company, postings with approval status. */
(function () {
  "use strict";
  const user = getPageUser(["Recruiter"]);
  if (!user) return;
  const $ = (id) => document.getElementById(id);
  $("recruiterGreeting").textContent = "Welcome, " + user.name;
  $("recruiterCompany").textContent = user.company;
  let apps = [];

  async function loadApplicants() {
    const tbody = $("applicantsBody");
    const res = await Api.get("/applications");
    if (!res.ok) { tbody.innerHTML = '<tr class="empty-row"><td colspan="6">' + escapeHtml(res.data.error || "Could not load applicants.") + "</td></tr>"; return; }
    apps = res.data.applications;
    tbody.innerHTML = apps.map(function (a) {
      const moves = (a.allowedMoves || []).map(function (m) {
        return '<button type="button" class="btn btn--sm ' + (m === "Shortlisted" ? "btn--brass" : "btn--outline") + '" data-move="' + escapeHtml(m) + '" data-id="' + escapeHtml(a.id) + '">' +
          (m === "Shortlisted" ? "Shortlist" : "Reject") + "</button>";
      }).join(" ");
      const next = a.status === "Shortlisted" ? '<a class="btn-plain" href="#interviews" data-invite="' + escapeHtml(a.id) + '">Schedule interview</a>'
        : ["Interview", "Selected", "Offered"].includes(a.status) ? '<span class="muted">With HR / interviews</span>' : "";
      return "<tr><td><strong>" + escapeHtml(a.applicantName) + '</strong><div class="muted">' + escapeHtml(a.applicantEmail) + "</div></td>" +
        "<td>" + escapeHtml(a.jobTitle) + '<div class="muted"><a href="track-applications.html?ref=' + encodeURIComponent(a.ref) + '">' + escapeHtml(a.ref) + "</a> · " + escapeHtml(timeAgo(a.appliedAt)) + "</div></td>" +
        '<td><span class="protected-value">' + escapeHtml(a.phone || "Not provided") + "</span></td>" +
        "<td>" + (a.hasCv ? '<button type="button" class="btn btn--outline btn--sm" data-cv="' + escapeHtml(a.id) + '">Download CV</button>' : '<span class="muted">No CV</span>') + "</td>" +
        "<td>" + statusPillHtml(a.status) + "</td>" +
        '<td class="actions-cell">' + (moves || next || '<span class="muted">—</span>') + (moves && next ? " " + next : "") + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="6">No applicants yet for your company’s jobs.</td></tr>';

    const sel = $("ivApp"), keep = sel.value;
    sel.innerHTML = '<option value="">Choose a shortlisted candidate…</option>' + apps.filter(function (a) { return a.status === "Shortlisted" || a.status === "Interview"; })
      .map(function (a) { return '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.applicantName + " — " + a.jobTitle + " (" + a.ref + ", " + a.status + ")") + "</option>"; }).join("");
    sel.value = keep;
    stats();
  }

  $("applicantsBody").addEventListener("click", async function (e) {
    const mv = e.target.closest("[data-move]"), cv = e.target.closest("[data-cv]"), inv = e.target.closest("[data-invite]");
    if (mv) {
      mv.disabled = true;
      const r = await Api.patch("/applications/" + encodeURIComponent(mv.dataset.id) + "/status", { status: mv.dataset.move });
      showToastGlobal(r.ok ? r.data.message : (r.data.error || "Update failed."), !r.ok);
      loadApplicants();
    }
    if (cv) {
      const r = await Api.download("/applications/" + encodeURIComponent(cv.dataset.cv) + "/cv/link");
      if (!r.ok) showToastGlobal(r.data.error || "Could not download the CV.", true);
    }
    if (inv) { $("ivApp").value = inv.dataset.invite; setTimeout(function () { $("ivWho").focus(); }, 300); }
  });

  /* ---------- interviews ---------- */
  async function loadInterviewers() {
    const r = await Api.get("/interviews/interviewers");
    $("ivWho").innerHTML = '<option value="">Choose…</option>' + (r.ok ? r.data.interviewers.map(function (i) { return '<option value="' + escapeHtml(i.id) + '">' + escapeHtml(i.name) + "</option>"; }).join("") : "");
    if (r.ok && !r.data.interviewers.length) formStatus($("ivStatus"), "Your company has no interviewer accounts yet. Ask the administrator to create one.", "error");
  }
  async function loadInterviews() {
    const r = await Api.get("/interviews");
    const tb = $("ivBody");
    if (!r.ok) { tb.innerHTML = '<tr class="empty-row"><td colspan="6">' + escapeHtml(r.data.error || "Could not load interviews.") + "</td></tr>"; return; }
    tb.innerHTML = r.data.interviews.map(function (i) {
      return "<tr><td>" + escapeHtml(fmtWhen(i.scheduledAt)) + '<div class="muted">' + escapeHtml(i.mode) + "</div></td><td>" + escapeHtml(i.applicantName) +
        '<div class="muted">' + escapeHtml(i.ref) + "</div></td><td>" + escapeHtml(i.jobTitle) + "</td><td>" + escapeHtml(i.interviewer) + "</td><td>" +
        statusPillHtml(i.evaluationSubmitted ? "Completed" : i.status) + "</td><td>" +
        (i.status === "Scheduled" && !i.evaluationSubmitted ? '<button type="button" class="btn-plain" data-cancel="' + escapeHtml(i.id) + '">Cancel</button>' : "") + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="6">No interviews scheduled.</td></tr>';
  }
  $("ivBody").addEventListener("click", async function (e) {
    const c = e.target.closest("[data-cancel]");
    if (!c) return;
    if (c.dataset.confirm !== "1") { c.dataset.confirm = "1"; c.textContent = "Click again to cancel"; return; }
    const r = await Api.post("/interviews/" + encodeURIComponent(c.dataset.cancel) + "/cancel");
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Failed."), !r.ok);
    loadInterviews();
  });

  const minLocal = function () { const d = new Date(Date.now() + 60 * 60000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  $("ivWhen").min = minLocal();
  $("ivForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const when = $("ivWhen").value;
    // the browser gives local time; send it as UTC so the server compares correctly
    const utc = when ? new Date(when).toISOString().slice(0, 16) : "";
    const body = { applicationId: parseInt($("ivApp").value, 10) || null, interviewerId: parseInt($("ivWho").value, 10) || null,
      scheduledAt: utc, mode: $("ivMode").value, location: cleanText($("ivLoc").value) };
    const r = await Api.post("/interviews", body);
    showFieldErrors(r.data.fields, { applicationId: [$("ivApp"), $("ivAppError")], interviewerId: [$("ivWho"), $("ivWhoError")],
      scheduledAt: [$("ivWhen"), $("ivWhenError")], mode: [$("ivMode"), $("ivModeError")], location: [$("ivLoc"), $("ivLocError")] });
    formStatus($("ivStatus"), r.ok ? r.data.message : (r.data.error || "Could not schedule."), r.ok ? "success" : "error");
    if (r.ok) { e.target.reset(); loadApplicants(); loadInterviews(); }
  });

  /* ---------- postings ---------- */
  async function loadJobs() {
    const list = $("myJobsList");
    const res = await Api.get("/jobs/mine");
    if (!res.ok) { list.innerHTML = '<li class="muted" style="padding:12px 0;">' + escapeHtml(res.data.error || "Could not load postings.") + "</li>"; return; }
    const label = { pending: "Pending approval", active: "Live", rejected: "Not approved" };
    list.innerHTML = res.data.jobs.map(function (j) {
      return '<li class="job-meta posting-row"><strong>' + escapeHtml(j.title) + "</strong><span>" + escapeHtml(j.location) + "</span><span>" + escapeHtml(j.type) + "</span>" +
        statusPillHtml(label[j.status] || j.status) + (j.reviewNote && j.status === "rejected" ? '<span class="muted">Reason: ' + escapeHtml(j.reviewNote) + "</span>" : "") +
        (j.mine ? '<a class="btn-plain" href="post-job.html?edit=' + encodeURIComponent(j.id) + '">Edit</a>' : "") + "</li>";
    }).join("") || '<li class="muted" style="padding:12px 0;">No postings yet.</li>';
    rcJobs = res.data.jobs;
    stats();
  }
  let rcJobs = [];
  function stats() {
    const c = (s) => apps.filter(function (a) { return a.status === s; }).length;
    $("rcStats").innerHTML = [[apps.length, "applications"], [c("Submitted"), "new to review"], [c("Shortlisted"), "shortlisted"], [c("Interview"), "at interview"],
      [rcJobs.filter(function (j) { return j.status === "pending"; }).length, "jobs awaiting approval"]]
      .map(function (x) { return '<div class="stat-card"><strong>' + escapeHtml(x[0]) + "</strong><span>" + escapeHtml(x[1]) + "</span></div>"; }).join("");
  }

  loadApplicants(); loadInterviewers(); loadInterviews(); loadJobs();
})();
