// VTOP Auto Login - background worker.
// Opens VTOP, connects to Gmail (for OTP), and reads the latest OTP email.
// OTP methods:
//   0. Gmail inbox feed (default - no setup, uses the Gmail sign-in already in this browser)
// Optional backups, used alongside the feed if set up:
//   1. chrome.identity (needs developer to add oauth2 to manifest)
//   2. Apps Script URL (user deploys a small script)
//   3. Manual OAuth with stored refresh token

const VTOP_START = "https://vtop.vitap.ac.in/vtop/open/page";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const OTP_QUERY = 'from:noreply.sdc@vitap.ac.in subject:"VTOP Login OTP" newer_than:1d';
const REDIRECT_URI = "http://127.0.0.1:53682/";

// ---------- toolbar button / keyboard shortcut ----------

chrome.action.onClicked.addListener(async () => {
  const { username, password } = await chrome.storage.local.get(["username", "password"]);
  if (!username || !password) {
    chrome.runtime.openOptionsPage();
    return;
  }
  chrome.tabs.create({ url: VTOP_START });
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

// ---------- messages from the options page and the VTOP page ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    connectGmail: () => connectGmail(),
    gmailStatus: () => gmailStatus(),
    disconnectGmail: () => disconnectGmail(),
    getOtp: () => waitForOtp(msg.since, msg.timeoutMs, _sender.tab && _sender.tab.id),
    testOtp: () => waitForOtp(Date.now() - 24 * 3600 * 1000, 1),
    getOtpMethod: () => Promise.resolve(getOtpMethodSync()),
    feedStatus: () => feedStatus(),
  };
  const handler = handlers[msg && msg.type];
  if (!handler) return false;
  handler()
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
  return true;
});

// ---------- detect which OTP method is available ----------

function hasChromeIdentity() {
  try {
    const manifest = chrome.runtime.getManifest();
    const clientId = manifest.oauth2 && manifest.oauth2.client_id;
    // The manifest ships with a placeholder ID; that doesn't count as set up.
    return !!(chrome.identity && chrome.identity.getAuthToken && clientId && !/DEVELOPER_FILLS_THIS_IN/.test(clientId));
  } catch { return false; }
}

function getOtpMethodSync() {
  if (hasChromeIdentity()) return { method: "identity" };
  return { method: "script" };
}

// ---------- Gmail connection ----------

async function connectGmail() {
  if (hasChromeIdentity()) {
    const result = await chrome.identity.getAuthToken({ interactive: true });
    const token = (result && result.token) || result;
    if (!token) throw new Error("Gmail connection was cancelled.");
    return { connected: true };
  }
  throw new Error("Click 'Connect Gmail' after setting up the OTP method in settings.");
}

async function getAccessToken() {
  if (hasChromeIdentity()) {
    try {
      const result = await chrome.identity.getAuthToken({ interactive: false });
      const token = (result && result.token) || result;
      if (token) return token;
    } catch {}
  }

  const s = await chrome.storage.session.get(["accessToken", "accessTokenExpiry"]);
  if (s.accessToken && Date.now() < s.accessTokenExpiry) return s.accessToken;

  const { refreshToken } = await chrome.storage.local.get("refreshToken");
  if (refreshToken) {
    try {
      const data = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
      await cacheAccessToken(data);
      return data.access_token;
    } catch (err) {
      await chrome.storage.local.set({ gmailError: "Gmail connection expired: " + err.message });
      throw err;
    }
  }

  throw new Error("Gmail is not connected. Open the extension options and connect it.");
}

async function gmail(path) {
  const token = await getAccessToken();
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, {
    headers: { Authorization: "Bearer " + token },
  });
  if (!res.ok) throw new Error("Gmail error " + res.status);
  return res.json();
}

async function gmailStatus() {
  if (hasChromeIdentity()) {
    try {
      const result = await chrome.identity.getAuthToken({ interactive: false });
      const token = (result && result.token) || result;
      if (token) {
        const profile = await gmail("profile");
        return { connected: true, email: profile.emailAddress, method: "identity" };
      }
    } catch {}
    return { connected: false, method: "identity" };
  }

  const { refreshToken, gmailError, otpUrl } = await chrome.storage.local.get(["refreshToken", "gmailError", "otpUrl"]);
  if (otpUrl) return { connected: true, method: "script", note: "Using Apps Script" };
  if (!refreshToken) return { connected: false, error: gmailError || "" };
  try {
    const profile = await gmail("profile");
    return { connected: true, email: profile.emailAddress };
  } catch (err) {
    return { connected: false, error: String(err.message || err) };
  }
}

