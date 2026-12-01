"use strict";
/* In-app notifications */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("./config");

function notify(db, userId, message, link) {
  if (!userId) return;
  db.prepare("INSERT INTO notifications (user_id, message, link) VALUES (?, ?, ?)").run(userId, String(message).slice(0, 300), link || null);
}

/* Notify every active user with a role  */
function notifyRole(db, role, company, message, link) {
  const rows = company
    ? db.prepare("SELECT id FROM users WHERE role = ? AND company = ? AND status = 'active'").all(role, company)
    : db.prepare("SELECT id FROM users WHERE role = ? AND status = 'active'").all(role);
  rows.forEach((r) => notify(db, r.id, message, link));
}

function sendMail(to, subject, body) {
  fs.mkdirSync(config.outboxDir, { recursive: true });
  const file = path.join(config.outboxDir, new Date().toISOString().replace(/[:.]/g, "-") + "-" + crypto.randomBytes(3).toString("hex") + ".txt");
  fs.writeFileSync(file, "To: " + to + "\nSubject: " + subject + "\n\n" + body + "\n", { mode: 0o600 });
  if (process.env.NODE_ENV !== "test") console.log("[mail] " + subject + " -> " + to + " (saved in outbox/)");
  return file;
}

module.exports = { notify, notifyRole, sendMail };
