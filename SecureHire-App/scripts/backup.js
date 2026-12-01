"use strict";
/* Writes database/backup.sql. Sensitive columns stay encrypted in the backup.
   Usage:  npm run backup */
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const config = require("../server/config");

const TABLES = ["users", "password_resets", "revoked_tokens", "jobs", "job_reports", "applications", "application_history",
  "cv_files", "interviews", "evaluations", "offers", "notifications", "audit_log"];
const db = new DatabaseSync(config.dbFile);
const q = (v) => (v === null ? "NULL" : typeof v === "number" || typeof v === "bigint" ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
let out = "-- SecureHire database backup (data only). Restore: run schema.sql, then this file.\n-- Generated " + new Date().toISOString() + "\n" +
  "PRAGMA foreign_keys=OFF;\nBEGIN;\n";
for (const t of TABLES) {
  for (const r of db.prepare("SELECT * FROM " + t + " ORDER BY rowid").all()) {
    const c = Object.keys(r);
    out += "INSERT INTO " + t + " (" + c.join(",") + ") VALUES (" + c.map((k) => q(r[k])).join(",") + ");\n";
  }
}
out += "COMMIT;\nPRAGMA foreign_keys=ON;\n";
const file = path.join(__dirname, "..", "database", "backup.sql");
fs.writeFileSync(file, out);

const test = new DatabaseSync(":memory:");
test.exec(fs.readFileSync(path.join(__dirname, "..", "database", "schema.sql"), "utf8"));
test.exec(out);
console.log("Backup written to " + file);
console.log("Restore test: " + TABLES.map((t) => t + "=" + test.prepare("SELECT COUNT(*) n FROM " + t).get().n).join(", "));
