"use strict";
const express = require("express");
const path = require("path");
const { authenticate } = require("./middleware");

function createApp(db, opts) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    });
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "20kb" }));

  app.set("trust proxy", false);  
  const auth = authenticate(db);
  app.use("/api/auth", require("./routes/auth")(db, auth, opts));                   // Module 1: authentication
  app.use("/api/account", require("./routes/account")(db, auth));                   // Module 1: account management
  app.use("/api/jobs", require("./routes/jobs")(db, auth));                         // Module 2: job posting & search
  app.use("/api/applications", require("./routes/applications")(db, auth));         // Module 3: applications
  app.use("/api/profile", require("./routes/profile")(db, auth));                   // Module 3: CV upload
  app.use("/api/files", require("./routes/profile").filesRouter);                   // one-time download links
  app.use("/api/interviews", require("./routes/interviews")(db, auth));             // Module 4: interviews
  app.use("/api/hr", require("./routes/hr")(db, auth));                             // Module 5: HR decisions
  app.use("/api/admin", require("./routes/admin")(db, auth));                       // Module 6: administration
  app.use("/api/notifications", require("./routes/notifications")(db, auth));       // Module 6: notifications

  app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
  app.use(express.static(path.join(__dirname, "..", "public"), { index: "index.html" }));

  app.use((err, req, res, next) => {
    if (err && (err.type === "entity.parse.failed" || err.type === "entity.too.large")) {
      return res.status(err.status || 400).json({ error: err.type === "entity.too.large" ? "Request is too large." : "Invalid JSON in request." });
    }
    console.error("[error]", req.method, req.path, err && err.stack ? err.stack : err);
    res.status(500).json({ error: "Something went wrong. Please try again later." });
  });
  return app;
}
module.exports = { createApp };
