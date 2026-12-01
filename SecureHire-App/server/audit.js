"use strict";

const { sha256 } = require("./security");

function rowHash(r) {
  return sha256(JSON.stringify([r.at, r.actor_id, r.actor_role, r.action, r.target_type, r.target_id, r.details, r.ip, r.prev_hash]));
}

function audit(db, req, action, targetType, targetId, details) {
  const actor = req && req.user ? req.user : (req && req.actor) || null;
  const last = db.prepare("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1").get();
  const r = {
    at: new Date().toISOString(),
    actor_id: actor ? actor.id : null,
    actor_role: actor ? actor.role : null,
    action,
    target_type: targetType || null,
    target_id: targetId == null ? null : String(targetId),
    details: details ? JSON.stringify(details) : null,
    ip: req && req.ip ? String(req.ip).slice(0, 64) : null,
    prev_hash: last ? last.hash : "GENESIS"
  };
  r.hash = rowHash(r);
  db.prepare("INSERT INTO audit_log (at, actor_id, actor_role, action, target_type, target_id, details, ip, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(r.at, r.actor_id, r.actor_role, r.action, r.target_type, r.target_id, r.details, r.ip, r.prev_hash, r.hash);
}

/* Walk the whole chain and report the first broken link, if any. */
function verify(db) {
  let prev = "GENESIS", count = 0;
  for (const r of db.prepare("SELECT * FROM audit_log ORDER BY id ASC").iterate()) {
    count++;
    if (r.prev_hash !== prev) return { ok: false, count, brokenAt: r.id, reason: "link to previous entry does not match (an entry was removed or reordered)" };
    if (rowHash(r) !== r.hash) return { ok: false, count, brokenAt: r.id, reason: "entry content was modified after it was written" };
    prev = r.hash;
  }
  return { ok: true, count };
}

module.exports = { audit, verify };