async function disconnectGmail() {
  if (hasChromeIdentity()) {
    try {
      const result = await chrome.identity.getAuthToken({ interactive: false });
      const token = (result && result.token) || result;
      if (token) await chrome.identity.removeCachedAuthToken({ token });
    } catch {}
  }
  await chrome.storage.local.remove(["refreshToken", "gmailError"]);
  await chrome.storage.session.remove(["accessToken", "accessTokenExpiry"]);
  return { connected: false };
}

// ---------- manual OAuth helpers (fallback when chrome.identity unavailable) ----------

function base64Url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(len = 48) {
  return base64Url(crypto.getRandomValues(new Uint8Array(len)));
}

async function startManualOAuthConnect() {
  const { clientId } = await chrome.storage.local.get("clientId");
  if (!clientId) throw new Error("Add your Google OAuth Client ID first.");
  const { gmailAddress } = await chrome.storage.local.get("gmailAddress");

  const verifier = randomString();
  const challenge = base64Url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  );
  const state = randomString(16);
  await chrome.storage.session.set({ oauthPending: { verifier, state } });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  if (gmailAddress) params.set("login_hint", gmailAddress);

  await chrome.tabs.create({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + params });
  return { started: true };
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  const url = changeInfo.url;
  if (!url || !url.startsWith(REDIRECT_URI)) return;

  const { oauthPending } = await chrome.storage.session.get("oauthPending");
  if (!oauthPending) return;
  await chrome.storage.session.remove("oauthPending");

  const params = new URL(url).searchParams;
  let resultPage;
  try {
    if (params.get("error")) throw new Error("Google said: " + params.get("error"));
    if (params.get("state") !== oauthPending.state) throw new Error("Sign-in state mismatch, try again.");
    await exchangeCode(params.get("code"), oauthPending.verifier);
    await chrome.storage.local.set({ gmailError: "" });
    resultPage = chrome.runtime.getURL("options.html#connected");
  } catch (err) {
    await chrome.storage.local.set({ gmailError: String(err.message || err) });
    resultPage = chrome.runtime.getURL("options.html#error");
  }
  chrome.tabs.update(tabId, { url: resultPage });
});

async function tokenRequest(body) {
  const { clientId, clientSecret } = await chrome.storage.local.get(["clientId", "clientSecret"]);
  if (!clientId) throw new Error("OAuth Client ID not configured.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret || "", ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || "Token request failed");
  return data;
}

async function exchangeCode(code, verifier) {
  const data = await tokenRequest({
    code,
    code_verifier: verifier,
    redirect_uri: REDIRECT_URI,
    grant_type: "authorization_code",
  });
  if (!data.refresh_token) throw new Error("Google did not return a refresh token. Remove the app's access in your Google account and connect again.");
  await chrome.storage.local.set({ refreshToken: data.refresh_token });
  await cacheAccessToken(data);
}

async function cacheAccessToken(data) {
  await chrome.storage.session.set({
    accessToken: data.access_token,
    accessTokenExpiry: Date.now() + (data.expires_in - 60) * 1000,
  });
}

// ---------- finding the OTP ----------

// The OTP can be any length (4-16) and may mix letters, digits and symbols, e.g. "482913",
// "8301749265" or "aB#9x!2". We look for a label like "OTP" or "One-Time Password" and take
// the first code-looking word after it, skipping filler words such as "for VTOP login is".
const OTP_LABEL = /one[\s-]*time[\s-]*password|\botp\b|pass\s*code|verification\s+code|security\s+code/gi;
const OTP_FILLER = /^(is|are|was|for|to|of|your|the|a|vtop|login|log|in|here|below|code)$/i;

function looksLikeCode(word) {
  if (word.length < 4 || word.length > 16 || OTP_FILLER.test(word)) return false;
  return /\d/.test(word) ||                         // has a digit: 482913, Ab3xQ9
    /[^A-Za-z0-9]/.test(word) ||                    // has a symbol: aB#xQ!
    (/^[A-Z]+$/.test(word) && word.length >= 5);    // all capitals: QWERTY
}

function extractOtp(text) {
  // VTOP's own email: "...Your One-Time Password MKY+9!nAx ⏱ Expires in 3 minutes".
  // Take the code exactly as written, since it can start or end with any symbol.
  const exact = /Your One-Time Password\s+(\S{4,16})\s+(?:⏱|Expires)/i.exec(text);
  if (exact) return exact[1];
  for (const label of text.matchAll(OTP_LABEL)) {
    const after = text.slice(label.index + label[0].length).split(/\s+/).slice(0, 8);
    for (let word of after) {
      // Drop separators in front ("OTP: 1234", "OTP-1234") and sentence punctuation after.
      word = word.replace(/^[:=\-–—"'(]+/, "").replace(/["')]*[.,;]?["')]*$/, "");
      if (!word) continue;
      if (looksLikeCode(word)) return word;
      if (!OTP_FILLER.test(word)) break; // a real word like "valid": this label isn't the code
    }
  }
  // No label found: fall back to the first standalone number of 4 to 12 digits.
  const m = /(?:^|\s)(\d{4,12})(?=$|\s|[.,;])/.exec(text);
  return m ? m[1] : null;
}

