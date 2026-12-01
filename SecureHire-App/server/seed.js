"use strict";
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("./config");
const { openDb } = require("./db");

function samplePdf(text) {
  const NL = "\n";
  const t = text.replace(/[^A-Za-z0-9 .,-]/g, "");
  const stream = "BT /F1 18 Tf 72 760 Td (" + t + ") Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + stream.length + " >>" + NL + "stream" + NL + stream + NL + "endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let out = "%PDF-1.4" + NL; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + " 0 obj" + NL + o + NL + "endobj" + NL; });
  const xref = out.length;
  out += "xref" + NL + "0 " + (objs.length + 1) + NL + "0000000000 65535 f " + NL;
  out += offs.map((o) => String(o).padStart(10, "0") + " 00000 n " + NL).join("");
  out += "trailer" + NL + "<< /Size " + (objs.length + 1) + " /Root 1 0 R >>" + NL + "startxref" + NL + xref + NL + "%%EOF" + NL;
  return Buffer.from(out, "latin1");
}

/* Demo accounts  */
const sec = require("./security");
const { audit } = require("./audit");
const PASSWORDS = { Applicant: "Applicant123", Recruiter: "Recruiter123", Admin: "Admin12345", "HR Manager": "HrManager123", Interviewer: "Interview123" };
const demoMfaSecret = (email) => sec.base32Encode(crypto.createHash("sha256").update("securehire-demo-mfa:" + email).digest().subarray(0, 20));

