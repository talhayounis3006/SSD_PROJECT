"use strict";
/* Application Management (apply, CV, tracking, shortlisting) */
const express = require("express");
const v = require("../validate");
const sec = require("../security");
const { requireRole } = require("../middleware");
const { sendCv, issueLink } = require("./profile");
const { audit } = require("../audit");
const { notify, notifyRole } = require("../notify");

function maskEmail(email) {
  const parts = String(email).split("@");
  return parts.length === 2 ? parts[0].slice(0, 1) + "***@" + parts[1] : "hidden";
}
// separation of duties: recruiters shortlist / reject early; only HR makes final decisions
const RECRUITER_MOVES = { Submitted: ["Shortlisted", "Rejected"], Shortlisted: ["Rejected"] };
const HR_ONLY = ["Selected", "Offered", "Hired", "Declined"];
const today = () => new Date().toISOString().slice(0, 10);

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  const BASE = "SELECT a.id, a.ref, a.status, a.created_at, a.job_id, a.applicant_id, j.title AS job_title, j.company, " +
    "u.name AS applicant_name, u.email AS applicant_email, u.phone_enc AS applicant_phone_enc, " +
    "(c.user_id IS NOT NULL) AS has_cv " +
    "FROM applications a JOIN jobs j ON j.id = a.job_id JOIN users u ON u.id = a.applicant_id " +
    "LEFT JOIN cv_files c ON c.user_id = a.applicant_id ";
  const historyOf = db.prepare("SELECT status, note, changed_at FROM application_history WHERE application_id = ? ORDER BY id ASC");
  const interviewsOf = db.prepare("SELECT i.*, u.name AS interviewer_name, e.submitted AS eval_submitted FROM interviews i " +
    "JOIN users u ON u.id = i.interviewer_id LEFT JOIN evaluations e ON e.interview_id = i.id WHERE i.application_id = ? ORDER BY i.scheduled_at ASC");
  const offerOf = db.prepare("SELECT * FROM offers WHERE application_id = ? ORDER BY id DESC LIMIT 1");

  function scope(user) {
    switch (user.role) {
      case "Applicant": return { where: "a.applicant_id = ?", arg: user.id };
      case "Recruiter":
      case "HR Manager": return { where: "j.company = ?", arg: user.company };
      case "Interviewer": return { where: "EXISTS (SELECT 1 FROM interviews i WHERE i.application_id = a.id AND i.interviewer_id = ? AND i.status != 'Cancelled')", arg: user.id };
      default: return null;
    }
  }
  function noScope(req, res, next) {
    if (!scope(req.user)) return res.status(403).json({ error: "Access denied: your role does not handle applications." });
    next();
  }

  function offerJson(o) {
    return o ? { id: o.id, status: o.status, salary: Number(sec.decrypt(o.salary_enc)), startDate: o.start_date, expiresOn: o.expires_on, notes: o.notes || "", issuedAt: o.issued_at } : null;
  }

  function toJson(row, viewer) {
    const out = {
      id: row.id, ref: row.ref, jobId: row.job_id, jobTitle: row.job_title, company: row.company,
      status: row.status, appliedAt: row.created_at,
      history: historyOf.all(row.id).map((h) => ({ status: h.status, note: h.note || "", at: h.changed_at }))
    };
    const ivs = interviewsOf.all(row.id);
    if (viewer.role === "Applicant") {
      out.interviews = ivs.map((i) => ({ scheduledAt: i.scheduled_at, mode: i.mode, location: i.location, status: i.status }));
      const o = offerOf.get(row.id);
      out.offer = o && o.status !== "Withdrawn" ? offerJson(o) : null;
      return out;
    }
    out.applicantName = row.applicant_name;
    out.hasCv = !!row.has_cv;
    if (viewer.role === "Interviewer") {         
      out.interviews = ivs.filter((i) => i.interviewer_id === viewer.id).map((i) => ({ id: i.id, scheduledAt: i.scheduled_at, mode: i.mode, location: i.location, status: i.status }));
      return out;
    }
    out.applicantEmail = maskEmail(row.applicant_email);
    out.phone = sec.decrypt(row.applicant_phone_enc) || "";
    out.interviews = ivs.map((i) => ({ id: i.id, interviewer: i.interviewer_name, scheduledAt: i.scheduled_at, mode: i.mode,
      location: i.location, status: i.status, evaluationSubmitted: !!i.eval_submitted }));
    if (viewer.role === "Recruiter") out.allowedMoves = RECRUITER_MOVES[row.status] || [];
    if (viewer.role === "HR Manager") out.offer = offerJson(offerOf.get(row.id));
    return out;
  }

  function addHistory(appId, status, userId, note) {
    db.prepare("INSERT INTO application_history (application_id, status, changed_by, note) VALUES (?, ?, ?, ?)").run(appId, status, userId, note || null);
  }

  // GET /api/applications[?status=Shortlisted]
  router.get("/", noScope, (req, res) => {
    const s = scope(req.user);
    let sql = BASE + "WHERE " + s.where; const args = [s.arg];
    if (req.query.status !== undefined) {
      if (typeof req.query.status !== "string" || v.STATUSES.indexOf(req.query.status) === -1) return res.status(400).json({ error: "Invalid status filter." });
      sql += " AND a.status = ?"; args.push(req.query.status);
    }
    const rows = db.prepare(sql + " ORDER BY a.id DESC").all(...args);
    res.json({ applications: rows.map((r) => toJson(r, req.user)) });
  });

  // GET /api/applications/:ref — look one up by reference number (inside the caller's scope)
  router.get("/:ref", noScope, (req, res) => {
    const ref = String(req.params.ref).toUpperCase();
    if (!v.REF.test(ref)) return res.status(400).json({ error: "Reference numbers look like SH-1001." });
    const s = scope(req.user);
    const row = db.prepare(BASE + "WHERE a.ref = ? AND " + s.where).get(ref, s.arg);
    // same answer whether it does not exist or belongs to someone else
    if (!row) return res.status(404).json({ error: "No application with that reference was found in your account." });
    res.json({ application: toJson(row, req.user) });
  });

  // POST /api/applications — applicant applies to a job (INSERT)
  router.post("/", requireRole("Applicant"), (req, res) => {
    const jobId = req.body && req.body.jobId;
    if (!Number.isInteger(jobId) || jobId < 1) return res.status(400).json({ error: "Invalid job." });
    const job = db.prepare("SELECT id, title, company, deadline FROM jobs WHERE id = ? AND status = 'active'").get(jobId);
    if (!job) return res.status(404).json({ error: "That job is no longer available." });
    if (job.deadline && job.deadline < today()) return res.status(410).json({ error: "The application deadline for this job has passed." });
    if (!db.prepare("SELECT 1 FROM cv_files WHERE user_id = ?").get(req.user.id)) {
      return res.status(409).json({ error: "Your CV must be attached to your profile before you can apply for a job.", code: "CV_REQUIRED" });
    }
    if (db.prepare("SELECT 1 FROM applications WHERE applicant_id = ? AND job_id = ?").get(req.user.id, jobId)) {
      return res.status(409).json({ error: "You've already applied to this role." });
    }
    const ref = db.transaction(() => {
      const info = db.prepare("INSERT INTO applications (applicant_id, job_id) VALUES (?, ?)").run(req.user.id, jobId);
      const r = "SH-" + (1000 + Number(info.lastInsertRowid));
      db.prepare("UPDATE applications SET ref = ? WHERE id = ?").run(r, info.lastInsertRowid);
      addHistory(info.lastInsertRowid, "Submitted", req.user.id);
      return r;
    })();
    audit(db, req, "application.submitted", "application", ref, { jobId });
    notifyRole(db, "Recruiter", job.company, "New application " + ref + " for " + job.title + ".", "track-applications.html?ref=" + ref);
    notify(db, req.user.id, "Application " + ref + " for " + job.title + " was submitted.", "track-applications.html?ref=" + ref);
    res.status(201).json({ ref });
  });

  /* Who may open an application's CV: recruiter / HR of the company, or an assigned interviewer. */
  function cvRowFor(req) {
    const id = v.id(req.params.id);
    if (!id) return { status: 400, error: "Invalid application id." };
    if (!["Recruiter", "HR Manager", "Interviewer"].includes(req.user.role)) return { status: 403, error: "Access denied: your role is not allowed to do this." };
    const s = scope(req.user);
    const row = db.prepare(BASE + "WHERE a.id = ? AND " + s.where).get(id, s.arg);
    if (!row) return { status: 404, error: "Application not found." };   // same answer for other companies
    return { row, cv: db.prepare("SELECT * FROM cv_files WHERE user_id = ?").get(row.applicant_id) };
  }
  router.get("/:id/cv", (req, res) => {
    const r = cvRowFor(req);
    if (r.error) return res.status(r.status).json({ error: r.error });
    audit(db, req, "cv.viewed", "application", r.row.ref, null);
    sendCv(res, r.cv);
  });
  router.post("/:id/cv/link", (req, res) => {
    const r = cvRowFor(req);
    if (r.error) return res.status(r.status).json({ error: r.error });
    if (!r.cv) return res.status(404).json({ error: "No CV is attached to this profile." });
    audit(db, req, "cv.viewed", "application", r.row.ref, null);
    res.json({ url: issueLink(r.cv) });
  });

  // PATCH /api/applications/:id/status — RECRUITER, own company, early stages only
  router.patch("/:id/status", requireRole("Recruiter"), (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid application id." });
    const status = req.body && req.body.status;
    if (typeof status !== "string" || v.STATUSES.indexOf(status) === -1) return res.status(400).json({ error: "Invalid status value." });
    const row = db.prepare(BASE + "WHERE a.id = ?").get(id);
    if (!row) return res.status(404).json({ error: "Application not found." });
    if (row.company !== req.user.company) {
      return res.status(403).json({ error: "Access denied: you can only manage applicants for your own company's postings." });
    }
    if (HR_ONLY.includes(status)) return res.status(403).json({ error: "Only an HR Manager can make final hiring decisions." });
    if (status === "Interview") return res.status(409).json({ error: "Schedule an interview instead — the status changes automatically." });
    if (row.status !== status) {
      if (!(RECRUITER_MOVES[row.status] || []).includes(status)) {
        return res.status(409).json({ error: "An application in “" + row.status + "” cannot be moved to “" + status + "” by a recruiter." });
      }
      db.transaction(() => {
        db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(status, row.id);
        addHistory(row.id, status, req.user.id);
      })();
      audit(db, req, "application.status_changed", "application", row.ref, { from: row.status, to: status });
      notify(db, row.applicant_id, "Your application " + row.ref + " for " + row.job_title + " is now: " + status + ".", "track-applications.html?ref=" + row.ref);
    }
    const fresh = db.prepare(BASE + "WHERE a.id = ?").get(row.id);
    res.json({ application: toJson(fresh, req.user), message: "Status updated to “" + status + "”." });
  });

  // POST /api/applications/:id/offer — APPLICANT accepts or declines their own offer
  router.post("/:id/offer", requireRole("Applicant"), (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid application id." });
    const decision = req.body && req.body.decision;
    if (decision !== "accept" && decision !== "decline") return res.status(400).json({ error: "Choose accept or decline." });
    const row = db.prepare(BASE + "WHERE a.id = ? AND a.applicant_id = ?").get(id, req.user.id);
    if (!row) return res.status(404).json({ error: "Application not found." });
    const offer = offerOf.get(id);
    if (!offer || offer.status !== "Issued") return res.status(409).json({ error: "There is no open offer for this application." });
    if (offer.expires_on < today()) return res.status(410).json({ error: "This offer expired on " + offer.expires_on + "." });
    const accept = decision === "accept";
    db.transaction(() => {
      db.prepare("UPDATE offers SET status = ?, responded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(accept ? "Accepted" : "Declined", offer.id);
      db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(accept ? "Hired" : "Declined", id);
      addHistory(id, accept ? "Hired" : "Declined", req.user.id, accept ? "Offer accepted" : "Offer declined");
    })();
    audit(db, req, accept ? "offer.accepted" : "offer.declined", "application", row.ref, { offerId: offer.id });
    const msg = row.applicant_name + " " + (accept ? "accepted" : "declined") + " the offer for " + row.job_title + " (" + row.ref + ").";
    notifyRole(db, "HR Manager", row.company, msg, "hr-dashboard.html");
    notifyRole(db, "Recruiter", row.company, msg, "track-applications.html?ref=" + row.ref);
    res.json({ message: accept ? "Congratulations — you accepted the offer." : "You declined the offer." });
  });

  return router;
};
module.exports.RECRUITER_MOVES = RECRUITER_MOVES;
