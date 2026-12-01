"use strict";
const config = require("./config");
const { openDb } = require("./db");
const { createApp } = require("./app");

const db = openDb();
if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n === 0) {
  console.log("[db] empty database — loading demo data (npm run setup-db)");
  require("./seed").seed(db);
}
createApp(db).listen(config.port, () => console.log("SecureHire running at http://localhost:" + config.port));
