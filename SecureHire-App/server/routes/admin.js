"use strict";
/* Administration (Admin only): users & roles, recruiter approval, job approval,
   reported jobs, audit log with integrity verification. */
const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const config = require("../config");
const v = require("../validate");
const { requireRole } = require("../middleware");
const { audit, verify } = require("../audit");
const { notify, sendMail } = require("../notify");

/* Temporary password: 16 characters, guaranteed letters + digits; must be changed at first login. */
function tempPassword() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", D = "23456789";
  const all = A + D; let p = A[crypto.randomInt(A.length)] + D[crypto.randomInt(D.length)];
  while (p.length < 16) p += all[crypto.randomInt(all.length)];
  return p.split("").sort(() => crypto.randomInt(3) - 1).join("");
}

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate, requireRole("Admin"));

  const userJson = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, company: u.company || "", status: u.status,
    mfaEnabled: !!u.mfa_enabled, locked: !!(u.locked_until && u.locked_until > Date.now()), mustChangePassword: !!u.must_change_password, createdAt: u.created_at });

  // GET /api/admin/stats
  router.get("/stats", (req, res) => {
    const c = (sql, ...a) => db.prepare(sql).get(...a).n;
    res.json({
      users: Object.fromEntries(db.prepare("SELECT role, COUNT(*) n FROM users GROUP BY role").all().map((r) => [r.role, r.n])),
      pendingRecruiters: c("SELECT COUNT(*) n FROM users WHERE role = 'Recruiter' AND status = 'pending'"),
      suspended: c("SELECT COUNT(*) n FROM users WHERE status = 'suspended'"),
      pendingJobs: c("SELECT COUNT(*) n FROM jobs WHERE status = 'pending'"),
      activeJobs: c("SELECT COUNT(*) n FROM jobs WHERE status = 'active'"),
      openReports: c("SELECT COUNT(*) n FROM job_reports WHERE status = 'Open'"),
      auditEntries: c("SELECT COUNT(*) n FROM audit_log")
    });
  });

  /* ---------- users ---------- */
  router.get("/users", (req, res) => {
    let sql = "SELECT * FROM users WHERE 1=1"; const args = [];
    if (req.query.role) { if (!v.ROLES.includes(req.query.role)) return res.status(400).json({ error: "Unknown role." }); sql += " AND role = ?"; args.push(req.query.role); }
    if (req.query.status) { if (!["active", "pending", "suspended"].includes(req.query.status)) return res.status(400).json({ error: "Unknown status." }); sql += " AND status = ?"; args.push(req.query.status); }
    res.json({ users: db.prepare(sql + " ORDER BY (status = 'pending') DESC, id ASC").all(...args).map(userJson) });
  });

  // POST /api/admin/users — create a staff account with a one-time temporary password
  router.post("/users", async (req, res, next) => {
    try {
      const b = req.body || {};
      const checks = { name: v.name(b.name), email: v.email(b.email) };
      if (!v.STAFF_ROLES.includes(b.role)) checks.role = { error: "Choose a staff role." };
      else checks.role = { value: b.role };
      if (b.role !== "Admin") checks.company = v.company(b.company);
      const r = v.collect(checks);
      if (r.fields) return res.status(400).json({ error: "Please fix the highlighted fields.", fields: r.fields });
      if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(r.values.email)) {
        return res.status(409).json({ error: "An account with this email already exists.", fields: { email: "An account with this email already exists." } });
      }
      const temp = tempPassword();
      const info = db.prepare("INSERT INTO users (name, email, password_hash, role, company, status, must_change_password) VALUES (?,?,?,?,?, 'active', 1)")
        .run(r.values.name, r.values.email, await bcrypt.hash(temp, config.bcryptRounds), r.values.role, r.values.role === "Admin" ? null : r.values.company);
      audit(db, req, "admin.user_created", "user", info.lastInsertRowid, { role: r.values.role, company: r.values.company || null });
      // shown ONCE to the admin to pass on securely; never stored or logged in plain text
      res.status(201).json({ user: userJson(db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid)), temporaryPassword: temp,
        message: "Account created. Give the temporary password to the user through a safe channel; they must change it at first login." });
    } catch (e) { next(e); }
  });

  // PATCH /api/admin/users/:id — approve / suspend / reactivate / change role
  router.patch("/users/:id", (req, res) => {
    const id = v.id(req.params.id);
    const u = id ? db.prepare("SELECT * FROM users WHERE id = ?").get(id) : null;
    if (!u) return res.status(404).json({ error: "User not found." });
    if (u.id === req.user.id) return res.status(403).json({ error: "You cannot change your own account here (prevents locking yourself out or self-promotion)." });
    const b = req.body || {};
    const changes = {};
    if (b.status !== undefined) {
      if (!["active", "suspended"].includes(b.status)) return res.status(400).json({ error: "Status must be active or suspended." });
      changes.status = b.status;
    }
    if (b.role !== undefined) {
      if (u.role === "Applicant" || !v.STAFF_ROLES.includes(b.role)) return res.status(400).json({ error: "Only staff accounts can change between staff roles." });
      if (b.role !== "Admin" && !u.company) return res.status(400).json({ error: "This account has no company; create a new staff account instead." });
      changes.role = b.role;
    }
    if (!Object.keys(changes).length) return res.status(400).json({ error: "Nothing to change." });
    if (u.role === "Admin" && changes.status === "suspended" && db.prepare("SELECT COUNT(*) n FROM users WHERE role='Admin' AND status='active'").get().n <= 1) {
      return res.status(409).json({ error: "You cannot suspend the last active administrator." });
    }
    // token_version + 1: the user's existing sessions end immediately
    db.prepare("UPDATE users SET status = COALESCE(?, status), role = COALESCE(?, role), token_version = token_version + 1 WHERE id = ?")
      .run(changes.status || null, changes.role || null, u.id);
    const action = u.status === "pending" && changes.status === "active" ? "admin.recruiter_approved" : changes.role ? "admin.role_changed" : "admin.user_" + (changes.status === "active" ? "reactivated" : "suspended");
    audit(db, req, action, "user", u.id, { from: { status: u.status, role: u.role }, to: changes });
    if (action === "admin.recruiter_approved") {
      notify(db, u.id, "Your recruiter account was approved. Welcome to SecureHire!", "recruiter-dashboard.html");
      sendMail(u.email, "Your SecureHire recruiter account is approved", "Hello " + u.name + ",\n\nYour account for " + u.company + " was approved. You can now log in.");
    }
    res.json({ user: userJson(db.prepare("SELECT * FROM users WHERE id = ?").get(u.id)), message: "User updated." });
  });

  // POST /api/admin/users/:id/unlock — clear a lockout after too many failed logins
  router.post("/users/:id/unlock", (req, res) => {
    const id = v.id(req.params.id);
    if (!id || !db.prepare("SELECT 1 FROM users WHERE id = ?").get(id)) return res.status(404).json({ error: "User not found." });
    db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").run(id);
    audit(db, req, "admin.user_unlocked", "user", id, null);
    res.json({ message: "Account unlocked." });
  });

  // POST /api/admin/users/:id/reset-mfa — user lost their phone: they enrol again at next login
  router.post("/users/:id/reset-mfa", (req, res) => {
    const id = v.id(req.params.id);
    if (!id || id === req.user.id || !db.prepare("SELECT 1 FROM users WHERE id = ?").get(id)) return res.status(404).json({ error: "User not found." });
    db.prepare("UPDATE users SET mfa_enabled = 0, mfa_secret_enc = NULL, token_version = token_version + 1 WHERE id = ?").run(id);
    audit(db, req, "admin.mfa_reset", "user", id, null);
    notify(db, id, "Your two-factor authentication was reset by an administrator. Set it up again at your next login.", null);
    res.json({ message: "Two-factor authentication reset. The user will set it up again at next login." });
  });

  /* ---------- job approval ---------- */
  router.get("/jobs", (req, res) => {
    const status = req.query.status || "pending";
    if (!["pending", "active", "rejected", "removed", "withdrawn"].includes(status)) return res.status(400).json({ error: "Unknown status." });
    const rows = db.prepare("SELECT j.*, u.name AS poster FROM jobs j LEFT JOIN users u ON u.id = j.posted_by WHERE j.status = ? ORDER BY j.id DESC").all(status);
    res.json({ jobs: rows.map((j) => ({ id: j.id, title: j.title, company: j.company, category: j.category, type: j.type, location: j.location,
      deadline: j.deadline, blurb: j.blurb, responsibilities: JSON.parse(j.responsibilities), salaryMin: j.salary_min, salaryMax: j.salary_max,
      postedBy: j.poster || "—", status: j.status, reviewNote: j.review_note || "", createdAt: j.created_at, updatedAt: j.updated_at })) });
  });
  function review(req, res, approve) {
    const id = v.id(req.params.id);
    const j = id ? db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) : null;
    if (!j) return res.status(404).json({ error: "Job not found." });
    if (j.status !== "pending") return res.status(409).json({ error: "Only pending jobs can be reviewed." });
    const note = v.text(req.body && req.body.reason, "Reason", 5, 300, !approve);
    if (note.error) return res.status(400).json({ error: note.error, fields: { reason: note.error } });
    db.prepare("UPDATE jobs SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(approve ? "active" : "rejected", note.value || null, req.user.id, id);
    audit(db, req, approve ? "job.approved" : "job.rejected", "job", id, { title: j.title, company: j.company });
    notify(db, j.posted_by, approve ? "Your job “" + j.title + "” was approved and is now public."
      : "Your job “" + j.title + "” was not approved: " + note.value, "post-job.html");
    res.json({ message: approve ? "Job approved and published." : "Job rejected. The recruiter was told why." });
  }
  router.post("/jobs/:id/approve", (req, res) => review(req, res, true));
  router.post("/jobs/:id/reject", (req, res) => review(req, res, false));

  /* ---------- reported jobs ---------- */
  router.get("/reports", (req, res) => {
    const rows = db.prepare("SELECT r.*, j.title, j.company, j.status AS job_status, u.name AS reporter FROM job_reports r JOIN jobs j ON j.id = r.job_id " +
      "JOIN users u ON u.id = r.reporter_id ORDER BY (r.status = 'Open') DESC, r.id DESC").all();
    res.json({ reports: rows.map((r) => ({ id: r.id, jobId: r.job_id, jobTitle: r.title, company: r.company, jobStatus: r.job_status,
      reporter: r.reporter, reason: r.reason, details: r.details || "", status: r.status, createdAt: r.created_at })) });
  });
  router.post("/reports/:id/resolve", (req, res) => {
    const id = v.id(req.params.id);
    const r = id ? db.prepare("SELECT r.*, j.title, j.posted_by FROM job_reports r JOIN jobs j ON j.id = r.job_id WHERE r.id = ?").get(id) : null;
    if (!r) return res.status(404).json({ error: "Report not found." });
    if (r.status !== "Open") return res.status(409).json({ error: "This report was already handled." });
    const action = req.body && req.body.action;
    if (action !== "dismiss" && action !== "remove") return res.status(400).json({ error: "Choose dismiss or remove." });
    db.transaction(() => {
      if (action === "remove") {
        db.prepare("UPDATE jobs SET status = 'removed', review_note = 'Removed after a report: ' || ?, reviewed_by = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(r.reason, req.user.id, r.job_id);
        db.prepare("UPDATE job_reports SET status = 'Job removed', handled_by = ?, handled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE job_id = ? AND status = 'Open'").run(req.user.id, r.job_id);
      } else {
        db.prepare("UPDATE job_reports SET status = 'Dismissed', handled_by = ?, handled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(req.user.id, id);
      }
    })();
    audit(db, req, action === "remove" ? "job.removed" : "report.dismissed", "job", r.job_id, { reportId: id, reason: r.reason });
    notify(db, r.reporter_id, "Your report about “" + r.title + "” was reviewed: " + (action === "remove" ? "the job was removed." : "no action was needed."), null);
    if (action === "remove") notify(db, r.posted_by, "Your job “" + r.title + "” was removed by an administrator after a report (" + r.reason + ").", "post-job.html");
    res.json({ message: action === "remove" ? "Job removed from the site." : "Report dismissed." });
  });

  /* ---------- audit log ---------- */
  router.get("/audit", (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    let sql = "SELECT l.*, u.name AS actor_name FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id WHERE 1=1"; const args = [];
    if (typeof req.query.action === "string" && req.query.action) {
      if (!/^[a-z_.]{2,40}$/.test(req.query.action)) return res.status(400).json({ error: "Invalid action filter." });
      sql += " AND l.action LIKE ?"; args.push(req.query.action + "%");
    }
    const total = db.prepare(sql.replace("SELECT l.*, u.name AS actor_name", "SELECT COUNT(*) n")).get(...args).n;
    const rows = db.prepare(sql + " ORDER BY l.id DESC LIMIT ? OFFSET ?").all(...args, limit, offset);
    res.json({ total, entries: rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor_name || (r.actor_id ? "#" + r.actor_id : "—"), role: r.actor_role || "",
      action: r.action, target: (r.target_type || "") + (r.target_id ? " " + r.target_id : ""), details: r.details || "", ip: r.ip || "", hash: r.hash.slice(0, 12) })) });
  });
  router.get("/audit/verify", (req, res) => {
    const result = verify(db);
    audit(db, req, "audit.verified", "audit_log", null, { ok: result.ok, entries: result.count });
    res.json(result);
  });

  return router;
};