async function findOtpSince(since) {
  const list = await gmail("messages?maxResults=5&q=" + encodeURIComponent(OTP_QUERY));
  for (const { id } of list.messages || []) {
    const msg = await gmail(`messages/${id}?format=minimal`);
    if (Number(msg.internalDate) < since - 20000) continue;
    const otp = extractOtp(msg.snippet || "");
    if (otp) return otp;
  }
  return null;
}

async function findOtpViaScript(otpUrl, since) {
  const url = otpUrl + "?" + new URLSearchParams({ since: String(since) });
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error("OTP script returned HTTP " + res.status + ". Check the URL is correct and the script is deployed.");
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      "The OTP script didn't return valid data. Make sure it's deployed as a Web app with access 'Anyone'. " +
      "If you edited the script, click Deploy > Manage deployments > edit the existing one > Deploy."
    );
  }
  if (!data.ok) throw new Error("OTP script error: " + (data.error || "unknown"));
  return data.otp || null;
}

// ---------- Gmail inbox feed (no setup) ----------
// Gmail serves a read-only Atom feed of unread inbox mail at /mail/u/N/feed/atom for Google
// Workspace accounts (the college account is one). The extension reads it with the Gmail
// sign-in already in this browser, so there is nothing to configure. Each entry's <summary>
// is Gmail's preview text, which includes "Your One-Time Password 123456".

const FEED_MAX_ACCOUNTS = 10;
const COLLEGE_DOMAIN = /@vitapstudent\.ac\.in$/i;

function xmlTag(xml, name) {
  const m = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">").exec(xml);
  return m ? m[1] : "";
}

// Turns "&lt;" back into "<" and so on. Gmail sometimes escapes the preview twice
// ("&amp;#39;"), so keep decoding until nothing changes. That matters now that an OTP can
// contain symbols like & < > ' ".
function xmlText(s) {
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&amp;/g, "&");
    if (s === before) break;
  }
  return s;
}

// Returns { account, entries } for signed-in account slot n, or null if there is no feed there.
async function readFeed(n) {
  // Empty account slots either redirect to slot 0 or hang, so cap each request.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  let xml;
  try {
    const res = await fetch(`https://mail.google.com/mail/u/${n}/feed/atom`, {
      credentials: "include", cache: "no-store", signal: abort.signal,
    });
    if (!res.ok) return null;
    xml = await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  if (!/<feed[\s>]/.test(xml)) return null; // a sign-in page, not a feed
  const account = (/[\w.+-]+@[\w.-]+\.\w+/.exec(xmlText(xmlTag(xml, "title"))) || [""])[0];
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    title: xmlText(xmlTag(e, "title")),
    summary: xmlText(xmlTag(e, "summary")),
    from: xmlText(xmlTag(e, "email")),
    time: Date.parse(xmlTag(e, "issued") || xmlTag(e, "modified")) || 0,
  }));
  return { account, entries };
}

function otpFromFeed(feed, since) {
  const hits = feed.entries
    .filter((e) => /VTOP Login OTP/i.test(e.title) && /vitap\.ac\.in$/i.test(e.from || "vitap.ac.in"))
    .filter((e) => e.time >= since - 20000)
    .sort((a, b) => b.time - a.time);
  for (const e of hits) {
    const otp = extractOtp(e.summary);
    if (otp) return otp;
  }
  return null;
}