function daysAgo(n) { return new Date(Date.now() - n * 86400000).toISOString(); }
const dateIn = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function seed(db) {
  const hashes = {};
  const hash = (role) => (hashes[role] = hashes[role] || bcrypt.hashSync(PASSWORDS[role], 12));
  const addUser = db.prepare("INSERT INTO users (name, email, password_hash, role, company, status, phone_enc, city, headline, mfa_secret_enc, mfa_enabled, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  const U = {};
  // [key, name, email, role, company, status, phone, city, headline]
  const people = [
    ["ayesha", "Ayesha Khan", "ayesha@securehire.demo", "Applicant", null, "active", "0301-2345678", "Lahore", "Frontend developer, 2 years of React and accessibility work"],
    ["bilal", "Bilal Ahmed", "bilal@securehire.demo", "Recruiter", "Systems Ltd", "active"],
    ["hamza", "Hamza Raza", "hamza@securehire.demo", "Applicant", null, "active", "0312-5550142", "Karachi", "Network and systems engineer"],
    ["sana", "Sana Tariq", "sana@securehire.demo", "Applicant", null, "active", "0333-1112233", "Lahore", "Junior web developer"],
    ["usman", "Usman Ali", "usman@securehire.demo", "Applicant", null, "active", "0345-9876543", "Islamabad", "IT support and networking"],
    ["admin", "Talha Younis", "admin@securehire.demo", "Admin", null, "active"],
    ["maleeha", "Maleeha Saleem", "maleeha@securehire.demo", "HR Manager", "Systems Ltd", "active"],
    ["omar", "Omar Farooq", "omar@securehire.demo", "Interviewer", "Systems Ltd", "active"],
    ["zain", "Zain Abbas", "zain@securehire.demo", "Interviewer", "Systems Ltd", "active"],
    ["nida", "Nida Hassan", "nida@securehire.demo", "Recruiter", "Northline Studio", "active"],
    ["kamran", "Kamran Yousaf", "kamran@securehire.demo", "Recruiter", "Faisal Textiles", "pending"],
    ["farah", "Farah Siddiqui", "farah@securehire.demo", "HR Manager", "Northline Studio", "active"]
  ];
  db.transaction(() => {
    people.forEach((p) => {
      const mfa = ["Admin", "HR Manager", "Recruiter"].includes(p[3]) && p[5] === "active";
      U[p[0]] = Number(addUser.run(p[1], p[2], hash(p[3]), p[3], p[4], p[5], p[6] ? sec.encrypt(p[6]) : null, p[7] || null, p[8] || null,
        mfa ? sec.encrypt(demoMfaSecret(p[2])) : null, mfa ? 1 : 0, daysAgo(30)).lastInsertRowid);
    });

    // [title, company, category, type, location, daysAgo, blurb, responsibilities, poster, status]
    const J = [
      ["Frontend Developer", "Systems Ltd", "Engineering", "Full-time", "Lahore", 12, "Build and maintain the applicant-facing web app used by thousands of job seekers every week.", ["Implement responsive interfaces from design files", "Work closely with backend engineers on API contracts", "Write accessible, well-tested component code"], "bilal"],
      ["Customer Support Associate", "HR Manager Corp", "Operations", "Full-time", "Karachi", 13, "Be the first point of contact for applicants and recruiters using the platform.", ["Respond to applicant queries over chat and email", "Escalate account issues to the trust and safety team", "Keep the help centre articles up to date"]],
      ["Data Entry Operator", "Faisal Textiles", "Operations", "Part-time", "Faisalabad", 14, "Support the HR team by maintaining accurate, up-to-date employee records.", ["Enter and verify records against source documents", "Flag inconsistent or missing data for review", "Follow data-handling procedures for sensitive records"]],
      ["Graphic Designer", "Northline Studio", "Design", "Contract", "Islamabad", 13, "Design marketing and product visuals for a small, senior design team.", ["Design social, web and print assets", "Maintain the visual brand system", "Present concepts to stakeholders for feedback"], "nida"],
      ["Junior Accountant", "Multan Agro Traders", "Finance", "Full-time", "Faisalabad", 16, "Support monthly close and vendor payments for a growing trading company.", ["Reconcile vendor and bank statements", "Prepare supporting schedules for monthly close", "Assist with annual audit requests"]],
      ["Sales Executive", "Northline Studio", "Sales", "Full-time", "Lahore", 17, "Own outbound outreach and close new client accounts across central Punjab.", ["Prospect and qualify new client leads", "Run product demos and negotiate terms", "Maintain accurate records in the CRM"], "nida"],
      ["Network Administrator", "Systems Ltd", "Engineering", "Full-time", "Karachi", 15, "Keep internal infrastructure secure, monitored and documented.", ["Maintain firewall, VPN and access policies", "Monitor uptime and respond to incidents", "Document network changes and access reviews"], "bilal"],
      ["Content Writer", "HR Manager Corp", "Design", "Part-time", "Remote", 13, "Write clear, useful copy for the applicant-facing product and help centre.", ["Draft and edit product and help-centre copy", "Work with design on in-product messaging", "Keep a consistent voice across the site"]],
      ["DevOps Engineer", "Systems Ltd", "Engineering", "Full-time", "Remote", 1, "Automate builds, deployments and monitoring for the SecureHire platform team.", ["Maintain CI pipelines and deployment scripts", "Run monitoring and on-call rotations", "Harden servers and container images"], "bilal", "pending"],
      ["Online Data Typist - Earn From Home", "Quick Jobs Pvt", "Operations", "Part-time", "Remote", 2, "Typing work from home with daily payouts. Registration fee required before training starts.", ["Type documents sent by email", "Pay the registration fee to activate your account"]]
    ];
    const addJob = db.prepare("INSERT INTO jobs (title, company, category, type, location, blurb, responsibilities, posted_by, status, reviewed_by, reviewed_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    J.forEach((j) => {
      const st = j[9] || "active";
      addJob.run(j[0], j[1], j[2], j[3], j[4], j[6], JSON.stringify(j[7]), j[8] ? U[j[8]] : null, st,
        st === "active" ? U.admin : null, st === "active" ? daysAgo(j[5] - 0.5) : null, daysAgo(j[5]));
    });

    const addApp = db.prepare("INSERT INTO applications (ref, applicant_id, job_id, status, created_at) VALUES (?,?,?,?,?)");
    const addHist = db.prepare("INSERT INTO application_history (application_id, status, note, changed_at) VALUES (?,?,?,?)");
    // [applicant, jobId, status, [[status, daysAgo, note], ...]]
    const A = [
      [U.ayesha, 1, "Submitted", [["Submitted", 3]]],                                                         // SH-1001
      [U.ayesha, 4, "Interview", [["Submitted", 7], ["Shortlisted", 5], ["Interview", 2]]],                   // SH-1002
      [U.ayesha, 2, "Rejected", [["Submitted", 14], ["Rejected", 7]]],                                        // SH-1003
      [U.hamza, 7, "Shortlisted", [["Submitted", 4], ["Shortlisted", 1]]],                                    // SH-1004
      [U.sana, 1, "Interview", [["Submitted", 6], ["Shortlisted", 4], ["Interview", 3, "Interview scheduled"]]], // SH-1005
      [U.usman, 1, "Rejected", [["Submitted", 5], ["Rejected", 3]]],                                          // SH-1006
      [U.usman, 7, "Interview", [["Submitted", 6], ["Shortlisted", 4], ["Interview", 1, "Interview scheduled"]]], // SH-1007
      [U.ayesha, 7, "Offered", [["Submitted", 11], ["Shortlisted", 9], ["Interview", 8, "Interview scheduled"], ["Selected", 3, "Strong technical interview"], ["Offered", 2, "Offer issued"]]] // SH-1008
    ];
    const appId = [];
    A.forEach((a, i) => {
      const id = Number(addApp.run("SH-" + (1001 + i), a[0], a[1], a[2], daysAgo(a[3][0][1])).lastInsertRowid);
      appId.push(id);
      a[3].forEach((h) => addHist.run(id, h[0], h[2] || null, daysAgo(h[1])));
    });

    // Interviews + scorecards 
    const { evaluationHash } = require("./routes/interviews");
    const addIv = db.prepare("INSERT INTO interviews (application_id, interviewer_id, scheduled_at, mode, location, status, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)");
    const addEval = db.prepare("INSERT INTO evaluations (interview_id, interviewer_id, technical, communication, problem_solving, culture_fit, recommendation, comments, updated_at) VALUES (?,?,?,?,?,?,?,?,?)");
    function interview(app, who, when, status, mode, loc, ev) {
      const iv = Number(addIv.run(appId[app], U[who], new Date(Date.now() + when * 864e5).toISOString(), mode, loc, status, U.bilal, daysAgo(4)).lastInsertRowid);
      if (ev) {
        const at = new Date(Date.now() + (when + 0.1) * 864e5).toISOString();
        const eid = Number(addEval.run(iv, U[who], ev[0], ev[1], ev[2], ev[3], ev[4], ev[5], at).lastInsertRowid);
        const e = db.prepare("SELECT * FROM evaluations WHERE id = ?").get(eid);
        e.submitted_at = at;
        db.prepare("UPDATE evaluations SET submitted = 1, submitted_at = ?, integrity_hash = ? WHERE id = ?").run(at, evaluationHash(e), eid);
      }
    }
    interview(4, "omar", -1, "Completed", "On-site", "Systems Ltd office, Gulberg, Lahore", [4, 4, 5, 4, "Hire", "Solid fundamentals in HTML, CSS and JavaScript; explained trade-offs clearly and asked good questions."]);
    interview(6, "zain", 2, "Scheduled", "Video call", "https://meet.example.com/securehire-sh1007");
    interview(7, "omar", -8, "Completed", "On-site", "Systems Ltd office, Clifton, Karachi", [5, 4, 5, 4, "Strong hire", "Designed a sensible VPN and firewall layout on the whiteboard and documented assumptions without prompting."]);

    db.prepare("INSERT INTO offers (application_id, salary_enc, start_date, expires_on, notes, issued_by, issued_at) VALUES (?,?,?,?,?,?,?)")
      .run(appId[7], sec.encrypt("180000"), dateIn(30), dateIn(7), "Includes medical cover and a laptop.", U.maleeha, daysAgo(2));

    // an open report about the suspicious "registration fee" job
    db.prepare("INSERT INTO job_reports (job_id, reporter_id, reason, details) VALUES (10, ?, 'Asks applicants for payment', 'The listing asks for a registration fee before any training or contract.')").run(U.usman);

    // CVs for the seeded applicants, encrypted at rest
    const addCv = db.prepare("INSERT INTO cv_files (user_id, stored_name, original_name, mime_type, size_bytes) VALUES (?,?,?,?,?)");
    fs.mkdirSync(config.cvDir, { recursive: true });
    [[U.ayesha, "Ayesha Khan"], [U.hamza, "Hamza Raza"], [U.sana, "Sana Tariq"], [U.usman, "Usman Ali"]].forEach(([id, who]) => {
      const pdf = samplePdf("Curriculum Vitae - " + who);
      const stored = crypto.randomBytes(16).toString("hex") + ".pdf";
      fs.writeFileSync(path.join(config.cvDir, stored), sec.encryptBuffer(pdf), { mode: 0o600 });
      addCv.run(id, stored, who.replace(/ /g, "_") + "_CV.pdf", "application/pdf", pdf.length);
    });

    const n = db.prepare("INSERT INTO notifications (user_id, message, link) VALUES (?,?,?)");
    n.run(U.ayesha, "You have a job offer for Network Administrator (SH-1008). Please respond by " + dateIn(7) + ".", "applicant-dashboard.html#offers");
    n.run(U.zain, "You were assigned to interview a candidate for Network Administrator.", "interviewer-dashboard.html");
    n.run(U.admin, "New recruiter account waiting for approval: Kamran Yousaf (Faisal Textiles).", "admin-dashboard.html#users");
    n.run(U.admin, "Job waiting for approval: DevOps Engineer (Systems Ltd).", "admin-dashboard.html#jobs");
    n.run(U.maleeha, "Interview feedback submitted for Sana Tariq — Frontend Developer (SH-1005).", "hr-dashboard.html");
  })();
  audit(db, null, "system.seeded", "database", null, { users: people.length, jobs: 10, applications: 8 });
}

module.exports = { seed, samplePdf, demoMfaSecret, PASSWORDS };

if (require.main === module) {
  if (process.argv.includes("--reset")) {
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(config.dbFile + s, { force: true });
    fs.rmSync(config.cvDir, { recursive: true, force: true });
    fs.rmSync(config.outboxDir, { recursive: true, force: true });
  }
  const db = openDb();
  if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n > 0) {
    console.log("Database already has data. Use: node server/seed.js --reset");
  } else { seed(db); console.log("Database created and seeded: " + config.dbFile); }
}
