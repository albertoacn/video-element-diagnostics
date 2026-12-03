# Video Element Diagnostics

A standalone Node 22 and Express 5 application for diagnosing Chromium `HTMLVideoElement` failures in OpenTok calls without access to the affected application's source code.

The server:

- hosts the browser test application;
- creates one shared P2P OpenTok session;
- issues separate peer and device-under-test tokens;
- keeps the API secret on the server;
- accepts sanitized diagnostic uploads; and
- stores uploaded results as private JSON files.

The Android device repeatedly creates independent Publisher and Subscriber instances, compares SDK elements with optional same-track plain videos, checkpoints every completed iteration to IndexedDB, and can upload or download all results.

## Requirements

- Node.js 22
- OpenTok API key and API secret
- HTTPS for Android camera and microphone access
- A desktop or second phone acting as the persistent remote peer
- The affected Android device acting as the device under test

## Install

```bash
cd video-element-diagnostics
corepack yarn install
cp .env.example .env
```

Set at least:

```dotenv
OPENTOK_API_KEY=...
OPENTOK_API_SECRET=...
REPRO_ACCESS_KEY=choose-a-test-only-shared-key
```

Do not commit `.env`. Never put the API secret in the browser form.

## Start

```bash
corepack yarn start
```

The default URL is:

```text
http://localhost:8080
```

### Create a local HTTPS certificate on macOS

Follow these steps once to use `https://localhost:8080` without a browser certificate
warning.

1. Open Terminal and change to the application folder:

   ```bash
   cd video-element-diagnostics
   ```

2. Install `mkcert`, then add its local certificate authority to the Mac:

   ```bash
   brew install mkcert
   mkcert -install
   ```

   If `brew` is not available, install Homebrew from <https://brew.sh> first. The Mac may
   ask for your login password. Terminal does not show characters while you type the
   password.

3. Create a certificate and private key for localhost:

   ```bash
   mkdir -p certs
   mkcert \
     -key-file certs/localhost-key.pem \
     -cert-file certs/localhost-cert.pem \
     localhost 127.0.0.1 ::1
   ```

4. Open `.env` and replace its `HOST` and HTTPS settings with:

   ```dotenv
   HOST=::
   PORT=8080
   HTTPS_KEY_PATH=./certs/localhost-key.pem
   HTTPS_CERT_PATH=./certs/localhost-cert.pem
   ```

5. Start the application:

   ```bash
   corepack yarn start
   ```

6. Open <https://localhost:8080> in the browser.

The `certs/` folder is excluded from Git. Do not share or commit
`certs/localhost-key.pem`.

This localhost certificate is trusted only on the Mac where `mkcert -install` was run.
On an Android phone, `localhost` means the phone itself, not the Mac. Android testing
requires an HTTPS staging deployment, a trusted HTTPS tunnel, or a certificate for the
Mac's network address that is also trusted by the Android device. Do not expose this
application publicly without `REPRO_ACCESS_KEY` and normal network access controls.

## Run with server-generated credentials

### 1. Start the persistent peer

On a desktop or unaffected device:

1. open the app;
2. select **Persistent remote peer**;
3. enter the optional server access key;
4. click **Reset server session** once to start a clean shared session;
5. click **Start**; and
6. leave the page open and publishing.

### 2. Start the Android device under test

On the affected Android phone:

1. open the same app URL;
2. select **Android device under test**;
3. enter the same server access key;
4. click **Use server-generated session** without resetting it;
5. choose iteration and control-video settings;
6. click **Start**; and
7. grant camera and microphone permissions.

Both pages receive different tokens for the same server-side session.

Manual API key, session ID, and token entry remains available when server-side credentials are not configured.

## Repeated test sequence

Every default DUT iteration:

1. initializes a new Publisher and SDK video element;
2. creates an optional plain video from the same Publisher track or stream;
3. publishes;
4. creates a Subscriber for the persistent peer;
5. creates an optional plain video from the same Subscriber track or stream;
6. observes both SDK elements for the configured duration;
7. waits for bounded publish and element setup results;
8. unsubscribes and awaits Publisher teardown;
9. stores the complete iteration in IndexedDB; and
10. waits for the configured gap before repeating.

The default is the randomized **Root-cause topology suite**, with three complete blocks. Each block runs:

- T0 Publisher only;
- T1 Subscriber with audio/video disabled;
- T2 Subscriber video only;
- T2A Subscriber audio only; and
- T3 Subscriber audio and video.

The suite disables plain controls and continuous stats so the primary incidence comparison does not add media players or polling load. On a raw element error, it captures atomic element/track snapshots plus public and raw RTC stats at 0, 1, and 3 seconds.

Recommended first run:

```text
Test plan: Root-cause topology suite
Runs per profile: 3
Active time: 10000 ms
Gap: 5000 ms
insertDefaultUI: match the known reproduction
Auto-upload: enabled
```

Increase to at least 12 valid runs per profile for a strong contrast. Continue equally across profiles until every trigger profile needed by the candidate deduction has ten decode-error iterations, or until each profile reaches 30 runs.

The **Initial Subscriber prebuffer suite** runs three same-build profiles:

- M0 stock initial temporary player plus black-frame sampling;
- M1 initial prebuffer disabled, while transition prebuffer remains; and
- M2 initial temporary player retained with black-frame sampling disabled.

M1 and M2 require a diagnostic SDK build supporting the private `_disableInitialVideoBuffer` and `_disableVideoBufferFrameSampling` Subscriber options. The options are included in the accompanying SDK source changes. Do not compare unrelated SDK releases for this causal contrast.

After every suite, the app stores and uploads a `suite-analysis` result containing per-profile rates, 2×2 comparison tables, two-sided Fisher exact p-values, and automatic deductions.

