"use strict";
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const config = require("./config");

const INVALID = { error: "Your session is invalid or has expired. Please log in again." };
const ALLOWED_WHEN_MUST_CHANGE = ["/api/auth/me", "/api/auth/logout", "/api/account/password", "/api/account/profile", "/api/notifications"];

/* Verify the signed JWT on every protected endpoint. */
function authenticate(db) {
  const findUser = db.prepare("SELECT id, name, email, role, company, status, phone_enc, mfa_enabled, token_version, must_change_password FROM users WHERE id = ?");
  const isRevoked = db.prepare("SELECT 1 FROM revoked_tokens WHERE jti = ?");
  return function (req, res, next) {
    const header = req.get("authorization") || "";
    const m = /^Bearer ([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*)$/.exec(header);
    if (!m) return res.status(401).json({ error: "Authentication required. Please log in." });
    let payload;
    try {
      payload = jwt.verify(m[1], config.jwtSecret, { algorithms: ["HS256"] });
    } catch (e) {
      return res.status(401).json(INVALID);
    }
    if (payload.purpose !== "session" || typeof payload.jti !== "string" || isRevoked.get(payload.jti)) {
      return res.status(401).json(INVALID);
    }
    const user = Number.isInteger(payload.sub) ? findUser.get(payload.sub) : null;
    if (!user || user.status !== "active" || payload.tv !== user.token_version) return res.status(401).json(INVALID);
    if (user.must_change_password && !ALLOWED_WHEN_MUST_CHANGE.some((p) => req.originalUrl.split("?")[0].startsWith(p))) {
      return res.status(403).json({ error: "You must change your temporary password first.", code: "PASSWORD_CHANGE_REQUIRED" });
    }
    req.user = user;
    req.token = { jti: payload.jti, exp: payload.exp };
    next();
  };
}

/* Role-based authorization. */
function requireRole(...roles) {
  return function (req, res, next) {
    if (!req.user || roles.indexOf(req.user.role) === -1) {
      return res.status(403).json({ error: "Access denied: your role is not allowed to do this." });
    }
    next();
  };
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role, tv: user.token_version, purpose: "session" }, config.jwtSecret, {
    algorithm: "HS256", jwtid: crypto.randomUUID(), expiresIn: config.jwtExpiresIn
  });
}

/* Short-lived token proving "password was correct" — only usable for the MFA step. */
function signMfaToken(user) {
  return jwt.sign({ sub: user.id, tv: user.token_version, purpose: "mfa" }, config.jwtSecret, {
    algorithm: "HS256", jwtid: crypto.randomUUID(), expiresIn: config.mfaTokenExpiresIn
  });
}
function verifyMfaToken(db, token) {
  try {
    const p = jwt.verify(String(token || ""), config.jwtSecret, { algorithms: ["HS256"] });
    if (p.purpose !== "mfa" || !Number.isInteger(p.sub)) return null;
    if (db.prepare("SELECT 1 FROM revoked_tokens WHERE jti = ?").get(p.jti)) return null;
    const u = db.prepare("SELECT * FROM users WHERE id = ?").get(p.sub);
    if (!u || u.status !== "active" || u.token_version !== p.tv) return null;
    return { user: u, jti: p.jti, exp: p.exp };
  } catch (e) { return null; }
}

module.exports = { authenticate, requireRole, signToken, signMfaToken, verifyMfaToken };
