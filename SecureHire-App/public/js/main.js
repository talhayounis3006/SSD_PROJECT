/* Data comes from the Express/SQLite backend through js/api.js,
   every permission is enforced by the server using the signed JWT */

/* Escape user-supplied text before it is placed in innerHTML. */
function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* Normalise free text: strip control characters, collapse whitespace, trim. */
function cleanText(value) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Wipe everything this app keeps in the browser (token + user). */
function clearAppStorage() {
  [window.sessionStorage, window.localStorage].forEach(function (store) {
    try {
      Object.keys(store).forEach(function (k) {
        if (k.indexOf("secureHire") === 0) store.removeItem(k);
      });
    } catch (e) { /* storage unavailable */ }
  });
}

/* Allowed application statuses (the server validates them again). */
const APPLICATION_STATUSES = ["Submitted", "Shortlisted", "Interview", "Selected", "Offered", "Hired", "Declined", "Rejected"];

/* Each role has its own dashboard. */
const DASHBOARDS = { "Applicant": "applicant-dashboard.html", "Recruiter": "recruiter-dashboard.html", "Interviewer": "interviewer-dashboard.html",
  "HR Manager": "hr-dashboard.html", "Admin": "admin-dashboard.html" };
function dashboardFor(role) { return DASHBOARDS[role] || "index.html"; }

