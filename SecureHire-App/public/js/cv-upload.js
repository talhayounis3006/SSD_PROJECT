(function () {
  "use strict";

  const user = getPageUser(["Applicant"]);
  if (!user) return;

  const MAX_BYTES = 2 * 1024 * 1024;                     // 2 MB
  const ALLOWED = ["pdf", "doc", "docx"];                // allow-list
  const SIGNATURES = {                                   // first bytes of each type
    pdf:  [[0x25, 0x50, 0x44, 0x46]],                    // %PDF
    docx: [[0x50, 0x4B, 0x03, 0x04]],                    // ZIP container
    doc:  [[0xD0, 0xCF, 0x11, 0xE0]]                     // OLE2 container
  };
  const DANGEROUS = ["exe", "js", "bat", "cmd", "com", "scr", "ps1", "vbs", "html", "htm", "svg", "php", "jar", "msi", "sh", "dll"];

  const input = document.getElementById("cvFile");
  const errEl = document.getElementById("cvError");
  const infoEl = document.getElementById("cvInfo");
  const form = document.getElementById("cvForm");
  let accepted = null;   

  function fmtSize(n) { return n < 1024 * 1024 ? (n / 1024).toFixed(1) + " KB" : (n / 1024 / 1024).toFixed(2) + " MB"; }

  function reject(message) {
    accepted = null;
    input.value = "";                      
    input.setAttribute("aria-invalid", "true");
    errEl.textContent = message;
    infoEl.classList.remove("is-visible", "is-success", "is-error");
  }

  function readSignature(file) {
    return new Promise(function (resolve) {
      const reader = new FileReader();
      reader.onload = function () { resolve(Array.from(new Uint8Array(reader.result))); };
      reader.onerror = function () { resolve(null); };
      reader.readAsArrayBuffer(file.slice(0, 4));
    });
  }

  function validate(file) {
    const name = file.name;
    if (name.length > 100) return Promise.resolve("File name is too long (100 characters maximum).");
    const parts = name.toLowerCase().split(".");
    const ext = parts.length > 1 ? parts.pop() : "";
    if (!ext) return Promise.resolve("The file has no extension. Allowed types: PDF, DOC, DOCX.");
    if (ALLOWED.indexOf(ext) === -1) return Promise.resolve("“." + ext + "” files are not allowed. Allowed types: PDF, DOC, DOCX.");
    if (parts.slice(1).some(function (p) { return DANGEROUS.indexOf(p) !== -1; })) {
      return Promise.resolve("Files with a hidden second extension (e.g. cv.exe.pdf) are not accepted.");
    }
    if (file.size === 0) return Promise.resolve("The selected file is empty.");
    if (file.size > MAX_BYTES) return Promise.resolve("File is too large (" + fmtSize(file.size) + "). The maximum size is 2 MB.");
    return readSignature(file).then(function (bytes) {
      if (!bytes) return "The file could not be read. Please choose another file.";
      const ok = SIGNATURES[ext].some(function (sig) { return sig.every(function (b, i) { return bytes[i] === b; }); });
      return ok ? "" : "The file contents do not look like a real ." + ext.toUpperCase() + " file.";
    });
  }

  input.addEventListener("change", function () {
    errEl.textContent = "";
    input.removeAttribute("aria-invalid");
    infoEl.classList.remove("is-visible", "is-success", "is-error");
    const file = input.files && input.files[0];
    if (!file) { accepted = null; return; }
    validate(file).then(function (problem) {
      if (problem) { reject(problem); return; }
      accepted = file;
      infoEl.textContent = "Ready to attach: " + file.name + " (" + fmtSize(file.size) + ")";   // textContent: filename is untrusted
      infoEl.classList.add("is-visible", "is-success");
    });
  });

  /* ---------- CV currently on the server (FINAL: real upload) ---------- */
  const currentEl = document.getElementById("cvCurrent");
  const downloadBtn = document.getElementById("cvDownload");
  const deleteBtn = document.getElementById("cvDelete");
  const attachBtn = document.getElementById("cvAttach");

  function showCurrent(cv) {
    currentEl.classList.remove("is-success", "is-error");
    if (cv) {
      currentEl.textContent = "CV on your profile: " + cv.fileName + " (" + fmtSize(cv.size) + "), uploaded " + timeAgo(cv.uploadedAt) + ". You can apply for jobs.";
      currentEl.classList.add("is-success");
      attachBtn.textContent = "Replace CV";
    } else {
      currentEl.textContent = "No CV attached yet. You must attach your CV before you can apply for a job.";
      currentEl.classList.add("is-error");
      attachBtn.textContent = "Attach CV";
    }
    downloadBtn.hidden = !cv;
    deleteBtn.hidden = !cv;
    if (!cv) confirmBox.hidden = true;
  }

  async function loadCurrent() {
    const res = await Api.get("/profile/cv");
    if (!res.ok) { currentEl.textContent = res.data.error || "Could not check your CV."; currentEl.classList.add("is-error"); return; }
    showCurrent(res.data.cv);
  }
  loadCurrent();

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!accepted) {
      if (!errEl.textContent) errEl.textContent = "Choose a CV file first.";
      return;
    }
    attachBtn.disabled = true;
    const res = await Api.upload("/profile/cv", accepted);   
    attachBtn.disabled = false;
    if (!res.ok) { reject(res.data.error || "The CV could not be uploaded."); showToastGlobal(res.data.error || "Upload failed.", true); return; }
    accepted = null; input.value = "";
    infoEl.classList.remove("is-visible", "is-success", "is-error");
    showCurrent(res.data.cv);
    showToastGlobal(res.data.message || "CV attached to your profile.", false);
  });

  document.getElementById("cvClear").addEventListener("click", function () {
    accepted = null; input.value = "";
    errEl.textContent = ""; input.removeAttribute("aria-invalid");
    infoEl.classList.remove("is-visible", "is-success", "is-error");
  });

  downloadBtn.addEventListener("click", async function () {
    const r = await Api.download("/profile/cv/link");
    if (!r.ok) showToastGlobal(r.data.error || "Could not download your CV.", true);
  });

 
  const confirmBox = document.getElementById("cvDeleteConfirm");
  deleteBtn.addEventListener("click", function () {
    confirmBox.hidden = false;
    document.getElementById("cvDeleteNo").focus();
  });
  document.getElementById("cvDeleteNo").addEventListener("click", function () {
    confirmBox.hidden = true;
    deleteBtn.focus();
  });
  document.getElementById("cvDeleteYes").addEventListener("click", async function () {
    confirmBox.hidden = true;
    const r = await Api.del("/profile/cv");
    showToastGlobal(r.ok ? r.data.message : (r.data.error || "Could not delete the CV."), !r.ok);
    if (r.ok) showCurrent(null);
  });
})();
