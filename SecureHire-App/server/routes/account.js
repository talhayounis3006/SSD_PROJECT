"use strict";
/* MODULE 1 — Account management for every logged-in user: profile, password, MFA. */
const express = require("express");
const bcrypt = require("bcryptjs");
const config = require("../config");
const v = require("../validate");
const sec = require("../security");
const { audit } = require("../audit");
const { signToken } = require("../middleware");
const { startEnrolment, finishEnrolment } = require("./auth");

const maskCnic = (c) => (c ? c.slice(0, 5) + "-*******-" + c.slice(-1) : "");

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate);
  const byId = db.prepare("SELECT * FROM users WHERE id = ?");

  function profile(u) {
    const out = { name: u.name, email: u.email, role: u.role, company: u.company || null,
      mfaEnabled: !!u.mfa_enabled, mfaRequired: config.mfaRoles.includes(u.role), mustChangePassword: !!u.must_change_password };
    if (u.role === "Applicant") {
      out.phone = sec.decrypt(u.phone_enc) || "";
      out.cnicMasked = maskCnic(sec.decrypt(u.cnic_enc));   
      out.city = u.city || ""; out.headline = u.headline || "";
    }
    return out;
  }

  // GET /api/account/profile
  router.get("/profile", (req, res) => res.json({ profile: profile(byId.get(req.user.id)) }));

  // PUT /api/account/profile — applicants: personal details (phone + CNIC encrypted at rest)
  router.put("/profile", (req, res) => {
    const b = req.body || {};
    const checks = { name: v.name(b.name) };
    if (req.user.role === "Applicant") {
      checks.phone = v.phone(b.phone);
      checks.city = v.text(b.city, "City", 2, 40, false);
      checks.headline = v.text(b.headline, "Headline", 5, 100, false);
      if (b.cnic !== undefined && b.cnic !== "") checks.cnic = v.cnic(b.cnic);
    }
    const r = v.collect(checks);
    if (r.fields) return res.status(400).json({ error: "Please fix the highlighted fields.", fields: r.fields });
    const x = r.values;
    if (req.user.role === "Applicant") {
      db.prepare("UPDATE users SET name = ?, phone_enc = ?, city = ?, headline = ? WHERE id = ?")
        .run(x.name, sec.encrypt(x.phone), x.city || null, x.headline || null, req.user.id);
      if (x.cnic) db.prepare("UPDATE users SET cnic_enc = ? WHERE id = ?").run(sec.encrypt(x.cnic), req.user.id);
    } else {
      db.prepare("UPDATE users SET name = ? WHERE id = ?").run(x.name, req.user.id);
    }
    audit(db, req, "account.profile_updated", "user", req.user.id, { fields: Object.keys(x) });
    res.json({ profile: profile(byId.get(req.user.id)), message: "Profile saved." });
  });

  // POST /api/account/password — change password (ends all other sessions)
  router.post("/password", async (req, res, next) => {
    try {
      const b = req.body || {};
      const u = byId.get(req.user.id);
      if (typeof b.currentPassword !== "string" || !(await bcrypt.compare(b.currentPassword, u.password_hash))) {
        return res.status(400).json({ error: "Your current password is not correct.", fields: { currentPassword: "Your current password is not correct." } });
      }
      const p = v.newPassword(b.newPassword);
      if (p.error) return res.status(400).json({ error: p.error, fields: { newPassword: p.error } });
      if (p.value === b.currentPassword) return res.status(400).json({ error: "Choose a password you have not used just now.", fields: { newPassword: "Choose a different password." } });
      const hash = await bcrypt.hash(p.value, config.bcryptRounds);
      db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1, must_change_password = 0 WHERE id = ?").run(hash, u.id);
      audit(db, req, "account.password_changed", "user", u.id, null);
      const fresh = byId.get(u.id);
      res.json({ token: signToken(fresh), user: { name: fresh.name, email: fresh.email, role: fresh.role, company: fresh.company,
        mfaEnabled: !!fresh.mfa_enabled, mustChangePassword: false }, message: "Password changed. Other sessions were logged out." });
    } catch (e) { next(e); }
  });

  // MFA for the logged-in user
  router.post("/mfa/setup", (req, res) => {
    const u = byId.get(req.user.id);
    if (u.mfa_enabled) return res.status(409).json({ error: "Two-factor authentication is already on." });
    res.json(startEnrolment(db, u));
  });
  router.post("/mfa/enable", (req, res) => {
    const err = finishEnrolment(db, req.user, req.body && req.body.code);
    if (err) return res.status(400).json({ error: err });
    audit(db, req, "auth.mfa_enabled", "user", req.user.id, null);
    res.json({ ok: true, message: "Two-factor authentication is now on." });
  });
  router.post("/mfa/disable", async (req, res) => {
    const u = byId.get(req.user.id);
    if (config.mfaRoles.includes(u.role)) return res.status(403).json({ error: "Two-factor authentication is mandatory for your role." });
    if (!u.mfa_enabled) return res.status(409).json({ error: "Two-factor authentication is not on." });
    const ok = typeof req.body.password === "string" && await bcrypt.compare(req.body.password, u.password_hash);
    if (!ok) return res.status(400).json({ error: "Your password is not correct." });
    db.prepare("UPDATE users SET mfa_enabled = 0, mfa_secret_enc = NULL WHERE id = ?").run(u.id);
    audit(db, req, "auth.mfa_disabled", "user", u.id, null);
    res.json({ ok: true, message: "Two-factor authentication turned off." });
  });

  return router;
};
