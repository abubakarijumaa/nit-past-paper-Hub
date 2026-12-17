const SUPABASE_URL = "https://dqyrbktxkhvrffwzvovl.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRxeXJia3R4a2h2cmZmd3p2b3ZsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0NTU2MjAsImV4cCI6MjExMzAzMTYyMH0.aZGdL4qkc5m_1qnoaylaGVkuN6mUa4yrE8Rb6SsJOcUc";
const superbaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentRole = "student";
let currentUser = null;
let failedAttempts = 0;
let lockoutUntil = 0;
let lockoutTimer = null;

let approvedPapers = [];
let pendingPapers = [];
let hashRegistry = [];
let advices = [];

function switchRole(role) {
  currentRole = role;
  document.getElementById("tab-student").classList.toggle("active", role === "student");
  document.getElementById("tab-admin").classList.toggle("active", role === "admin");
  document.getElementById("login-error").classList.add("hidden");
}

function updatePasswordCounter() {
  const pass = document.getElementById("login-password").value;
  document.getElementById("pass-counter").textContent = `${pass.length} / 6 characters`;
}

function startLockout(seconds) {
  const alertBox = document.getElementById("lockout-alert");
  const loginBtn = document.getElementById("login-btn");
  lockoutUntil = Date.now() + seconds * 1000;
  loginBtn.disabled = true;
  alertBox.classList.remove("hidden");

  if (lockoutTimer) clearInterval(lockoutTimer);
  lockoutTimer = setInterval(() => {
    const remaining = Math.ceil((lockoutUntil - Date.now()) / 1000);
    if (remaining <= 0) {
      clearInterval(lockoutTimer);
      alertBox.classList.add("hidden");
      loginBtn.disabled = false;
      failedAttempts = 0;
    } else {
      alertBox.textContent = `Too many failed attempts. Locked for ${remaining}s (Brute-Force Protection).`;
    }
  }, 500);
}

function validateCredentials(email, password) {
  if (!email || password.length === 0 || password.length > 6) {
    return "Email is required and password must not be more than 6 characters.";
  }
  return null;
}

// Create new account with real email & password (max 6 chars)
async function handleSignUp() {
  if (Date.now() < lockoutUntil) return;

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  const errorEl = document.getElementById("login-error");

  const validationMsg = validateCredentials(email, password);
  if (validationMsg) {
    errorEl.textContent = validationMsg;
    errorEl.classList.remove("hidden");
    return;
  }

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: { data: { role: currentRole } }
  });

  if (error) {
    errorEl.textContent = error.message;
    errorEl.classList.remove("hidden");
    return;
  }

  errorEl.textContent = data.session
    ? "Account created and signed in."
    : "Account created. Check your email if confirmation is enabled, then sign in.";
  errorEl.classList.remove("hidden");
}

// Sign in using stored email & password from Supabase Auth
async function handleLogin(event) {
  event.preventDefault();
  if (Date.now() < lockoutUntil) return;

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  const errorEl = document.getElementById("login-error");

  const validationMsg = validateCredentials(email, password);
  if (validationMsg) {
    failedAttempts++;
    errorEl.textContent = validationMsg;
    errorEl.classList.remove("hidden");
    if (failedAttempts >= 3) startLockout(30);
    return;
  }

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    failedAttempts++;
    errorEl.textContent = error ? error.message : "Invalid email or password.";
    errorEl.classList.remove("hidden");
    if (failedAttempts >= 3) startLockout(30);
    return;
  }

  failedAttempts = 0;
  errorEl.classList.add("hidden");
  await enterSession(data.user);
}

async function enterSession(user) {
  currentUser = { email: user.email, role: currentRole };

  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-view").classList.remove("hidden");
  document.getElementById("user-email-display").textContent = currentUser.email;
  document.getElementById("role-badge").textContent = currentRole === "admin" ? "Admin Approval" : "Student";

  document.getElementById("student-panel").classList.toggle("hidden", currentRole !== "student");
  document.getElementById("admin-panel").classList.toggle("hidden", currentRole !== "admin");

  window.history.pushState({ loggedIn: true }, "", "#dashboard");
  await loadDataFromBackend();
  renderAll();
}

