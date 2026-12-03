# Chromium Video Element Diagnostic Plan

## Purpose

These tests distinguish among:

- an ended, muted, disabled, or replaced media track;
- a failed SDK-owned `HTMLVideoElement` or Chromium media player;
- audio-bearing versus video-only `MediaStream` playback;
- detached-element and reparenting behavior;
- explicit `play()` and pause auto-resume behavior;
- SDK CSS/compositor behavior;
- Subscriber prebuffer and canvas-readback pressure;
- Android audio-route and phone-call transitions; and
- successful or unsuccessful recovery in the proposed SDK patch.

Run these tests only in an authorized test account on affected test devices. Do not run all variants in one call because each additional media element changes the resource load being measured.

## Test artifacts

The standalone application is:

```text
video-element-diagnostics/
├── server.js
├── package.json
├── Dockerfile
├── public/
│   ├── index.html
│   ├── app.js
│   ├── suite-analysis.js
│   ├── styles.css
│   └── video-element-diagnostics.js
├── test/
│   └── suite-analysis.test.js
└── README.md
```

It does not require access to the affected application's source code. Configure server-side OpenTok credentials, deploy it behind HTTPS, and follow `video-element-diagnostics/README.md`.

## Running it on Android

1. Start the Express app with test-account credentials in server environment variables. Never put the API secret in the browser.
2. Open the page on a desktop or unaffected device, select **Persistent remote peer**, and click **Reset server session** once.
3. Start the persistent peer.
4. Open the same page on the affected Android phone, select **Android device under test**, and click **Use server-generated session** without resetting it.
5. Start the repeated test and grant camera and microphone permissions.
6. The DUT repeatedly creates a new Publisher and Subscriber, observes both SDK elements and optional same-track plain controls, tears them down, and checkpoints the iteration.
7. Tap **Stop after current iteration** when enough failures have been captured.
8. Tap **Upload local results** if auto-upload was disabled or failed. The persistent-peer desktop tab can then tap **Download server results** to retrieve all Android evidence. The desktop cannot read Android IndexedDB directly.

Every completed iteration is stored in IndexedDB before the next begins, so completed evidence survives a page reload or browser restart. The currently active iteration can be saved with **Checkpoint current diagnostics**.

The app accepts any released CDN SDK URL or a copied patched `opentok.js`, making stock-versus-patch runs possible without changing source.

## Advanced helper use

The following helper API is already wired into the standalone app. It remains documented for custom experimental variants.

```html
<script src="/path/to/video-element-diagnostics.js"></script>
```

Initialize diagnostics before initializing OpenTok objects. Use short, non-identifying labels and metadata:

```js
const videoDiagnostics = window.createOTVideoDiagnostics({
  consoleLogging: false,
  frameMonitoring: true,
  statsPolling: true,
  rtcStatsPolling: false,
  statsInterval: 1000,
  runMetadata: {
    testId: 'D01',
    runNumber: 1,
    deviceModel: 'Samsung S23',
    gpu: 'Adreno 740',
    androidVersion: '...',
    browserName: 'Chrome',
    browserVersion: '...',
    browserChannel: 'stable',
    sdkVersion: '2.35.3',
    sdkBuild: '...',
    mediaMode: 'p2p',
    publisherResolution: '640x480',
    subscriberResolution: '640x360',
    publisherCodec: 'VP8',
    subscriberCodec: 'VP8',
    publisherInsertDefaultUI: false,
    subscriberInsertDefaultUI: false,
    sdkElementAttached: true,
    elementLifecycle: 'attached-before-error',
    selfPreviewEnabled: true,
    audioEnabled: true,
    audioRoute: 'speaker',
    bluetoothConnected: false,
    wiredHeadsetConnected: false,
  },
});

videoDiagnostics.installTrackStopTracer();
videoDiagnostics.instrumentOT(OT);
```

Set `rtcStatsPolling:true` only when cumulative raw RTC counters are required. It adds another stats query per interval. Raw RTC records are keyed by stable per-run aliases plus `type` and `kind`, not by their browser-provided IDs.

Instrument the Publisher immediately after `OT.initPublisher()` returns:

```js
const publisher = OT.initPublisher(target, options, callback);
videoDiagnostics.instrumentPublisher(publisher, 'publisher');
```

Instrument each Subscriber immediately after `session.subscribe()` returns:

