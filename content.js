// VTOP Auto Login - runs on every vtop.vitap.ac.in/vtop/* page.
// It works out which screen we're on (landing, login form, OTP) and does that screen's step.

(async function () {
  const settings = await chrome.storage.local.get(["username", "password", "autoLogin"]);
  if (settings.autoLogin === false) return;
  if (!settings.username || !settings.password) return;

  const $ = (sel) => document.querySelector(sel);
  const visible = (el) => !!el && el.offsetParent !== null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log("[VAL]", ...a);

  // Stops us retrying forever if something goes wrong (wrong password, etc.).
  function allowAttempt(step, max = 2, windowMs = 60000) {
    const key = "val_" + step;
    const now = Date.now();
    const recent = JSON.parse(sessionStorage.getItem(key) || "[]").filter((t) => now - t < windowMs);
    if (recent.length >= max) return false;
    recent.push(now);
    sessionStorage.setItem(key, JSON.stringify(recent));
    return true;
  }

  function banner(text, isError = false) {
    let el = document.getElementById("val-banner");
    if (!el) {
      el = document.createElement("div");
      el.id = "val-banner";
      el.style.cssText =
        "position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:999999;" +
        "padding:8px 14px;border-radius:6px;font:14px system-ui,sans-serif;color:#fff;" +
        "box-shadow:0 2px 8px rgba(0,0,0,.3)";
      document.body.appendChild(el);
    }
    el.style.background = isError ? "#c0392b" : "#2563eb";
    el.textContent = "VTOP Auto Login: " + text;
  }

  function setValue(input, value) {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---- Screen 1: landing page with Student / Employee / Parent buttons ----
  const studentForm = $("#stdForm");
  if (studentForm && !$("#vtopLoginForm")) {
    if (!allowAttempt("landing", 12, 120000)) return;
    banner("opening student login…");
    studentForm.submit();
    return;
  }

  // ---- Screen 3: OTP box. VTOP asks for it after inactivity or from a new IP address. ----
  const otpInput = $("#securityOtpCode");
  if (visible(otpInput)) {
    await handleOtp(otpInput);
    return;
  }

  // ---- Screen 2: username / password / captcha form ----
  const loginForm = $("#vtopLoginForm");
  if (loginForm && visible($("#username"))) {
    await handleLogin(loginForm);
  }

  async function handleOtp(otpInput) {
    if (!allowAttempt("otp", 3, 180000)) {
      banner("OTP didn't work automatically. Type it from your email.", true);
      return;
    }
    banner("waiting for the OTP email…");
    // The OTP was sent when we submitted the password. If we don't know when, look back 3 minutes
    // (VTOP OTPs expire after 180 seconds).
    const since = Number(sessionStorage.getItem("val_submittedAt")) || Date.now() - 180000;
    const tried = new Set();
    for (let round = 0; round < 2; round++) {
      let res;
      try {
        // Up to ~3 minutes (the OTP's lifetime), which leaves time to sign in to Gmail if needed.
        res = await chrome.runtime.sendMessage({ type: "getOtp", since, timeoutMs: 170000 });
      } catch (err) {
        res = { ok: false, error: String(err) };
      }
      if (!res || !res.ok) {
        banner((res && res.error) || "couldn't read the OTP. Type it from your email.", true);
        otpInput.focus();
        return;
      }
      if (tried.has(res.otp)) break; // no newer OTP than the one that was rejected
      tried.add(res.otp);
      // Remember any message already on screen, so only a new one counts as a rejection.
      const errBefore = (($("#otpErrorMsg") || {}).textContent || "").trim();
      setValue(otpInput, res.otp);
      log("OTP read from email:", JSON.stringify(res.otp));
      banner("OTP " + res.otp + " entered, verifying…");
      const verifyBtn = [...document.querySelectorAll("#otpContent button, #otpContent input[type=button]")].find(
        (b) => /submitSecurityOtp/.test(b.getAttribute("onclick") || "") || /verify|submit/i.test(b.textContent || b.value || "")
      );
      if (verifyBtn) verifyBtn.click();
      else otpInput.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", bubbles: true }));

      // Success navigates away. If VTOP rejects it, it shows a new #otpErrorMsg. VTOP can be
      // slow, so give it up to 20 seconds before deciding.
      let vtopSaid = "";
      for (let i = 0; i < 80; i++) {
        await sleep(250);
        const err = $("#otpErrorMsg");
        const text = err && visible(err) ? err.textContent.trim() : "";
        if (text && text !== errBefore) {
          vtopSaid = text;
          log("OTP rejected:", text);
          break;
        }
      }
      if (!visible(otpInput)) return;
      banner("tried OTP \"" + res.otp + "\"" + (vtopSaid ? ", VTOP said: " + vtopSaid : ", no answer from VTOP") +
        ". Looking for a newer one…", true);
      await sleep(3000);
    }
    banner("OTP didn't work automatically. Type it from your email.", true);
    otpInput.focus();
  }

  async function handleLogin(loginForm) {
    // If VTOP is showing an error, decide whether it's safe to try again.
    const errorEl = [...document.querySelectorAll('span.text-danger[role="alert"], .alert-danger, span[role="alert"]')]
      .find((el) => el.textContent.trim() && !el.closest("#otpContent"));
    const errorText = errorEl ? errorEl.textContent.trim() : "";
    if (errorText) log("VTOP error on page:", errorText);
    // A wrong captcha is harmless, so retry those. Anything about the account (wrong password,
    // locked, blocked) stops here so we can't get the account locked.
    if (errorText && !/captcha/i.test(errorText) &&
        /password|credential|user\s*id|login\s*id|locked|blocked|disabled|invalid/i.test(errorText)) {
      banner("VTOP says: " + errorText + ". Check your saved login in the extension options.", true);
      return;
    }

    // VTOP randomly shows one of two login versions: Google reCAPTCHA or its own picture captcha.
    // Only the picture one can be filled automatically, so reload until that one appears.
    const captchaBox = $("#captchaStr");
    if (!visible(captchaBox)) {
      if (!allowAttempt("refresh", 10, 120000)) {
        banner("the picture captcha didn't show up after 10 reloads. Try again in a minute.", true);
        return;
      }
      banner("waiting for the picture-captcha version of the page…");
      location.href = "/vtop/open/page";
      return;
    }

    if (!allowAttempt("login", 5)) {
      banner("login didn't go through after 5 tries. Stopping so we don't lock your account.", true);
      return;
    }

    setValue($("#username"), settings.username);
    setValue($("#password"), settings.password);

    banner("reading the captcha…");
    const answer = await solveCaptcha();
    if (answer) {
      setValue(captchaBox, answer);
    } else {
      banner("couldn't read the captcha this time. Type it and press Enter.", true);
      captchaBox.focus();
    }

    // Submit once the captcha box has 6 characters (auto-filled, or typed by you).
    let leaving = false;
    window.addEventListener("beforeunload", () => (leaving = true));
    while (captchaBox.value.trim().length < 6) {
      await sleep(300);
      if (leaving) return; // you submitted it yourself
    }
    await sleep(400);
    if (leaving || sessionStorage.getItem("val_submittedFor") === location.href + captchaBox.value) return;
    sessionStorage.setItem("val_submittedFor", location.href + captchaBox.value);
    sessionStorage.setItem("val_submittedAt", String(Date.now()));
    banner("logging in…");
    HTMLFormElement.prototype.submit.call(loginForm);
  }

  // Reads the captcha. If the model isn't sure, asks VTOP for a new picture (that's free: VTOP
  // just swaps the image) instead of submitting a likely-wrong answer.
  async function solveCaptcha() {
    const MIN_CONFIDENCE = 0.8;
    const MAX_PICTURES = 6;
    const findImg = () => $("#captchaBlock img") || $('img[src^="data:image"][aria-describedby="button-addon2"]');
    const waitForImg = async (oldSrc) => {
      for (let i = 0; i < 40; i++) {
        const img = findImg();
        if (img && img.complete && img.naturalWidth > 0 && img.src !== oldSrc) return img;
        await sleep(150);
      }
      return null;
    };

    let img = await waitForImg(null);
    let fallback = "";
    for (let n = 1; img && n <= MAX_PICTURES; n++) {
      let r = { text: "", confidence: 0 };
      try {
        r = VALCaptcha.read(img);
      } catch (e) {
        console.error("[VAL] captcha read failed:", e);
      }
      log(`captcha #${n}: "${r.text}" confidence ${r.confidence.toFixed(2)}`);
      if (r.text.length === 6 && r.confidence >= MIN_CONFIDENCE) return r.text;
      fallback = r.text.length === 6 ? r.text : "";
      if (n === MAX_PICTURES) break;
      const refresh = $("#button-addon2") || $('[onclick*="loadCaptcha"]');
      if (!refresh) break;
      banner(`captcha unclear, getting a new one (${n}/${MAX_PICTURES - 1})…`);
      const oldSrc = img.src;
      refresh.click();
      img = await waitForImg(oldSrc);
    }
    // Nothing confident: use the last guess for the current picture. A wrong captcha only
    // brings the login page back, and we try again.
    return fallback;
  }
})();
