/* Forgot / reset password : The reset token arrives in the URL fragment (#token=…) */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const m = /(?:^#|&)token=([0-9a-f]{64})/.exec(location.hash);
  const token = m ? m[1] : null;
  if (token) history.replaceState(null, "", location.pathname);

  if (token) {
    $("requestForm").hidden = true;
    $("setForm").hidden = false;
  }

  $("requestForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const email = cleanText($("rqEmail").value);
    if (!/^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+$/.test(email)) { $("rqEmailError").textContent = "Enter a valid email address."; return; }
    $("rqEmailError").textContent = "";
    const r = await Api.post("/auth/forgot", { email: email });
    formStatus($("rqStatus"), r.ok ? r.data.message : (r.data.error || "Please try again."), r.ok ? "success" : "error");
  });

  const pwd = $("stPassword");
  if (typeof window.checkPasswordStrength === "function") {
    const box = $("stStrength");
    pwd.addEventListener("input", function () {
      if (!pwd.value) { box.hidden = true; return; }
      const r = window.checkPasswordStrength(pwd.value);
      box.hidden = false; box.dataset.level = r.level.toLowerCase();
      box.querySelector(".strength-bar").style.setProperty("--pct", Math.round(r.score / r.maximumScore * 100) + "%");
      box.querySelector(".strength-level").textContent = r.level + " (" + r.score + "/" + r.maximumScore + ")";
      box.querySelector(".strength-msg").textContent = r.message;
    });
  }
  $("setForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const p = pwd.value, c = $("stConfirm").value;
    const err = p.length < 8 || p.length > 64 ? "Use 8–64 characters." : (!/[A-Za-z]/.test(p) || !/\d/.test(p)) ? "Use both letters and numbers in your password." : "";
    $("stPasswordError").textContent = err;
    $("stConfirmError").textContent = c !== p ? "Passwords don't match." : "";
    if (err || c !== p) return;
    const r = await Api.post("/auth/reset", { token: token, password: p });
    pwd.value = ""; $("stConfirm").value = "";
    formStatus($("stStatus"), r.ok ? r.data.message : (r.data.error || "Could not reset the password."), r.ok ? "success" : "error");
    if (r.ok) setTimeout(function () { location.replace("login.html"); }, 1500);
  });
})();