```js
const subscriber = session.subscribe(stream, target, options, callback);
videoDiagnostics.instrumentSubscriber(subscriber, 'subscriber-1');
```

If instrumentation starts after `mediaStreamAvailable` or `videoElementCreated`, register the retained objects explicitly:

```js
videoDiagnostics.registerStream('publisher', retainedPublisherMediaStream);
videoDiagnostics.registerElement('publisher', retainedPublisherVideoElement);
```

After a reproduction or control run:

```js
videoDiagnostics.snapshotAll('end-of-run');
videoDiagnostics.download();
```

The downloaded JSON includes:

- raw media-element errors and events;
- element attachment, style, playback, dimensions, and frame progress;
- stable per-run element, stream, and track aliases, plus track state and settings;
- JavaScript calls to `MediaStreamTrack.stop()` with stack traces;
- Publisher and Subscriber statistics;
- document visibility, orientation, connectivity, and device-change events; and
- exact relative timestamps for Publisher and Subscriber failures.

The helper removes `deviceId` and `groupId`, replaces stream and track IDs with stable per-run aliases, and strips URL query strings and fragments from captured error stacks. Do not put patient, session, connection, or stream identifiers in diagnostic labels or metadata.

## Required run metadata

Pass this metadata through the `runMetadata` object shown above. Unknown keys and non-primitive values are discarded by the helper.

- test ID and run number;
- device model and GPU;
- Android or desktop OS version;
- browser name, full version, and channel;
- Android System WebView version, if applicable;
- SDK version or test-build hash;
- whether the call is P2P or routed;
- Publisher and Subscriber video resolution and codec;
- `insertDefaultUI` values;
- whether the SDK elements are attached, detached, hidden, or moved;
- whether the application's separate self-preview is enabled;
- whether audio is enabled;
- selected audio route; and
- whether a Bluetooth or wired device is connected.

Use the same device, account, call shape, and browser version for paired A/B runs.

## Automated root-cause suites

The application now implements two randomized, block-based suites.

### Topology suite

Each block runs all five profiles in random order:

| ID | Subscriber | Audio | Video | Isolated addition |
|---|---:|---:|---:|---|
| T0 | No | — | — | Publisher-only baseline |
| T1 | Yes | No | No | Subscriber object and lifecycle |
| T2 | Yes | No | Yes | Incoming video, decoder, and initial video bind |
| T2A | Yes | Yes | No | Incoming audio only |
| T3 | Yes | Yes | Yes | Combined Subscriber audio/video |

The app automatically reports `SUBSCRIBER_OBJECT_REQUIRED`, `INCOMING_VIDEO_REQUIRED`, `SUBSCRIBER_AUDIO_SUFFICIENT`, or `COMBINED_AUDIO_VIDEO_REQUIRED` when the corresponding protected and triggering profiles have enough evidence.

### Initial-prebuffer suite

Use one diagnostic SDK build from the same revision for all profiles:

| ID | Initial temporary player | Black-frame sampling |
|---|---:|---:|
| M0 | Yes | Yes |
| M1 | No | No |
| M2 | Yes | No |

M1 sets `_disableInitialVideoBuffer`; M2 sets `_disableVideoBufferFrameSampling`. The SDK changes preserve transition prebuffering. The app reports `INITIAL_PREBUFFER_COMPONENT`, `TEMP_PLAYER_SUFFICIENT`, or `BLACK_FRAME_SAMPLING_REQUIRED` when profile rates support those deductions.

Primary suite profiles disable plain controls and continuous stats to avoid adding media players or polling load. Raw errors trigger atomic all-element snapshots and public/raw RTC stats at 0, 1, and 3 seconds.

Every suite stores and uploads a machine-readable `suite-analysis` result with per-profile incidence, setup and teardown exclusions, 2×2 comparison tables, control-to-trigger risk ratios, two-sided Fisher exact p-values, and deductions.

### Deduction acceptance rules

Only iterations with an applied profile, valid media setup, and clean teardown enter the incidence denominator. A comparison is strong only if both profiles have at least 12 eligible iterations, the trigger has at least ten decode-error iterations, the control rate is no more than one quarter of the trigger rate, and the two-sided Fisher exact result is `p < 0.05`.

The topology analyzer requires all nested strong contrasts needed to isolate the addition:

| Deduction | Required control→trigger contrasts |
|---|---|
| `SUBSCRIBER_OBJECT_REQUIRED` | T0→T1 |
| `INCOMING_VIDEO_REQUIRED` | T0→T2, T1→T2, T2A→T3 |
| `SUBSCRIBER_AUDIO_SUFFICIENT` | T0→T2A, T1→T2A, T2→T3 |
| `COMBINED_AUDIO_VIDEO_REQUIRED` | T0→T3, T1→T3, T2→T3, T2A→T3 |

For prebuffer analysis, a strong M1→M0 contrast establishes `INITIAL_PREBUFFER_COMPONENT`. A strong M1→M2 contrast establishes `TEMP_PLAYER_SUFFICIENT` only when M2→M0 is not also strong. A strong M2→M0 contrast establishes `BLACK_FRAME_SAMPLING_REQUIRED` only when M1→M2 is not also strong. This prevents a graded or ambiguous M2 result from receiving a more specific component label.

A pilot or any result that fails a sample-size, trigger-count, effect-size, significance, or causal-pattern condition is reported as `INSUFFICIENT_OR_NO_IDENTIFIED_PROFILE_EFFECT`. The stored comparisons remain available for review; the fallback is not evidence that the profiles are equivalent.

## Staged execution and stopping rules

Do not execute every test unconditionally.

1. Run the topology suite for three blocks as a pilot.
2. If a candidate triggering pattern reproduces, increase equally across profiles to at least 12 valid iterations. Continue until every trigger profile needed by that deduction has ten failure iterations or each profile reaches 30.
3. If incoming video is required, run the same-revision initial-prebuffer suite.
4. Run D00 only if instrumentation appears to change incidence or timing.
5. Use D02/D03 exact-track controls only after the topology/prebuffer boundary is known. Add one plain control per run.
6. Run D04 once per failed element type. Reset only one SDK element per call.
7. Run D05 for a maximum of 30 patched calls, stopping after at least ten raw decode errors exercise recovery.

For D05, report both:

- per-call raw decode-error incidence; and
- per-recovery success: first frame resumes and no matching 1500/1501 follows.

A release candidate fails if any successful recovery changes track aliases, stops a track, recreates the OpenTok object, or leaves the SDK element frozen. Any unrecovered error among the first ten exercised recoveries requires review before release. Thirty calls with no raw decode error are useful incidence data but do not validate recovery.

---

# Tier 1: required tests

## D00: Instrumentation perturbation control

### Purpose

Ensure the helper does not trigger or hide the issue through stats queries, frame callbacks, or console work.

On the same affected device, alternate short pilot runs:

1. helper completely absent;
2. events only:

   ```js
   createOTVideoDiagnostics({
     consoleLogging: false,
     frameMonitoring: false,
     statsPolling: false,
     rtcStatsPolling: false,
     runMetadata: { testId: 'D00-events', runNumber: 1 },
   });
   ```

3. events plus public SDK stats;
4. full instrumentation with frame monitoring and raw RTC stats.

Run five calls per arm, interleaved rather than grouped. If incidence or time-to-error changes materially, use the least intrusive mode that still captures the required discriminator and report the difference.

## D01: Instrumented stock-SDK baseline

### Purpose

Establish the exact event order and determine whether tracks remain healthy when the SDK elements fail.

### Procedure

1. Use unmodified SDK 2.35.3.
2. Enable the diagnostic helper and track-stop tracer.
3. Start the same call that normally reproduces the problem.
4. Do not create extra probe elements.
5. Leave the call active for at least 10 seconds after the first error.
6. Download the diagnostic JSON.
7. Stop after capturing three failures, or after ten calls without three failures.

### Required evidence

At each `element.error`, check:

- raw `MediaError.code` and `MediaError.message`;
- Publisher and Subscriber error separation in milliseconds;
- track `readyState`, `enabled`, and `muted`;
- whether a JavaScript `track.stop()` call occurred;
- whether Publisher `frameRate` or layer `encodedFrameRate` remains positive while bytes and packets increase;
- whether Subscriber `decodedFrameRate` remains positive while bytes and packets increase;
- raw `framesEncoded`, `framesSent`, `framesReceived`, and `framesDecoded` changes when `rtcStatsPolling` is enabled; and
- whether frame callbacks stop only on the SDK elements.

### Interpretation

