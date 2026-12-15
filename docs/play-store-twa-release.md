# Google Play Store Release Guide — Tribos Studio (Android TWA)

`tribos.studio` ships on Google Play as a **Trusted Web Activity (TWA)** (`studio.tribos.app`, located in `android-twa/`). The Android app opens `https://www.tribos.studio/today` fullscreen in Chrome without an address bar, so all web features—Supabase Auth, Google Sign-In, Strava/Garmin/Wahoo/COROS OAuth, `/api/*`, Web Push, GPX/TCX/FIT downloads, and Web Share—stay on one shared web codebase with zero changes to the frozen Garmin stack.

---

## 1. Lead-Time Requirement — Garmin 30-Day Advance Notice (Do First!)

Per `docs/garmin-program-v2-compliance.md` (§6.6), Garmin requires **30 days' advance notice** before launching a new platform/surface that displays Garmin Connect data.

- **Send to:** `connect-support@developer.garmin.com`
- **Subject:** `30-Day Launch Notice — tribos.studio Android App (Google Play)`
- **Key details to include:**
  - App name: **Tribos** (`studio.tribos.app`), Android Trusted Web Activity wrapping `https://www.tribos.studio`
  - Uses the existing production Garmin Connect OAuth 2.0 PKCE integration unchanged (`https://www.tribos.studio/oauth/garmin/callback`, Starter PUSH-only tier)
  - Displays `Powered by Garmin Connect` attribution on all Garmin-sourced activities/metrics (§6.4)
  - Target Play Store launch date (≥ 30 days from email date)

---

## 2. Digital Asset Links (`public/.well-known/assetlinks.json`)

For the TWA to launch fullscreen without showing Chrome's URL bar, `https://www.tribos.studio/.well-known/assetlinks.json` must list the SHA-256 certificate fingerprint(s) that sign the installed APK/AAB:

1. **Local debug testing:** Add your local debug keystore SHA-256 fingerprint (generated via `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`).
2. **Google Play production release (Play App Signing):**
   - Upload your first signed `.aab` (internal test track) to Google Play Console.
   - Go to **Play Console → Test and release → Setup → App signing**.
   - Copy the **App signing key certificate → SHA-256 certificate fingerprint**.
   - Add that SHA-256 fingerprint to `public/.well-known/assetlinks.json`, commit, deploy to Vercel, and purge Cloudflare cache.
   - Verify live:
     ```bash
     curl -i https://www.tribos.studio/.well-known/assetlinks.json
     ```
     Confirm `HTTP/2 200` and `content-type: application/json`.

---

## 3. Building & Signing the Play Store Release Bundle (`.aab`)

### Generate a persistent 4096-bit RSA upload keystore (one-time, keep off git!)

```bash
mkdir -p "$HOME/.keys"
keytool -genkey -v \
  -keystore "$HOME/.keys/tribos-upload-key.jks" \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -alias tribos-upload
```

Back up `$HOME/.keys/tribos-upload-key.jks` and its passwords in your password manager. **Never commit `.jks` files to git.**

### Build the signed `.aab`

```bash
cd android-twa
ANDROID_UPLOAD_KEYSTORE_PATH="$HOME/.keys/tribos-upload-key.jks" \
ANDROID_UPLOAD_KEYSTORE_PASSWORD="<store-password>" \
ANDROID_UPLOAD_KEY_ALIAS="tribos-upload" \
ANDROID_UPLOAD_KEY_PASSWORD="<key-password>" \
./gradlew bundleRelease --no-watch-fs \
  --project-cache-dir="$HOME/.cache/projects/android-twa-$(pwd -P | sha1sum | cut -c1-8)/gradle"
```

Output bundle: `android-twa/app/build/outputs/bundle/release/Tribos-release.aab` (or `app-release.aab`).

---

## 4. Play Console Store & Compliance Checklist

- **Account Deletion URL (Data safety → Account deletion):**
  `https://www.tribos.studio/support#delete-account`
- **Privacy Policy URL:**
  `https://www.tribos.studio/privacy`
- **Health Apps Declaration (App content → Health apps):**
  - Check **Activity and fitness** (cycling/running workouts, GPS routes, heart rate, power, training load, manual sleep/HRV/weight/stress check-ins).
  - Tribos is a wellness/training platform, not a medical device (`Terms.jsx` non-medical disclaimer).
- **Data Safety Disclosures:**
  - Personal info: Name, Email, User ID (Supabase Auth, PostHog).
  - Location: Precise & approximate location (geolocation + GPS ride tracks).
  - Health & fitness: Fitness metrics, HR, HRV, sleep, weight.
  - Photos & files: Bike photos (`gear-photos`), GPX/TCX/FIT files.
  - Diagnostics & app activity: PostHog analytics, Vercel Analytics/SpeedInsights, Sentry crash logs + 10% error session replay.
  - Optional AI coaching: Anthropic Claude (explicit user opt-in via AI consent toggle).
- **App Access (for Play Reviewers):**
  - Provide a **non-Google email + password** reviewer test account in Play Console → App content → App access so reviewers can inspect `/today`, `/train`, `/coach`, `/garage`, and `/settings`.
- **Content Rating & UGC:**
  - Declare user-generated content (public routes, collections, Community/Cafe, Race Meetups). Public routes and collections include in-app reporting (`ReportModal`), and abuse email is listed in footer/Support.
- **Large Screens & Adaptive Quality:**
  - Orientation is unlocked (`unspecified` in AndroidManifest + `"orientation": "any"` in `manifest.json`) and `resizeableActivity="true"` so phones, foldables, tablets, and Googlebooks automatically get Tribos's responsive layout.
