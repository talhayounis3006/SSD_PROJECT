"use strict";
const crypto = require("crypto");
const path = require("path");

let secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  secret = crypto.randomBytes(48).toString("hex");
  if (process.env.NODE_ENV !== "test") {
    console.warn("[config] JWT_SECRET not set (or < 32 chars): using a random per-run secret. Set it in the environment for stable sessions.");
  }
}

const ROOT = path.join(__dirname, "..");

module.exports = {
  port: parseInt(process.env.PORT || "3000", 10),
  jwtSecret: secret,
  jwtExpiresIn: "1h",
  mfaTokenExpiresIn: "5m",
  bcryptRounds: 12,
  dbFile: process.env.DB_FILE || path.join(ROOT, "database", "securehire.db"),
  cvDir: process.env.CV_DIR || path.join(ROOT, "uploads", "cv"),
  cvMaxBytes: 2 * 1024 * 1024,
  dataKeyFile: process.env.DATA_KEY_FILE || path.join(ROOT, "database", ".data-key"),
  outboxDir: process.env.OUTBOX_DIR || path.join(ROOT, "outbox"),
  appUrl: process.env.APP_URL || "http://localhost:" + (process.env.PORT || "3000"),
  maxFailedLogins: 5,
  lockoutMs: 15 * 60 * 1000,
  resetTokenMs: 30 * 60 * 1000,
  mfaRoles: ["Admin", "HR Manager", "Recruiter"]
};