/* Small shared rendering helpers (all output is escaped). */
function statusPillHtml(s) {
  return '<span class="status-pill status-' + escapeHtml(String(s).toLowerCase()) + '">' + escapeHtml(s) + "</span>";
}
function fmtWhen(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function formStatus(el, message, kind) {
  if (!el) return;
  el.textContent = message;
  el.classList.remove("is-success", "is-error");
  el.classList.add("is-visible", kind === "success" ? "is-success" : "is-error");
}
/* Show server per-field messages next to inputs: map = { field: [inputEl, errorEl] } */
function showFieldErrors(fields, map) {
  Object.keys(map).forEach(function (k) {
    const m = map[k];
    if (m[0]) m[0].removeAttribute("aria-invalid");
    if (m[1]) m[1].textContent = "";
  });
  Object.keys(fields || {}).forEach(function (k) {
    const m = map[k];
    if (!m) return;
    if (m[0]) m[0].setAttribute("aria-invalid", "true");
    if (m[1]) m[1].textContent = fields[k];
  });
}

/* Signed-in user's display details (the token itself lives in Api). */
const SessionStore = {
  KEY: "secureHireUser",
  get: function () {
    try {
      if (!Api.getToken()) return null;
      return JSON.parse(sessionStorage.getItem(this.KEY) || "null");
    } catch (e) { return null; }
  },
  set: function (auth) {
    try {
      Api.setToken(auth.token);
      sessionStorage.setItem(this.KEY, JSON.stringify(auth.user));
    } catch (e) { /* storage unavailable */ }
  }
};

/* Page-level gate: only controls what the interface SHOWS. */
function getPageUser(allowedRoles) {
  const guarded = document.getElementById("guardedContent");
  const denied = document.getElementById("accessDenied");
  const user = SessionStore.get();
  if (!user) {
    window.location.href = "login.html";
    return null;
  }
  if (allowedRoles.indexOf(user.role) === -1) {
    if (guarded) guarded.hidden = true;
    if (denied) {
      denied.hidden = false;
      const msg = denied.querySelector("[data-denied-message]");
      if (msg) msg.textContent = "You're signed in as " + user.name + " (" + user.role + "). This page is only for: " + allowedRoles.join(", ") + ".";
    }
    return null;
  }
  if (guarded) guarded.hidden = false;
  if (denied) denied.hidden = true;
  return user;
}

/* Global toast (used across pages). */
function showToastGlobal(message, isError) {
  const toast = document.getElementById("toast");
  const toastText = document.getElementById("toastText");
  if (!toast || !toastText) { return; }
  toastText.textContent = message;
  toast.classList.toggle("is-error-toast", !!isError);
  toast.classList.add("is-visible");
  window.clearTimeout(showToastGlobal._t);
  showToastGlobal._t = window.setTimeout(function () { toast.classList.remove("is-visible"); }, 3400);
}

(function () {
  "use strict";

  /* ---------- Mobile nav toggle ---------- */
  const navToggle = document.getElementById("navToggle");
  const navLinks = document.getElementById("navLinks");
  if (navToggle && navLinks) {
    navToggle.addEventListener("click", function () {
      const open = navLinks.classList.toggle("is-open");
      navToggle.setAttribute("aria-expanded", String(open));
    });
  }

  /* ---------- Signed-in nav state (every page) ---------- */
  (function renderAuthNav() {
    const user = SessionStore.get();
    const navActions = document.getElementById("navActions");
    const navLoginItem = document.getElementById("navLoginItem");
    const navPostJob = document.getElementById("navPostJob");
    if (navPostJob) navPostJob.hidden = !(user && user.role === "Recruiter");
    if (!navActions) return;

    if (user) {
      const dashHref = dashboardFor(user.role);
      /* the user's name is user-supplied, nav is now built with
         createElement/textContent so the name is only ever text. */
      navActions.textContent = "";
      const who = document.createElement("span");
      who.className = "nav-user";
      who.textContent = user.name + " \u00b7 " + user.role;
      const dash = document.createElement("a");
      dash.href = dashHref;
      dash.className = "btn btn--sm btn--outline";
      dash.textContent = "Dashboard";
      const bell = document.createElement("a");
      bell.href = "notifications.html";
      bell.className = "nav-bell";
      bell.setAttribute("aria-label", "Notifications");
      bell.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg><span class="nav-bell-n" hidden></span>';
      const acct = document.createElement("a");
      acct.href = "account.html";
      acct.className = "nav-account";
      acct.textContent = "Account";
      const out = document.createElement("button");
      out.className = "btn btn--sm btn--brass";
      out.id = "logoutBtn";
      out.type = "button";
      out.textContent = "Log out";
      navActions.append(who, bell, acct, dash, out);
      Api.get("/notifications").then(function (r) {
        const n = bell.querySelector(".nav-bell-n");
        if (r.ok && r.data.unread > 0) { n.textContent = r.data.unread > 9 ? "9+" : String(r.data.unread); n.hidden = false; bell.setAttribute("aria-label", r.data.unread + " unread notifications"); }
      });
      if (navLoginItem) {
        const a = navLoginItem.querySelector("a");
        if (a) { a.textContent = "Dashboard"; a.setAttribute("href", dashHref); }
      }
      const logoutBtn = document.getElementById("logoutBtn");
      if (logoutBtn) {
        logoutBtn.addEventListener("click", async function () {
          logoutBtn.disabled = true;
          try { await Api.post("/auth/logout"); } catch (e) { /* still log out locally */ }
          clearTimeout(idleTimer);
          clearAppStorage();
          document.querySelectorAll("form").forEach(function (f) { f.reset(); });
          window.location.replace("login.html");
        });
      }
    }
  })();

  /* ---------- Session timeout: 15 minutes without activity ends the session ---------- */
  var idleTimer = null;
  if (SessionStore.get()) {
    const IDLE_MS = 15 * 60 * 1000;
    const resetIdle = function () {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(async function () {
        try { await Api.post("/auth/logout"); } catch (e) {}
        clearAppStorage();
        window.location.replace("login.html?expired=1");
      }, IDLE_MS);
    };
    ["click", "keydown", "scroll", "mousemove"].forEach(function (ev) { document.addEventListener(ev, resetIdle, { passive: true }); });
    resetIdle();
  }

  /* ---------- Login / signup tabs ---------- */
  const tabLogin = document.getElementById("tabLogin");
  const tabSignup = document.getElementById("tabSignup");
  const panelLogin = document.getElementById("panelLogin");
  const panelSignup = document.getElementById("panelSignup");

  function activateTab(tab) {
    const isLogin = tab === "login";
    tabLogin.setAttribute("aria-selected", String(isLogin));
    tabSignup.setAttribute("aria-selected", String(!isLogin));
    panelLogin.classList.toggle("is-active", isLogin);
    panelSignup.classList.toggle("is-active", !isLogin);
  }

  if (tabLogin && tabSignup) {
    tabLogin.addEventListener("click", () => activateTab("login"));
    tabSignup.addEventListener("click", () => activateTab("signup"));

    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "signup") activateTab("signup");
  }

  /* ---------- Quick-fill demo account buttons (e-mail only) ---------- */
  document.querySelectorAll(".demo-user-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.getElementById("loginEmail").value = btn.dataset.email;
      document.getElementById("loginPassword").value = "";
      document.getElementById("loginPassword").focus();
      activateTab("login");
    });
  });

  /* ---------- Show / hide password ---------- */
  document.querySelectorAll(".password-toggle").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const input = document.getElementById(btn.dataset.toggleFor);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });

  /* ---------- Form validation helpers ---------- */
  function setError(inputEl, errorEl, message) {
    if (message) {
      inputEl.setAttribute("aria-invalid", "true");
      errorEl.textContent = message;
    } else {
      inputEl.removeAttribute("aria-invalid");
      errorEl.textContent = "";
    }
    return !message;
  }

  const emailPattern = /^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+$/;
  const NAME_PATTERN = /^\p{L}[\p{L} .'\-]*$/u;

  function showStatus(el, message, kind) {
    el.textContent = message;
    el.classList.remove("is-success", "is-error");
    el.classList.add("is-visible", kind === "success" ? "is-success" : "is-error");
  }

  /* Show the server's per-field messages on a form. */
  function applyServerFields(fields, map) {
    Object.keys(fields || {}).forEach(function (k) {
      if (map[k]) setError(map[k][0], map[k][1], fields[k]);
    });
  }

  /* Login — password checked by the backend; privileged roles then need a 6-digit MFA code. */
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    if (new URLSearchParams(window.location.search).get("expired")) {
      showStatus(document.getElementById("loginStatus"), "Your session ended. Please log in again.", "error");
    }
    const mfaForm = document.getElementById("mfaForm");
    const mfaCode = document.getElementById("mfaCode");
    const mfaStatus = document.getElementById("mfaStatus");
    let mfaToken = null, mfaMode = null;   // "verify" | "setup"

    function finishLogin(data) {
      SessionStore.set(data);
      if (data.user.mustChangePassword) { window.location.href = "account.html?force=1"; return; }
      showStatus(document.getElementById("loginStatus"), "Signed in as " + data.user.role + ". Taking you to your dashboard…", "success");
      setTimeout(function () { window.location.href = dashboardFor(data.user.role); }, 400);
    }

    loginForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const email = document.getElementById("loginEmail");
      const password = document.getElementById("loginPassword");
      const emailError = document.getElementById("loginEmailError");
      const passwordError = document.getElementById("loginPasswordError");
      const status = document.getElementById("loginStatus");
      const submit = loginForm.querySelector("button[type=submit]");

      const emailValue = email.value = cleanText(email.value);
      const emailOk = setError(email, emailError,
        !emailValue ? "Enter your email address."
          : emailValue.length > 254 ? "Email address must be 254 characters or fewer."
          : !emailPattern.test(emailValue) ? "Enter a valid email address." : "");
      const passwordOk = setError(password, passwordError,
        !password.value ? "Enter your password."
          : password.value.length > 64 ? "Password must be 64 characters or fewer." : "");
      if (!emailOk || !passwordOk) { showStatus(status, "Please fix the highlighted fields.", "error"); return; }

      const typed = password.value;
      password.value = "";
      submit.disabled = true;
      const res = await Api.post("/auth/login", { email: emailValue, password: typed });
      submit.disabled = false;
      if (!res.ok) {
        applyServerFields(res.data.fields, { email: [email, emailError], password: [password, passwordError] });
        showStatus(status, res.data.error || "Login failed.", "error");
        return;
      }
      if (res.data.mfaRequired || res.data.mfaSetupRequired) {
        mfaToken = res.data.mfaToken;
        mfaMode = res.data.mfaRequired ? "verify" : "setup";
        loginForm.hidden = true;
        mfaForm.hidden = false;
        document.getElementById("mfaSetup").hidden = mfaMode !== "setup";
        document.getElementById("mfaIntro").textContent = mfaMode === "verify"
          ? "Enter the 6-digit code from your authenticator app."
          : "Your role must use two-factor authentication. Add this key to an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), then enter the 6-digit code it shows.";
        if (mfaMode === "setup") {
          const r = await Api.post("/auth/mfa/setup", { mfaToken: mfaToken });
          if (!r.ok) { formStatus(mfaStatus, r.data.error || "Could not start set-up.", "error"); return; }
          document.getElementById("mfaSecret").textContent = r.data.secret.replace(/(.{4})/g, "$1 ").trim();
          document.getElementById("mfaUri").textContent = r.data.otpauthUrl;
        }
        mfaCode.focus();
        return;
      }
      finishLogin(res.data);
    });

    if (mfaForm) {
      mfaCode.addEventListener("input", function () { mfaCode.value = mfaCode.value.replace(/\D/g, "").slice(0, 6); });
      mfaForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        const err = document.getElementById("mfaCodeError");
        if (!/^\d{6}$/.test(mfaCode.value)) { setError(mfaCode, err, "Enter the 6 digits shown in your app."); return; }
        setError(mfaCode, err, "");
        const btn = mfaForm.querySelector("button[type=submit]");
        btn.disabled = true;
        const r = await Api.post(mfaMode === "verify" ? "/auth/mfa/verify" : "/auth/mfa/enable", { mfaToken: mfaToken, code: mfaCode.value });
        btn.disabled = false;
        mfaCode.value = "";
        if (!r.ok) {
          formStatus(mfaStatus, r.data.error || "Verification failed.", "error");
          if (r.status === 401 && /expired/.test(r.data.error || "")) setTimeout(function () { window.location.reload(); }, 1500);
          return;
        }
        finishLogin(r.data);
      });
      document.getElementById("mfaCancel").addEventListener("click", function () { window.location.reload(); });
    }
  }

  /* ---------- Signup: Applicant (active) or Recruiter (waits for admin approval) ---------- */
  const typeRadios = document.querySelectorAll("input[name=accountType]");
  const companyField = document.getElementById("signupCompanyField");
  typeRadios.forEach(function (r) {
    r.addEventListener("change", function () { if (companyField) companyField.hidden = !(r.checked && r.value === "Recruiter"); });
  });
  const signupForm = document.getElementById("signupForm");
  if (signupForm) {
    signupForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const name = document.getElementById("signupName");
      const email = document.getElementById("signupEmail");
      const password = document.getElementById("signupPassword");
      const confirm = document.getElementById("signupConfirm");
      const nameError = document.getElementById("signupNameError");
      const emailError = document.getElementById("signupEmailError");
      const passwordError = document.getElementById("signupPasswordError");
      const confirmError = document.getElementById("signupConfirmError");
      const status = document.getElementById("signupStatus");
      const submit = signupForm.querySelector("button[type=submit]");

      const nameValue = name.value = cleanText(name.value);
      const emailValue = email.value = cleanText(email.value);
      const nameOk = setError(name, nameError,
        !nameValue ? "Enter your full name."
          : nameValue.length < 2 ? "Name must be at least 2 characters."
          : nameValue.length > 60 ? "Name must be 60 characters or fewer."
          : !NAME_PATTERN.test(nameValue) ? "Use letters, spaces, hyphens, apostrophes and full stops only." : "");
      const emailOk = setError(email, emailError,
        !emailValue ? "Enter your email address."
          : emailValue.length > 254 ? "Email address must be 254 characters or fewer."
          : !emailPattern.test(emailValue) ? "Enter a valid email address." : "");
      const passwordOk = setError(password, passwordError,
        !password.value ? "Choose a password."
          : password.value.length < 8 ? "Use at least 8 characters."
          : password.value.length > 64 ? "Use 64 characters or fewer."
          : !password.value.trim() ? "Password cannot be only spaces."
          : !/[A-Za-z]/.test(password.value) || !/\d/.test(password.value) ? "Use both letters and numbers in your password." : "");
      const confirmOk = setError(confirm, confirmError,
        !confirm.value ? "Confirm your password."
          : confirm.value !== password.value ? "Passwords don't match." : "");
      if (!nameOk || !emailOk || !passwordOk || !confirmOk) {
        showStatus(status, "Please fix the highlighted fields.", "error");
        return;
      }

      const typed = password.value;
      password.value = ""; confirm.value = "";
      submit.disabled = true;
      const typeEl = document.querySelector("input[name=accountType]:checked");
      const accountType = typeEl ? typeEl.value : "Applicant";
      const companyEl = document.getElementById("signupCompany");
      const payload = { name: nameValue, email: emailValue, password: typed, accountType: accountType };
      if (accountType === "Recruiter") payload.company = cleanText(companyEl.value);
      const res = await Api.post("/auth/register", payload);
      submit.disabled = false;
      if (!res.ok) {
        applyServerFields(res.data.fields, { name: [name, nameError], email: [email, emailError], password: [password, passwordError],
          company: [companyEl, document.getElementById("signupCompanyError")] });
        showStatus(status, res.data.error || "Could not create the account.", "error");
        return;
      }
      if (res.data.pending) {
        signupForm.reset();
        if (companyField) companyField.hidden = true;
        showStatus(status, res.data.message, "success");
        return;
      }
      SessionStore.set(res.data);
      showStatus(status, "Profile created as Applicant. Taking you to your dashboard\u2026", "success");
      setTimeout(function () { window.location.href = "applicant-dashboard.html"; }, 500);
    });
  }

  /* password strength feedback uses the instructor-provided checkPasswordStrength() from
     js/password_strength_helper.js */
  const strengthInput = document.getElementById("signupPassword");
  const strengthBox = document.getElementById("signupStrength");
  if (strengthInput && strengthBox && typeof window.checkPasswordStrength === "function") {
    const bar = strengthBox.querySelector(".strength-bar");
    const label = strengthBox.querySelector(".strength-level");
    const msg = strengthBox.querySelector(".strength-msg");
    function updateStrength() {
      if (!strengthInput.value) {
        strengthBox.hidden = true;
        return;
      }
      const r = window.checkPasswordStrength(strengthInput.value);
      strengthBox.hidden = false;
      strengthBox.dataset.level = r.level.toLowerCase();
      bar.style.setProperty("--pct", Math.round(r.score / r.maximumScore * 100) + "%");
      label.textContent = r.level + " (" + r.score + "/" + r.maximumScore + ")";
      msg.textContent = r.message;
    }
    strengthInput.addEventListener("input", updateStrength);
    updateStrength();
  }

  /* ================================================================
     Applicant dashboard — applications come from GET /api/applications
     ================================================================ */
  const applicantRoot = document.getElementById("applicantDashboard");
  if (applicantRoot) {
    const user = getPageUser(["Applicant"]);
    if (user) {
      document.getElementById("applicantGreeting").textContent = "Welcome, " + user.name;
      const tbody = document.getElementById("applicationsBody");

      Api.get("/applications").then(function (res) {
        if (!res.ok) {
          tbody.innerHTML = '<tr class="empty-row"><td colspan="4">' + escapeHtml(res.data.error || "Could not load your applications.") + "</td></tr>";
          return;
        }
        const apps = res.data.applications;
        if (apps.length === 0) {
          tbody.innerHTML = '<tr class="empty-row"><td colspan="4">You haven\u2019t applied to any roles yet. <a href="jobs.html">Browse open roles</a> to get started.</td></tr>';
          return;
        }
        tbody.innerHTML = apps.map(function (a) {
          const statusClass = "status-" + String(a.status).toLowerCase();
          return (
            "<tr>" +
              "<td><strong>" + escapeHtml(a.jobTitle) + "</strong><div class=\"muted\">" + escapeHtml(a.company) + " &middot; " + escapeHtml(a.ref) + "</div></td>" +
              "<td>" + escapeHtml(timeAgo(a.appliedAt)) + "</td>" +
              "<td><span class=\"status-pill " + escapeHtml(statusClass) + "\">" + escapeHtml(a.status) + "</span></td>" +
              '<td><a class="btn btn--outline btn--sm" href="track-applications.html?ref=' + encodeURIComponent(a.ref) + '">Details</a></td>' +
            "</tr>"
          );
        }).join("");

      });
    }
  }

  /* ================================================================
     Jobs page — GET /api/jobs (public), Apply — POST /api/applications
     ================================================================ */
  const jobGrid = document.getElementById("jobGrid");
  if (jobGrid) {
    let jobs = [];
    const searchInput = document.getElementById("jobSearch");
    const categoryFilter = document.getElementById("categoryFilter");
    const locationFilter = document.getElementById("locationFilter");
    const resultsCount = document.getElementById("resultsCount");
    const emptyState = document.getElementById("emptyState");
    const clearFiltersBtn = document.getElementById("clearFilters");

    const pinIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
    const clockIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3" stroke-linecap="round"/></svg>';
    const bagIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="7" width="18" height="13" rx="1.5"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
    const checkIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12l4 4L19 6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    function renderJobs(list) {
      jobGrid.innerHTML = list.map(function (job) {
        return (
          '<article class="job-card" data-id="' + job.id + '">' +
            '<div class="job-card-top">' +
              '<div><h3 class="job-title">' + escapeHtml(job.title) + '</h3><p class="job-company">' + escapeHtml(job.company) + '</p></div>' +
              '<span class="badge">' + checkIcon + 'Verified</span>' +
            '</div>' +
            '<div class="job-meta">' +
              '<span>' + pinIcon + escapeHtml(job.location) + '</span>' +
              '<span>' + bagIcon + escapeHtml(job.type) + '</span>' +
              '<span>' + clockIcon + 'Posted ' + escapeHtml(timeAgo(job.postedAt)) + '</span>' +
            '</div>' +
            '<p class="job-blurb">' + escapeHtml(job.blurb) + '</p>' +
            '<div class="job-card-actions">' +
              '<button class="btn btn--outline btn--sm view-details" data-id="' + job.id + '">View details</button>' +
            '</div>' +
          '</article>'
        );
      }).join("");

      resultsCount.textContent = list.length + (list.length === 1 ? " open role" : " open roles");
      emptyState.hidden = list.length !== 0;
      jobGrid.hidden = list.length === 0;
    }

    function applyFilters() {
      const q = searchInput.value.trim().toLowerCase();
      const category = categoryFilter.value;
      const location = locationFilter.value;

      const filtered = jobs.filter(function (job) {
        const matchesQuery = !q || job.title.toLowerCase().includes(q) || job.company.toLowerCase().includes(q);
        const matchesCategory = !category || job.category === category;
        const matchesLocation = !location || job.location === location;
        return matchesQuery && matchesCategory && matchesLocation;
      });

      renderJobs(filtered);
    }

    searchInput.addEventListener("input", applyFilters);
    categoryFilter.addEventListener("change", applyFilters);
    locationFilter.addEventListener("change", applyFilters);
    clearFiltersBtn.addEventListener("click", function () {
      searchInput.value = "";
      categoryFilter.value = "";
      locationFilter.value = "";
      applyFilters();
      searchInput.focus();
    });

    // load the listings from the backend
    resultsCount.textContent = "Loading\u2026";
    Api.get("/jobs").then(function (res) {
      if (!res.ok) {
        jobGrid.hidden = true;
        resultsCount.textContent = "";
        emptyState.hidden = false;
        emptyState.querySelector("h3").textContent = "Could not load jobs";
        emptyState.querySelector("p").textContent = res.data.error || "Please try again later.";
        return;
      }
      jobs = res.data.jobs;
      renderJobs(jobs);
    });

    /* ---------- Modal ---------- */
    const overlay = document.getElementById("modalOverlay");
    const modalTitle = document.getElementById("modalTitle");
    const modalCompany = document.getElementById("modalCompany");
    const modalMeta = document.getElementById("modalMeta");
    const modalBlurb = document.getElementById("modalBlurb");
    const modalResponsibilities = document.getElementById("modalResponsibilities");
    const modalApply = document.getElementById("modalApply");
    const modalNotice = document.getElementById("modalNotice");
    function hideNotice() { if (modalNotice) { modalNotice.hidden = true; modalNotice.textContent = ""; } }
    let lastFocusedEl = null;
    let activeJob = null;

    function openModal(job) {
      activeJob = job;
      hideNotice();
      if (reportBox) { reportBox.hidden = true; document.getElementById("reportForm").reset(); document.getElementById("reportStatus").classList.remove("is-visible"); }
      modalTitle.textContent = job.title;
      modalCompany.textContent = job.company;
      modalMeta.innerHTML =
        '<span>' + pinIcon + escapeHtml(job.location) + '</span>' +
        '<span>' + bagIcon + escapeHtml(job.type) + '</span>' +
        '<span>' + clockIcon + 'Posted ' + escapeHtml(timeAgo(job.postedAt)) + '</span>' +
        (job.salary ? '<span>PKR ' + escapeHtml(job.salary) + ' / month</span>' : '') +
        (job.deadline ? '<span>Apply by ' + escapeHtml(job.deadline) + '</span>' : '');
      modalBlurb.textContent = job.blurb;
      modalResponsibilities.innerHTML = job.responsibilities.map(function (r) { return "<li>" + escapeHtml(r) + "</li>"; }).join("");

      lastFocusedEl = document.activeElement;
      overlay.hidden = false;
      document.getElementById("modalClose").focus();
      document.addEventListener("keydown", onKeydown);
    }

    function closeModal() {
      overlay.hidden = true;
      document.removeEventListener("keydown", onKeydown);
      if (lastFocusedEl) lastFocusedEl.focus();
    }

    function onKeydown(e) {
      if (e.key === "Escape") closeModal();
    }

    jobGrid.addEventListener("click", function (e) {
      const btn = e.target.closest(".view-details");
      if (!btn) return;
      const job = jobs.find(function (j) { return String(j.id) === String(btn.dataset.id); });
      if (job) openModal(job);
    });

    document.getElementById("modalClose").addEventListener("click", closeModal);
    document.getElementById("modalCancel").addEventListener("click", closeModal);
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeModal();
    });
    /* ---------- Apply flow: POST /api/applications (server checks the role) ---------- */
    const reportBox = document.getElementById("reportBox");
    const reportToggle = document.getElementById("reportToggle");
    if (reportToggle) {
      reportToggle.addEventListener("click", function () {
        if (!SessionStore.get()) { showToastGlobal("Log in to report a job.", true); return; }
        reportBox.hidden = !reportBox.hidden;
      });
      document.getElementById("reportForm").addEventListener("submit", async function (e) {
        e.preventDefault();
        if (!activeJob) return;
        const reason = document.getElementById("reportReason");
        const details = document.getElementById("reportDetails");
        const st = document.getElementById("reportStatus");
        const r = await Api.post("/jobs/" + encodeURIComponent(activeJob.id) + "/report", { reason: reason.value, details: cleanText(details.value) });
        showFieldErrors(r.data.fields, { reason: [reason, document.getElementById("reportReasonError")], details: [details, document.getElementById("reportDetailsError")] });
        formStatus(st, r.ok ? r.data.message : (r.data.error || "Could not send the report."), r.ok ? "success" : "error");
        if (r.ok) { e.target.reset(); }
      });
    }

    modalApply.addEventListener("click", async function () {
      if (!activeJob) return;
      const user = SessionStore.get();

      if (!user) {
        closeModal();
        showToastGlobal("Create a profile to apply \u2014 taking you to log in.", false);
        setTimeout(function () { window.location.href = "login.html"; }, 1100);
        return;
      }

      if (user.role !== "Applicant") { showToastGlobal("Only applicant accounts can apply for jobs.", true); return; }
      const job = activeJob;
      modalApply.disabled = true;
      const res = await Api.post("/applications", { jobId: job.id });
      modalApply.disabled = false;

      if (!res.ok && res.data.code === "CV_REQUIRED") {
        modalNotice.textContent = "";
        modalNotice.append(document.createTextNode(res.data.error + " "));
        const link = document.createElement("a");
        link.href = "applicant-dashboard.html#cvSection";
        link.textContent = "Attach your CV now";
        modalNotice.append(link);
        modalNotice.hidden = false;
        showToastGlobal("CV must be attached before applying for a job.", true);
        return;
      }
      closeModal();
      showToastGlobal(
        res.ok ? "Application " + res.data.ref + " submitted for " + job.title + ". Track it under Track applications."
               : (res.data.error || "Could not submit your application."),
        !res.ok
      );
    });
  }


  window.addEventListener("pageshow", function (ev) {
    if (ev.persisted && !SessionStore.get() && document.getElementById("guardedContent")) {
      window.location.replace("login.html");
    }
  });
})();
