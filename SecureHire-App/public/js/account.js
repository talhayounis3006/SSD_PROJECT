/* Account page — profile, password change, two-factor authentication (Module 1). */
(function () {
  "use strict";
  const user = getPageUser(["Applicant", "Recruiter", "Interviewer", "HR Manager", "Admin"]);
  if (!user) return;

  const $ = (id) => document.getElementById(id);
  const forced = new URLSearchParams(location.search).get("force") === "1" || user.mustChangePassword;
  if (forced) {
    $("forceBanner").hidden = false;
    $("profileCard").hidden = true;
    $("mfaSection").hidden = true;
  }

  /* ---------- profile ---------- */
  const pf = { name: $("pfName"), phone: $("pfPhone"), cnic: $("pfCnic"), city: $("pfCity"), headline: $("pfHeadline") };
  const pfErr = { name: [pf.name, $("pfNameError")], phone: [pf.phone, $("pfPhoneError")], cnic: [pf.cnic, $("pfCnicError")],
    city: [pf.city, $("pfCityError")], headline: [pf.headline, $("pfHeadlineError")] };
  let profile = null;

  function fill(p) {
    profile = p;
    pf.name.value = p.name;
    $("pfEmail").textContent = p.email;
    $("pfRole").textContent = p.role + (p.company ? " · " + p.company : "");
    $("applicantFields").hidden = p.role !== "Applicant";
    if (p.role === "Applicant") {
      pf.phone.value = p.phone; pf.city.value = p.city; pf.headline.value = p.headline; pf.cnic.value = "";
      $("pfCnicHint").textContent = p.cnicMasked
        ? "Saved: " + p.cnicMasked + ". Stored encrypted — leave blank to keep it."
        : "Optional. Stored encrypted and never shown in full again.";
    }
    renderMfa();
  }
  async function load() {
    const r = await Api.get("/account/profile");
    if (r.ok) fill(r.data.profile);
  }

  $("profileForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const body = { name: cleanText(pf.name.value) };
    if (profile && profile.role === "Applicant") {
      body.phone = cleanText(pf.phone.value); body.city = cleanText(pf.city.value);
      body.headline = cleanText(pf.headline.value); body.cnic = cleanText(pf.cnic.value);
    }
    const r = await Api.put("/account/profile", body);
    showFieldErrors(r.data.fields, pfErr);
    formStatus($("profileStatus"), r.ok ? r.data.message : (r.data.error || "Could not save."), r.ok ? "success" : "error");
    if (r.ok) {
      fill(r.data.profile);
      const u = SessionStore.get(); u.name = r.data.profile.name;
      sessionStorage.setItem(SessionStore.KEY, JSON.stringify(u));
    }
  });

  /* ---------- password ---------- */
  const pw = { cur: $("pwCurrent"), nw: $("pwNew"), cf: $("pwConfirm") };
  if (typeof window.checkPasswordStrength === "function") {
    const box = $("pwStrength");
    pw.nw.addEventListener("input", function () {
      if (!pw.nw.value) { box.hidden = true; return; }
      const r = window.checkPasswordStrength(pw.nw.value);
      box.hidden = false; box.dataset.level = r.level.toLowerCase();
      box.querySelector(".strength-bar").style.setProperty("--pct", Math.round(r.score / r.maximumScore * 100) + "%");
      box.querySelector(".strength-level").textContent = r.level + " (" + r.score + "/" + r.maximumScore + ")";
      box.querySelector(".strength-msg").textContent = r.message;
    });
  }
  $("passwordForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const local = {};
    if (!pw.cur.value) local.currentPassword = "Enter your current password.";
    if (pw.nw.value.length < 8 || pw.nw.value.length > 64) local.newPassword = "Use 8–64 characters.";
    else if (!/[A-Za-z]/.test(pw.nw.value) || !/\d/.test(pw.nw.value)) local.newPassword = "Use both letters and numbers in your password.";
    if (pw.cf.value !== pw.nw.value) local.confirm = "Passwords don't match.";
    const map = { currentPassword: [pw.cur, $("pwCurrentError")], newPassword: [pw.nw, $("pwNewError")], confirm: [pw.cf, $("pwConfirmError")] };
    showFieldErrors(local, map);
    if (Object.keys(local).length) return;
    const r = await Api.post("/account/password", { currentPassword: pw.cur.value, newPassword: pw.nw.value });
    pw.cur.value = ""; pw.nw.value = ""; pw.cf.value = ""; $("pwStrength").hidden = true;
    showFieldErrors(r.data.fields, map);
    formStatus($("passwordStatus"), r.ok ? r.data.message : (r.data.error || "Could not change the password."), r.ok ? "success" : "error");
    if (r.ok) {
      SessionStore.set({ token: r.data.token, user: r.data.user });     // the old token was invalidated
      if (forced) { setTimeout(function () { location.replace(dashboardFor(r.data.user.role)); }, 900); }
    }
  });

  /* ---------- two-factor ---------- */
  function renderMfa() {
    if (!profile) return;
    $("mfaEnableForm").hidden = true;
    $("mfaStart").hidden = profile.mfaEnabled;
    $("mfaDisableForm").hidden = !profile.mfaEnabled || profile.mfaRequired;
    // mandatory roles have no controls here: explain why instead of showing an empty box
    $("mfaMandatoryNote").hidden = !(profile.mfaEnabled && profile.mfaRequired);
    $("mfaState").textContent = profile.mfaEnabled
      ? "On. You enter a 6-digit code from your authenticator app at every login." + (profile.mfaRequired ? " It is mandatory for your role." : "")
      : "Off. Turn it on to protect your account even if your password leaks.";
  }
  $("mfaStart").addEventListener("click", async function () {
    const r = await Api.post("/account/mfa/setup");
    if (!r.ok) { formStatus($("mfaStatusMsg"), r.data.error || "Could not start.", "error"); return; }
    $("mfaSecret").textContent = r.data.secret.replace(/(.{4})/g, "$1 ").trim();
    $("mfaUri").textContent = r.data.otpauthUrl;
    $("mfaEnableForm").hidden = false; $("mfaStart").hidden = true;
    $("mfaCode").focus();
  });
  $("mfaCode").addEventListener("input", function () { this.value = this.value.replace(/\D/g, "").slice(0, 6); });
  $("mfaEnableForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const r = await Api.post("/account/mfa/enable", { code: $("mfaCode").value });
    $("mfaCode").value = "";
    formStatus($("mfaStatusMsg"), r.ok ? r.data.message : (r.data.error || "Could not turn it on."), r.ok ? "success" : "error");
    if (r.ok) load();
  });
  $("mfaDisableForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const r = await Api.post("/account/mfa/disable", { password: $("mfaPw").value });
    $("mfaPw").value = "";
    formStatus($("mfaStatusMsg"), r.ok ? r.data.message : (r.data.error || "Could not turn it off."), r.ok ? "success" : "error");
    if (r.ok) load();
  });

  load();
})();