// Every signed-in Gmail account in this browser that serves a feed, college accounts first.
async function listFeeds() {
  const { feedIndex } = await chrome.storage.local.get("feedIndex");
  // Fast path: the remembered slot still holds a college account.
  if (Number.isInteger(feedIndex)) {
    const feed = await readFeed(feedIndex);
    if (feed && COLLEGE_DOMAIN.test(feed.account)) return [{ n: feedIndex, ...feed }];
  }
  // Read every slot at once. Slots past the last signed-in account redirect to slot 0
  // (a repeat, dropped below) or hang until readFeed's timeout.
  const slots = await Promise.all(
    [...Array(FEED_MAX_ACCOUNTS).keys()].map(async (n) => ({ n, feed: await readFeed(n) }))
  );
  const seen = new Set();
  const feeds = [];
  for (const { n, feed } of slots) {
    if (!feed || seen.has(feed.account)) continue;
    seen.add(feed.account);
    feeds.push({ n, ...feed });
  }
  feeds.sort((a, b) => COLLEGE_DOMAIN.test(b.account) - COLLEGE_DOMAIN.test(a.account));
  // Remember the college account's slot so later polls read just that one feed.
  if (feeds[0] && COLLEGE_DOMAIN.test(feeds[0].account)) {
    await chrome.storage.local.set({ feedIndex: feeds[0].n, feedAccount: feeds[0].account });
  }
  return feeds;
}

// ---------- signing in to the college Gmail when it's missing ----------
// An extension only sees the Chrome profile it's installed in; it can't open or read another
// profile. But one profile can hold several Google accounts, so if the college account isn't
// signed in here, we open Google's "add another account" page in a new tab. Nothing else in
// the profile changes. Once the account shows up we close that tab and go back to VTOP.

const ADD_ACCOUNT_URL = "https://accounts.google.com/AddSession?service=mail&continue=" +
  encodeURIComponent("https://mail.google.com/mail/");

async function openCollegeSignIn(vtopTabId) {
  const { signInTabId } = await chrome.storage.session.get("signInTabId");
  if (signInTabId != null) {
    try { await chrome.tabs.get(signInTabId); return; } catch {} // still open, don't open another
  }
  const tab = await chrome.tabs.create({ url: ADD_ACCOUNT_URL, active: true });
  await chrome.storage.session.set({ signInTabId: tab.id, signInReturnTo: vtopTabId ?? null });
}

async function closeCollegeSignIn() {
  const { signInTabId, signInReturnTo } = await chrome.storage.session.get(["signInTabId", "signInReturnTo"]);
  if (signInTabId == null) return;
  await chrome.storage.session.remove(["signInTabId", "signInReturnTo"]);
  try { await chrome.tabs.remove(signInTabId); } catch {}
  if (signInReturnTo != null) {
    try { await chrome.tabs.update(signInReturnTo, { active: true }); } catch {}
  }
}

async function findOtpViaFeed(since, vtopTabId) {
  const feeds = await listFeeds();
  if (!feeds.some((f) => COLLEGE_DOMAIN.test(f.account))) {
    // Not signed in to the college Gmail here: open the sign-in tab and keep waiting.
    // waitForOtp calls us again every few seconds, so the OTP is picked up once you sign in.
    await openCollegeSignIn(vtopTabId);
    throw new Error(
      "Your @vitapstudent.ac.in Gmail isn't signed in to this browser. Sign in using the tab that opened, then try again."
    );
  }
  await closeCollegeSignIn();
  for (const feed of feeds) {
    const otp = otpFromFeed(feed, since);
    if (otp) {
      await chrome.storage.local.set({ feedIndex: feed.n, feedAccount: feed.account });
      return otp;
    }
  }
  return null;
}

async function feedStatus() {
  await chrome.storage.local.remove("feedIndex"); // rescan, in case accounts changed
  const feeds = await listFeeds();
  const college = feeds.find((f) => COLLEGE_DOMAIN.test(f.account));
  return { college: college ? college.account : "", accounts: feeds.map((f) => f.account) };
}

async function waitForOtp(since, timeoutMs = 120000, vtopTabId) {
  const { otpUrl } = await chrome.storage.local.get("otpUrl");
  const canUseGmailApi = hasChromeIdentity() || !!(await chrome.storage.local.get("refreshToken")).refreshToken;

  // The inbox feed needs no setup, so it always runs. The Apps Script / Gmail API methods
  // run alongside it if they've been set up, in case the feed is unavailable.
  const methods = [(s) => findOtpViaFeed(s, vtopTabId)];
  if (otpUrl) methods.push((s) => findOtpViaScript(otpUrl, s));
  if (canUseGmailApi) methods.push(findOtpSince);

  const deadline = Date.now() + timeoutMs;
  let lastError;
  for (;;) { // always tries at least once, even with a tiny timeout
    for (const find of methods) {
      try {
        const otp = await find(since);
        if (otp) return { otp };
      } catch (err) {
        lastError = err;
      }
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw lastError || new Error(
    "No OTP email arrived in time. Make sure you're signed in to your college Gmail (mail.google.com) in this browser."
  );
}
