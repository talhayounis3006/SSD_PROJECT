(function () {
  "use strict";

  const user = getPageUser(["Applicant", "Recruiter", "HR Manager", "Interviewer"]);
  if (!user) return;
  const isRecruiter = user.role !== "Applicant";
  const canMove = user.role === "Recruiter";

  const REF_PATTERN = /^SH-\d{4,6}$/;
  const state = { status: "All", keyword: "", selectedId: null, apps: [] };

  const refInput = document.getElementById("trkRef");
  const refError = document.getElementById("trkRefError");
  const keywordInput = document.getElementById("trkKeyword");
  const chipsEl = document.getElementById("statusChips");
  const headEl = document.getElementById("trkHead");
  const bodyEl = document.getElementById("trkBody");
  const countEl = document.getElementById("trkCount");
  const emptyEl = document.getElementById("trkEmpty");
  const tableEl = document.getElementById("trkTable");
  const panel = document.getElementById("detailPanel");
  const detailBody = document.getElementById("detailBody");

  document.getElementById("trkRoleTag").textContent = "Module 2 · " + user.role;
  if (isRecruiter) {
    document.getElementById("trkLede").textContent = user.role === "Interviewer"
      ? "Only candidates assigned to you for interview are listed."
      : "Applications to " + user.company + ". Look one up by reference number, filter by status and open the details.";
  }

  function visibleApps() { return state.apps; }

  async function loadApps() {
    const res = await Api.get("/applications");
    if (!res.ok) {
      showToastGlobal(res.data.error || "Could not load applications.", true);
      state.apps = [];
      return false;
    }
    state.apps = res.data.applications;
    return true;
  }

  function matches(a) {
    if (state.status !== "All" && a.status !== state.status) return false;
    const q = state.keyword.toLowerCase();
    if (!q) return true;
    const hay = (a.jobTitle + " " + a.company + " " + a.ref + (isRecruiter ? " " + a.applicantName : "")).toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  /* ---------- status chips (with live counts) ---------- */
  function renderChips() {
    const all = visibleApps();
    const options = ["All"].concat(APPLICATION_STATUSES);
    chipsEl.innerHTML = options.map(function (s) {
      const n = s === "All" ? all.length : all.filter(function (a) { return a.status === s; }).length;
      return '<button type="button" class="chip" data-status="' + s + '" aria-pressed="' + (state.status === s) + '">' +
        s + ' <span class="chip-n">' + n + '</span></button>';
    }).join("");
  }
  chipsEl.addEventListener("click", function (e) {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    state.status = btn.dataset.status;
    render();
  });

  keywordInput.addEventListener("input", function () {
    state.keyword = keywordInput.value.trim();
    render();
  });

  document.getElementById("trkReset").addEventListener("click", resetFilters);
  function resetFilters() {
    state.status = "All"; state.keyword = ""; keywordInput.value = "";
    render();
  }

  /* ---------- table ---------- */
  function statusPill(s) {
    return '<span class="status-pill status-' + escapeHtml(s.toLowerCase()) + '">' + escapeHtml(s) + '</span>';
  }

  function renderTable() {
    const rows = visibleApps().filter(matches);
    headEl.innerHTML = "<tr><th>Reference</th><th>" + (isRecruiter ? "Applicant" : "Role") + "</th>" +
      (isRecruiter ? "<th>Role</th>" : "<th>Company</th>") + "<th>Applied</th><th>Status</th><th></th></tr>";

    countEl.textContent = rows.length + (rows.length === 1 ? " application" : " applications");
    tableEl.hidden = rows.length === 0;
    emptyEl.hidden = rows.length !== 0;

    bodyEl.innerHTML = rows.map(function (a) {
      const selected = String(a.id) === String(state.selectedId) ? ' class="is-selected"' : "";
      return "<tr" + selected + ' data-id="' + escapeHtml(a.id) + '">' +
        '<td><strong class="ref">' + escapeHtml(a.ref) + "</strong></td>" +
        "<td>" + escapeHtml(isRecruiter ? a.applicantName : a.jobTitle) + "</td>" +
        "<td>" + escapeHtml(isRecruiter ? a.jobTitle : a.company) + "</td>" +
        '<td><span class="muted">' + escapeHtml(timeAgo(a.appliedAt)) + "</span></td>" +
        "<td>" + statusPill(a.status) + "</td>" +
        '<td><button type="button" class="btn btn--outline btn--sm view-btn" data-id="' + escapeHtml(a.id) + '">View details</button></td>' +
        "</tr>";
    }).join("");
  }

  bodyEl.addEventListener("click", function (e) {
    const btn = e.target.closest(".view-btn");
    if (btn) openDetail(btn.dataset.id);
  });

  /* ---------- detail panel ---------- */
  const FLOW = ["Submitted", "Shortlisted", "Interview", "Selected", "Offered", "Hired"];

  function renderProgress(app) {
    if (app.status === "Rejected") {
      return '<p class="progress-note is-rejected">This application was not taken forward.</p>';
    }
    if (app.status === "Declined") {
      return '<p class="progress-note is-rejected">The offer was declined.</p>';
    }
    const idx = FLOW.indexOf(app.status);
    return '<ol class="progress" aria-label="Application progress">' + FLOW.map(function (s, i) {
      const cls = i < idx ? "is-done" : i === idx ? "is-current" : "";
      return '<li class="' + cls + '"><span>' + escapeHtml(s) + "</span></li>";
    }).join("") + "</ol>";
  }

  function openDetail(id) {
    const app = visibleApps().find(function (a) { return String(a.id) === String(id); });
    if (!app) { closeDetail(); return; }
    state.selectedId = String(app.id);

    let html =
      '<span class="dash-role-tag">' + escapeHtml(app.ref) + "</span>" +
      '<h2 style="font-size:1.35rem; margin:6px 0 2px;">' + escapeHtml(app.jobTitle) + "</h2>" +
      '<p class="job-company" style="margin-bottom:14px;">' + escapeHtml(app.company) + "</p>" +
      '<div class="detail-status">' + statusPill(app.status) + ' <span class="muted">Applied ' + escapeHtml(timeAgo(app.appliedAt)) + "</span></div>" +
      renderProgress(app);

    if (isRecruiter) {
      html +=
        '<dl class="detail-list">' +
          "<dt>Applicant</dt><dd>" + escapeHtml(app.applicantName) + "</dd>" +
          ("applicantEmail" in app ? "<dt>Email</dt><dd>" + escapeHtml(app.applicantEmail) + "</dd>" : "") +
          ("phone" in app ? "<dt>Phone</dt><dd>" + escapeHtml(app.phone || "Not provided") + ' <span class="lock-note">Visible to your company only</span></dd>' : "") +
          "<dt>CV</dt><dd>" + (app.hasCv ? '<button type="button" class="btn btn--outline btn--sm" id="detailCv">Download CV</button>' : "Not attached") + "</dd>" +
        "</dl>";
      const moves = app.allowedMoves || [];
      if (canMove && moves.length) {
        html += '<div class="field" style="margin-top:14px;">' +
          '<label for="detailStatus">Update status</label>' +
          '<select id="detailStatus"><option value="">Choose…</option>' + moves.map(function (s) {
            return '<option value="' + escapeHtml(s) + '">' + escapeHtml(s) + "</option>";
          }).join("") + '</select><p class="field-hint">Recruiters shortlist or reject. Interviews are scheduled from the dashboard; HR makes the final decision.</p></div>';
      }
    }

    if (app.interviews && app.interviews.length) {
      html += '<h3 class="detail-h">Interviews</h3><ul class="timeline">' + app.interviews.map(function (i) {
        return "<li><strong>" + escapeHtml(fmtWhen(i.scheduledAt)) + "</strong>" + '<span class="muted"> · ' + escapeHtml(i.mode) + " · " + escapeHtml(i.status) +
          (i.interviewer ? " · " + escapeHtml(i.interviewer) : "") + (i.evaluationSubmitted ? " · scorecard submitted" : "") + "</span>" +
          (user.role === "Applicant" ? '<div class="muted">' + escapeHtml(i.location) + "</div>" : "") + "</li>";
      }).join("") + "</ul>";
    }
    if (app.offer) {
      html += '<h3 class="detail-h">Offer</h3><p>' + statusPillHtml(app.offer.status) + " PKR " + escapeHtml(Number(app.offer.salary).toLocaleString("en-US")) +
        " / month · start " + escapeHtml(app.offer.startDate) + " · respond by " + escapeHtml(app.offer.expiresOn) +
        (user.role === "Applicant" && app.offer.status === "Issued" ? ' · <a href="applicant-dashboard.html#offers">Answer the offer</a>' : "") + "</p>";
    }

    html += '<h3 class="detail-h">History</h3><ul class="timeline">' +
      app.history.slice().reverse().map(function (h) {
        return "<li><strong>" + escapeHtml(h.status) + '</strong><span class="muted"> · ' + escapeHtml(timeAgo(h.at)) + "</span>" +
          (h.note ? '<div class="muted">' + escapeHtml(h.note) + "</div>" : "") + "</li>";
      }).join("") + "</ul>";

    detailBody.innerHTML = html;
    panel.hidden = false;
    renderTable();

    const cvBtn = document.getElementById("detailCv");
    if (cvBtn) {
      cvBtn.addEventListener("click", async function () {
        const r = await Api.download("/applications/" + encodeURIComponent(app.id) + "/cv/link");
        if (!r.ok) showToastGlobal(r.data.error || "Could not download the CV.", true);
      });
    }

    const sel = document.getElementById("detailStatus");
    if (sel) {
      sel.addEventListener("change", async function () {
        if (!sel.value) return;
        const result = await Api.patch("/applications/" + encodeURIComponent(app.id) + "/status", { status: sel.value });
        showToastGlobal(result.ok ? result.data.message : (result.data.error || "Update failed."), !result.ok);
        await loadApps();
        render();
        openDetail(app.id);
      });
    }
  }

  function closeDetail() {
    state.selectedId = null;
    panel.hidden = true;
    detailBody.innerHTML = "";
    renderTable();
  }
  document.getElementById("detailClose").addEventListener("click", closeDetail);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) closeDetail();
  });

  /* ---------- reference lookup (validated) ---------- */
  document.getElementById("lookupForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const raw = refInput.value.trim().toUpperCase();
    let message = "";
    if (!raw) message = "Enter a reference number.";
    else if (!REF_PATTERN.test(raw)) message = "Reference numbers look like SH-1001 (SH- followed by 4\u20136 digits).";

    if (message) {
      refInput.setAttribute("aria-invalid", "true");
      refError.textContent = message;
      return;
    }
    refInput.removeAttribute("aria-invalid");
    refError.textContent = "";
    refInput.value = raw;

    // clear filters so the match is always visible in the list
    state.status = "All"; state.keyword = ""; keywordInput.value = "";
    const res = await Api.get("/applications/" + encodeURIComponent(raw));
    if (!res.ok) {
      // the server answers 404 whether the reference doesn't exist or belongs to someone else
      closeDetail();
      render();
      refInput.setAttribute("aria-invalid", "true");
      refError.textContent = res.status === 404 ? "No application with reference " + raw + " was found in your account." : (res.data.error || "Lookup failed.");
      showToastGlobal(res.status === 404 ? "No application found for " + raw + "." : (res.data.error || "Lookup failed."), true);
      return;
    }
    const app = res.data.application;
    if (!state.apps.some(function (x) { return x.id === app.id; })) state.apps.push(app);
    render();
    openDetail(app.id);
    showToastGlobal("Found " + raw + " \u2014 " + app.jobTitle + ".", false);
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  refInput.addEventListener("input", function () {
    refInput.removeAttribute("aria-invalid");
    refError.textContent = "";
  });

  function render() {
    renderChips();
    renderTable();
  }
  loadApps().then(function () {
    render();
    const q = new URLSearchParams(window.location.search).get("ref");
    if (q && REF_PATTERN.test(q.toUpperCase())) {
      refInput.value = q.toUpperCase();
      document.getElementById("lookupForm").requestSubmit();
    }
  });
})();
