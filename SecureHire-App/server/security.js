"use strict";
/* Encryption at rest (AES-256-GCM), hashing and TOTP (RFC 6238) — no extra dependencies. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("./config");

/* ---------- data key ---------- */
function loadKey() {
  const env = process.env.DATA_KEY;
  if (env && /^[0-9a-fA-F]{64}$/.test(env)) return Buffer.from(env, "hex");
  try {
    const k = fs.readFileSync(config.dataKeyFile, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(k)) return Buffer.from(k, "hex");
  } catch (e) { /* create below */ }
  const k = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(config.dataKeyFile), { recursive: true });
  fs.writeFileSync(config.dataKeyFile, k.toString("hex"), { mode: 0o600 });
  return k;
}
const KEY = loadKey();

/* ---------- field encryption: "v1:" + base64(iv | tag | ciphertext) ---------- */
function encrypt(text) {
  if (text == null || text === "") return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function decrypt(value) {
  if (!value || typeof value !== "string" || !value.startsWith("v1:")) return null;
  try {
    const b = Buffer.from(value.slice(3), "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch (e) { return null; }      // tampered or wrong key: never return garbage
}

/* ---------- file encryption: iv(12) | tag(16) | ciphertext ---------- */
function encryptBuffer(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function decryptBuffer(buf) {
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

/* ---------- TOTP (RFC 6238: HMAC-SHA1, 30 s, 6 digits) ---------- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, "0");
}
const currentStep = () => Math.floor(Date.now() / 30000);
/* Returns the matched time step (to store, so the same code cannot be replayed) or -1. */
function verifyTotp(secret, code, lastStep) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return -1;
  const now = currentStep();
  for (const s of [now - 1, now, now + 1]) {
    if (s <= (lastStep || 0)) continue;
    const a = Buffer.from(totpAt(secret, s)), b = Buffer.from(code);
    if (crypto.timingSafeEqual(a, b)) return s;
  }
  return -1;
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
function otpauthUrl(secret, email) {
  return "otpauth://totp/SecureHire:" + encodeURIComponent(email) + "?secret=" + secret + "&issuer=SecureHire&digits=6&period=30";
}

module.exports = { encrypt, decrypt, encryptBuffer, decryptBuffer, sha256, totpAt, currentStep, verifyTotp, newTotpSecret, otpauthUrl, base32Encode };
