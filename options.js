const statusEl = document.getElementById("status");

function show(text, kind = "", el = statusEl) {
  el.textContent = text;
  el.className = "status " + kind;
}

function appsScript() {
  return `// VTOP Auto Login - returns the newest VTOP login OTP from this Gmail.

function doGet(e) {
  var threads = GmailApp.search('from:noreply.sdc@vitap.ac.in subject:"VTOP Login OTP" newer_than:1d', 0, 5);
  var best = null;
  var since = Number((e && e.parameter && e.parameter.since) || 0);
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m) {
      var time = m.getDate().getTime();
      if (time < since - 20000) return;
      var text = m.getPlainBody();
      var match = /One-Time Password\\D{0,20}(\\d{6})/i.exec(text) || /\\b(\\d{6})\\b/.exec(text);
      if (match && (!best || time > best.time)) best = { otp: match[1], time: time };
    });
  });
  return ContentService.createTextOutput(JSON.stringify({ ok: true, otp: best ? best.otp : null }))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
}

// --- detect which OTP method is available ---
async function detectMethod() {
  const res = await chrome.runtime.sendMessage({ type: "getOtpMethod" });
  return (res && res.ok && res.method) || "script";
}

// --- load saved values ---
async function load() {
  const saved = await chrome.storage.local.get([
    "username", "password", "autoLogin", "otpUrl",
    "gmailAddress", "clientId", "clientSecret",
  ]);
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ""; };
  setVal("username", saved.username);
  setVal("password", saved.password);
  setVal("otpUrl", saved.otpUrl);
  setVal("gmailAddress", saved.gmailAddress);
  setVal("clientId", saved.clientId);
  setVal("clientSecret", saved.clientSecret);
  document.getElementById("autoLogin").checked = saved.autoLogin !== false;
}

// --- save ---
async function saveLogin() {
  const data = {
    username: document.getElementById("username").value.trim(),
    password: document.getElementById("password").value.trim(),
    autoLogin: document.getElementById("autoLogin").checked,
  };
  await chrome.storage.local.set(data);
  show("Login saved.", "ok");
}

async function saveAll() {
  const data = {
    username: document.getElementById("username").value.trim(),
    password: document.getElementById("password").value.trim(),
    autoLogin: document.getElementById("autoLogin").checked,
  };
  const otpUrlEl = document.getElementById("otpUrl");
  if (otpUrlEl) data.otpUrl = otpUrlEl.value.trim();
  const gmailEl = document.getElementById("gmailAddress");
  if (gmailEl) data.gmailAddress = gmailEl.value.trim();
  const cidEl = document.getElementById("clientId");
  if (cidEl) data.clientId = cidEl.value.trim();
  const csEl = document.getElementById("clientSecret");
  if (csEl) data.clientSecret = csEl.value.trim();
  await chrome.storage.local.set(data);
}

// --- status display ---
async function refreshStatus() {
  const res = await chrome.runtime.sendMessage({ type: "gmailStatus" });
  if (!res.ok) {
    show(res.error || "Could not check Gmail status.", "bad");
    return;
  }
  if (res.connected) {
    const detail = res.email ? res.email : (res.note || "connected");
    show("Gmail connected: " + detail + ". You're all set!", "ok");
    if (res.method === "identity") {
      document.getElementById("disconnectIdentity").hidden = false;
      document.getElementById("testIdentity").hidden = false;
    }
  } else if (res.method === "identity") {
    show("Click 'Connect Gmail' to link your college email.");
  } else {
    const { otpUrl } = await chrome.storage.local.get("otpUrl");
    if (otpUrl) show("OTP script URL saved. Click 'Save & Test' to verify it works.");
    else show("No backup method set up (not needed if the automatic method above says Ready).");
  }
}

// --- setup layout based on available method ---
async function setupLayout() {
  const method = await detectMethod();

  if (method === "identity") {
    document.getElementById("identityPane").hidden = false;
    document.getElementById("scriptPane").hidden = true;
    document.getElementById("manualOAuthPane").hidden = true;
  } else {
    document.getElementById("identityPane").hidden = true;
    document.getElementById("scriptPane").hidden = false;
    document.getElementById("manualOAuthPane").hidden = false;
  }
}

// --- test OTP ---
async function testOtp(el = statusEl) {
  if (!(el instanceof HTMLElement)) el = statusEl;
  show("Checking your email for a VTOP OTP from the last 24 hours…", "", el);
  const res = await chrome.runtime.sendMessage({ type: "testOtp" });
  if (res.ok && res.otp) {
    show("Working! Latest VTOP OTP found: " + res.otp, "ok", el);
  } else if (res.ok || /arrive in time/i.test(res.error || "")) {
    show("Connected, but no unread VTOP OTP email in the last 24 hours. That's fine — it'll work at your next login.", "ok", el);
  } else {
    show("Test failed: " + (res.error || "unknown error"), "bad", el);
  }
}

// --- event handlers ---

document.getElementById("saveLogin").onclick = async () => {
  await saveLogin();
  setTimeout(refreshStatus, 500);
};

document.getElementById("copyScript").onclick = async () => {
  await navigator.clipboard.writeText(appsScript());
  show("Script copied! Paste it into script.google.com (step 2 above).", "ok");
};

document.getElementById("saveScript").onclick = async () => {
  await saveAll();
  const { otpUrl } = await chrome.storage.local.get("otpUrl");
  if (!otpUrl) {
    show("Paste the Web app URL first.", "bad");
    return;
  }
  await testOtp();
};

document.getElementById("connectIdentity").onclick = async () => {
  show("Opening Gmail sign-in…");
  const res = await chrome.runtime.sendMessage({ type: "connectGmail" });
  if (res.ok) {
    show("Gmail connected!", "ok");
    document.getElementById("disconnectIdentity").hidden = false;
    document.getElementById("testIdentity").hidden = false;
    await testOtp();
  } else {
    show(res.error || "Connection failed.", "bad");
  }
};

document.getElementById("disconnectIdentity").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "disconnectGmail" });
  document.getElementById("disconnectIdentity").hidden = true;
  document.getElementById("testIdentity").hidden = true;
  show("Gmail disconnected.");
};

document.getElementById("testIdentity").onclick = testOtp;

document.getElementById("connectManual").onclick = async () => {
  await saveAll();
  const { clientId } = await chrome.storage.local.get("clientId");
  if (!clientId) {
    show("Enter the OAuth Client ID first.", "bad");
    return;
  }
  show("Opening Google sign-in…");
  // Manual OAuth uses the old PKCE flow
  const res = await chrome.runtime.sendMessage({ type: "connectGmail" });
  if (!res.ok) show(res.error, "bad");
  else show("A Google sign-in tab opened. Pick your college account and allow access.");
};

document.getElementById("disconnectManual").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "disconnectGmail" });
  refreshStatus();
};

// --- automatic inbox-feed method ---
async function refreshFeedStatus() {
  const el = document.getElementById("feedStatus");
  el.className = "status";
  el.textContent = "Checking which Gmail accounts are signed in…";
  const res = await chrome.runtime.sendMessage({ type: "feedStatus" });
  if (res && res.ok && res.college) {
    el.textContent = "Ready: reading OTPs from " + res.college + ".";
    el.className = "status ok";
  } else if (res && res.ok && res.accounts.length) {
    el.textContent = "Signed in to " + res.accounts.join(", ") +
      ", but not your @vitapstudent.ac.in account. Sign in to it at mail.google.com (add it as another account).";
    el.className = "status bad";
  } else {
    el.textContent = "Not signed in to Gmail in this browser. Sign in to your @vitapstudent.ac.in account at mail.google.com.";
    el.className = "status bad";
  }
}

document.getElementById("testFeed").onclick = async () => {
  await refreshFeedStatus();
  if (/^Ready/.test(document.getElementById("feedStatus").textContent)) {
    await testOtp(document.getElementById("feedStatus"));
  }
};

// --- init ---
refreshFeedStatus();
setupLayout().then(load).then(refreshStatus);