### Automatic deduction threshold

The analyzer counts an iteration only when the profile was applied, Publisher/Subscriber setup was valid, and teardown left no bound video element. A profile comparison is **strong** only when all of these conditions hold:

- both profiles have at least 12 eligible iterations;
- the proposed trigger profile has at least ten decode-error iterations;
- the lower-risk control profile's decode-error rate is at most 25% of the trigger profile's rate; and
- a two-sided Fisher exact test gives `p < 0.05`.

The stored `controlToTriggerRiskRatio` is `control rate / trigger rate`. Every comparison records the eligible error/non-error counts and which acceptance conditions passed. A three-block pilot can confirm that the setup works, but it cannot produce a causal deduction under these rules.

Topology deductions require the strong nested contrasts that isolate one addition:

- `SUBSCRIBER_OBJECT_REQUIRED`: T0→T1;
- `INCOMING_VIDEO_REQUIRED`: T0→T2, T1→T2, and T2A→T3;
- `SUBSCRIBER_AUDIO_SUFFICIENT`: T0→T2A, T1→T2A, and T2→T3; and
- `COMBINED_AUDIO_VIDEO_REQUIRED`: T0→T3, T1→T3, T2→T3, and T2A→T3.

For prebuffer analysis, M1→M0 identifies the initial-prebuffer component. M1→M2 attributes the trigger to the temporary player when M2→M0 is not also strong. M2→M0 attributes it to black-frame sampling when M1→M2 is not also strong. If the sample size, effect size, error count, significance, or predefined causal pattern is missing, the analyzer reports `INSUFFICIENT_OR_NO_IDENTIFIED_PROFILE_EFFECT` and preserves the comparison data for review.

Use **Single configured profile** for exact-track controls and targeted follow-up runs.

## Plain control modes

- **Video track only** reproduces the reported separate self-preview behavior.
- **Exact same MediaStream** tests the full stream in a plain element.
- **New stream with same audio/video tracks** separates stream-object identity from track identity.
- **Disabled** measures the SDK without an additional media element.

Use only one mode per run because each video element changes browser resource usage.

## SDK selection

The SDK URL is editable.

For a patched local SDK build, copy `opentok.js` into `video-element-diagnostics/public/` and configure:

```dotenv
OPENTOK_SDK_URL=/opentok.js
```

For released builds, set the exact CDN URL under test. Reload the page before changing SDK URL because one page can load only one SDK build.

## Result persistence and sharing

Every completed iteration is committed to IndexedDB before the next begins. Completed evidence survives page reloads and browser restarts unless site data is cleared.

The UI provides:

- **Checkpoint current diagnostics**
- **Download local results**
- **Upload local results**
- **Download server results**
- **Clear saved results**

Completed DUT iterations are auto-uploaded by default after media teardown, so upload traffic cannot affect the active reproduction interval. If upload fails, the IndexedDB checkpoint remains on Android and can be uploaded manually later.

The persistent-peer desktop tab can use **Download server results** to retrieve all Android uploads as one JSON file. It cannot read Android IndexedDB directly; server upload is the synchronization mechanism.

Android Chrome downloads local JSON to the Files app's **Downloads** directory. Server uploads are written under `RESULTS_DIR` with restrictive file permissions and return a short diagnostic ID.

List uploaded results:

```bash
curl -H "x-repro-key: $REPRO_ACCESS_KEY" \
  https://your-host.example/api/results
```

Download all uploaded results:

```bash
curl -H "x-repro-key: $REPRO_ACCESS_KEY" \
  -o video-element-diagnostics-results.json \
  https://your-host.example/api/results/export
```

The client excludes API credentials, token, and session ID. Stream, track, element, and RTC-stat IDs are replaced with per-run aliases. Device IDs are removed. Do not enter patient data or production identifiers in Test ID or other metadata.

## Server API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Server and credential status |
| `GET` | `/api/bootstrap?role=peer|dut` | Shared session plus role-specific token |
| `POST` | `/api/reset-session` | Create a fresh shared test session |
| `POST` | `/api/results` | Upload sanitized result bundle |
| `GET` | `/api/results` | List uploaded diagnostic IDs |
| `GET` | `/api/results/:id` | Download one uploaded result |
| `GET` | `/api/results/export` | Download all uploaded results |

When `REPRO_ACCESS_KEY` is set, every API except health requires the `x-repro-key` header.

## Docker

Build:

```bash
docker build -t video-element-diagnostics .
```

Run behind an HTTPS reverse proxy:

```bash
docker run --rm -p 8080:8080 \
  -e OPENTOK_API_KEY \
  -e OPENTOK_API_SECRET \
  -e REPRO_ACCESS_KEY \
  -v "$PWD/data:/app/data" \
  video-element-diagnostics
```

## Recovery-patch acceptance

For a patched run, identify iterations containing:

- an `element.error` record;
- an `element.firstFrameAfterError` record within approximately 2.25 seconds;
- unchanged element, stream, and track aliases;
- no subsequent `ot.exception` code 1500 or 1501;
- positive Publisher `frameRate` or `encodedFrameRate`;
- positive Subscriber `decodedFrameRate`; and
- no SDK `destroyed` event during recovery.

Run at most 30 patched calls, stopping after at least ten raw decode errors have exercised recovery. Thirty calls without a raw error provide incidence data but do not directly validate recovery.

## Limitations

- The app does not inspect Android logcat or GPU-process logs.
- A browser or tab crash can lose the active iteration, but earlier completed iterations remain in IndexedDB.
- `requestVideoFrameCallback()` is required for automated proof that a post-error video frame was presented.
- Keep the persistent peer stable throughout each stock-versus-patch comparison.