- Live tracks plus increasing stats and stopped element-frame callbacks isolate playback/presentation.
- An ended track with a traced `stop()` identifies an SDK or application lifecycle action.
- An ended track without a traced `stop()` identifies browser/source termination or a missed event.
- A `mute` event without `ended` identifies source interruption rather than track destruction.

## D02: Publisher same-track probe matrix

### Purpose

Determine whether the failure follows the Publisher track, full stream, element instance, audio track, or SDK presentation behavior.

Create only one probe per run.

### D02-A: Video-only probe using the exact SDK track

```js
await videoDiagnostics.createProbe('publisher', {
  label: 'publisher-probe-video-only',
  streamMode: 'video-only',
});
```

This creates a new `MediaStream` containing the exact same video-track object. It does not clone the track.

### D02-B: Exact same full `MediaStream`

```js
await videoDiagnostics.createProbe('publisher', {
  label: 'publisher-probe-same-stream',
  streamMode: 'same-stream',
});
```

### D02-C: New stream object with the same audio and video tracks

```js
await videoDiagnostics.createProbe('publisher', {
  label: 'publisher-probe-copied-full',
  streamMode: 'copied-full-stream',
});
```

### Interpretation

| Result | Likely boundary |
|---|---|
| All probes work while SDK element fails | SDK element/player/lifecycle/CSS behavior |
| Video-only works; both full-stream probes fail | Audio-bearing media-element pipeline or audio-route interaction |
| Same stream fails; copied-full works | `MediaStream` object or stream mutation behavior |
| Every probe using the SDK track fails | Track, processor, capture source, or process-wide media failure |
| New GUM works but exact SDK track fails | Original SDK track or producing pipeline |

Only if all exact-track probes fail, run one new-GUM control:

```js
const gumProbe = await videoDiagnostics.createGetUserMediaProbe({
  label: 'publisher-new-gum-control',
  constraints: { audio: false, video: true },
});
```

The helper records sanitized actual settings. Destroy the probe after the run so its tracks are stopped:

```js
gumProbe.destroy();
```

Start with three reproductions per variant. Stop branches that D01 has already ruled out.

## D03: Subscriber same-track probe matrix

Repeat D02 against the failing Subscriber label:

```js
await videoDiagnostics.createProbe('subscriber-1', {
  label: 'subscriber-probe-video-only',
  streamMode: 'video-only',
});
```

Then run separate calls with `same-stream` and `copied-full-stream`.

### Interpretation

- A Subscriber SDK element failure while an exact-track probe continues confirms a local playback failure.
- If the video-only probe works but full-stream probes fail, prioritize audio-route and combined audio/video playback.
- If `framesDecoded` increases but all elements using the track fail, investigate the receiver-to-renderer boundary.

## D04: Baseline hard-reset experiment

### Purpose

Verify the recovery mechanism before using a patched SDK build.

After the stock SDK element reports `MEDIA_ERR_DECODE`, run:

Run only one reset per reproduction:

```js
await videoDiagnostics.resetElement('publisher');
```

In a separate reproduction, test the Subscriber:

```js
await videoDiagnostics.resetElement('subscriber-1');
```

This preserves the element and tracks while performing:

```text
pause
srcObject = null
load()
next task
srcObject = original stream
play()
wait for a presented frame
```

### Important limitation

The stock SDK will already have processed the error and may already be in `Failed`. This test validates whether a browser-level hard reset can restore presentation; it cannot validate suppression of 1500/1501. The stock wrapper's pause auto-resume handler is still active, so this console-level reset is only directional evidence and does not exactly reproduce the guarded patch. D05 is the authoritative recovery test.

### Interpretation

- Reset succeeds and frames resume: same-element recovery is suitable.
- Reset fails, but a fresh same-stream probe works: the patch needs a second-stage DOM-element replacement fallback.
- Both reset and fresh probe fail: the problem is not limited to the original element instance.

## D05: Stock versus recovery-patch build

### Purpose

Determine whether the proposed patch removes the customer-visible failure without disturbing media.

### Procedure

Run alternating calls on the same device:

```text
stock, patch, stock, patch, ...
```

Run at most 30 calls per build. For the patched build, continue until either:

- ten raw element decode errors have exercised recovery; or
- 30 calls complete.

Keep the browser, call partner, media options, resolution, and audio route unchanged.

### Patch acceptance criteria

`requestVideoFrameCallback()` must be available for automated first-frame acceptance. If the helper records `frameMonitor.unavailable`, do not treat `playing`, `timeupdate`, audio progress, or `currentTime` changes as proof that video resumed; that run requires direct visual evidence and does not count toward the ten exercised recoveries.

