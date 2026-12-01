"use strict";
/* Prints the current 6-digit MFA code for an account
   Usage:  npm run totp -- admin@securehire.demo */
   
const { openDb } = require("../server/db");
const sec = require("../server/security");

const email = (process.argv[2] || "").toLowerCase();
if (!email) { console.log("Usage: npm run totp -- <email>"); process.exit(1); }
const u = openDb().prepare("SELECT name, role, mfa_enabled, mfa_secret_enc FROM users WHERE email = ?").get(email);
if (!u || !u.mfa_secret_enc) { console.log("No MFA secret for " + email + " (not enrolled yet)."); process.exit(1); }
const secret = sec.decrypt(u.mfa_secret_enc);
const left = 30 - Math.floor(Date.now() / 1000) % 30;
console.log(u.name + " (" + u.role + ")");
console.log("Secret for an authenticator app: " + secret);
console.log("Current code: " + sec.totpAt(secret, sec.currentStep()) + "   (valid for " + left + " more seconds)");
