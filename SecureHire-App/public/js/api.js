/* All data now comes from the Express backend. The JWT returned by
   /api/auth/login is kept in sessionStorage for this tab only and is
   sent in the Authorization header. It is cleared on logout and
   whenever the server answers 401. */
   
const Api = (function () {
  "use strict";
  const TOKEN_KEY = "secureHireToken";

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }
  function setToken(t) {
    try { sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {}
  }

  async function request(method, path, body) {
    const headers = { "Accept": "application/json" };
    const token = getToken();
    if (token) headers["Authorization"] = "Bearer " + token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch("/api" + path, { method: method, headers: headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch (e) {
      return { ok: false, status: 0, data: { error: "Cannot reach the server. Check your connection and try again." } };
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = { error: "Unexpected response from the server." }; }
    if (res.status === 401 && token && (path.indexOf("/auth/") !== 0 || path === "/auth/me" || path === "/auth/logout")) {
      if (typeof clearAppStorage === "function") clearAppStorage();
      window.location.replace("login.html?expired=1");
    }
    if (res.status === 403 && data && data.code === "PASSWORD_CHANGE_REQUIRED" && window.location.pathname.indexOf("account.html") === -1) {
      window.location.replace("account.html?force=1");
    }
    return { ok: res.ok, status: res.status, data: data || {} };
  }

  /* Upload a file as the raw request body (used for the CV). */
  async function upload(path, file) {
    const headers = { "Accept": "application/json", "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name) };
    const token = getToken();
    if (token) headers["Authorization"] = "Bearer " + token;
    let res;
    try { res = await fetch("/api" + path, { method: "POST", headers: headers, body: file }); }
    catch (e) { return { ok: false, status: 0, data: { error: "Cannot reach the server. Check your connection and try again." } }; }
    let data = null;
    try { data = await res.json(); } catch (e) { data = { error: res.status === 413 ? "File is too large. The maximum size is 2 MB." : "Unexpected response from the server." }; }
    return { ok: res.ok, status: res.status, data: data || {} };
  }

  /* Download a protected file. `linkPath` is an endpoint that checks the JWT and
     returns a one-time, 60-second link */
  async function download(linkPath) {
    const res = await request("POST", linkPath, {});
    if (!res.ok) return res;
    const a = document.createElement("a");
    a.href = res.data.url;
    document.body.appendChild(a); a.click(); a.remove();
    return { ok: true };
  }

  return {
    getToken: getToken,
    upload: upload,
    download: download,
    setToken: setToken,
    get: function (p) { return request("GET", p); },
    post: function (p, b) { return request("POST", p, b === undefined ? {} : b); },
    patch: function (p, b) { return request("PATCH", p, b === undefined ? {} : b); },
    put: function (p, b) { return request("PUT", p, b === undefined ? {} : b); },
    del: function (p) { return request("DELETE", p); }
  };
})();

/* Turn an ISO timestamp from the database into "3 days ago". */
function timeAgo(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) { const m = Math.floor(s / 60); return m + (m === 1 ? " minute ago" : " minutes ago"); }
  if (s < 86400) { const h = Math.floor(s / 3600); return h + (h === 1 ? " hour ago" : " hours ago"); }
  const d = Math.floor(s / 86400);
  if (d < 14) return d + (d === 1 ? " day ago" : " days ago");
  if (d < 60) return Math.floor(d / 7) + " weeks ago";
  return Math.floor(d / 30) + " months ago";
}