// Change password for the currently signed-in account
async function handleChangePassword() {
  const newPassInput = document.getElementById("new-password");
  const newPassword = newPassInput.value;

  if (!newPassword || newPassword.length > 6) {
    alert("New password must be 1 to 6 characters.");
    return;
  }

  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) {
    alert("Failed to update password: " + error.message);
    return;
  }

  newPassInput.value = "";
  alert("Password updated. Use this new password next time you sign in with this email.");
}

async function logout(message) {
  if (currentUser) {
    currentUser = null;
    await supabaseClient.auth.signOut();
  }
  document.getElementById("app-view").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
  document.getElementById("login-form").reset();
  updatePasswordCounter();
  if (message) alert(message);
}

window.addEventListener("popstate", () => {
  if (currentUser) {
    logout("Session ended: Logged out automatically on navigation back.");
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && currentUser) {
    logout("Session ended: Logged out automatically when leaving the website.");
  }
});

async function loadDataFromBackend() {
  const { data: papersData } = await supabaseClient
    .from("papers")
    .select("*")
    .order("created_at", { ascending: false });

  const allPapers = papersData || [];
  approvedPapers = allPapers.filter(p => p.status === "approved");
  pendingPapers = allPapers.filter(p => p.status === "pending");
  hashRegistry = allPapers.filter(p => p.status !== "rejected").map(p => p.file_hash);

  const { data: adviceData } = await supabaseClient
    .from("advices")
    .select("*")
    .order("created_at", { ascending: false });

  advices = adviceData || [];
}

function generateHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return "HASH-" + Math.abs(hash).toString(16).toUpperCase();
}

async function handlePaperSubmission(event) {
  event.preventDefault();
  if (!currentUser) return;

  const code = document.getElementById("paper-code").value.trim().toUpperCase();
  const title = document.getElementById("paper-title").value.trim();
  const program = document.getElementById("paper-program").value;
  const year = parseInt(document.getElementById("paper-year").value, 10);
  const type = document.getElementById("paper-type").value;
  const fileInput = document.getElementById("paper-file");
  const statusEl = document.getElementById("upload-status");

  const file = fileInput.files[0];
  if (!file) return;

  const allowedExt = [".pdf", ".doc", ".docx"];
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!allowedExt.includes(ext)) {
    statusEl.textContent = "Invalid file type. Only PDF or DOCX files are allowed.";
    statusEl.classList.remove("hidden");
    return;
  }

  const sanitizedCode = code.replace(/\s+/g, "");
  const sanitizedType = type.replace(/\s+/g, "");
  const renamedFile = `NIT_${sanitizedCode}_${sanitizedType}_${year}${ext}`;
  const hash = generateHash(`${code}|${type}|${year}|${file.size}`);

  if (hashRegistry.includes(hash)) {
    statusEl.textContent = `Duplicate detected (${hash}). This paper already exists.`;
    statusEl.classList.remove("hidden");
    return;
  }

  const { error } = await supabaseClient.from("papers").insert([{
    code,
    title,
    program,
    year,
    exam_type: type,
    file_name: renamedFile,
    file_hash: hash,
    submitted_by: currentUser.email,
    status: "pending"
  }]);

  if (error) {
    statusEl.textContent = "Error submitting paper: " + error.message;
    statusEl.classList.remove("hidden");
    return;
  }

  document.getElementById("upload-form").reset();
  statusEl.textContent = `Submitted as "${renamedFile}" (${hash}). Waiting for Admin Approval.`;
  statusEl.classList.remove("hidden");
  await loadDataFromBackend();
  renderAll();
}

async function approvePaper(id) {
  await supabaseClient.from("papers").update({ status: "approved" }).eq("id", id);
  await loadDataFromBackend();
  renderAll();
}

async function rejectPaper(id) {
  await supabaseClient.from("papers").update({ status: "rejected" }).eq("id", id);
  await loadDataFromBackend();
  renderAll();
}

async function recordDownload(id) {
  const paper = approvedPapers.find(p => p.id === id);
  if (!paper) return;

  await supabaseClient
    .from("papers")
    .update({ views: paper.views + 1, downloads: paper.downloads + 1 })
    .eq("id", id);

  await loadDataFromBackend();
  renderAll();
}

