(() => {
  const APP_VERSION = 1;
  const DB_NAME = 'video-element-diagnostics';
  const DB_VERSION = 1;
  const RESULT_STORE = 'iteration-results';

  const byId = id => document.getElementById(id);
  const els = {
    activeMs: byId('active-ms'),
    apiKey: byId('api-key'),
    autoUpload: byId('auto-upload'),
    clearResults: byId('clear-results'),
    deviceModel: byId('device-model'),
    downloadResults: byId('download-results'),
    downloadServerResults: byId('download-server-results'),
    exceptions: byId('exceptions'),
    frameMonitoring: byId('frame-monitoring'),
    gapMs: byId('gap-ms'),
    gpu: byId('gpu'),
    insertDefaultUI: byId('insert-default-ui'),
    iteration: byId('iteration'),
    iterations: byId('iterations'),
    log: byId('log'),
    plainPublisher: byId('plain-publisher'),
    plainSubscriber: byId('plain-subscriber'),
    probeMode: byId('probe-mode'),
    publishAudio: byId('publish-audio'),
    publishVideo: byId('publish-video'),
    rawErrors: byId('raw-errors'),
    role: byId('role'),
    rtcStatsPolling: byId('rtc-stats-polling'),
    saveCurrent: byId('save-current'),
    savedCount: byId('saved-count'),
    sdkPublisher: byId('sdk-publisher'),
    sdkSubscriber: byId('sdk-subscriber'),
    sdkUrl: byId('sdk-url'),
    serverAccessKey: byId('server-access-key'),
    serverSessionStatus: byId('server-session-status'),
    sessionId: byId('session-id'),
    start: byId('start'),
    statsPolling: byId('stats-polling'),
    status: byId('status'),
    stop: byId('stop'),
    subscribeAudio: byId('subscribe-audio'),
    subscribeVideo: byId('subscribe-video'),
    testId: byId('test-id'),
    token: byId('token'),
    uploadResults: byId('upload-results'),
    useServerSession: byId('use-server-session'),
    resetServerSession: byId('reset-server-session'),
  };

  const state = {
    currentDiagnostics: undefined,
    currentIteration: undefined,
    currentSummary: undefined,
    database: undefined,
    databasePromise: undefined,
    exceptionCount: 0,
    peerCleanup: [],
    peerConfig: undefined,
    peerPublisher: undefined,
    peerStopping: false,
    peerSubscribers: new Map(),
    peerSummary: undefined,
    rawErrorCount: 0,
    remoteStreams: new Map(),
    remoteWaiters: [],
    running: false,
    session: undefined,
    sensitiveValues: [],
    sdkUrl: undefined,
    stopRequested: false,
  };

  const delay = ms => new Promise(resolve => window.setTimeout(resolve, ms));

  const log = (message, isError = false) => {
    const line = `[${new Date().toISOString().slice(11, 23)}] ${message}`;
    (isError ? console.error : console.log)(line);
    els.log.textContent += `${line}\n`;
    els.log.scrollTop = els.log.scrollHeight;
  };

  const setStatus = (message) => {
    els.status.textContent = message;
    log(message);
  };

  const sanitizeText = (value) => {
    let text = String(value);
    state.sensitiveValues.filter(Boolean).forEach((secret) => {
      text = text.split(secret).join('[redacted]');
    });
    return text.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g, '$1?[redacted]');
  };

  const errorMessage = error => sanitizeText(error?.message || error);

  const apiRequest = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    const key = els.serverAccessKey.value.trim();
    if (key) {
      headers.set('x-repro-key', key);
    }
    const response = await fetch(url, { ...options, headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || `Server request failed: ${response.status}`);
    }
    return payload;
  };

  const uploadPayload = payload => apiRequest('/api/results', {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  const sanitizeSdkUrl = (value) => {
    try {
      const url = new URL(value, window.location.href);
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      return url.toString();
    } catch {
      return sanitizeText(value);
    }
  };

  const withTimeout = (promise, timeout, message) => Promise.race([
    promise,
    delay(timeout).then(() => {
      throw new Error(message);
    }),
  ]);

  const openDatabase = () => new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(RESULT_STORE)) {
        database.createObjectStore(RESULT_STORE, { autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const databaseOperation = (mode, operation) => new Promise((resolve, reject) => {
    const transaction = state.database.transaction(RESULT_STORE, mode);
    const store = transaction.objectStore(RESULT_STORE);
    const request = operation(store);
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => reject(transaction.error);
  });

  const saveResult = result => databaseOperation('readwrite', store => store.add(result));
  const getResults = () => databaseOperation('readonly', store => store.getAll());
  const clearResults = () => databaseOperation('readwrite', store => store.clear());
  const countResults = () => databaseOperation('readonly', store => store.count());

  const refreshSavedCount = async () => {
    els.savedCount.textContent = String(await countResults());
  };

  const readConfig = () => ({
    activeMs: Number(els.activeMs.value),
    apiKey: els.apiKey.value.trim(),
    autoUpload: els.autoUpload.checked,
    deviceModel: els.deviceModel.value.trim(),
    frameMonitoring: els.frameMonitoring.checked,
    gapMs: Number(els.gapMs.value),
    gpu: els.gpu.value.trim(),
    insertDefaultUI: els.insertDefaultUI.checked,
    iterations: Number(els.iterations.value),
    probeMode: els.probeMode.value,
    publishAudio: els.publishAudio.checked,
    publishVideo: els.publishVideo.checked,
    role: els.role.value,
    rtcStatsPolling: els.rtcStatsPolling.checked,
    sdkUrl: els.sdkUrl.value.trim(),
    sessionId: els.sessionId.value.trim(),
    statsPolling: els.statsPolling.checked,
    subscribeAudio: els.subscribeAudio.checked,
    subscribeVideo: els.subscribeVideo.checked,
    testId: els.testId.value.trim() || 'standalone-repro',
    token: els.token.value.trim(),
  });

  const safeConfig = config => ({
    activeMs: config.activeMs,
    autoUpload: config.autoUpload,
    deviceModel: config.deviceModel,
    frameMonitoring: config.frameMonitoring,
    gapMs: config.gapMs,
    gpu: config.gpu,
    insertDefaultUI: config.insertDefaultUI,
    iterations: config.iterations,
    probeMode: config.probeMode,
    publishAudio: config.publishAudio,
    publishVideo: config.publishVideo,
    role: config.role,
    rtcStatsPolling: config.rtcStatsPolling,
    sdkUrl: sanitizeSdkUrl(config.sdkUrl),
    statsPolling: config.statsPolling,
    subscribeAudio: config.subscribeAudio,
    subscribeVideo: config.subscribeVideo,
    testId: config.testId,
  });

  const validateConfig = (config) => {
    ['apiKey', 'sdkUrl', 'sessionId', 'token'].forEach((field) => {
      if (!config[field]) {
        throw new Error(`${field} is required`);
      }
    });
    if (!Number.isFinite(config.iterations) || config.iterations < 1) {
      throw new Error('iterations must be at least 1');
    }
    if (!Number.isFinite(config.activeMs) || config.activeMs < 3000) {
      throw new Error('active time must be at least 3000 ms');
    }
  };

  const loadSdk = async (url) => {
    if (window.OT) {
      if (state.sdkUrl !== url) {
        throw new Error('A different SDK is already loaded. Reload the page before changing SDK URL.');
      }
      return;
    }
    setStatus(`Loading SDK: ${url}`);
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Failed to load SDK from ${url}`));
      document.head.appendChild(script);
    });
    if (!window.OT) {
      throw new Error('SDK script loaded without exposing window.OT');
    }
    state.sdkUrl = url;
    log(`SDK loaded: ${OT.properties?.version || 'version unavailable'}`);
  };

  const isOwnStream = stream => Boolean(
    state.session?.connection &&
    stream.connection &&
    stream.connection.connectionId === state.session.connection.connectionId
  );

  const resolveRemoteWaiters = () => {
    const [stream] = state.remoteStreams.values();
    if (!stream) {
      return;
    }
    state.remoteWaiters.splice(0).forEach(resolve => resolve(stream));
  };

  const waitForRemoteStream = (timeout = 90000) => {
    const [stream] = state.remoteStreams.values();
    if (stream) {
      return Promise.resolve(stream);
    }
    setStatus('Waiting for the remote peer to publish…');
    return withTimeout(new Promise((resolve) => {
      state.remoteWaiters.push(resolve);
    }), timeout, 'Timed out waiting for a remote stream');
  };

  const connectSession = config => new Promise((resolve, reject) => {
    const session = OT.initSession(config.apiKey, config.sessionId);
    state.session = session;
    session.on('streamCreated', ({ stream }) => {
      if (isOwnStream(stream)) {
        return;
      }
      state.remoteStreams.set(stream.streamId, stream);
      log('Remote stream available');
      resolveRemoteWaiters();
      if (config.role === 'peer') {
        subscribeAsPeer(stream, config);
      }
    });
    session.on('streamDestroyed', ({ stream }) => {
      state.remoteStreams.delete(stream.streamId);
      state.peerSubscribers.delete(stream.streamId);
      log('Remote stream destroyed');
    });
    session.on('sessionDisconnected', event => log(`Session disconnected: ${event.reason}`));
    session.connect(config.token, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve(session);
      }
    });
  });

  const clearSlot = (slot) => {
    slot.querySelectorAll('video').forEach((video) => {
      video.srcObject = null;
    });
    slot.replaceChildren();
  };

  const createPlainControl = ({
    diagnostics,
    label,
    mode,
    slot,
    stream,
    summary,
  }) => {
    if (mode === 'none' || !stream) {
      return undefined;
    }

    let controlStream;
    if (mode === 'same-stream') {
      controlStream = stream;
    } else if (mode === 'copied-full-stream') {
      controlStream = new MediaStream(stream.getTracks());
    } else {
      controlStream = new MediaStream(stream.getVideoTracks());
    }

    clearSlot(slot);
    const video = document.createElement('video');
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('autoplay', '');
    video.setAttribute('playsinline', '');
    slot.appendChild(video);
    video.srcObject = controlStream;
    video.addEventListener('error', () => {
      summary.plainElementErrors += 1;
      state.rawErrorCount += 1;
      els.rawErrors.textContent = String(state.rawErrorCount);
      log(`${label} raw element error: ${video.error?.code} ${video.error?.message}`, true);
    });
    diagnostics.registerStream(label, controlStream, 'plain-control');
    diagnostics.registerElement(label, video, 'plain-control');
    video.play().catch(error => log(`${label} play failed: ${errorMessage(error)}`, true));

    return () => {
      video.srcObject = null;
      video.remove();
    };
  };

  const monitorSdkElement = ({
    diagnostics,
    element,
    label,
    slot,
    summary,
    useDefaultUI,
  }) => {
    if (!useDefaultUI && !element.isConnected) {
      slot.appendChild(element);
    }
    element.addEventListener('error', () => {
      summary.sdkElementErrors += 1;
      state.rawErrorCount += 1;
      els.rawErrors.textContent = String(state.rawErrorCount);
      log(`${label} raw element error: ${element.error?.code} ${element.error?.message}`, true);
    });
    diagnostics.registerElement(label, element);
  };

  const createPublisher = (config, diagnostics, iteration, summary) => {
    clearSlot(els.sdkPublisher);
    clearSlot(els.plainPublisher);
    const label = `publisher-${iteration}`;
    const options = {
      height: '100%',
      insertDefaultUI: config.insertDefaultUI,
      insertMode: 'append',
      publishAudio: config.publishAudio,
      publishVideo: config.publishVideo,
      width: '100%',
    };

    let resolveInit;
    let rejectInit;
    const initPromise = new Promise((resolve, reject) => {
      resolveInit = resolve;
      rejectInit = reject;
    });
    const completion = (error) => {
      if (error) {
        summary.publisherInitError = errorMessage(error);
        rejectInit(error);
      } else {
        resolveInit();
      }
    };
    const publisher = config.insertDefaultUI
      ? OT.initPublisher(els.sdkPublisher, options, completion)
      : OT.initPublisher(options, completion);

    diagnostics.instrumentPublisher(publisher, label);
    const iterationCleanup = [];
    publisher.on('videoElementCreated', ({ element }) => monitorSdkElement({
      diagnostics,
      element,
      label,
      slot: els.sdkPublisher,
      summary,
      useDefaultUI: config.insertDefaultUI,
    }));
    publisher.on('mediaStreamAvailable', ({ mediaStream }) => {
      const removeControl = createPlainControl({
        diagnostics,
        label: `plain-${label}`,
        mode: config.probeMode,
        slot: els.plainPublisher,
        stream: mediaStream,
        summary,
      });
      if (removeControl) {
        iterationCleanup.push(removeControl);
      }
    });

    return { initPromise, iterationCleanup, label, publisher };
  };

  const publish = publisher => new Promise((resolve, reject) => {
    state.session.publish(publisher, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });

  const createSubscriber = (config, diagnostics, iteration, stream, summary) => {
    clearSlot(els.sdkSubscriber);
    clearSlot(els.plainSubscriber);
    const label = `subscriber-${iteration}`;
    const options = {
      height: '100%',
      insertDefaultUI: config.insertDefaultUI,
      insertMode: 'append',
      subscribeToAudio: config.subscribeAudio,
      subscribeToVideo: config.subscribeVideo,
      width: '100%',
    };

    let resolveElement;
    const elementPromise = new Promise((resolve) => {
      resolveElement = resolve;
    });
    let resolveSubscribe;
    let rejectSubscribe;
    const subscribePromise = new Promise((resolve, reject) => {
      resolveSubscribe = resolve;
      rejectSubscribe = reject;
    });
    const completion = (error) => {
      if (error) {
        summary.subscriberInitError = errorMessage(error);
        rejectSubscribe(error);
      } else {
        resolveSubscribe();
      }
    };
    const subscriber = config.insertDefaultUI
      ? state.session.subscribe(stream, els.sdkSubscriber, options, completion)
      : state.session.subscribe(stream, undefined, options, completion);

    diagnostics.instrumentSubscriber(subscriber, label);
    const iterationCleanup = [];
    subscriber.on('videoElementCreated', ({ element }) => {
      monitorSdkElement({
        diagnostics,
        element,
        label,
        slot: els.sdkSubscriber,
        summary,
        useDefaultUI: config.insertDefaultUI,
      });
      resolveElement(element);
    });
    subscriber.on('mediaStreamAvailable', ({ mediaStream }) => {
      const removeControl = createPlainControl({
        diagnostics,
        label: `plain-${label}`,
        mode: config.probeMode,
        slot: els.plainSubscriber,
        stream: mediaStream,
        summary,
      });
      if (removeControl) {
        iterationCleanup.push(removeControl);
      }
    });

    return {
      elementPromise,
      iterationCleanup,
      label,
      subscribePromise,
      subscriber,
    };
  };

  const destroyPublisher = async (publisher) => {
    if (!publisher) {
      return;
    }
    if (publisher.destroy?.promise) {
      await withTimeout(
        publisher.destroy.promise('diagnosticIterationComplete'),
        5000,
        'Publisher destroy timed out'
      );
      return;
    }
    if (state.session) {
      state.session.unpublish(publisher);
    }
    publisher.destroy();
    await delay(1000);
  };

  const teardownIteration = async ({ publisher, subscriber, cleanup }) => {
    cleanup.forEach(remove => remove());
    if (subscriber) {
      try {
        state.session.unsubscribe(subscriber);
      } catch (error) {
        log(`Subscriber teardown warning: ${errorMessage(error)}`, true);
      }
    }
    if (publisher) {
      try {
        await destroyPublisher(publisher);
      } catch (error) {
        log(`Publisher teardown warning: ${errorMessage(error)}`, true);
      }
    }
    await delay(300);
    clearSlot(els.sdkPublisher);
    clearSlot(els.plainPublisher);
    clearSlot(els.sdkSubscriber);
    clearSlot(els.plainSubscriber);
  };

  const createDiagnostics = (config, iteration) => {
    const diagnostics = createOTVideoDiagnostics({
      consoleLogging: false,
      frameMonitoring: config.frameMonitoring,
      rtcStatsPolling: config.rtcStatsPolling,
      runMetadata: {
        audioEnabled: config.publishAudio || config.subscribeAudio,
        browserName: 'Chromium test browser',
        browserVersion: navigator.userAgent,
        deviceModel: config.deviceModel || 'not-provided',
        elementLifecycle: config.insertDefaultUI ? 'default-ui' : 'manual-append',
        gpu: config.gpu || 'not-provided',
        mediaMode: 'session-configured',
        publisherInsertDefaultUI: config.insertDefaultUI,
        runNumber: iteration,
        sdkBuild: sanitizeSdkUrl(config.sdkUrl),
        sdkElementAttached: true,
        sdkVersion: OT.properties?.version || 'unknown',
        selfPreviewEnabled: config.probeMode !== 'none',
        subscriberInsertDefaultUI: config.insertDefaultUI,
        testId: config.testId,
      },
      statsInterval: 1000,
      statsPolling: config.statsPolling,
    });
    diagnostics.installTrackStopTracer();
    diagnostics.instrumentOT(OT);
    return diagnostics;
  };

  const createSummary = iteration => ({
    exceptions: [],
    finishedAt: undefined,
    iteration,
    plainElementErrors: 0,
    publisherInitError: undefined,
    sdkElementErrors: 0,
    startedAt: new Date().toISOString(),
    subscriberElementCreated: false,
    subscriberInitError: undefined,
    validSetup: false,
  });

  const checkpointIteration = async ({ config, diagnostics, summary }) => {
    diagnostics.snapshotAll('iteration-end');
    diagnostics.destroy();
    const diagnosticData = diagnostics.getExportData();
    const records = diagnosticData.records;
    summary.rawElementErrorRecords = records.filter(record => record.type === 'element.error').length;
    summary.firstFrameAfterErrorRecords = records
      .filter(record => record.type === 'element.firstFrameAfterError').length;
    summary.finishedAt = new Date().toISOString();
    const storedResult = {
      appVersion: APP_VERSION,
      config: safeConfig(config),
      diagnosticData,
      savedAt: new Date().toISOString(),
      summary,
    };
    await saveResult(storedResult);
    await refreshSavedCount();

    if (config.autoUpload) {
      try {
        const upload = await uploadPayload({
          appVersion: APP_VERSION,
          exportedAt: new Date().toISOString(),
          results: [storedResult],
        });
        log(`Auto-uploaded iteration ${summary.iteration}. Diagnostic ID: ${upload.id}`);
      } catch (error) {
        log(`Auto-upload failed; local checkpoint retained: ${errorMessage(error)}`, true);
      }
    }
  };

  const runIteration = async (config, iteration, remoteStream) => {
    const diagnostics = createDiagnostics(config, iteration);
    const summary = createSummary(iteration);
    const cleanup = [];
    let publisher;
    let subscriber;
    state.currentDiagnostics = diagnostics;
    state.currentIteration = iteration;
    state.currentSummary = summary;
    els.iteration.textContent = String(iteration);
    setStatus(`Iteration ${iteration}: creating Publisher`);

    try {
      const publisherResult = createPublisher(config, diagnostics, iteration, summary);
      publisher = publisherResult.publisher;
      cleanup.push(() => publisherResult.iterationCleanup.splice(0).forEach(remove => remove()));
      await withTimeout(
        publisherResult.initPromise,
        15000,
        'Publisher initialization timed out'
      );

      const publishPromise = publish(publisher).then(() => {
        summary.publishState = 'success';
        return true;
      }).catch((error) => {
        summary.publishError = errorMessage(error);
        summary.publishState = 'failure';
        log(`Publish error: ${summary.publishError}`, true);
        return false;
      });
      summary.publishState = 'pending';
      await delay(250);

      setStatus(`Iteration ${iteration}: creating Subscriber`);
      const subscriberResult = createSubscriber(
        config,
        diagnostics,
        iteration,
        remoteStream,
        summary
      );
      subscriber = subscriberResult.subscriber;
      cleanup.push(() => subscriberResult.iterationCleanup.splice(0).forEach(remove => remove()));
      summary.subscribeState = 'pending';
      subscriberResult.subscribePromise.then(() => {
        summary.subscribeState = 'success';
      }).catch((error) => {
        summary.subscribeState = 'failure';
        log(`Subscribe error: ${errorMessage(error)}`, true);
      });
      await withTimeout(
        subscriberResult.elementPromise,
        10000,
        'Subscriber video element was not created within 10 seconds'
      );
      summary.subscriberElementCreated = true;

      setStatus(`Iteration ${iteration}: active observation`);
      await delay(config.activeMs);
      const publishSucceeded = await withTimeout(
        publishPromise,
        20000,
        'Session.publish did not complete within 20 seconds'
      );
      summary.validSetup = publishSucceeded && summary.subscriberElementCreated;
    } catch (error) {
      summary.iterationError = errorMessage(error);
      log(`Iteration ${iteration} error: ${summary.iterationError}`, true);
    } finally {
      setStatus(`Iteration ${iteration}: teardown and checkpoint`);
      await teardownIteration({ cleanup, publisher, subscriber });
      await checkpointIteration({ config, diagnostics, summary });
      state.currentDiagnostics = undefined;
      state.currentSummary = undefined;
    }
  };

  const runDut = async (config) => {
    const remoteStream = await waitForRemoteStream();
    for (let iteration = 1; iteration <= config.iterations; iteration++) {
      if (state.stopRequested) {
        break;
      }
      await runIteration(config, iteration, remoteStream);
      if (!state.stopRequested && iteration < config.iterations) {
        setStatus(`Waiting ${config.gapMs} ms before next iteration`);
        await delay(config.gapMs);
      }
    }
    setStatus(state.stopRequested ? 'Stopped after current iteration' : 'All iterations complete');
  };

  const startPeer = async (config) => {
    const diagnostics = createDiagnostics(config, 0);
    state.currentDiagnostics = diagnostics;
    const summary = createSummary(0);
    state.currentSummary = summary;
    state.peerConfig = config;
    state.peerSummary = summary;
    const publisherResult = createPublisher(config, diagnostics, 0, summary);
    state.peerPublisher = publisherResult.publisher;
    state.peerCleanup = publisherResult.iterationCleanup;
    await publisherResult.initPromise;
    await publish(state.peerPublisher);
    setStatus('Persistent peer is publishing. Start the DUT page now.');
  };

  function subscribeAsPeer(stream, config) {
    if (state.peerSubscribers.has(stream.streamId)) {
      return;
    }
    clearSlot(els.sdkSubscriber);
    const options = {
      height: '100%',
      insertDefaultUI: config.insertDefaultUI,
      insertMode: 'append',
      subscribeToAudio: config.subscribeAudio,
      subscribeToVideo: config.subscribeVideo,
      width: '100%',
    };
    const completion = (error) => {
      if (error) {
        log(`Peer subscribe error: ${errorMessage(error)}`, true);
      }
    };
    const subscriber = config.insertDefaultUI
      ? state.session.subscribe(stream, els.sdkSubscriber, options, completion)
      : state.session.subscribe(stream, undefined, options, completion);
    if (!config.insertDefaultUI) {
      subscriber.on('videoElementCreated', ({ element }) => {
        if (!element.isConnected) {
          els.sdkSubscriber.appendChild(element);
        }
      });
    }
    state.peerSubscribers.set(stream.streamId, subscriber);
  }

  const disconnect = async () => {
    if (!state.session) {
      return;
    }
    try {
      await withTimeout(
        Promise.resolve(state.session.disconnect()),
        5000,
        'Session disconnect timed out'
      );
    } catch (error) {
      log(`Disconnect warning: ${errorMessage(error)}`, true);
    }
    state.session = undefined;
    state.remoteStreams.clear();
  };

  const teardownPeer = async ({ checkpoint = true } = {}) => {
    if (state.peerStopping) {
      return;
    }
    state.peerStopping = true;
    setStatus('Stopping persistent peer…');
    state.peerCleanup.splice(0).forEach(remove => remove());
    if (state.session) {
      state.peerSubscribers.forEach((subscriber) => {
        try {
          state.session.unsubscribe(subscriber);
        } catch (error) {
          log(`Peer Subscriber teardown warning: ${errorMessage(error)}`, true);
        }
      });
    }
    state.peerSubscribers.clear();
    try {
      await destroyPublisher(state.peerPublisher);
    } catch (error) {
      log(`Peer Publisher teardown warning: ${errorMessage(error)}`, true);
    }
    state.peerPublisher = undefined;
    await disconnect();

    if (checkpoint && state.currentDiagnostics && state.peerSummary && state.peerConfig) {
      await checkpointIteration({
        config: state.peerConfig,
        diagnostics: state.currentDiagnostics,
        summary: state.peerSummary,
      });
    } else if (state.currentDiagnostics) {
      state.currentDiagnostics.destroy();
    }

    state.currentDiagnostics = undefined;
    state.currentSummary = undefined;
    state.peerConfig = undefined;
    state.peerSummary = undefined;
    state.peerStopping = false;
    state.running = false;
    clearSlot(els.sdkPublisher);
    clearSlot(els.plainPublisher);
    clearSlot(els.sdkSubscriber);
    clearSlot(els.plainSubscriber);
    els.start.disabled = false;
    els.stop.disabled = true;
    els.saveCurrent.disabled = true;
    setStatus('Persistent peer stopped');
  };

  const useServerSession = async () => {
    const role = els.role.value === 'peer' ? 'peer' : 'dut';
    const credentials = await apiRequest(`/api/bootstrap?role=${role}`);
    els.apiKey.value = credentials.apiKey;
    els.sessionId.value = credentials.sessionId;
    els.token.value = credentials.token;
    if (credentials.sdkUrl) {
      els.sdkUrl.value = credentials.sdkUrl;
    }
    els.serverSessionStatus.textContent = `Server session ${credentials.generationId}`;
    log(`Loaded server-generated ${role} credentials`);
  };

  const resetServerSession = async () => {
    const result = await apiRequest('/api/reset-session', { method: 'POST' });
    els.serverSessionStatus.textContent = `Reset to session ${result.generationId}`;
    await useServerSession();
  };

  const downloadJson = (payload, filename) => {
    const blob = new window.Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.download = filename;
    anchor.href = url;
    anchor.click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 30000);
  };

  const uploadResults = async () => {
    const results = await getResults();
    if (!results.length) {
      throw new Error('No saved results');
    }
    const result = await uploadPayload({
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      results,
    });
    log(`Uploaded ${results.length} result(s). Diagnostic ID: ${result.id}`);
    return result.id;
  };

  const downloadResults = async () => {
    const results = await getResults();
    if (!results.length) {
      throw new Error('No saved results');
    }
    downloadJson({
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      results,
    }, `video-element-diagnostics-${Date.now()}.json`);
    log(`Local download requested for ${results.length} saved result(s)`);
  };

  const downloadServerResults = async () => {
    const payload = await apiRequest('/api/results/export');
    downloadJson(payload, `video-element-diagnostics-server-${Date.now()}.json`);
    log(`Server download requested for ${payload.results?.length || 0} result(s)`);
  };

  const checkpointCurrent = async () => {
    if (!state.currentDiagnostics || !state.currentSummary) {
      throw new Error('No active diagnostics');
    }
    state.currentDiagnostics.snapshotAll('manual-checkpoint');
    await saveResult({
      appVersion: APP_VERSION,
      config: { manualCheckpoint: true },
      diagnosticData: state.currentDiagnostics.getExportData(),
      savedAt: new Date().toISOString(),
      summary: { ...state.currentSummary, manualCheckpoint: true },
    });
    await refreshSavedCount();
    log('Saved current diagnostics checkpoint');
  };

  const installGlobalExceptionCounter = () => {
    if (state.exceptionListenerInstalled) {
      return;
    }
    state.exceptionListenerInstalled = true;
    OT.on('exception', (event) => {
      if (event.code !== 1500 && event.code !== 1501) {
        return;
      }
      state.exceptionCount += 1;
      els.exceptions.textContent = String(state.exceptionCount);
      if (state.currentSummary) {
        state.currentSummary.exceptions.push({
          code: event.code,
          message: errorMessage(event),
          timestamp: new Date().toISOString(),
        });
      }
      log(`OT exception ${event.code}: ${errorMessage(event)}`, true);
    });
  };

  const start = async () => {
    if (state.running) {
      return;
    }
    const config = readConfig();
    state.sensitiveValues = [config.sessionId, config.token];
    validateConfig(config);
    state.running = true;
    state.stopRequested = false;
    els.start.disabled = true;
    els.stop.disabled = false;
    els.saveCurrent.disabled = false;

    try {
      await state.databasePromise;
      if (!state.database) {
        throw new Error('IndexedDB is required to checkpoint iteration results');
      }
      await loadSdk(config.sdkUrl);
      installGlobalExceptionCounter();
      setStatus('Connecting to session…');
      await connectSession(config);
      if (config.role === 'peer') {
        await startPeer(config);
      } else {
        await runDut(config);
        await disconnect();
      }
    } catch (error) {
      setStatus(`Failed: ${errorMessage(error)}`);
      log(sanitizeText(error.stack || errorMessage(error)), true);
      if (config.role === 'peer') {
        await teardownPeer({ checkpoint: true });
      } else {
        await disconnect();
      }
    } finally {
      if (config.role !== 'peer' || !state.session) {
        state.running = false;
        els.start.disabled = false;
        els.stop.disabled = true;
        els.saveCurrent.disabled = true;
      }
    }
  };

  els.start.addEventListener('click', () => start());
  els.stop.addEventListener('click', () => {
    if (state.peerConfig?.role === 'peer') {
      els.stop.disabled = true;
      teardownPeer().catch(error => log(errorMessage(error), true));
      return;
    }
    state.stopRequested = true;
    els.stop.disabled = true;
    setStatus('Stop requested; finishing current iteration');
  });
  els.saveCurrent.addEventListener('click', () => {
    checkpointCurrent().catch(error => log(errorMessage(error), true));
  });
  els.downloadResults.addEventListener('click', () => {
    downloadResults().catch(error => log(errorMessage(error), true));
  });
  els.uploadResults.addEventListener('click', () => {
    uploadResults().catch(error => log(errorMessage(error), true));
  });
  els.downloadServerResults.addEventListener('click', () => {
    downloadServerResults().catch(error => log(errorMessage(error), true));
  });
  els.useServerSession.addEventListener('click', () => {
    useServerSession().catch(error => log(errorMessage(error), true));
  });
  els.resetServerSession.addEventListener('click', () => {
    resetServerSession().catch(error => log(errorMessage(error), true));
  });
  els.clearResults.addEventListener('click', async () => {
    if (!window.confirm('Delete all saved repro results from this browser?')) {
      return;
    }
    await clearResults();
    await refreshSavedCount();
    log('Cleared saved results');
  });

  window.addEventListener('beforeunload', () => {
    state.currentDiagnostics?.snapshotAll('beforeunload');
  });

  state.databasePromise = openDatabase().then((database) => {
    state.database = database;
    return refreshSavedCount();
  }).catch((error) => {
    setStatus(`IndexedDB unavailable: ${errorMessage(error)}`);
    return undefined;
  });

  apiRequest('/api/health').then((health) => {
    els.serverSessionStatus.textContent = health.credentialsConfigured
      ? `Server ready (${health.mediaMode})`
      : 'Server running; OpenTok credentials not configured';
    if (health.sdkUrl) {
      els.sdkUrl.value = health.sdkUrl;
    }
  }).catch(() => {
    els.serverSessionStatus.textContent = 'Server API unavailable; use manual credentials';
  });
})();
