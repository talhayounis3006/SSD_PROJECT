"use strict";
/* In-app notifications (each user sees only their own). */
const express = require("express");
const v = require("../validate");

module.exports = function (db, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  router.get("/", (req, res) => {
    const rows = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50").all(req.user.id);
    const unread = db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL").get(req.user.id).n;
    res.json({ unread, notifications: rows.map((n) => ({ id: n.id, message: n.message, link: n.link || "", read: !!n.read_at, at: n.created_at })) });
  });
  router.post("/:id/read", (req, res) => {
    const id = v.id(req.params.id);
    const r = id ? db.prepare("UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND user_id = ? AND read_at IS NULL").run(id, req.user.id) : null;
    if (!r || !r.changes) return res.status(404).json({ error: "Notification not found." });
    res.json({ ok: true });
  });
  router.post("/read-all", (req, res) => {
    db.prepare("UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ? AND read_at IS NULL").run(req.user.id);
    res.json({ ok: true });
  });
  return router;
};
