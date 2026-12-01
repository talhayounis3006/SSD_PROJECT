"use strict";
/* Applicant profile — CV upload 
   The CV must be on the server before POST /api/applications is accepted. */
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { requireRole } = require("../middleware");
const sec = require("../security");
const { audit } = require("../audit");

const TYPES = {                       // allow-list: extension -> MIME + magic bytes
  pdf:  { mime: "application/pdf", sig: [0x25, 0x50, 0x44, 0x46] },                                            // %PDF
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", sig: [0x50, 0x4B, 0x03, 0x04] }, // ZIP
  doc:  { mime: "application/msword", sig: [0xD0, 0xCF, 0x11, 0xE0] }                                          // OLE2
};
const DANGEROUS = ["exe", "js", "bat", "cmd", "com", "scr", "ps1", "vbs", "html", "htm", "svg", "php", "jar", "msi", "sh", "dll"];

/* Validate the file name and contents. Returns { error } or { ext }. */
function checkCv(name, buf) {
  if (typeof name !== "string" || !name.trim()) return { error: "The file name is missing." };
  if (name.length > 100) return { error: "File name is too long (100 characters maximum)." };
  if (/[\u0000-\u001F\u007F\/\\<>"'`{}]/.test(name)) return { error: "The file name contains characters that are not allowed." };
  const parts = name.toLowerCase().split(".");
  const ext = parts.length > 1 ? parts.pop() : "";
  if (!TYPES[ext]) return { error: "Only PDF, DOC or DOCX files are accepted." };
  if (parts.slice(1).some((p) => DANGEROUS.includes(p))) return { error: "Files with a hidden second extension (e.g. cv.exe.pdf) are not accepted." };
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { error: "The selected file is empty." };
  if (buf.length > config.cvMaxBytes) return { error: "File is too large. The maximum size is 2 MB." };
  if (!TYPES[ext].sig.every((b, i) => buf[i] === b)) return { error: "The file contents do not look like a real ." + ext.toUpperCase() + " file." };
  return { ext };
}

function toJson(row) {
  return row ? { fileName: row.original_name, size: row.size_bytes, uploadedAt: row.uploaded_at } : null;
}

module.exports = function (db, authenticate) {
  const router = express.Router();
  fs.mkdirSync(config.cvDir, { recursive: true });

  const getCv = db.prepare("SELECT * FROM cv_files WHERE user_id = ?");
  const upsert = db.prepare(
    "INSERT INTO cv_files (user_id, stored_name, original_name, mime_type, size_bytes, uploaded_at) " +
    "VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) " +
    "ON CONFLICT(user_id) DO UPDATE SET stored_name = excluded.stored_name, original_name = excluded.original_name, " +
    "mime_type = excluded.mime_type, size_bytes = excluded.size_bytes, uploaded_at = excluded.uploaded_at");
  const remove = db.prepare("DELETE FROM cv_files WHERE user_id = ?");
  const unlink = (stored) => { try { fs.unlinkSync(path.join(config.cvDir, stored)); } catch (e) { /* already gone */ } };

  router.use(authenticate, requireRole("Applicant"));

  // GET /api/profile/cv — metadata of my CV (or null)
  router.get("/cv", (req, res) => res.json({ cv: toJson(getCv.get(req.user.id)) }));

  // POST /api/profile/cv — upload / replace my CV. Body = raw file bytes, name in X-File-Name.
  router.post("/cv",
    express.raw({ type: () => true, limit: config.cvMaxBytes }),
    (req, res) => {
      let name = "";
      try { name = decodeURIComponent(req.get("x-file-name") || ""); } catch (e) { name = ""; }
      const check = checkCv(name, req.body);
      if (check.error) return res.status(400).json({ error: check.error });

      const stored = crypto.randomBytes(16).toString("hex") + "." + check.ext;  
      // stored encrypted (AES-256-GCM): a copied uploads/ folder reveals nothing
      fs.writeFileSync(path.join(config.cvDir, stored), sec.encryptBuffer(req.body), { flag: "wx", mode: 0o600 });
      const old = getCv.get(req.user.id);
      upsert.run(req.user.id, stored, name.trim(), TYPES[check.ext].mime, req.body.length);
      if (old) unlink(old.stored_name);
      audit(db, req, old ? "cv.replaced" : "cv.uploaded", "user", req.user.id, { size: req.body.length, type: check.ext });
      res.status(201).json({ cv: toJson(getCv.get(req.user.id)), message: "CV attached to your profile." });
    });

  // GET /api/profile/cv/file — download my own CV (API clients with an Authorization header)
  router.get("/cv/file", (req, res) => sendCv(res, getCv.get(req.user.id)));

  // POST /api/profile/cv/link — one-time download link for my own CV (used by the browser)
  router.post("/cv/link", (req, res) => {
    const row = getCv.get(req.user.id);
    if (!row) return res.status(404).json({ error: "No CV is attached to this profile." });
    res.json({ url: issueLink(row) });
  });

  // DELETE /api/profile/cv — remove my CV
  router.delete("/cv", (req, res) => {
    const old = getCv.get(req.user.id);
    if (!old) return res.status(404).json({ error: "You have no CV on your profile." });
    remove.run(req.user.id);
    unlink(old.stored_name);
    audit(db, req, "cv.deleted", "user", req.user.id, null);
    res.json({ ok: true, message: "CV removed from your profile." });
  });

  return router;
};

/* One-time download links */
const LINK_TTL_MS = 60 * 1000;
const links = new Map();   
function issueDownload(send) {
  const now = Date.now();
  for (const [k, v] of links) if (v.expires < now) links.delete(k);
  const token = crypto.randomBytes(32).toString("hex");
  links.set(token, { send, expires: now + LINK_TTL_MS });
  return "/api/files/" + token;
}
const issueLink = (row) => issueDownload((res) => sendCv(res, row));

// GET /api/files/:token — no JWT needed: the single-use token itself is the permission
const filesRouter = express.Router();
filesRouter.get("/:token", (req, res) => {
  const t = String(req.params.token);
  const entry = /^[0-9a-f]{64}$/.test(t) ? links.get(t) : null;
  if (entry) links.delete(t);                                
  if (!entry || entry.expires < Date.now()) {
    return res.status(404).type("text/plain").send("This download link has expired. Go back and click Download again.");
  }
  entry.send(res);
});

/* Send a stored CV as a download */
function sendCv(res, row) {
  if (!row) return res.status(404).json({ error: "No CV is attached to this profile." });
  const file = path.join(config.cvDir, row.stored_name);
  let bytes;
  try { bytes = sec.decryptBuffer(fs.readFileSync(file)); }
  catch (e) { return res.status(404).json({ error: "No CV is attached to this profile." }); }
  const ascii = row.original_name.replace(/[^\x20-\x7E]|["\\%]/g, "_");
  res.set({
    "Content-Type": row.mime_type,
    "Content-Disposition": "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + encodeURIComponent(row.original_name),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store"
  });
  res.end(bytes);
}
module.exports.sendCv = sendCv;
module.exports.issueLink = issueLink;
module.exports.issueDownload = issueDownload;
module.exports.filesRouter = filesRouter;
module.exports.checkCv = checkCv;
module.exports.TYPES = TYPES;
