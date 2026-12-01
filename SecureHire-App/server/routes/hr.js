"use strict";
/* HR Dashboard & Hiring Decisions (HR Manager, own company only) */
const express = require("express");
const v = require("../validate");
const sec = require("../security");
const { requireRole } = require("../middleware");
const { audit } = require("../audit");
const { notify, notifyRole } = require("../notify");
const { evaluationHash } = require("./interviews");
const { issueDownload } = require("./profile");

/* Spreadsheet formula injection: a cell starting with = + - @ (or tab/CR) is run as a formula by Excel. */
function csvCell(value) {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate, requireRole("HR Manager"));

  const APP = "SELECT a.*, j.title AS job_title, j.company, u.name AS applicant_name FROM applications a " +
    "JOIN jobs j ON j.id = a.job_id JOIN users u ON u.id = a.applicant_id ";
  const ownApp = (req) => {
    const id = v.id(req.params.id);
    return id ? db.prepare(APP + "WHERE a.id = ? AND j.company = ?").get(id, req.user.company) : null;
  };
  const history = (appId, status, userId, note) =>
    db.prepare("INSERT INTO application_history (application_id, status, changed_by, note) VALUES (?, ?, ?, ?)").run(appId, status, userId, note || null);

  // GET /api/hr/candidates — candidates at or after the interview stage, with scorecards
  router.get("/candidates", (req, res) => {
    const apps = db.prepare(APP + "WHERE j.company = ? AND a.status IN ('Interview','Selected','Offered','Hired','Declined') ORDER BY a.id DESC").all(req.user.company);
    const evals = db.prepare("SELECT e.*, i.scheduled_at, i.mode, u.name AS interviewer FROM evaluations e JOIN interviews i ON i.id = e.interview_id " +
      "JOIN users u ON u.id = e.interviewer_id WHERE i.application_id = ? AND e.submitted = 1 ORDER BY e.submitted_at");
    const pending = db.prepare("SELECT COUNT(*) n FROM interviews i LEFT JOIN evaluations e ON e.interview_id = i.id WHERE i.application_id = ? AND i.status = 'Scheduled' AND (e.submitted IS NULL OR e.submitted = 0)");
    const offer = db.prepare("SELECT * FROM offers WHERE application_id = ? ORDER BY id DESC LIMIT 1");
    res.json({ candidates: apps.map((a) => {
      const es = evals.all(a.id).map((e) => {
        const scores = [e.technical, e.communication, e.problem_solving, e.culture_fit];
        return { interviewer: e.interviewer, scheduledAt: e.scheduled_at, mode: e.mode, technical: e.technical, communication: e.communication,
          problemSolving: e.problem_solving, cultureFit: e.culture_fit, average: Math.round(scores.reduce((x, y) => x + y, 0) / 4 * 10) / 10,
          recommendation: e.recommendation, comments: e.comments, submittedAt: e.submitted_at,
          integrityOk: evaluationHash(e) === e.integrity_hash };     
      });
      const o = offer.get(a.id);
      return { id: a.id, ref: a.ref, jobTitle: a.job_title, applicantName: a.applicant_name, status: a.status, appliedAt: a.created_at,
        evaluations: es, pendingInterviews: pending.get(a.id).n,
        average: es.length ? Math.round(es.reduce((x, e) => x + e.average, 0) / es.length * 10) / 10 : null,
        offer: o ? { id: o.id, status: o.status, salary: Number(sec.decrypt(o.salary_enc)), startDate: o.start_date, expiresOn: o.expires_on, notes: o.notes || "" } : null };
    }) });
  });

  // POST /api/hr/applications/:id/decision — final selection after interview feedback
  router.post("/applications/:id/decision", (req, res) => {
    const a = ownApp(req);
    if (!a) return res.status(404).json({ error: "Application not found." });
    const decision = req.body && req.body.decision;
    if (decision !== "Selected" && decision !== "Rejected") return res.status(400).json({ error: "Choose Selected or Rejected." });
    const note = v.text(req.body.note, "Note", 5, 300, decision === "Rejected");
    if (note.error) return res.status(400).json({ error: note.error, fields: { note: note.error } });
    if (a.status !== "Interview") return res.status(409).json({ error: "A decision can only be made for candidates at the interview stage." });
    const submitted = db.prepare("SELECT COUNT(*) n FROM evaluations e JOIN interviews i ON i.id = e.interview_id WHERE i.application_id = ? AND e.submitted = 1").get(a.id).n;
    if (!submitted) return res.status(409).json({ error: "Wait for at least one submitted interview scorecard before deciding." });
    db.transaction(() => {
      db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(decision, a.id);
      history(a.id, decision, req.user.id, note.value);
    })();
    audit(db, req, "hiring.decision", "application", a.ref, { decision });
    notify(db, a.applicant_id, decision === "Selected"
      ? "Good news: you were selected for " + a.job_title + " (" + a.ref + "). An offer will follow."
      : "Your application " + a.ref + " for " + a.job_title + " was not taken forward after the interview.", "track-applications.html?ref=" + a.ref);
    notifyRole(db, "Recruiter", a.company, "HR decision for " + a.applicant_name + " (" + a.ref + "): " + decision + ".", "track-applications.html?ref=" + a.ref);
    res.json({ message: "Decision recorded: " + decision + "." });
  });

  // POST /api/hr/applications/:id/offer — issue an offer to a selected candidate
  router.post("/applications/:id/offer", (req, res) => {
    const a = ownApp(req);
    if (!a) return res.status(404).json({ error: "Application not found." });
    if (a.status !== "Selected") return res.status(409).json({ error: "Offers can only be issued to selected candidates." });
    const b = req.body || {};
    const fields = {};
    const salary = typeof b.salary === "string" && /^\d{1,9}$/.test(b.salary.trim()) ? parseInt(b.salary, 10) : (Number.isInteger(b.salary) ? b.salary : NaN);
    if (!Number.isInteger(salary) || salary < 10000 || salary > 5000000) fields.salary = "Monthly salary must be PKR 10,000 – 5,000,000 (whole number).";
    const start = v.dateIn(b.startDate, "Start date", 1, 365);
    if (start.error) fields.startDate = start.error;
    const exp = v.dateIn(b.expiresOn, "Offer expiry", 0, 60);
    if (exp.error) fields.expiresOn = exp.error;
    else if (!start.error && exp.value > start.value) fields.expiresOn = "The offer must expire before the start date.";
    const notes = v.text(b.notes, "Notes", 5, 300, false);
    if (notes.error) fields.notes = notes.error;
    if (Object.keys(fields).length) return res.status(400).json({ error: "Please fix the highlighted fields.", fields });
    if (db.prepare("SELECT 1 FROM offers WHERE application_id = ? AND status IN ('Issued','Accepted')").get(a.id)) {
      return res.status(409).json({ error: "This candidate already has an open offer." });
    }
    const id = db.transaction(() => {
      const info = db.prepare("INSERT INTO offers (application_id, salary_enc, start_date, expires_on, notes, issued_by) VALUES (?,?,?,?,?,?)")
        .run(a.id, sec.encrypt(String(salary)), start.value, exp.value, notes.value || null, req.user.id);
      db.prepare("UPDATE applications SET status = 'Offered' WHERE id = ?").run(a.id);
      history(a.id, "Offered", req.user.id, "Offer issued");
      return info.lastInsertRowid;
    })();
    audit(db, req, "offer.issued", "application", a.ref, { offerId: Number(id) });   // salary is NOT written to the log
    notify(db, a.applicant_id, "You have a job offer for " + a.job_title + " (" + a.ref + "). Please respond by " + exp.value + ".", "applicant-dashboard.html#offers");
    res.status(201).json({ message: "Offer issued. The candidate was notified." });
  });

  // POST /api/hr/offers/:id/withdraw
  router.post("/offers/:id/withdraw", (req, res) => {
    const id = v.id(req.params.id);
    const o = id ? db.prepare("SELECT o.*, a.ref, a.applicant_id, j.company, j.title FROM offers o JOIN applications a ON a.id = o.application_id JOIN jobs j ON j.id = a.job_id WHERE o.id = ?").get(id) : null;
    if (!o || o.company !== req.user.company) return res.status(404).json({ error: "Offer not found." });
    if (o.status !== "Issued") return res.status(409).json({ error: "Only open offers can be withdrawn." });
    db.transaction(() => {
      db.prepare("UPDATE offers SET status = 'Withdrawn' WHERE id = ?").run(id);
      db.prepare("UPDATE applications SET status = 'Selected' WHERE id = ?").run(o.application_id);
      history(o.application_id, "Selected", req.user.id, "Offer withdrawn");
    })();
    audit(db, req, "offer.withdrawn", "application", o.ref, { offerId: id });
    notify(db, o.applicant_id, "The offer for " + o.title + " (" + o.ref + ") was withdrawn. HR will contact you.", "applicant-dashboard.html#offers");
    res.json({ message: "Offer withdrawn." });
  });

  function reportData(company) {
    const statuses = db.prepare("SELECT a.status, COUNT(*) n FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.company = ? GROUP BY a.status").all(company);
    const funnel = {}; v.STATUSES.forEach((s) => { funnel[s] = 0; }); statuses.forEach((r) => { funnel[r.status] = r.n; });
    const perJob = db.prepare("SELECT j.title, j.status AS job_status, COUNT(a.id) AS applications, SUM(a.status = 'Hired') AS hired " +
      "FROM jobs j LEFT JOIN applications a ON a.job_id = j.id WHERE j.company = ? AND j.status IN ('active','pending') GROUP BY j.id ORDER BY applications DESC").all(company);
    const hires = db.prepare("SELECT a.created_at, h.changed_at FROM applications a JOIN jobs j ON j.id = a.job_id " +
      "JOIN application_history h ON h.application_id = a.id AND h.status = 'Hired' WHERE j.company = ?").all(company);
    const days = hires.map((h) => (Date.parse(h.changed_at) - Date.parse(h.created_at)) / 864e5);
    const offers = db.prepare("SELECT o.status, COUNT(*) n FROM offers o JOIN applications a ON a.id = o.application_id JOIN jobs j ON j.id = a.job_id WHERE j.company = ? GROUP BY o.status").all(company);
    const iv = db.prepare("SELECT i.status, COUNT(*) n FROM interviews i JOIN applications a ON a.id = i.application_id JOIN jobs j ON j.id = a.job_id WHERE j.company = ? GROUP BY i.status").all(company);
    return { funnel, perJob: perJob.map((r) => ({ title: r.title, jobStatus: r.job_status, applications: r.applications, hired: r.hired || 0 })),
      averageDaysToHire: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length * 10) / 10 : null,
      offers: Object.fromEntries(offers.map((r) => [r.status, r.n])), interviews: Object.fromEntries(iv.map((r) => [r.status, r.n])) };
  }

  // GET /api/hr/reports — hiring funnel, per-job counts, time-to-hire
  router.get("/reports", (req, res) => res.json({ company: req.user.company, ...reportData(req.user.company) }));

  // POST /api/hr/reports/export — one-time link to a CSV of the company's applications
  router.post("/reports/export", (req, res) => {
    const rows = db.prepare(APP + "WHERE j.company = ? ORDER BY a.id").all(req.user.company);
    const last = db.prepare("SELECT MAX(changed_at) t FROM application_history WHERE application_id = ?");
    const lines = [["Reference", "Job", "Applicant", "Status", "Applied", "Last update"].map(csvCell).join(",")]
      .concat(rows.map((a) => [a.ref, a.job_title, a.applicant_name, a.status, a.created_at.slice(0, 10), (last.get(a.id).t || "").slice(0, 10)].map(csvCell).join(",")));
    const csv = "﻿" + lines.join("\r\n") + "\r\n";
    const name = "securehire-applications-" + new Date().toISOString().slice(0, 10) + ".csv";
    audit(db, req, "report.exported", "company", req.user.company, { rows: rows.length });
    res.json({ url: issueDownload((r) => {
      r.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"" + name + "\"", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      r.end(csv);
    }) });
  });

  return router;
};
module.exports.csvCell = csvCell;