For every recovered raw element error:

- an `element.firstFrameAfterError` record appears within 2.25 seconds;
- the element alias is unchanged;
- stream and track aliases do not change;
- no track is stopped, disabled, or replaced;
- no matching Publisher or Subscriber 1500/1501 follows the raw element error;
- Publisher `frameRate` or `encodedFrameRate` remains positive and bytes continue increasing;
- Subscriber `decodedFrameRate` remains positive and bytes continue increasing;
- no duplicate or clipped Subscriber audio is heard;
- no SDK `destroyed` event or new publish/subscribe cycle occurs;
- Inspector evidence shows that the peer connection was not recreated; and
- no new publish or subscribe timeout appears.

The patched SDK client log should also contain the recovery success record. The helper cannot consume WidgetView's internal `bindEvent` directly, so raw element error, first-frame recovery, and absence of an OT exception are the customer-visible proof.

For a failed recovery:

- the original 1500/1501 remains visible;
- failure is delayed by no more than approximately 2.25 seconds;
- the client log contains recovery failure; and
- no track or peer connection is changed by the recovery attempt.

### Primary metric

Compare the per-call rate of unrecovered 1500/1501 errors, not the number of recovery attempts. Recovery attempts are expected on affected calls.

## D06: Track termination and replacement audit

### Purpose

Rule out silent track termination, replacement, or application cleanup.

Use D01 instrumentation and check:

- `track.stop.called` records and stacks;
- `track.ended`, `track.mute`, and `track.unmute`;
- stream `addtrack` and `removetrack`;
- track alias before and after the error;
- application exception handling;
- Publisher `destroyed` and `mediaStopped`; and
- Subscriber `destroyed`.

Run one variant with the application's global `OT.on('exception')` cleanup disabled. The handler should log only and must not unpublish, unsubscribe, rerender the call, or replace elements.

---

# Tier 2: trigger-isolation tests

Run these only after Tier 1 establishes the basic failure boundary.

## D07: Full audio/video versus video-only elements

The affected application's separate self-preview appears to use the camera video track without the microphone track, whereas the SDK Publisher element receives the complete audio/video stream.

Compare:

1. video-only probe, muted;
2. full-stream probe, muted;
3. full-stream probe, unmuted in a controlled test with echo protection;
4. call with Publisher audio disabled at source; and
5. call where Subscriber audio is disabled before the video binds.

If only audio-bearing elements fail, prioritize Android audio routing and Chromium's combined audio/video media-player pipeline.

## D08: Attached versus detached initial playback

For each probe mode, compare:

### Attached before binding

```js
await videoDiagnostics.createProbe('publisher', {
  attachBeforeBind: true,
  streamMode: 'same-stream',
});
```

### Bind and play while detached, then append

```js
await videoDiagnostics.createProbe('publisher', {
  attachBeforeBind: false,
  appendDelay: 500,
  streamMode: 'same-stream',
});
```

Also compare SDK calls with:

- `insertDefaultUI:true`; and
- `insertDefaultUI:false`, ensuring the SDK element is actually appended immediately after `videoElementCreated`.

For the separate-preview configuration, run one test where the unused SDK Publisher element is appended and visible, and another where it remains detached.

## D09: Autoplay versus explicit `play()`

Compare probes with:

```js
explicitPlay: false
```

and:

```js
explicitPlay: true
```

Record pause events caused by reparenting. Do not add automatic pause-to-play behavior to the plain control in the first run. Add it only in a separate run.

## D10: SDK-like CSS versus plain CSS

Compare:

```js
sdkLikeStyles: false
```

with:

```js
sdkLikeStyles: true
```

Separately remove these properties from the real SDK elements:

- `transform` and mirroring;
- `object-fit`;
- absolute positioning;
- overflow clipping on ancestors;
- border radius on the element and ancestors;
- CSS filters and backdrop filters;
- opacity animations; and
- translated or animated parents.

Change one CSS category per run.

## D11: Initial Subscriber prebuffer A/B build

Vonage should provide a diagnostic build that changes initial Subscriber binding from:

```text
prebuffer every enabled bind
```

to:

```text
prebuffer only when an existing Subscriber element is transitioning streams
```

This restores the 2.29-style initial behavior while retaining transition prebuffering.

