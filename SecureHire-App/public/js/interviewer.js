/* Interviewer dashboard : only assigned interviews; scorecards are drafts
   until submitted, then locked */
(function () {
  "use strict";
  const user = getPageUser(["Interviewer"]);
  if (!user) return;
  const $ = (id) => document.getElementById(id);
  $("ivGreeting").textContent = "Welcome, " + user.name;
  const selects = ["scTechnical", "scCommunication", "scProblem", "scCulture"].map($);
  selects.forEach(function (s) {
    s.innerHTML = '<option value="">–</option>' + ["1 – poor", "2 – weak", "3 – adequate", "4 – good", "5 – excellent"].map(function (t, i) { return '<option value="' + (i + 1) + '">' + t + "</option>"; }).join("");
  });
  let interviews = [], current = null;

  async function load() {
    const r = await Api.get("/interviews");
    const tb = $("ivBody");
    if (!r.ok) { tb.innerHTML = '<tr class="empty-row"><td colspan="6">' + escapeHtml(r.data.error || "Could not load interviews.") + "</td></tr>"; return; }
    interviews = r.data.interviews;
    tb.innerHTML = interviews.map(function (i) {
      const sc = i.status === "Cancelled" ? '<span class="muted">Cancelled</span>' : i.evaluationSubmitted ? statusPillHtml("Submitted") : '<span class="muted">To do</span>';
      return '<tr data-id="' + escapeHtml(i.id) + '"' + (current && current.id === i.id ? ' class="is-selected"' : "") + "><td>" + escapeHtml(fmtWhen(i.scheduledAt)) + "</td><td><strong>" + escapeHtml(i.applicantName) +
        '</strong><div class="muted">' + escapeHtml(i.ref) + "</div></td><td>" + escapeHtml(i.jobTitle) + "</td><td>" + escapeHtml(i.mode) +
        '<div class="muted">' + escapeHtml(i.location) + "</div></td><td>" + sc + "</td><td>" +
        (i.status === "Cancelled" ? "" : '<button type="button" class="btn btn--outline btn--sm" data-open="' + escapeHtml(i.id) + '">' + (i.evaluationSubmitted ? "View" : "Scorecard") + "</button>") + "</td></tr>";
    }).join("") || '<tr class="empty-row"><td colspan="6">No interviews are assigned to you yet.</td></tr>';
  }

  async function open(id) {
    const r = await Api.get("/interviews/" + encodeURIComponent(id) + "/evaluation");
    if (!r.ok) { showToastGlobal(r.data.error || "Could not open the scorecard.", true); return; }
    current = r.data.interview;
    const e = r.data.evaluation || {};
    $("scRef").textContent = current.ref;
    $("scTitle").textContent = current.applicantName + " — " + current.jobTitle;
    $("scWhen").textContent = fmtWhen(current.scheduledAt) + " · " + current.mode + " · " + current.location;
    $("scTechnical").value = e.technical || ""; $("scCommunication").value = e.communication || "";
    $("scProblem").value = e.problemSolving || ""; $("scCulture").value = e.cultureFit || "";
    $("scRec").value = e.recommendation || ""; $("scComments").value = e.comments || "";
    const locked = !!e.submitted;
    $("scoreForm").querySelectorAll("select, textarea, button").forEach(function (el) { el.disabled = locked; });
    $("scStatus").classList.remove("is-visible");
    if (locked) formStatus($("scStatus"), "Submitted " + new Date(e.submittedAt).toLocaleString() + ". This scorecard is locked.", "success");
    clearErrors();
    $("scorePanel").hidden = false;
    load();
  }
  function clearErrors() { document.querySelectorAll("#scoreForm .field-error").forEach(function (p) { p.textContent = ""; }); }

  $("ivBody").addEventListener("click", function (e) { const b = e.target.closest("[data-open]"); if (b) open(b.dataset.open); });
  $("scoreClose").addEventListener("click", function () { $("scorePanel").hidden = true; current = null; load(); });
  $("scCv").addEventListener("click", async function () {
    if (!current) return;
    const r = await Api.download("/applications/" + encodeURIComponent(current.applicationId) + "/cv/link");
    if (!r.ok) showToastGlobal(r.data.error || "No CV available.", true);
  });

  async function save(submit) {
    if (!current) return;
    const num = (el) => (el.value ? parseInt(el.value, 10) : null);
    const body = { technical: num($("scTechnical")), communication: num($("scCommunication")), problemSolving: num($("scProblem")), cultureFit: num($("scCulture")),
      recommendation: $("scRec").value || null, comments: cleanText($("scComments").value), submit: submit };
    const r = await Api.put("/interviews/" + encodeURIComponent(current.id) + "/evaluation", body);
    const map = { technical: "scTechnicalError", communication: "scCommunicationError", problemSolving: "scProblemError", cultureFit: "scCultureError", recommendation: "scRecError", comments: "scCommentsError" };
    clearErrors();
    Object.keys(r.data.fields || {}).forEach(function (k) { if (map[k]) $(map[k]).textContent = r.data.fields[k]; });
    formStatus($("scStatus"), r.ok ? r.data.message : (r.data.error || "Could not save."), r.ok ? "success" : "error");
    if (r.ok && submit) open(current.id);
  }
  $("scDraft").addEventListener("click", function () { save(false); });
  $("scoreForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const box = $("scStatus");
    if (!box.dataset.confirm) {
      box.dataset.confirm = "1";
      formStatus(box, "Submitting is final — the scorecard cannot be changed afterwards. Click “Submit (final)” again to confirm.", "error");
      setTimeout(function () { delete box.dataset.confirm; }, 8000);
      return;
    }
    delete box.dataset.confirm;
    save(true);
  });

  load();
})();
