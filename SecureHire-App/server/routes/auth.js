"use strict";
/* Registration, Authentication & Account Management */
const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const config = require("../config");
const v = require("../validate");
const sec = require("../security");
const { audit } = require("../audit");
const { notify, notifyRole, sendMail } = require("../notify");
const { signToken, signMfaToken, verifyMfaToken } = require("../middleware");

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password-" + Date.now(), 10);
const publicUser = (u) => ({ name: u.name, email: u.email, role: u.role, company: u.company || null,
  mfaEnabled: !!u.mfa_enabled, mustChangePassword: !!u.must_change_password });

module.exports = function (db, authenticate, opts) {
  const router = express.Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: (opts && opts.loginLimit) || 20,
    standardHeaders: true, legacyHeaders: false,
    message: { error: "Too many attempts. Please wait a few minutes and try again." }
  });
  const byEmail = db.prepare("SELECT * FROM users WHERE email = ?");
  const byId = db.prepare("SELECT * FROM users WHERE id = ?");
  const revoke = db.prepare("INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)");

  function session(res, user, status) {
    res.status(status || 200).json({ token: signToken(user), user: publicUser(user) });
  }
  function failedLogin(user, req) {
    const n = user.failed_logins + 1;
    if (n >= config.maxFailedLogins) {
      db.prepare("UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?").run(Date.now() + config.lockoutMs, user.id);
      audit(db, { actor: user, ip: req.ip }, "auth.account_locked", "user", user.id, { after: n + " failed attempts" });
    } else {
      db.prepare("UPDATE users SET failed_logins = ? WHERE id = ?").run(n, user.id);
    }
  }

  // POST /api/auth/register — Applicant (active at once) or Recruiter (pending until an Admin approves).
  // Any other role can only be created by an Admin.
  router.post("/register", limiter, async (req, res, next) => {
    try {
      const b = req.body || {};
      const type = b.accountType === "Recruiter" ? "Recruiter" : "Applicant";
      const checks = { name: v.name(b.name), email: v.email(b.email), password: v.newPassword(b.password) };
      if (type === "Recruiter") checks.company = v.company(b.company);
      const r = v.collect(checks);
      if (r.fields) return res.status(400).json({ error: "Please fix the highlighted fields.", fields: r.fields });
      if (byEmail.get(r.values.email)) {
        return res.status(409).json({ error: "Could not create the account.", fields: { email: "An account with this email already exists." } });
      }
      const hash = await bcrypt.hash(r.values.password, config.bcryptRounds);
      const info = db.prepare("INSERT INTO users (name, email, password_hash, role, company, status) VALUES (?, ?, ?, ?, ?, ?)")
        .run(r.values.name, r.values.email, hash, type, type === "Recruiter" ? r.values.company : null, type === "Recruiter" ? "pending" : "active");
      const user = byId.get(info.lastInsertRowid);
      audit(db, { actor: user, ip: req.ip }, "auth.register", "user", user.id, { role: type, company: user.company });
      if (type === "Recruiter") {
        notifyRole(db, "Admin", null, "New recruiter account waiting for approval: " + user.name + " (" + user.company + ").", "admin-dashboard.html#users");
        return res.status(202).json({ pending: true, message: "Recruiter account created. An administrator must approve it before you can log in." });
      }
      session(res, user, 201);
    } catch (e) { next(e); }
  });

  // POST /api/auth/login — password, lockout, then MFA for privileged roles
  router.post("/login", limiter, async (req, res, next) => {
    try {
      const b = req.body || {};
      const r = v.collect({ email: v.email(b.email), password: v.loginPassword(b.password) });
      if (r.fields) return res.status(400).json({ error: "Please fix the highlighted fields.", fields: r.fields });
      const user = byEmail.get(r.values.email);
      if (user && user.locked_until && user.locked_until > Date.now()) {
        await bcrypt.compare(r.values.password, DUMMY_HASH);   // same timing as a normal attempt
        return res.status(423).json({ error: "Too many failed attempts. This account is locked for 15 minutes." });
      }
      const ok = await bcrypt.compare(r.values.password, user ? user.password_hash : DUMMY_HASH);
      if (!user || !ok) {
        if (user) failedLogin(user, req);
        audit(db, { ip: req.ip }, "auth.login_failed", "user", user ? user.id : null, null);
        return res.status(401).json({ error: "Invalid email or password." });
      }
      db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").run(user.id);
      if (user.status === "pending") return res.status(403).json({ error: "Your recruiter account is waiting for administrator approval." });
      if (user.status === "suspended") return res.status(403).json({ error: "This account has been suspended. Contact the administrator." });

      if (user.mfa_enabled) return res.json({ mfaRequired: true, mfaToken: signMfaToken(user) });
      if (config.mfaRoles.includes(user.role)) return res.json({ mfaSetupRequired: true, mfaToken: signMfaToken(user) });
      audit(db, { actor: user, ip: req.ip }, "auth.login", "user", user.id, null);
      session(res, user);
    } catch (e) { next(e); }
  });

  // POST /api/auth/mfa/verify — second factor (6-digit TOTP code)
  router.post("/mfa/verify", limiter, (req, res) => {
    const t = verifyMfaToken(db, req.body && req.body.mfaToken);
    if (!t || !t.user.mfa_enabled) return res.status(401).json({ error: "Your login session expired. Please start again." });
    const u = t.user;
    if (u.locked_until && u.locked_until > Date.now()) return res.status(423).json({ error: "Too many failed attempts. This account is locked for 15 minutes." });
    const step = sec.verifyTotp(sec.decrypt(u.mfa_secret_enc), req.body.code, u.mfa_last_step);
    if (step < 0) {
      failedLogin(u, req);
      audit(db, { actor: u, ip: req.ip }, "auth.mfa_failed", "user", u.id, null);
      return res.status(401).json({ error: "That code is not valid. Check your authenticator app and try again." });
    }
    db.prepare("UPDATE users SET mfa_last_step = ?, failed_logins = 0 WHERE id = ?").run(step, u.id);
    revoke.run(t.jti, t.exp);                                  // the MFA token is single-use
    audit(db, { actor: u, ip: req.ip }, "auth.login", "user", u.id, { mfa: true });
    session(res, byId.get(u.id));
  });

  // POST /api/auth/mfa/setup — first login of a privileged user: create a TOTP secret to enrol
  router.post("/mfa/setup", limiter, (req, res) => {
    const t = verifyMfaToken(db, req.body && req.body.mfaToken);
    if (!t) return res.status(401).json({ error: "Your login session expired. Please start again." });
    if (t.user.mfa_enabled) return res.status(409).json({ error: "Two-factor authentication is already set up." });
    res.json(startEnrolment(db, t.user));
  });

  // POST /api/auth/mfa/enable — confirm enrolment with a first code, then log in
  router.post("/mfa/enable", limiter, (req, res) => {
    const t = verifyMfaToken(db, req.body && req.body.mfaToken);
    if (!t) return res.status(401).json({ error: "Your login session expired. Please start again." });
    const err = finishEnrolment(db, t.user, req.body.code);
    if (err) return res.status(400).json({ error: err });
    revoke.run(t.jti, t.exp);
    audit(db, { actor: t.user, ip: req.ip }, "auth.mfa_enabled", "user", t.user.id, null);
    audit(db, { actor: t.user, ip: req.ip }, "auth.login", "user", t.user.id, { mfa: true });
    session(res, byId.get(t.user.id));
  });

  // POST /api/auth/forgot — always the same answer (no account enumeration)
  router.post("/forgot", limiter, (req, res) => {
    const e = v.email(req.body && req.body.email);
    if (e.error) return res.status(400).json({ error: e.error, fields: { email: e.error } });
    const user = byEmail.get(e.value);
    if (user && user.status === "active") {
      const token = crypto.randomBytes(32).toString("hex");
      db.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").run(Date.now(), user.id);
      db.prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(user.id, sec.sha256(token), Date.now() + config.resetTokenMs);
      // token in the URL fragment (#): it is never sent to the server in requests or Referer headers
      sendMail(user.email, "Reset your SecureHire password",
        "Hello " + user.name + ",\n\nUse this link within 30 minutes to choose a new password:\n" +
        config.appUrl + "/reset-password.html#token=" + token + "\n\nIf you did not ask for this, ignore this e-mail.");
      audit(db, { actor: user, ip: req.ip }, "auth.reset_requested", "user", user.id, null);
    }
    res.json({ message: "If an account exists for that e-mail, a reset link has been sent. It is valid for 30 minutes." });
  });

  // POST /api/auth/reset — set a new password with the e-mailed token
  router.post("/reset", limiter, async (req, res, next) => {
    try {
      const b = req.body || {};
      const token = typeof b.token === "string" && /^[0-9a-f]{64}$/.test(b.token) ? b.token : "";
      const row = token ? db.prepare("SELECT * FROM password_resets WHERE token_hash = ?").get(sec.sha256(token)) : null;
      if (!row || row.used_at || row.expires_at < Date.now()) return res.status(400).json({ error: "This reset link is invalid or has expired. Request a new one." });
      const p = v.newPassword(b.password);
      if (p.error) return res.status(400).json({ error: p.error, fields: { password: p.error } });
      const hash = await bcrypt.hash(p.value, config.bcryptRounds);
      db.transaction(() => {
        db.prepare("UPDATE password_resets SET used_at = ? WHERE id = ?").run(Date.now(), row.id);
        // token_version + 1 logs out every existing session of this user
        db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1, failed_logins = 0, locked_until = NULL, must_change_password = 0 WHERE id = ?").run(hash, row.user_id);
      })();
      const user = byId.get(row.user_id);
      audit(db, { actor: user, ip: req.ip }, "auth.password_reset", "user", user.id, null);
      notify(db, user.id, "Your password was reset. If this was not you, contact the administrator.", "account.html");
      res.json({ message: "Password changed. You can now log in with your new password." });
    } catch (e) { next(e); }
  });

  // GET /api/auth/me — protected: who does this token belong to?
  router.get("/me", authenticate, (req, res) => res.json({ user: publicUser(byId.get(req.user.id)) }));

  // POST /api/auth/logout — revoke this token on the server (not only in the browser)
  const purge = db.prepare("DELETE FROM revoked_tokens WHERE expires_at < ?");
  router.post("/logout", authenticate, (req, res) => {
    purge.run(Math.floor(Date.now() / 1000));
    revoke.run(req.token.jti, req.token.exp);
    audit(db, req, "auth.logout", "user", req.user.id, null);
    res.json({ ok: true, message: "You have been logged out." });
  });

  return router;
};

/* Shared with routes/account.js */
function startEnrolment(db, user) {
  const secret = sec.newTotpSecret();
  db.prepare("UPDATE users SET mfa_secret_enc = ?, mfa_enabled = 0 WHERE id = ?").run(sec.encrypt(secret), user.id);
  return { secret, otpauthUrl: sec.otpauthUrl(secret, user.email) };
}
function finishEnrolment(db, user, code) {
  const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  if (fresh.mfa_enabled) return "Two-factor authentication is already set up.";
  const secret = sec.decrypt(fresh.mfa_secret_enc);
  if (!secret) return "Start the set-up again.";
  const step = sec.verifyTotp(secret, code, fresh.mfa_last_step);
  if (step < 0) return "That code is not valid. Check the time on your phone and try again.";
  db.prepare("UPDATE users SET mfa_enabled = 1, mfa_last_step = ? WHERE id = ?").run(step, user.id);
  return null;
}
module.exports.startEnrolment = startEnrolment;
module.exports.finishEnrolment = finishEnrolment;
