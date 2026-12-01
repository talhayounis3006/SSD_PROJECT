"use strict";
/* Interview Management  */
const express = require("express");
const v = require("../validate");
const sec = require("../security");
const { requireRole } = require("../middleware");
const { audit } = require("../audit");
const { notify, notifyRole } = require("../notify");

const MODES = ["On-site", "Video call", "Phone"];
const RECOMMENDATIONS = ["Strong hire", "Hire", "No hire", "Strong no hire"];
const SCORES = ["technical", "communication", "problemSolving", "cultureFit"];

/* The integrity hash covers exactly what HR relies on. */
function evaluationHash(e) {
  return sec.sha256(JSON.stringify([e.interview_id, e.interviewer_id, e.technical, e.communication, e.problem_solving, e.culture_fit, e.recommendation, e.comments, e.submitted_at]));
}

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  const LIST = "SELECT i.*, a.ref, a.status AS app_status, a.applicant_id, j.title AS job_title, j.company, u.name AS applicant_name, " +
    "iv.name AS interviewer_name, e.id AS eval_id, e.submitted AS eval_submitted " +
    "FROM interviews i JOIN applications a ON a.id = i.application_id JOIN jobs j ON j.id = a.job_id " +
    "JOIN users u ON u.id = a.applicant_id JOIN users iv ON iv.id = i.interviewer_id LEFT JOIN evaluations e ON e.interview_id = i.id ";
  const toJson = (r) => ({ id: r.id, applicationId: r.application_id, ref: r.ref, jobTitle: r.job_title, applicantName: r.applicant_name,
    interviewer: r.interviewer_name, scheduledAt: r.scheduled_at, mode: r.mode, location: r.location, status: r.status,
    evaluationSubmitted: !!r.eval_submitted, applicationStatus: r.app_status });

  // GET /api/interviews/interviewers — recruiter: interviewers of their company to choose from
  router.get("/interviewers", requireRole("Recruiter"), (req, res) => {
    res.json({ interviewers: db.prepare("SELECT id, name FROM users WHERE role = 'Interviewer' AND status = 'active' AND company = ? ORDER BY name").all(req.user.company) });
  });

  // GET /api/interviews — recruiter / HR: their company; interviewer: only their own assignments
  router.get("/", requireRole("Recruiter", "HR Manager", "Interviewer"), (req, res) => {
    const rows = req.user.role === "Interviewer"
      ? db.prepare(LIST + "WHERE i.interviewer_id = ? ORDER BY i.scheduled_at ASC").all(req.user.id)
      : db.prepare(LIST + "WHERE j.company = ? ORDER BY i.scheduled_at ASC").all(req.user.company);
    res.json({ interviews: rows.map(toJson) });
  });

  // POST /api/interviews — recruiter schedules an interview for a shortlisted candidate
  router.post("/", requireRole("Recruiter"), (req, res) => {
    const b = req.body || {};
    const fields = {};
    const appId = Number.isInteger(b.applicationId) ? b.applicationId : null;
    const ivId = Number.isInteger(b.interviewerId) ? b.interviewerId : null;
    if (!appId) fields.applicationId = "Choose a candidate.";
    if (!ivId) fields.interviewerId = "Choose an interviewer.";
    const when = typeof b.scheduledAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(b.scheduledAt) ? new Date(b.scheduledAt + ":00Z") : null;
    if (!when || isNaN(when)) fields.scheduledAt = "Choose a date and time.";
    else if (when.getTime() < Date.now() + 15 * 60000) fields.scheduledAt = "The interview must be at least 15 minutes in the future.";
    else if (when.getTime() > Date.now() + 180 * 864e5) fields.scheduledAt = "Schedule within the next 6 months.";
    if (!MODES.includes(b.mode)) fields.mode = "Choose how the interview happens.";
    const loc = v.text(b.location, "Location or link", 3, 120, true);
    if (loc.error) fields.location = loc.error;
    else if (b.mode === "Video call" && !/^https:\/\/[^\s<>"']+$/.test(loc.value)) fields.location = "Use an https:// meeting link for video calls.";
    if (Object.keys(fields).length) return res.status(400).json({ error: "Please fix the highlighted fields.", fields });

    const app = db.prepare("SELECT a.*, j.company, j.title FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?").get(appId);
    if (!app || app.company !== req.user.company) return res.status(404).json({ error: "Application not found." });
    if (!["Shortlisted", "Interview"].includes(app.status)) return res.status(409).json({ error: "Only shortlisted candidates can be invited to an interview." });
    const iv = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'Interviewer' AND status = 'active'").get(ivId);
    if (!iv || iv.company !== req.user.company) return res.status(400).json({ error: "Choose an interviewer from your company.", fields: { interviewerId: "Choose an interviewer from your company." } });

    const id = db.transaction(() => {
      const info = db.prepare("INSERT INTO interviews (application_id, interviewer_id, scheduled_at, mode, location, created_by) VALUES (?,?,?,?,?,?)")
        .run(appId, ivId, when.toISOString(), b.mode, loc.value, req.user.id);
      if (app.status !== "Interview") {
        db.prepare("UPDATE applications SET status = 'Interview' WHERE id = ?").run(appId);
        db.prepare("INSERT INTO application_history (application_id, status, changed_by, note) VALUES (?, 'Interview', ?, 'Interview scheduled')").run(appId, req.user.id);
      }
      return info.lastInsertRowid;
    })();
    audit(db, req, "interview.scheduled", "interview", id, { application: app.ref, interviewerId: ivId });
    const whenText = when.toISOString().slice(0, 16).replace("T", " ") + " UTC";
    notify(db, app.applicant_id, "Interview scheduled for " + app.title + " (" + app.ref + "): " + whenText + ", " + b.mode + ".", "track-applications.html?ref=" + app.ref);
    notify(db, ivId, "You were assigned to interview a candidate for " + app.title + " on " + whenText + ".", "interviewer-dashboard.html");
    res.status(201).json({ interview: toJson(db.prepare(LIST + "WHERE i.id = ?").get(id)), message: "Interview scheduled. The candidate and interviewer were notified." });
  });

  // POST /api/interviews/:id/cancel — recruiter, own company, before a scorecard is submitted
  router.post("/:id/cancel", requireRole("Recruiter"), (req, res) => {
    const id = v.id(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid interview id." });
    const r = db.prepare(LIST + "WHERE i.id = ?").get(id);
    if (!r || r.company !== req.user.company) return res.status(404).json({ error: "Interview not found." });
    if (r.status !== "Scheduled" || r.eval_submitted) return res.status(409).json({ error: "Only scheduled interviews without a submitted scorecard can be cancelled." });
    db.prepare("UPDATE interviews SET status = 'Cancelled' WHERE id = ?").run(id);
    audit(db, req, "interview.cancelled", "interview", id, { application: r.ref });
    notify(db, r.applicant_id, "Your interview for " + r.job_title + " (" + r.ref + ") was cancelled. The recruiter will contact you.", "track-applications.html?ref=" + r.ref);
    notify(db, r.interviewer_id, "Interview for " + r.job_title + " (" + r.ref + ") was cancelled.", "interviewer-dashboard.html");
    res.json({ message: "Interview cancelled." });
  });

  /* Interviewer may only touch interviews assigned to them. */
  function ownInterview(req, res) {
    const id = v.id(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid interview id." }); return null; }
    const r = db.prepare(LIST + "WHERE i.id = ?").get(id);
    // same 404 for "does not exist" and "assigned to someone else" (no information leak)
    if (!r || r.interviewer_id !== req.user.id) { res.status(404).json({ error: "Interview not found." }); return null; }
    return r;
  }

  // GET /api/interviews/:id/evaluation — interviewer: their scorecard (draft or submitted)
  router.get("/:id/evaluation", requireRole("Interviewer"), (req, res) => {
    const r = ownInterview(req, res);
    if (!r) return;
    const e = db.prepare("SELECT * FROM evaluations WHERE interview_id = ?").get(r.id);
    res.json({ interview: toJson(r), evaluation: e ? { technical: e.technical, communication: e.communication, problemSolving: e.problem_solving,
      cultureFit: e.culture_fit, recommendation: e.recommendation, comments: e.comments || "", submitted: !!e.submitted, submittedAt: e.submitted_at } : null });
  });

  // PUT /api/interviews/:id/evaluation — save a draft, or submit (final, locked)
  router.put("/:id/evaluation", requireRole("Interviewer"), (req, res) => {
    const r = ownInterview(req, res);
    if (!r) return;
    if (r.status === "Cancelled") return res.status(409).json({ error: "This interview was cancelled." });
    const existing = db.prepare("SELECT * FROM evaluations WHERE interview_id = ?").get(r.id);
    if (existing && existing.submitted) return res.status(409).json({ error: "This scorecard was submitted and is locked. It can no longer be changed." });

    const b = req.body || {};
    const submit = b.submit === true;
    const fields = {}; const val = {};
    SCORES.forEach((k) => {
      if (b[k] == null || b[k] === "") { if (submit) fields[k] = "Give a score from 1 to 5."; val[k] = null; }
      else if (!Number.isInteger(b[k]) || b[k] < 1 || b[k] > 5) fields[k] = "Give a score from 1 to 5.";
      else val[k] = b[k];
    });
    if (b.recommendation == null || b.recommendation === "") { if (submit) fields.recommendation = "Choose a recommendation."; val.recommendation = null; }
    else if (!RECOMMENDATIONS.includes(b.recommendation)) fields.recommendation = "Choose a recommendation.";
    else val.recommendation = b.recommendation;
    const c = v.text(b.comments, "Comments", submit ? 20 : 0, 1000, submit);
    if (c.error) fields.comments = c.error; else val.comments = c.value;
    if (Object.keys(fields).length) return res.status(400).json({ error: "Please fix the highlighted fields.", fields });

    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare("INSERT INTO evaluations (interview_id, interviewer_id, technical, communication, problem_solving, culture_fit, recommendation, comments, updated_at) " +
        "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(interview_id) DO UPDATE SET technical=excluded.technical, communication=excluded.communication, " +
        "problem_solving=excluded.problem_solving, culture_fit=excluded.culture_fit, recommendation=excluded.recommendation, comments=excluded.comments, updated_at=excluded.updated_at")
        .run(r.id, req.user.id, val.technical, val.communication, val.problemSolving, val.cultureFit, val.recommendation, val.comments, now);
      if (submit) {
        const e = db.prepare("SELECT * FROM evaluations WHERE interview_id = ?").get(r.id);
        e.submitted_at = now;
        db.prepare("UPDATE evaluations SET submitted = 1, submitted_at = ?, integrity_hash = ? WHERE id = ?").run(now, evaluationHash(e), e.id);
        db.prepare("UPDATE interviews SET status = 'Completed' WHERE id = ?").run(r.id);
      }
    })();
    if (submit) {
      const e = db.prepare("SELECT integrity_hash FROM evaluations WHERE interview_id = ?").get(r.id);
      audit(db, req, "evaluation.submitted", "interview", r.id, { application: r.ref, recommendation: val.recommendation, hash: e.integrity_hash });
      notifyRole(db, "HR Manager", r.company, "Interview feedback submitted for " + r.applicant_name + " — " + r.job_title + " (" + r.ref + ").", "hr-dashboard.html");
    } else {
      audit(db, req, "evaluation.draft_saved", "interview", r.id, { application: r.ref });
    }
    res.json({ message: submit ? "Scorecard submitted. It is now locked." : "Draft saved." });
  });

  return router;
};
module.exports.evaluationHash = evaluationHash;
module.exports.RECOMMENDATIONS = RECOMMENDATIONS;
