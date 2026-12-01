"use strict";
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

function openDb(file) {
  const db = new DatabaseSync(file || config.dbFile);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

  const cols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  if (cols.length && !cols.includes("token_version")) {
    throw new Error("This database was created by an older SecureHire version. Rebuild it with:  npm run setup-db -- --reset");
  }
  db.exec(fs.readFileSync(path.join(__dirname, "..", "database", "schema.sql"), "utf8"));

  db.transaction = function (fn) {
    return function (...args) {
      db.exec("BEGIN");
      try { const out = fn(...args); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    };
  };
  return db;
}
module.exports = { openDb };
