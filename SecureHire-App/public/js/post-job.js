(function () {
  "use strict";

  const user = getPageUser(["Recruiter"]);
  if (!user) return;

  const form = document.getElementById("postJobForm");
  document.getElementById("postCompany").textContent = user.company;

  const f = {
    title: document.getElementById("pjTitle"),
    category: document.getElementById("pjCategory"),
    type: document.getElementById("pjType"),
    location: document.getElementById("pjLocation"),
    deadline: document.getElementById("pjDeadline"),
    salaryMin: document.getElementById("pjSalaryMin"),
    salaryMax: document.getElementById("pjSalaryMax"),
    blurb: document.getElementById("pjBlurb"),
    resp: document.getElementById("pjResp")
  };
  const err = {
    title: document.getElementById("pjTitleError"),
    category: document.getElementById("pjCategoryError"),
    type: document.getElementById("pjTypeError"),
    location: document.getElementById("pjLocationError"),
    deadline: document.getElementById("pjDeadlineError"),
    salary: document.getElementById("pjSalaryError"),
    blurb: document.getElementById("pjBlurbError"),
    resp: document.getElementById("pjRespError")
  };
  const statusEl = document.getElementById("pjStatus");
  const listEl = document.getElementById("pjList");
  const countEl = document.getElementById("pjCount");
  const blurbCount = document.getElementById("pjBlurbCount");

  /* ---------- date limits: today .. +1 year ---------- */
  function isoDate(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  const today = new Date();
  const maxDate = new Date(today.getFullYear() + 1, today.getMonth(), today.getDate());
  f.deadline.min = isoDate(today);
  f.deadline.max = isoDate(maxDate);

  /* ---------- helpers ---------- */
  function showStatus(message, kind) {
    statusEl.textContent = message;
    statusEl.classList.remove("is-success", "is-error");
    statusEl.classList.add("is-visible", kind === "success" ? "is-success" : "is-error");
  }
  function setError(input, errEl, message) {
    if (input) {
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    errEl.textContent = message || "";
    return !message;
  }
  function clearAll() {
    Object.keys(f).forEach(function (k) { f[k].removeAttribute("aria-invalid"); });
    Object.keys(err).forEach(function (k) { err[k].textContent = ""; });
    statusEl.classList.remove("is-visible", "is-success", "is-error");
  }
  function collapse(text) { return text.replace(/\s+/g, " ").trim(); }

  /* Titles/text: no angle brackets or other markup characters.
     (Output is also escaped — this is defence in depth.) */
  const TITLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 &\-\/().,+#']*$/;
  const MARKUP_PATTERN = /[<>{}\\`]/;

  /* ---------- individual validators: return "" when valid ---------- */
  function checkTitle(v) {
    if (!v) return "Enter a job title.";
    if (v.length < 5) return "Job title must be at least 5 characters.";
    if (v.length > 80) return "Job title must be 80 characters or fewer.";
    if (!TITLE_PATTERN.test(v)) return "Use letters, numbers and basic punctuation only (no < > or symbols).";
    return "";
  }
  function checkSelect(v, label) { return v ? "" : "Select " + label + "."; }
  function checkDeadline(v) {
    if (!v) return "Choose an application deadline.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "Enter a valid date.";
    if (v < isoDate(today)) return "The deadline cannot be in the past.";
    if (v > isoDate(maxDate)) return "The deadline must be within the next 12 months.";
    return "";
  }
  function checkSalary(minRaw, maxRaw) {
    if (!minRaw && !maxRaw) return "";                        
    if (!minRaw || !maxRaw) return "Enter both a minimum and a maximum salary, or leave both blank.";
    if (!/^\d+$/.test(minRaw) || !/^\d+$/.test(maxRaw)) return "Salary must be whole numbers only (digits 0–9).";
    const min = parseInt(minRaw, 10), max = parseInt(maxRaw, 10);
    if (min < 10000) return "Minimum salary looks too low (at least PKR 10,000 per month).";
    if (max > 5000000) return "Maximum salary looks too high (PKR 5,000,000 per month at most).";
    if (max < min) return "Maximum salary cannot be lower than the minimum.";
    return "";
  }
  function checkBlurb(v) {
    if (!v) return "Enter a short description.";
    if (v.length < 30) return "Description is too short — write at least 30 characters (" + v.length + " so far).";
    if (v.length > 300) return "Description must be 300 characters or fewer.";
    if (MARKUP_PATTERN.test(v)) return "Remove special characters such as < > { } from the description.";
    return "";
  }
  function parseResp(raw) {
    return raw.split(/\r?\n/).map(collapse).filter(Boolean);
  }
  function checkResp(lines) {
    if (lines.length === 0) return "List at least one responsibility.";
    if (lines.length > 6) return "List at most 6 responsibilities (you entered " + lines.length + ").";
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length < 5) return "Line " + (i + 1) + " is too short — use at least 5 characters.";
      if (lines[i].length > 120) return "Line " + (i + 1) + " is longer than 120 characters.";
      if (MARKUP_PATTERN.test(lines[i])) return "Line " + (i + 1) + " contains special characters such as < > { }.";
    }
    return "";
  }

  /* ---------- live feedback ---------- */
  f.blurb.addEventListener("input", function () {
    blurbCount.textContent = f.blurb.value.length + " / 300";
  });
  f.title.addEventListener("blur", function () {
    setError(f.title, err.title, checkTitle(collapse(f.title.value)));
  });
  [f.salaryMin, f.salaryMax].forEach(function (el) {
    el.addEventListener("input", function () {
      // strip anything that is not a digit as the user types
      const cleaned = el.value.replace(/\D/g, "");
      if (cleaned !== el.value) el.value = cleaned;
    });
  });

  /* ---------- rendering ---------- */
  const STATUS_LABEL = { pending: "Pending approval", active: "Live", rejected: "Not approved" };
  function formatMoney(n) { return Number(n).toLocaleString("en-US"); }

  function renderList(posts) {
    countEl.textContent = String(posts.length);
    if (posts.length === 0) {
      listEl.innerHTML = '<div class="posting-empty">Nothing posted yet. Your new listings will appear here.</div>';
      return;
    }
    listEl.innerHTML = posts.slice().reverse().map(function (j) {
      return (
        '<article class="posting" data-id="' + escapeHtml(j.id) + '">' +
          '<div class="posting-top">' +
            '<h3 class="job-title">' + escapeHtml(j.title) + '</h3>' +
            statusPillHtml(STATUS_LABEL[j.status] || j.status) +
          '</div>' +
          (j.status === "rejected" && j.reviewNote ? '<p class="field-error" style="margin:4px 0;">Not approved: ' + escapeHtml(j.reviewNote) + '</p>' : '') +
          '<p class="job-company">' + escapeHtml(j.company) + ' &middot; ' + escapeHtml(j.category) + '</p>' +
          '<div class="job-meta"><span>' + escapeHtml(j.location) + '</span><span>' + escapeHtml(j.type) + '</span>' +
            (j.salary ? '<span>PKR ' + escapeHtml(j.salary) + '</span>' : '') +
            '<span>Apply by ' + escapeHtml(j.deadline) + '</span></div>' +
          '<p class="job-blurb" style="margin:8px 0 12px;">' + escapeHtml(j.blurb) + '</p>' +
          '<div class="posting-actions">' +
            (j.status === "active" ? '<a class="btn btn--outline btn--sm" href="jobs.html">View in Browse jobs</a>' : '') +
            '<a class="btn btn--outline btn--sm" href="post-job.html?edit=' + encodeURIComponent(j.id) + '">Edit</a>' +
            '<button class="btn-plain withdraw" type="button" data-id="' + escapeHtml(j.id) + '">Withdraw</button>' +
          '</div>' +
        '</article>'
      );
    }).join("");
  }

  let currentPosts = [];
  async function loadPosts() {
    const res = await Api.get("/jobs/mine");
    if (!res.ok) {
      listEl.innerHTML = '<div class="posting-empty">' + escapeHtml(res.data.error || "Could not load your postings.") + '</div>';
      return;
    }
    currentPosts = res.data.jobs.filter(function (j) { return j.mine; }).reverse();
    renderList(currentPosts);
    if (editId && !editLoaded) startEdit();
  }

  listEl.addEventListener("click", async function (e) {
    const btn = e.target.closest(".withdraw");
    if (!btn) return;
    const id = btn.dataset.id;
    const job = currentPosts.find(function (j) { return String(j.id) === String(id); });
    if (!job) { showToastGlobal("You can only withdraw your own postings.", true); return; }
    if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Click again to withdraw"; return; }
    const res = await Api.del("/jobs/" + encodeURIComponent(id));
    if (!res.ok) { showStatus(res.data.error || "Could not withdraw the posting.", "error"); showToastGlobal(res.data.error || "Withdraw failed.", true); return; }
    await loadPosts();
    showStatus("Posting withdrawn: " + job.title + ".", "success");
    showToastGlobal("Posting withdrawn.", false);
  });

  /* ---------- submit ---------- */
  const fieldFor = { title: [f.title, err.title], category: [f.category, err.category], type: [f.type, err.type],
    location: [f.location, err.location], deadline: [f.deadline, err.deadline], salary: [null, err.salary],
    blurb: [f.blurb, err.blurb], responsibilities: [f.resp, err.resp] };

  form.addEventListener("submit", async function (e) {
    e.preventDefault();

    const title = collapse(f.title.value);
    const blurb = collapse(f.blurb.value);
    const respLines = parseResp(f.resp.value);
    const minRaw = f.salaryMin.value.trim();
    const maxRaw = f.salaryMax.value.trim();

    const results = [
      setError(f.title, err.title, checkTitle(title)),
      setError(f.category, err.category, checkSelect(f.category.value, "a category")),
      setError(f.type, err.type, checkSelect(f.type.value, "an employment type")),
      setError(f.location, err.location, checkSelect(f.location.value, "a location")),
      setError(f.deadline, err.deadline, checkDeadline(f.deadline.value)),
      setError(null, err.salary, checkSalary(minRaw, maxRaw)),
      setError(f.blurb, err.blurb, checkBlurb(blurb)),
      setError(f.resp, err.resp, checkResp(respLines))
    ];
    if (checkSalary(minRaw, maxRaw)) { f.salaryMin.setAttribute("aria-invalid", "true"); f.salaryMax.setAttribute("aria-invalid", "true"); }
    else { f.salaryMin.removeAttribute("aria-invalid"); f.salaryMax.removeAttribute("aria-invalid"); }

    if (results.indexOf(false) !== -1) {
      showStatus("Not published \u2014 please fix the highlighted fields.", "error");
      const firstBad = form.querySelector('[aria-invalid="true"]');
      if (firstBad) firstBad.focus();
      return;
    }

    // company and owner are not sent: the server takes them from the JWT
    const submitBtn = document.getElementById("pjSubmit");
    submitBtn.disabled = true;
    const payload = {
      title: title, category: f.category.value, type: f.type.value, location: f.location.value,
      deadline: f.deadline.value, salaryMin: minRaw, salaryMax: maxRaw, blurb: blurb, responsibilities: respLines
    };
    const res = editId ? await Api.put("/jobs/" + encodeURIComponent(editId), payload) : await Api.post("/jobs", payload);
    submitBtn.disabled = false;

    if (!res.ok) {
      Object.keys(res.data.fields || {}).forEach(function (k) {
        if (fieldFor[k]) setError(fieldFor[k][0], fieldFor[k][1], res.data.fields[k]);
      });
      showStatus(res.data.error || "Could not publish the job.", "error");
      const firstBad = form.querySelector('[aria-invalid="true"]');
      if (firstBad) firstBad.focus();
      return;
    }

    const wasEdit = !!editId;
    if (wasEdit) { editId = null; history.replaceState(null, "", "post-job.html"); submitBtn.textContent = submitLabel; }
    form.reset();
    blurbCount.textContent = "0 / 300";
    clearAll();
    await loadPosts();
    showStatus((wasEdit ? "Changes saved: \u201c" : "Submitted: \u201c") + res.data.job.title + "\u201d is waiting for administrator approval. It becomes public once approved.", "success");
    showToastGlobal(res.data.message || "Sent for approval.", false);
    const posting = listEl.querySelector(".posting");
    if (posting) { posting.classList.add("is-new"); }
  });

  form.addEventListener("reset", function () {
    window.setTimeout(function () { clearAll(); blurbCount.textContent = "0 / 300"; }, 0);
  });

  /* ---------- edit mode: post-job.html?edit=<id> ---------- */
  let editId = /^\d{1,9}$/.test(new URLSearchParams(location.search).get("edit") || "") ? new URLSearchParams(location.search).get("edit") : null;
  let editLoaded = false;
  const submitLabel = document.getElementById("pjSubmit").textContent;
  function startEdit() {
    editLoaded = true;
    const j = currentPosts.find(function (x) { return String(x.id) === String(editId); });
    if (!j) { editId = null; showStatus("That posting cannot be edited (it is not yours or no longer open).", "error"); return; }
    f.title.value = j.title; f.category.value = j.category; f.type.value = j.type; f.location.value = j.location;
    f.deadline.value = j.deadline || ""; f.salaryMin.value = j.salaryMin || ""; f.salaryMax.value = j.salaryMax || "";
    f.blurb.value = j.blurb; f.resp.value = j.responsibilities.join("\n");
    blurbCount.textContent = f.blurb.value.length + " / 300";
    document.getElementById("pjSubmit").textContent = "Save changes and resubmit";
    showStatus("Editing \u201c" + j.title + "\u201d. Saving sends it back for administrator approval.", "success");
    f.title.focus();
  }

  loadPosts();
})();
