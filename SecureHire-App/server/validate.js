"use strict";
const EMAIL = /^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+$/;
const NAME = /^\p{L}[\p{L} .'\-]*$/u;
const TITLE = /^[A-Za-z0-9][A-Za-z0-9 &\-\/().,+#']*$/;
const MARKUP = /[<>{}\\`]/;

const CATEGORIES = ["Engineering", "Design", "Operations", "Sales", "Finance"];
const TYPES = ["Full-time", "Part-time", "Contract"];
const LOCATIONS = ["Lahore", "Karachi", "Islamabad", "Faisalabad", "Remote"];
const STATUSES = ["Submitted", "Shortlisted", "Interview", "Selected", "Offered", "Hired", "Declined", "Rejected"];
const REF = /^SH-\d{4,6}$/;

function clean(v) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
}
const isString = (v) => typeof v === "string";

function email(v) {
  if (!isString(v)) return { error: "Enter your email address." };
  const value = clean(v);
  if (!value) return { error: "Enter your email address." };
  if (value.length > 254) return { error: "Email address must be 254 characters or fewer." };
  if (!EMAIL.test(value)) return { error: "Enter a valid email address." };
  return { value: value.toLowerCase() };
}
function name(v) {
  if (!isString(v)) return { error: "Enter your full name." };
  const value = clean(v);
  if (!value) return { error: "Enter your full name." };
  if (value.length < 2) return { error: "Name must be at least 2 characters." };
  if (value.length > 60) return { error: "Name must be 60 characters or fewer." };
  if (!NAME.test(value)) return { error: "Use letters, spaces, hyphens, apostrophes and full stops only." };
  return { value };
}
function newPassword(v) {
  if (!isString(v) || !v) return { error: "Choose a password." };
  if (v.length < 8) return { error: "Use at least 8 characters." };
  if (v.length > 64) return { error: "Use 64 characters or fewer." };
  if (!v.trim()) return { error: "Password cannot be only spaces." };
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return { error: "Use both letters and numbers in your password." };
  return { value: v };
}
function loginPassword(v) {
  if (!isString(v) || !v) return { error: "Enter your password." };
  if (v.length > 64) return { error: "Password must be 64 characters or fewer." };
  return { value: v };
}

function collect(checks) {
  const fields = {}; const values = {};
  for (const [key, r] of Object.entries(checks)) {
    if (r.error) fields[key] = r.error; else values[key] = r.value;
  }
  return Object.keys(fields).length ? { fields } : { values };
}

function jobInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const checks = {};

  const title = isString(b.title) ? clean(b.title) : "";
  checks.title = !title ? { error: "Enter a job title." }
    : title.length < 5 ? { error: "Job title must be at least 5 characters." }
    : title.length > 80 ? { error: "Job title must be 80 characters or fewer." }
    : !TITLE.test(title) ? { error: "Use letters, numbers and basic punctuation only (no < > or symbols)." }
    : { value: title };

  const pick = (key, list, label) => {
    const v = isString(b[key]) ? b[key] : "";
    return list.includes(v) ? { value: v } : { error: "Select " + label + "." };
  };
  checks.category = pick("category", CATEGORIES, "a category");
  checks.type = pick("type", TYPES, "an employment type");
  checks.location = pick("location", LOCATIONS, "a location");

  // deadline: ISO date, today..+1 year
  const iso = (d) => d.toISOString().slice(0, 10);
  const today = new Date(); const max = new Date(); max.setFullYear(max.getFullYear() + 1);
  const dl = isString(b.deadline) ? b.deadline.trim() : "";
  checks.deadline = !dl ? { error: "Choose an application deadline." }
    : !/^\d{4}-\d{2}-\d{2}$/.test(dl) || isNaN(Date.parse(dl)) ? { error: "Enter a valid date." }
    : dl < iso(today) ? { error: "The deadline cannot be in the past." }
    : dl > iso(max) ? { error: "The deadline must be within the next 12 months." }
    : { value: dl };

  // salary: optional pair of whole numbers
  const rawMin = b.salaryMin == null ? "" : String(b.salaryMin).trim();
  const rawMax = b.salaryMax == null ? "" : String(b.salaryMax).trim();
  if (!rawMin && !rawMax) checks.salary = { value: null };
  else if (!rawMin || !rawMax) checks.salary = { error: "Enter both a minimum and a maximum salary, or leave both blank." };
  else if (!/^\d{1,9}$/.test(rawMin) || !/^\d{1,9}$/.test(rawMax)) checks.salary = { error: "Salary must be whole numbers only (digits 0–9)." };
  else {
    const lo = parseInt(rawMin, 10), hi = parseInt(rawMax, 10);
    checks.salary = lo < 10000 ? { error: "Minimum salary looks too low (at least PKR 10,000 per month)." }
      : hi > 5000000 ? { error: "Maximum salary looks too high (PKR 5,000,000 per month at most)." }
      : hi < lo ? { error: "Maximum salary cannot be lower than the minimum." }
      : { value: { min: lo, max: hi } };
  }

  const blurb = isString(b.blurb) ? clean(b.blurb) : "";
  checks.blurb = !blurb ? { error: "Enter a short description." }
    : blurb.length < 30 ? { error: "Description is too short — write at least 30 characters (" + blurb.length + " so far)." }
    : blurb.length > 300 ? { error: "Description must be 300 characters or fewer." }
    : MARKUP.test(blurb) ? { error: "Remove special characters such as < > { } from the description." }
    : { value: blurb };

  let lines = null;
  if (Array.isArray(b.responsibilities)) lines = b.responsibilities.filter(isString).map(clean).filter(Boolean);
  else if (isString(b.responsibilities)) lines = b.responsibilities.split(/\r?\n/).map(clean).filter(Boolean);
  if (!lines || lines.length === 0) checks.responsibilities = { error: "List at least one responsibility." };
  else if (lines.length > 6) checks.responsibilities = { error: "List at most 6 responsibilities (you entered " + lines.length + ")." };
  else {
    const bad = lines.findIndex((l) => l.length < 5 || l.length > 120 || MARKUP.test(l));
    checks.responsibilities = bad === -1 ? { value: lines }
      : { error: "Line " + (bad + 1) + " must be 5–120 characters with no < > { } characters." };
  }
  return collect(checks);
}

/* ---------- final version: inputs for the remaining modules ---------- */
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9 &.,'\-]*$/;
function company(v) {
  const value = isString(v) ? clean(v) : "";
  if (!value) return { error: "Enter your company name." };
  if (value.length < 2 || value.length > 60) return { error: "Company name must be 2–60 characters." };
  if (!COMPANY.test(value)) return { error: "Use letters, numbers, spaces and . , ' - & only." };
  return { value };
}
/* Free text (notes, comments, details): length limits and no markup characters. */
function text(v, label, min, max, required) {
  const value = isString(v) ? clean(v) : (v == null ? "" : null);
  if (value === null) return { error: label + " must be text." };
  if (!value) return required ? { error: label + " cannot be empty." } : { value: "" };
  if (value.length < min) return { error: label + " must be at least " + min + " characters." };
  if (value.length > max) return { error: label + " must be " + max + " characters or fewer." };
  if (MARKUP.test(value)) return { error: label + " cannot contain < > { } or similar characters." };
  return { value };
}
function phone(v) {
  const value = isString(v) ? clean(v) : "";
  if (!value) return { value: "" };
  if (!/^03\d{2}-?\d{7}$/.test(value)) return { error: "Use a Pakistani mobile number such as 0301-2345678." };
  return { value: value.replace(/^(\d{4})-?(\d{7})$/, "$1-$2") };
}
function cnic(v) {
  const value = isString(v) ? clean(v) : "";
  if (!value) return { value: "" };
  if (!/^\d{5}-?\d{7}-?\d$/.test(value)) return { error: "Use the CNIC format 12345-1234567-1." };
  const d = value.replace(/-/g, "");
  return { value: d.slice(0, 5) + "-" + d.slice(5, 12) + "-" + d.slice(12) };
}
/* Whole-number id from a URL parameter. */
const id = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);
/* ISO date (YYYY-MM-DD) between today+minDays and today+maxDays. */
function dateIn(v, label, minDays, maxDays) {
  const iso = (d) => d.toISOString().slice(0, 10);
  const s = isString(v) ? v.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) return { error: "Enter a valid " + label.toLowerCase() + "." };
  const lo = new Date(Date.now() + minDays * 864e5), hi = new Date(Date.now() + maxDays * 864e5);
  if (s < iso(lo)) return { error: label + " is too early." };
  if (s > iso(hi)) return { error: label + " is too far in the future." };
  return { value: s };
}
const ROLES = ["Admin", "Recruiter", "Applicant", "Interviewer", "HR Manager"];
const STAFF_ROLES = ["Admin", "Recruiter", "Interviewer", "HR Manager"];

module.exports = { clean, email, name, newPassword, loginPassword, collect, jobInput, company, text, phone, cnic, id, dateIn,
  STATUSES, REF, ROLES, STAFF_ROLES, CATEGORIES, LOCATIONS };
