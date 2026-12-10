# VTOP Auto Login

Log in to VTOP in one click. No typing your password, no captchas.

Click the extension (or press **Alt+Shift+V**) and it logs you in.

## What it does

- Fills in your username and password.
- Solves the captcha with a small model that runs inside your browser. Nothing is sent to any outside service.

If the captcha guess is wrong, it tries again. If your password is wrong, it stops.

## Setup (1~2 min set up in 4 steps)

**1. Download**

[Download the ZIP](https://github.com/cherryswlo/vtop-auto-login/archive/refs/heads/main.zip) and unzip it. You'll get a folder called `vtop-auto-login-main`.

Put that folder somewhere you won't delete it, like Documents. Chrome runs the extension from that folder.

**2. Add it to Chrome**

1. Copy `chrome://extensions` into your address bar and press Enter.
2. Turn on **Developer mode** (switch in the top right).
3. Click **Load unpacked** and select the `vtop-auto-login-main` folder.

Using Edge(lol) or Brave? Use `edge://extensions` or `brave://extensions` instead. The steps are the same.

**3. Enter your login**

The settings page opens by itself. Enter your registration number and VTOP password, then click **Save**.

**4. Pin it**

Click the puzzle piece icon in the toolbar, then the pin next to **VTOP Auto Login**.

Done. Click the icon whenever you want to open VTOP.

## The OTP step

Sometimes VTOP asks for a one-time password (OTP) sent to your college email. The extension fills it in for you.

- It reads the OTP email from your @vitapstudent.ac.in Gmail, using the Gmail sign-in already in this browser. There's nothing to set up.
- Not signed in to your college Gmail in this browser? A sign-in tab opens. Sign in, and it carries on.
- It waits up to 3 minutes for the email to arrive.
- Leave the OTP email unopened. The extension can only see unread mail.

If it can't find the code, you can still type it in yourself.

## Updating

[Download the ZIP](https://github.com/cherryswlo/vtop-auto-login/archive/refs/heads/main.zip) again, replace the old folder with the new one, then click the reload icon on the extension in `chrome://extensions`. Your saved login stays.

## Privacy

- Your password is stored only in your browser, on your device.
- No servers, no tracking. It only talks to VTOP, and to your own Gmail when VTOP asks for an OTP.
- All the code is in this repo.

## Good to know

- Works on Chrome, Edge and Brave. Firefox support is built in but less tested.
- Doesn't work on phones, since mobile Chrome doesn't support extensions.
- You can turn off auto-login in the settings page.
- If VIT changes their captcha, the model may need retraining. See [`tools/captcha-model`](tools/captcha-model/README.md).

## Disclaimer

This is an unofficial student project, not affiliated with or endorsed by VIT-AP. Use it on your own account only.

## License

[MIT](LICENSE)