async function handleAdviceSubmission(event) {
  event.preventDefault();
  if (!currentUser) return;

  const text = document.getElementById("advice-text").value.trim();
  if (!text) return;

  const { error } = await supabaseClient.from("advices").insert([{
    author_email: currentUser.email,
    message: text
  }]);

  if (!error) {
    document.getElementById("advice-form").reset();
    await loadDataFromBackend();
    renderAll();
  }
}

function renderApprovedPapers() {
  const container = document.getElementById("approved-papers-list");
  const query = document.getElementById("search-input").value.trim().toLowerCase();
  const prog = document.getElementById("filter-program").value;
  const yr = document.getElementById("filter-year").value;
  const tp = document.getElementById("filter-type").value;

  const filtered = approvedPapers.filter(p => {
    const matchQuery = !query || p.code.toLowerCase().includes(query) || p.title.toLowerCase().includes(query);
    const matchProg = !prog || p.program === prog;
    const matchYr = !yr || String(p.year) === yr;
    const matchTp = !tp || p.exam_type === tp;
    return matchQuery && matchProg && matchYr && matchTp;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<p class="empty-state">No approved past papers match your filters.</p>`;
    return;
  }

  container.innerHTML = filtered.map(p => `
    <div class="paper-card">
      <h4>${p.code} — ${p.title}</h4>
      <div class="paper-meta">
        ${p.program} | ${p.exam_type} | ${p.year}<br>
        File: ${p.file_name}<br>
        Downloads: ${p.downloads}
      </div>
      <div class="card-actions">
        <button class="btn btn-primary" onclick="recordDownload('${p.id}')">Download Paper</button>
      </div>
    </div>
  `).join("");
}

function renderTrending() {
  const container = document.getElementById("trending-list");
  const ranked = [...approvedPapers]
    .sort((a, b) => (b.views + b.downloads) - (a.views + a.downloads))
    .slice(0, 3);

  if (ranked.length === 0) {
    container.innerHTML = `<p class="empty-state">No trending papers yet. Approved papers will rank here by views and downloads.</p>`;
    return;
  }

  container.innerHTML = ranked.map((p, idx) => `
    <div class="paper-card">
      <h4>#${idx + 1} ${p.code} — ${p.title}</h4>
      <div class="paper-meta">${p.exam_type} | ${p.year} | Downloads: ${p.downloads}</div>
    </div>
  `).join("");
}

function renderAdmin() {
  document.getElementById("stat-pending").textContent = pendingPapers.length;
  document.getElementById("stat-approved").textContent = approvedPapers.length;
  document.getElementById("stat-hashes").textContent = hashRegistry.length;
  document.getElementById("stat-advices").textContent = advices.length;

  const queueEl = document.getElementById("pending-queue-list");
  if (pendingPapers.length === 0) {
    queueEl.innerHTML = `<p class="empty-state">No papers waiting for approval.</p>`;
  } else {
    queueEl.innerHTML = pendingPapers.map(p => `
      <div class="paper-card">
        <h4>${p.code} — ${p.title}</h4>
        <div class="paper-meta">
          ${p.program} | ${p.exam_type} | ${p.year}<br>
          Renamed: ${p.file_name}<br>
          Hash: ${p.file_hash}<br>
          By: ${p.submitted_by}
        </div>
        <div class="card-actions">
          <button class="btn btn-success" onclick="approvePaper('${p.id}')">Approve</button>
          <button class="btn btn-danger" onclick="rejectPaper('${p.id}')">Reject</button>
        </div>
      </div>
    `).join("");
  }

  const hashEl = document.getElementById("hash-registry-list");
  if (hashRegistry.length === 0) {
    hashEl.innerHTML = `<p class="empty-state">No file hashes registered yet.</p>`;
  } else {
    hashEl.innerHTML = hashRegistry.map(h => `<div class="hash-item">${h}</div>`).join("");
  }
}

function renderAdvices() {
  const html = advices.length === 0
    ? `<p class="empty-state">No advices submitted yet.</p>`
    : advices.map(a => `
        <div class="advice-item">
          <strong>${a.author_email}</strong> (${new Date(a.created_at).toLocaleDateString()})<br>
          ${a.message}
        </div>
      `).join("");

  document.getElementById("student-advice-list").innerHTML = html;
  document.getElementById("admin-advice-list").innerHTML = html;
}

function renderAll() {
  renderApprovedPapers();
  renderTrending();
  renderAdmin();
  renderAdvices();
}
