# SecureHire — Secure Job Portal 

A recruitment platform with the **five roles** and **six modules** from the project proposal
(`SecureHire_Project_Report.docx`): Admin, Recruiter, Applicant, Interviewer and HR Manager.

Stack: Node.js + Express backend, SQLite (Node built-in `node:sqlite`, Node 22.13+), vanilla HTML/CSS/JS frontend in `public/`.

## Run it
```bash
npm install
npm start                       # http://localhost:3000
npm run totp -- <email>         # demo helper: prints the current 6-digit MFA code of a seeded account
npm run setup-db -- --reset     # optional: rebuild the demo database, CVs and data key from scratch
npm run backup                  # writes database/backup.sql and checks that it restores
```
Set `JWT_SECRET` (32+ characters) for stable sessions. For production also set `DATA_KEY` (64 hex characters) instead of using `database/.data-key`.

## Demo accounts
| Role | Email | Password | MFA |
|---|---|---|---|
| Admin | admin@securehire.demo | Admin12345 | required |
| HR Manager (Systems Ltd) | maleeha@securehire.demo | HrManager123 | required |
| HR Manager (Northline Studio) | farah@securehire.demo | HrManager123 | required |
| Recruiter (Systems Ltd) | bilal@securehire.demo | Recruiter123 | required |
| Recruiter (Northline Studio) | nida@securehire.demo | Recruiter123 | required |
| Recruiter (Faisal Textiles) — **pending approval** | kamran@securehire.demo | Recruiter123 | set up at first login |
| Interviewer (Systems Ltd) | omar@securehire.demo, zain@securehire.demo | Interview123 | optional |
| Applicant | ayesha@ / hamza@ / sana@ / usman@securehire.demo | Applicant123 | optional |

For an MFA login, enter the password, then the code from `npm run totp -- admin@securehire.demo`
(or add the printed secret to Google/Microsoft Authenticator). A newly registered applicant has no CV, so applying is refused until a CV is attached.

## What each role can do
| Role | Functions |
|---|---|
| Applicant | register, profile (phone/CNIC encrypted), CV upload, browse & apply, track status, see interviews, accept/decline offers, report a job, notifications |
| Recruiter | register (admin approval), post / edit / withdraw jobs (each needs admin approval), shortlist / reject applicants, download CVs, schedule interviews and assign an interviewer |
| Interviewer | sees only assigned interviews and candidates (no contact details), downloads their CV, submits a scorecard (locked after submission) |
| HR Manager | reviews scorecards (integrity-checked), selects / rejects after interview, issues and withdraws offers (salary encrypted), hiring report, CSV export |
| Admin | approves recruiters and jobs, creates staff accounts (temporary password), suspends / reactivates, changes roles, unlocks accounts, resets MFA, handles reported jobs, views and verifies the audit log |

## Security controls
- bcrypt password hashes; password rule (8–64 chars, letters + digits); strength meter
- JWT (HS256, 1 h) with server-side revocation on logout; `token_version` ends all sessions on password change, suspension or role change; 15-minute idle logout in the browser
- TOTP MFA (RFC 6238) mandatory for Admin, HR Manager and Recruiter; single-use codes (replay blocked)
- Account lockout after 5 failed attempts (15 min) plus IP rate limiting
- Password reset by e-mailed one-time link (token hashed in DB, 30 min, single use, in URL fragment); no account enumeration
- RBAC on every endpoint, row-level scope per role, IDOR-safe 404s, separation of duties (recruiters cannot hire; HR cannot decide without a scorecard)
- AES-256-GCM encryption at rest for phone, CNIC, MFA secrets, offer salaries and CV files
- Scorecards locked by a database trigger and protected by an integrity hash
- Append-only, hash-chained audit log with an integrity check
- Input validation on client and server, parameterised SQL, output escaping, CSP header, CSV formula-injection escaping, upload checks (type, size, magic bytes, file name)

## Database
- `database/schema.sql` — 13 tables + triggers (setup script)
- `database/securehire.db` — seeded database; `database/.data-key` — its encryption key (demo only; keep secret)
- `uploads/cv/` — encrypted demo CVs referenced by the database
- `database/backup.sql` — data backup (restore: run `schema.sql`, then `backup.sql`; needs the same data key)
- `outbox/` — simulated e-mails (password reset, recruiter approval)

## API overview
| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register`, `/login`, `/mfa/verify`, `/mfa/setup`, `/mfa/enable`, `/forgot`, `/reset`, `/logout`, `GET /api/auth/me` |
| Account | `GET/PUT /api/account/profile`, `POST /api/account/password`, `/mfa/setup`, `/mfa/enable`, `/mfa/disable` |
| Jobs | `GET /api/jobs`, `GET /api/jobs/mine`, `POST /api/jobs`, `PUT/DELETE /api/jobs/:id`, `POST /api/jobs/:id/report` |
| Applications | `GET /api/applications`, `GET /api/applications/:ref`, `POST /api/applications`, `PATCH /:id/status`, `POST /:id/cv/link`, `POST /:id/offer` |
| CV | `GET/POST/DELETE /api/profile/cv`, `POST /api/profile/cv/link`, `GET /api/files/:token` (one-time link) |
| Interviews | `GET /api/interviews`, `GET /api/interviews/interviewers`, `POST /api/interviews`, `POST /:id/cancel`, `GET/PUT /:id/evaluation` |
| HR | `GET /api/hr/candidates`, `POST /api/hr/applications/:id/decision`, `POST /api/hr/applications/:id/offer`, `POST /api/hr/offers/:id/withdraw`, `GET /api/hr/reports`, `POST /api/hr/reports/export` |
| Admin | `GET /api/admin/stats`, `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id`, `POST /:id/unlock`, `POST /:id/reset-mfa`, `GET /api/admin/jobs`, `POST /api/admin/jobs/:id/approve|reject`, `GET /api/admin/reports`, `POST /api/admin/reports/:id/resolve`, `GET /api/admin/audit`, `GET /api/admin/audit/verify` |
| Notifications | `GET /api/notifications`, `POST /:id/read`, `POST /read-all` |

## Layout
- `server/` — `app.js`, `middleware.js` (JWT, roles), `security.js` (AES-GCM, TOTP), `audit.js` (hash chain), `notify.js`, `validate.js`, `seed.js`, `routes/*`
- `public/` — pages per role (`admin-dashboard.html`, `hr-dashboard.html`, `interviewer-dashboard.html`, `recruiter-dashboard.html`, `applicant-dashboard.html`, `account.html`, `notifications.html`, `reset-password.html`, …)
- `scripts/` — `totp.js` (demo MFA codes), `backup.js`
