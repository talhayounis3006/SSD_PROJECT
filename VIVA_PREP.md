# SecureHire — Viva Preparation Guide

Everything here is taken from the actual code in `SecureHire-App/`. File names are given so you can open them live if asked.

---

## 0. The 60-second pitch (memorise this)

> SecureHire is a secure job portal with **5 roles** (Applicant, Recruiter, Interviewer, HR Manager, Admin) and **6 modules**. It is built with **Node.js + Express**, a **SQLite** database (Node's built-in `node:sqlite`) and a **vanilla HTML/CSS/JS** frontend. The focus of the project is **security**: authentication with **JWT + TOTP MFA**, **role-based access control**, **AES-256-GCM encryption at rest**, **bcrypt** password hashing, **rate limiting and account lockout**, strict **input validation**, **parameterised SQL**, and a **tamper-evident hash-chained audit log**.

**Architecture in one line:** Browser (`public/*.html` + `public/js/*.js`) → `fetch("/api/...")` with `Authorization: Bearer <JWT>` → Express (`server/app.js`) → route file → SQLite.

**Project layout**
| Path | Purpose |
|---|---|
| `server/index.js` | Entry point: opens DB, seeds demo data if empty, starts server |
| `server/app.js` | Builds Express app: security headers, JSON parser, mounts all routes, serves `public/` |
| `server/config.js` | Settings (port, JWT secret, bcrypt rounds, lockout, file paths) |
| `server/db.js` | Opens SQLite, WAL mode, foreign keys ON, runs `schema.sql`, adds `db.transaction()` helper |
| `server/middleware.js` | `authenticate` (JWT check), `requireRole`, token signing |
| `server/security.js` | AES-GCM encryption, SHA-256, TOTP implementation |
| `server/audit.js` | Hash-chained audit log + verifier |
| `server/validate.js` | All input validation rules |
| `server/notify.js` | In-app notifications + simulated e-mail (writes to `outbox/`) |
| `server/seed.js` | Demo data |
| `server/routes/*.js` | One file per module |
| `database/schema.sql` | 13 tables + triggers |

---

## 1. Request lifecycle (how one API call works)

1. Browser calls `Api.get/post/...` (`public/js/api.js`), which adds `Authorization: Bearer <token>`. The token lives in **`sessionStorage`** (per tab, cleared when tab closes), not localStorage and not a cookie.
2. `app.js` first sets **security headers** on every response, then parses JSON (**limit 20 KB**).
3. The route runs `authenticate` (see §3), then `requireRole(...)`, then the handler.
4. Handler: **validate input → check ownership/scope → run parameterised SQL → write audit log → create notification → respond**.
5. If any error is thrown, the global error handler returns a generic "Something went wrong" (no stack trace to the client; stack is logged server-side only).
6. Unknown `/api/*` → JSON 404. Everything else is served as static files from `public/`.

**Security headers set in `app.js`:**
- `Content-Security-Policy: default-src 'self'; script-src 'self'; ... object-src 'none'; frame-ancestors 'none'` → blocks inline scripts / injected scripts (XSS defence)
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (clickjacking), `Referrer-Policy: no-referrer`
- `Cache-Control: no-store` on all `/api/` responses
- `x-powered-by` disabled (hides that it's Express)

---

## 2. Module 1 — Registration, Authentication & Account Management
Files: `routes/auth.js`, `routes/account.js`, `middleware.js`, `security.js`

### 2.1 Registration — `POST /api/auth/register`
- Only **Applicant** (active immediately) and **Recruiter** (status `pending`, needs Admin approval) can self-register. Any other role value falls back to Applicant, so **nobody can register themselves as Admin**. Staff accounts are created by an Admin only.
- Validation (`validate.js`): name (letters only, 2–60), email regex + lowercase + max 254, password 8–64 chars with letters **and** digits, company name for recruiters.
- Duplicate email → 409.
- Password stored with **bcrypt, 12 rounds** (`config.bcryptRounds`). The plain password is never stored or logged.
- An audit entry `auth.register` is written; for recruiters all Admins get a notification.

### 2.2 Login — `POST /api/auth/login`
Step by step:
1. Validate email/password format.
2. If the account is **locked** (`locked_until > now`) → return **423**. It still runs `bcrypt.compare` against a dummy hash so response time looks the same (**timing-attack defence**).
3. `bcrypt.compare` against the real hash, **or a DUMMY_HASH if the user doesn't exist** → same timing whether or not the email exists, and the same message `"Invalid email or password."` (**prevents user enumeration**).
4. On failure: `failed_logins + 1`; at **5 failures** → locked for **15 minutes** and `auth.account_locked` is audited.
5. On success: reset counters. Pending recruiter / suspended → 403 with a clear message.
6. **MFA branch:**
   - MFA already enabled → returns `{ mfaRequired, mfaToken }` (a **short-lived 5-minute JWT with `purpose:"mfa"`**; it can't be used as a session).
   - Role is Admin / HR Manager / Recruiter but MFA not enrolled yet → `{ mfaSetupRequired, mfaToken }`.
   - Otherwise (Applicant, Interviewer) → full session token immediately.
7. Rate limit on all auth endpoints: **20 requests per 15 min per IP** (`express-rate-limit`).

### 2.3 MFA (TOTP, RFC 6238) — implemented by hand in `security.js`
- Secret = 20 random bytes, base32-encoded. Stored **encrypted** (AES-GCM) in `users.mfa_secret_enc`.
- Code = HMAC-SHA1(secret, time-step) where step = `floor(now / 30s)`, dynamic truncation, 6 digits. Works with Google/Microsoft Authenticator (`otpauth://` URL).
- `verifyTotp` accepts **previous, current and next** step (±30 s clock drift) and compares with **`crypto.timingSafeEqual`**.
- **Replay protection:** `mfa_last_step` stores the last accepted step; any step `<= last` is rejected, so a code can't be used twice.
- The `mfaToken` is **revoked after use** (single use).
- Wrong MFA codes also count toward the 5-attempt lockout.
- Enrolment: `/mfa/setup` creates the secret → user scans → `/mfa/enable` verifies the first code → account is logged in.
- MFA is **mandatory** for Admin, HR Manager, Recruiter (`config.mfaRoles`) and cannot be disabled by them. Applicants/Interviewers can turn it on/off (disable requires password).

### 2.4 Sessions / JWT (`middleware.js`)
- JWT **HS256**, expires in **1 hour**, contains `sub` (user id), `role`, `tv` (token version), `purpose:"session"`, `jti` (random UUID).
- `authenticate` checks, in order: header format regex → signature + expiry with **`algorithms: ["HS256"]` pinned** (stops the "alg: none" attack) → `purpose === "session"` → `jti` is **not in `revoked_tokens`** → user still exists and is **active** → `tv` matches `users.token_version`.
- **Logout** inserts the `jti` into `revoked_tokens` (server-side revocation — JWTs are normally stateless, this fixes that). Expired entries are purged.
- **`token_version`** is incremented on password change/reset, suspension, role change, MFA reset → **all existing tokens of that user die instantly**.
- **Role is re-read from the DB on every request** (`req.user` comes from the database, not from the token's role claim), so a role change takes effect immediately.
- Frontend: **15-minute idle logout** (`main.js`), and any 401 clears storage and redirects to login.

### 2.5 Password reset
- `/forgot` always returns the **same message** whether or not the email exists (no enumeration).
- Token = 32 random bytes (hex). Only its **SHA-256 hash** is stored in `password_resets` (a DB leak doesn't leak usable tokens). Valid **30 min**, **single use**, older unused tokens are invalidated.
- Link is `…/reset-password.html#token=…` — the token is in the **URL fragment**, which browsers never send to the server and which doesn't appear in the `Referer` header or server logs.
- `/reset` runs in a **transaction**: marks token used + sets new hash + `token_version+1` + clears lockout.
- E-mails are simulated: written to `outbox/` (no real SMTP in the demo).

### 2.6 Account management (`routes/account.js`)
- Profile: applicants store phone, CNIC (both **encrypted**), city, headline. CNIC is returned **masked** (`12345-*******-1`).
- Change password: requires **current password**, new ≠ old, bumps `token_version` (logs out other sessions) and returns a fresh token for the current one.
- Admin-created accounts get a 16-char random temporary password (`crypto.randomInt`, not `Math.random`) and `must_change_password = 1` → `authenticate` blocks every endpoint except profile/password/logout until it is changed.

---

## 3. Module 2 — Job Posting & Search
File: `routes/jobs.js`

- **Public search** `GET /api/jobs?q=&category=&location=`: only jobs with `status='active'` and deadline not passed. Query uses **parameterised LIKE** with `%`, `_`, `\` **escaped** (so a user can't craft wildcard abuse). Category/location are checked against **allow-lists**.
- **Create** `POST /api/jobs` (Recruiter only): job starts as **`pending`**. Needs Admin approval before it's public (content moderation).
  - `company` and `posted_by` come from the **verified user record, never from the request body** (prevents someone posting as another company — a mass-assignment/IDOR defence).
  - Max **5 open/pending** postings per recruiter; **duplicate** (same company + location + title) rejected.
  - Validation in `validate.jobInput`: title 5–80 chars with allowed-character regex, category/type/location from fixed lists, deadline between today and +12 months, salary both-or-none, whole numbers PKR 10,000–5,000,000, description 30–300 chars with no `< > { } \ \``, 1–6 responsibilities.
- **Edit** `PUT /api/jobs/:id`: only the **owner**; edit sends it **back to `pending`** (so a recruiter can't get a clean job approved then swap in bad content).
- **Withdraw** `DELETE` = soft delete (`status='withdrawn'`), keeps history.
- **Report a job** `POST /api/jobs/:id/report`: any logged-in user, fixed reason list, one report per user per job (`UNIQUE(job_id, reporter_id)`), can't report own company. Goes to the Admin queue.
- Job statuses: `pending → active | rejected`, `withdrawn`, `removed` (by admin after report).

---

## 4. Module 3 — Application Management & CV Upload
Files: `routes/applications.js`, `routes/profile.js`

### 4.1 CV upload (`profile.js`) — a favourite viva topic
Checks in `checkCv`:
1. File name: not empty, ≤100 chars, **no control chars or `/ \ < > " ' \` { }`** (path traversal / injection).
2. Extension must be in **allow-list**: `pdf`, `doc`, `docx`.
3. **Double-extension block**: `cv.exe.pdf` rejected (DANGEROUS list).
4. Size ≤ **2 MB** (also enforced by `express.raw({limit})` and a DB `CHECK`).
5. **Magic bytes** check: PDF must start `%PDF`, DOCX `PK\x03\x04`, DOC `D0 CF 11 E0`. So renaming `malware.exe` to `.pdf` fails.
- The file is saved under a **random 32-hex name** (user-supplied name is never used on disk → no path traversal / overwrite), **encrypted with AES-256-GCM** before writing (`flag: "wx"` = fail if it exists, mode `0600`). A stolen `uploads/` folder is unreadable without the key.
- The original name is kept only in the DB and sent back in `Content-Disposition` after sanitising.
- One CV per applicant (`cv_files.user_id` is the primary key; re-upload replaces and deletes the old file).
- **Download via one-time link:** `POST …/cv/link` (JWT-checked) returns `/api/files/<64-hex token>` valid **60 seconds, single use** (token deleted on first use). Reason: a plain `<a href>` can't send an `Authorization` header, so a short-lived one-time token acts as the permission.

### 4.2 Applying — `POST /api/applications` (Applicant)
Checks: job exists and is `active` → deadline not passed (410) → **CV must exist** (409 `CV_REQUIRED`) → not already applied (also `UNIQUE(applicant_id, job_id)` in DB). Then in a **transaction**: insert application, create reference `SH-<1000+id>`, write first `application_history` row. Notifies the company's recruiters and the applicant.

### 4.3 Who sees what — `scope(user)`
| Role | Rows visible |
|---|---|
| Applicant | only own applications |
| Recruiter / HR | applications to jobs of **their company** |
| Interviewer | only applications they are **assigned to interview** (not cancelled) |
| Admin | none (403 — admins don't handle applications) |

`GET /api/applications/:ref` runs the lookup **inside the caller's scope**, so someone else's reference returns the **same 404** as a non-existent one (**IDOR-safe, no information leak**).
Data shaping (`toJson`): applicants see own timeline/interviews/offer; interviewers see **name only — no email/phone**; recruiters/HR see **masked email** (`a***@domain`) and decrypted phone.

### 4.4 Status workflow and separation of duties
```
Submitted → Shortlisted → Interview → Selected → Offered → Hired
        ↘ Rejected ↙                    ↘ Rejected     ↘ Declined
```
- **Recruiter** may only do `Submitted→Shortlisted/Rejected` and `Shortlisted→Rejected` (`RECRUITER_MOVES`). `Interview` is set automatically when an interview is scheduled. `Selected/Offered/Hired/Declined` are **HR-only** (`HR_ONLY`) → 403 for recruiters.
- Recruiters can only touch **their own company's** applications.
- Every change is written to `application_history` and the audit log, and the applicant is notified.
- Applicant accepts/declines their own offer (`POST /:id/offer`): checks offer is `Issued` and not expired, then in a transaction updates the offer, application (`Hired`/`Declined`) and history; notifies HR + recruiters.

---

## 5. Module 4 — Interview Management
File: `routes/interviews.js`

- **Schedule** (Recruiter): needs an application that is `Shortlisted` (or already `Interview`); interviewer must be an **active Interviewer from the same company**; time must be ≥15 min ahead and ≤6 months; mode ∈ On-site/Video call/Phone; video calls need an **`https://` link** (blocks `javascript:` links). Runs in a **transaction**: insert interview + set application to `Interview` + history. Notifies applicant and interviewer.
- **Cancel**: only before a scorecard is submitted.
- **Interviewer isolation:** `ownInterview()` returns the **same 404** for "doesn't exist" and "belongs to another interviewer".
- **Scorecard** `PUT /:id/evaluation`: draft or submit. Four scores 1–5 (integer-checked), recommendation ∈ {Strong hire, Hire, No hire, Strong no hire}, comments (≥20 chars on submit). Drafts are saved with an UPSERT.
- **On submit (the key security feature):**
  1. A **SHA-256 integrity hash** is computed over interview id, interviewer id, all scores, recommendation, comments and submit time, and stored.
  2. Interview becomes `Completed`.
  3. **DB triggers** `evaluations_lock_update` / `evaluations_lock_delete` make it **impossible to UPDATE or DELETE a submitted evaluation** — enforced by the database itself, not just the app, so even a bug or SQL injection elsewhere can't alter a score.
  4. HR re-computes the hash when viewing; if it doesn't match, `integrityOk = false` is shown (tamper detection).

---

## 6. Module 5 — HR Dashboard & Hiring Decisions
File: `routes/hr.js` (whole router is `requireRole("HR Manager")`, every query scoped to `req.user.company`)

- **Candidates** list: applications at Interview/Selected/Offered/Hired/Declined with each submitted scorecard, average score, pending interviews, offer, and the `integrityOk` flag.
- **Decision** (`Selected`/`Rejected`): application must be at `Interview`, **and at least one submitted scorecard must exist** ("HR cannot decide without a scorecard"). A note is mandatory for rejection. Transaction + history + audit + notifications.
- **Issue offer**: candidate must be `Selected`; salary PKR 10,000–5,000,000 whole number; start date 1–365 days ahead; expiry 0–60 days and **before** the start date; no second open offer. Salary is **encrypted** (`salary_enc`) and **deliberately not written to the audit log**. Status → `Offered`.
- **Withdraw offer**: only `Issued` offers; application returns to `Selected`.
- **Reports**: funnel counts per status, applications and hires per job, **average days-to-hire**, offer and interview stats (aggregate SQL with `GROUP BY`).
- **CSV export**: returned via a one-time link. `csvCell()` prefixes `'` to any cell starting with `= + - @ TAB CR` → **CSV/formula injection defence** (stops an applicant naming themselves `=HYPERLINK(...)` to attack HR's Excel). Quotes are escaped by doubling.
- **Separation of duties summary:** Recruiter shortlists → Interviewer scores → HR decides → Applicant accepts. No single person can take someone from application to hired.

---

## 7. Module 6 — Administration, Notifications & Audit Logging
Files: `routes/admin.js`, `routes/notifications.js`, `audit.js`, `notify.js`

### 7.1 Admin (`requireRole("Admin")` on the entire router)
- **Stats** dashboard counts.
- **Users:** list/filter, **create staff account** with temp password shown **once** (only the bcrypt hash is stored), approve pending recruiters, suspend/reactivate, change staff role, unlock account, reset MFA.
- Safeguards:
  - Admin **cannot change their own account** (no self-promotion / self-lockout).
  - **Cannot suspend the last active Admin.**
  - Applicants' roles can't be changed.
  - Every change bumps `token_version` → the affected user is logged out at once.
- **Job approval:** approve/reject (reason mandatory on reject); only `pending` jobs can be reviewed. Recruiter is notified.
- **Reported jobs:** dismiss, or remove the job (all open reports for that job closed in one transaction).
- **Audit log:** paginated (max 200/page), action filter validated by regex `^[a-z_.]{2,40}$`.

### 7.2 Audit log — hash chain (`audit.js`) *(explain this one slowly)*
- Each row stores `prev_hash` and `hash = SHA-256([at, actor_id, actor_role, action, target_type, target_id, details, ip, prev_hash])`.
- First row's `prev_hash` is `"GENESIS"`.
- **Triggers** `audit_no_update` / `audit_no_delete` make the table **append-only** at DB level.
- `verify()` walks the whole table: if a row was **deleted/reordered**, the `prev_hash` link breaks; if a row was **edited** (e.g. by someone with direct file access who dropped the triggers), its recomputed hash won't match. It reports the **first broken entry id**. This is the same idea as a blockchain, used for **non-repudiation and tamper evidence**.
- What is logged: register, login ok/fail, lockout, MFA events, logout, password changes, profile edits, job create/edit/withdraw/approve/reject/report, applications, status changes, CV upload/view/delete, interviews, scorecards, hiring decisions, offers, exports, all admin actions, and even the audit verification itself. Each has actor, role, IP, timestamp.
- Sensitive data (passwords, salary, tokens) is **never** put in the log.

### 7.3 Notifications
`notify()` inserts a row per user; `notifyRole()` fans out to all active users of a role (optionally per company). Each user can read only **their own** (`WHERE user_id = ?`); marking read also checks `user_id`.

---

## 8. Database (13 tables) — be able to draw this
`users` → posts → `jobs` ← `applications` (applicant_id, job_id) → `application_history`
`applications` → `interviews` (interviewer_id) → `evaluations` (1:1, UNIQUE interview_id)
`applications` → `offers`
`users` → `cv_files` (1:1), `notifications`, `password_resets`
`jobs` → `job_reports`; plus `revoked_tokens` and `audit_log`.

Key design points:
- **CHECK constraints** on role, status, scores 1–5, file size → bad data rejected even if the app has a bug.
- **Foreign keys ON** (`PRAGMA foreign_keys = ON`) and `ON DELETE CASCADE` where appropriate.
- **UNIQUE constraints:** email (case-insensitive), `(applicant_id, job_id)`, `(job_id, reporter_id)`.
- **Indexes** on company, status, applicant, job, interviewer, notifications.
- **WAL mode** for better concurrency.
- **Transactions** (`db.transaction`) wherever several tables change together (apply, interview scheduling, offers, decisions, reset password) so you never get half-done state.
- **Encrypted columns:** `phone_enc`, `cnic_enc`, `mfa_secret_enc`, `salary_enc`.

---

## 9. Security controls cheat-sheet (map to OWASP)
| Threat | Defence in this project |
|---|---|
| **Broken access control / IDOR** | RBAC on every route, per-role row scoping, ownership checks, identical 404s, company from server not client |
| **Injection (SQLi)** | 100% parameterised statements (`?`), `LIKE` wildcards escaped, allow-lists for filters |
| **XSS** | CSP (`script-src 'self'`), output escaping in frontend, input rejects `< > { }`, `nosniff` |
| **Broken authentication** | bcrypt(12), lockout 5/15 min, rate limit, MFA (TOTP), uniform error messages, dummy-hash timing equalisation |
| **Session hijack/replay** | short JWT, server-side revocation, `token_version`, `sessionStorage`, idle logout, MFA code replay protection |
| **Sensitive data exposure** | AES-256-GCM at rest (fields + files), CNIC masking, email masking, salary never logged, `no-store` caching |
| **Unrestricted file upload** | extension allow-list, double-extension block, magic bytes, 2 MB limit, random stored name, encrypted at rest |
| **Path traversal** | user filename never touches the filesystem path |
| **CSRF** | Auth is via `Authorization` header (not cookies), so browsers don't auto-send it cross-site |
| **User enumeration** | same message/timing for login and forgot-password |
| **Insecure design / business logic** | separation of duties, scorecard-before-decision, state machine for statuses, approval workflow for jobs/recruiters |
| **Logging & monitoring** | hash-chained, append-only audit log with verifier |
| **Integrity** | DB triggers lock scorecards; SHA-256 integrity hash on scorecards |
| **CSV injection** | `csvCell` neutralises `= + - @` |
| **Clickjacking** | `X-Frame-Options: DENY` + `frame-ancestors 'none'` |

**Honest limitations (examiners like this — say them before they ask):**
1. Rate limiter is in-memory and per-IP; behind a proxy with `trust proxy false` all users may share one IP on Render. For production use a shared store and set `trust proxy` correctly.
2. E-mail is simulated (files in `outbox/`).
3. Encryption key is in a file / env var; production should use a KMS or secrets manager.
4. JWT in `sessionStorage` is readable by JS if XSS ever happened (mitigated by CSP). An HttpOnly cookie + CSRF token is the alternative.
5. SQLite is single-file; for scale use PostgreSQL.
6. The one-time download links are held in an in-memory `Map`, so they don't survive a restart and don't work across multiple server instances.
7. No HTTPS in the app itself (Render terminates TLS in front of it).

---

## 10. Likely viva questions with answers

**Q: Why JWT and how is logout done if JWTs are stateless?**
A: JWT is signed so the server needs no session store. But to allow real logout I keep a `revoked_tokens` table of `jti`s and check it on every request. I also keep a `token_version` on the user so I can invalidate all of a user's tokens at once.

**Q: Why bcrypt, and why 12 rounds?**
A: bcrypt is slow and salted on purpose, so brute-forcing a leaked hash is expensive. 12 rounds is ~250 ms per hash, which is fine for login but costly for attackers.

**Q: How does your MFA work?**
A: TOTP, RFC 6238: HMAC-SHA1 over the 30-second time counter, truncated to 6 digits. The secret is stored encrypted. I accept ±1 step for clock drift, compare in constant time, and store the last used step to stop replay.

**Q: What stops a recruiter from hiring someone?**
A: `RECRUITER_MOVES` allows only Submitted→Shortlisted/Rejected and Shortlisted→Rejected. Selected/Offered/Hired/Declined are HR-only, and HR needs a submitted interview scorecard first.

**Q: How do you prevent IDOR?**
A: Queries are scoped to the caller (own id, own company, or own assigned interviews). If the record isn't in scope I return the same 404 as for a non-existing record so attackers can't probe for valid IDs.

**Q: How do you protect against SQL injection?**
A: Every query uses prepared statements with `?` placeholders; user input is never concatenated. Even dynamic filters (status, role, category) are checked against fixed lists first.

**Q: How do you protect against XSS?**
A: Layers: server-side validation rejects markup characters, the frontend escapes output, and the CSP forbids inline/external scripts (`script-src 'self'`).

**Q: What is in the audit log and how can you prove it wasn't altered?**
A: See §7.2 — hash chain + append-only triggers + `/api/admin/audit/verify`.

**Q: Why is the scorecard locked by a DB trigger and not only in code?**
A: Defence in depth: application code can have bugs; the database trigger enforces the rule regardless of which code path or query tries to change it.

**Q: How are uploaded CVs secured?**
A: Allow-list + magic bytes + size limit, random file name, AES-256-GCM encryption on disk, downloads through single-use 60-second links, access limited to the company's recruiters/HR and the assigned interviewer, every view audited.

**Q: What is AES-GCM and why use it?**
A: AES-256 in Galois/Counter Mode is *authenticated* encryption: besides confidentiality it produces an auth tag, so any tampering with the ciphertext makes decryption fail (my `decrypt()` returns `null` rather than garbage). A fresh random 12-byte IV is used for every encryption.

**Q: What happens if two things must change together and one fails?**
A: I wrap them in `db.transaction()` (BEGIN/COMMIT/ROLLBACK), e.g. applying also creates history and the reference number.

**Q: How does account lockout work and can it be abused to lock someone out (DoS)?**
A: 5 wrong passwords (or MFA codes) → 15-minute lock; Admin can unlock. Yes, it can be abused to annoy a user; that's a known trade-off, reduced by the IP rate limiter and the admin unlock.

**Q: Why put the reset token after `#` in the URL?**
A: The fragment is never sent to the server and never appears in Referer headers or access logs, so the token can't leak that way. The DB stores only its SHA-256 hash.

**Q: Why return the same message for wrong email and wrong password?**
A: To prevent user enumeration. I also run bcrypt against a dummy hash for unknown users so the timing is identical.

**Q: What would you improve?**
A: See limitations list in §9.

---

## 11. Demo script (5 minutes, in this order)
1. **Applicant** `ayesha@securehire.demo / Applicant123` — browse jobs, search, apply (shows CV requirement), track application with timeline.
2. **Recruiter** `bilal@securehire.demo / Recruiter123` (+ MFA code) — post a job (shows it is *pending*), shortlist an applicant, schedule an interview.
3. **Admin** `admin@securehire.demo / Admin12345` (+ MFA) — approve the job, show users, then **Audit log → Verify integrity**.
4. **Interviewer** `omar@securehire.demo / Interview123` — submit scorecard, then show it is locked.
5. **HR** `maleeha@securehire.demo / HrManager123` (+ MFA) — see scorecard with integrity OK, select, issue offer, view report, export CSV.
6. **Applicant** — accept the offer.

MFA code: run `npm run totp -- admin@securehire.demo` locally. **Do the demo on localhost, not on Render** (see §12).

---

## 12. Render deployment warning — read before the viva
- `.gitignore` excludes `database/.data-key` and `uploads/`, but `database/securehire.db` is committed. On Render the app therefore starts with the **committed database but a brand-new random data key**. Anything encrypted with your old key (the seeded MFA secrets, phone numbers, CNICs, salaries) **cannot be decrypted** on Render, so **MFA logins for Admin / HR / Recruiter will probably fail** there. The demo CVs are missing too.
- Fix: in Render → Environment add `DATA_KEY` = the 64-character hex string inside your local `database/.data-key` file (the code reads `DATA_KEY` first). Do **not** commit the key or paste it in public.
- The free plan loses the database and uploads on every restart/redeploy. Use localhost for the live demo and show Render only as proof of deployment.
- Local run: `cd SecureHire-App`, `npm install`, `npm start`, open http://localhost:3000.