Compare stock 2.35.3 and this build. Record:

- time from Subscriber creation to first Publisher error;
- time from Subscriber creation to first Subscriber error;
- whether both errors still occur within one second; and
- whether initial video flicker returns.

## D12: Canvas readback A/B build

If D11 changes the rate, test another build that keeps the temporary prebuffer but removes:

- `requestVideoFrameCallback` black-frame loops;
- `drawImage(video, ...)`; and
- `getImageData(...)`.

This separates the extra video player from GPU readback.

## D13: Audio-level sampler A/B build

Test one diagnostic build without the video-wrapper Web Audio sampler. Do not change capture or Subscriber audio playback.

A rate change would implicate media-player/Web Audio interaction or retained media resources, not the video track itself.

## D14: Audio-route and telephony transitions

Run separate calls for:

- speaker only;
- earpiece, if available;
- Bluetooth connected before call;
- Bluetooth connected during call;
- wired headset connected before call;
- wired headset connected during call;
- incoming GSM call rejected;
- incoming GSM call answered and ended; and
- microphone permission or source reacquisition.

Record the route transition timestamp. Do not combine transitions in one test.

## D15: Element lifecycle

Run separate tests that:

- never move the SDK element;
- move it once after `videoElementCreated`;
- reparent it repeatedly;
- hide it with `display:none`;
- hide only an ancestor;
- remove and reattach it;
- rotate the device; and
- background and foreground the tab.

Correlate every `pause`, `emptied`, `loadstart`, and `error` event.

---

# Tier 3: environment and scale tests

## D16: Browser-version matrix

On the same affected device, test:

- current Chrome Stable;
- Chrome Beta;
- Chrome Canary;
- Samsung Internet;
- Edge; and
- Android WebView where practical.

Record each Chromium major version. Results from different browser brands are only directly comparable when their Chromium versions are known.

## D17: Device/GPU controls

Use the same test on:

- affected Adreno 740;
- unaffected or lower-rate Adreno device;
- affected Xclipse device if available; and
- desktop Chromium control.

Keep camera resolution and browser major version as close as possible.

## D18: Element and participant count

Run separate calls with:

- Publisher only;
- Publisher plus one Subscriber;
- Publisher plus one Subscriber and one plain probe;
- two Subscribers; and
- repeated subscribe/unsubscribe cycles.

Always clear `srcObject` before removing a diagnostic probe.

## D19: Resolution and frame-rate controls

Run separate calls at:

- 320x240;
- 640x360;
- 640x480;
- 1280x720, if supported;
- 15 fps; and
- 30 fps.

Record actual `track.getSettings()` values rather than requested constraints.

## D20: P2P versus routed media

Where the account permits it, compare:

- one-to-one P2P;
- routed media; and
- adaptive transitions disabled.

Do not combine this with resolution or element-lifecycle changes.

---

# Result interpretation summary

| Observation | Strongest implication |
|---|---|
| Same exact track works in a fresh element | Existing SDK element/player/lifecycle failure |
| Same-element hard reset restores frames | Proposed patch mechanism is appropriate |
| Only actual DOM replacement restores frames | Add replacement as a second-stage patch fallback |
| Video-only works and full audio/video fails | Audio-bearing media pipeline or audio-route trigger |
| Attached-before-bind works; detached bind fails | Off-DOM bind/reparent/explicit-play path |
| Plain CSS works; SDK-like CSS fails | Compositor/style path |
| No-prebuffer build reduces failures | Temporary player or canvas prebuffer is a trigger |
| No-canvas build reduces failures | GPU readback is a trigger |
| Track is ended or stopped | Track lifecycle, not element-only failure |
| Tracks are live and stats increase | Element/player/presentation failure |
| Errors follow audio-route changes | Android audio/media-service transition |
| Patch logs success but element remains frozen | Frame validation is insufficient or wrong element is monitored |

# Data to return to Vonage

For every failing or recovered run, provide:

1. downloaded diagnostic JSON;
2. test ID and run number;
3. client logs;
4. Inspector session ID;
5. exact browser and WebView versions;
6. device model, Android version, and GPU;
7. screen recording if possible;
8. whether the separate application preview continued;
9. whether the remote participant continued receiving video; and
10. whether audio was interrupted, duplicated, rerouted, or blocked.

Do not include tokens, API secrets, patient information, names, device IDs, or raw media.
