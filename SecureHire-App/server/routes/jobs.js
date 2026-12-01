"use strict";
/* Job Posting & Search */
const express = require("express");
const v = require("../validate");
const { requireRole } = require("../middleware");
const { audit } = require("../audit");
const { notify, notifyRole } = require("../notify");

const MAX_OPEN_POSTS = 5;
const REPORT_REASONS = ["Fake or scam job", "Asks applicants for payment", "Misleading information", "Offensive content", "Other"];
const today = () => new Date().toISOString().slice(0, 10);

function toJson(row, viewerId, full) {
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const out = {
    id: row.id, title: row.title, company: row.company, category: row.category, type: row.type, location: row.location,
    blurb: row.blurb, responsibilities: JSON.parse(row.responsibilities), deadline: row.deadline,
    salary: row.salary_min != null ? fmt(row.salary_min) + " – " + fmt(row.salary_max) : "",
    postedAt: row.created_at, mine: viewerId != null && row.posted_by === viewerId
  };
  if (full) {
    out.status = row.status; out.reviewNote = row.review_note || ""; out.updatedAt = row.updated_at;
    out.salaryMin = row.salary_min; out.salaryMax = row.salary_max;
  }
  return out;
}

module.exports = function (db, authenticate) {
  const router = express.Router();

  // GET /api/jobs[?q=&category=&location=] — public: approved, open jobs only
  router.get("/", (req, res) => {
    let sql = "SELECT * FROM jobs WHERE status = 'active' AND (deadline IS NULL OR deadline >= ?)";
    const args = [today()];
    const q = typeof req.query.q === "string" ? v.clean(req.query.q).slice(0, 60) : "";
    if (q) { sql += " AND (title LIKE ? ESCAPE '\\' OR company LIKE ? ESCAPE '\\')"; const like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%"; args.push(like, like); }
    if (typeof req.query.category === "string" && req.query.category) {
      if (!v.CATEGORIES.includes(req.query.category)) return res.status(400).json({ error: "Unknown category." });
      sql += " AND category = ?"; args.push(req.query.category);
    }
    if (typeof req.query.location === "string" && req.query.location) {
      if (!v.LOCATIONS.includes(req.query.location)) return res.status(400).json({ error: "Unknown location." });
      sql += " AND location = ?"; args.push(req.query.location);
    }
    res.json({ jobs: db.prepare(sql + " ORDER BY id ASC").all(...args).map((r) => toJson(r, null)) });
  });

  // GET /api/jobs/mine — recruiter: every posting of their company, with approval status
  router.get("/mine", authenticate, requireRole("Recruiter"), (req, res) => {
    const rows = db.prepare("SELECT * FROM jobs WHERE company = ? AND status IN ('pending','active','rejected') ORDER BY id DESC").all(req.user.company);
    res.json({ jobs: rows.map((r) => toJson(r, req.user.id, true)) });
  });

  function validateAndCheck(req, res, excludeId) {
    const r = v.jobInput(req.body);
    if (r.fields) { res.status(400).json({ error: "Not saved — please fix the highlighted fields.", fields: r.fields }); return null; }
    const dup = db.prepare("SELECT 1 FROM jobs WHERE status IN ('pending','active') AND company = ? AND location = ? AND lower(title) = lower(?) AND id != ?")
      .get(req.user.company, r.values.location, r.values.title, excludeId || 0);
    if (dup) { res.status(409).json({ error: "Not saved — duplicate posting.", fields: { title: "Your company already has this role listed in " + r.values.location + "." } }); return null; }
    return r.values;
  }

  // POST /api/jobs — recruiter submits a job (waits for admin approval)
  router.post("/", authenticate, requireRole("Recruiter"), (req, res) => {
    const open = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('pending','active') AND posted_by = ?").get(req.user.id).n;
    if (open >= MAX_OPEN_POSTS) return res.status(409).json({ error: "Posting limit reached (" + MAX_OPEN_POSTS + " open or pending). Withdraw an old posting first." });
    const j = validateAndCheck(req, res);
    if (!j) return;
    // company and owner come from the verified token's user record, never from the request body
    const info = db.prepare(
      "INSERT INTO jobs (title, company, category, type, location, blurb, responsibilities, deadline, salary_min, salary_max, posted_by, status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')"
    ).run(j.title, req.user.company, j.category, j.type, j.location, j.blurb, JSON.stringify(j.responsibilities),
      j.deadline, j.salary ? j.salary.min : null, j.salary ? j.salary.max : null, req.user.id);
    audit(db, req, "job.created", "job", info.lastInsertRowid, { title: j.title });
    notifyRole(db, "Admin", null, "Job waiting for approval: " + j.title + " (" + req.user.company + ").", "admin-dashboard.html#jobs");
    const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(info.lastInsertRowid);
    res.status(201).json({ job: toJson(row, req.user.id, true), message: "Submitted for approval. It will be public once an administrator approves it." });
  });

  // PUT /api/jobs/:id — recruiter edits their OWN posting; it goes back to the approval queue
  router.put("/:id", authenticate, requireRole("Recruiter"), (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid job id." });
    const row = db.prepare("SELECT * FROM jobs WHERE id = ? AND status IN ('pending','active','rejected')").get(id);
    if (!row) return res.status(404).json({ error: "Job not found." });
    if (row.posted_by !== req.user.id) return res.status(403).json({ error: "You can only edit your own postings." });
    const j = validateAndCheck(req, res, id);
    if (!j) return;
    db.prepare("UPDATE jobs SET title=?, category=?, type=?, location=?, blurb=?, responsibilities=?, deadline=?, salary_min=?, salary_max=?, " +
      "status='pending', review_note=NULL, reviewed_by=NULL, reviewed_at=NULL, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(j.title, j.category, j.type, j.location, j.blurb, JSON.stringify(j.responsibilities), j.deadline,
        j.salary ? j.salary.min : null, j.salary ? j.salary.max : null, id);
    audit(db, req, "job.edited", "job", id, { title: j.title, previousStatus: row.status });
    notifyRole(db, "Admin", null, "Edited job waiting for approval: " + j.title + " (" + req.user.company + ").", "admin-dashboard.html#jobs");
    res.json({ job: toJson(db.prepare("SELECT * FROM jobs WHERE id = ?").get(id), req.user.id, true), message: "Changes saved and sent for approval again." });
  });

  // DELETE /api/jobs/:id — recruiter withdraws THEIR OWN posting
  router.delete("/:id", authenticate, requireRole("Recruiter"), (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid job id." });
    const row = db.prepare("SELECT * FROM jobs WHERE id = ? AND status IN ('pending','active','rejected')").get(id);
    if (!row) return res.status(404).json({ error: "Job not found." });
    if (row.posted_by !== req.user.id) return res.status(403).json({ error: "You can only withdraw your own postings." });
    db.prepare("UPDATE jobs SET status = 'withdrawn', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(id);
    audit(db, req, "job.withdrawn", "job", id, { title: row.title });
    res.json({ ok: true });
  });

  // POST /api/jobs/:id/report — any logged-in user flags a suspicious posting for the Admin
  router.post("/:id/report", authenticate, (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid job id." });
    const job = db.prepare("SELECT * FROM jobs WHERE id = ? AND status = 'active'").get(id);
    if (!job) return res.status(404).json({ error: "Job not found." });
    if (req.user.company && req.user.company === job.company) return res.status(403).json({ error: "You cannot report your own company's posting." });
    const reason = req.body && req.body.reason;
    if (!REPORT_REASONS.includes(reason)) return res.status(400).json({ error: "Choose a reason.", fields: { reason: "Choose a reason." } });
    const d = v.text(req.body.details, "Details", 10, 300, reason === "Other");
    if (d.error) return res.status(400).json({ error: d.error, fields: { details: d.error } });
    if (db.prepare("SELECT 1 FROM job_reports WHERE job_id = ? AND reporter_id = ?").get(id, req.user.id)) {
      return res.status(409).json({ error: "You have already reported this job. The administrator will review it." });
    }
    const info = db.prepare("INSERT INTO job_reports (job_id, reporter_id, reason, details) VALUES (?, ?, ?, ?)").run(id, req.user.id, reason, d.value || null);
    audit(db, req, "job.reported", "job", id, { reportId: Number(info.lastInsertRowid), reason });
    notifyRole(db, "Admin", null, "A job was reported (" + reason + "): " + job.title + " — " + job.company + ".", "admin-dashboard.html#reports");
    notify(db, req.user.id, "Thank you — your report about “" + job.title + "” was sent to the administrator.", null);
    res.status(201).json({ message: "Report sent. An administrator will review this job." });
  });

  return router;
};
module.exports.REPORT_REASONS = REPORT_REASONS;
module.exports.toJson = toJson;
