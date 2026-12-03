(() => {
  const ELEMENT_EVENTS = [
    'abort',
    'canplay',
    'emptied',
    'ended',
    'error',
    'loadeddata',
    'loadedmetadata',
    'loadstart',
    'pause',
    'playing',
    'resize',
    'stalled',
    'suspend',
    'waiting',
  ];
  const TRACK_EVENTS = ['ended', 'mute', 'unmute'];
  const STAT_NAMES = new Set([
    'bytesReceived',
    'bytesSent',
    'decoderImplementation',
    'decodedFrameRate',
    'encoderImplementation',
    'encodedFrameRate',
    'firCount',
    'frameRate',
    'framesDecoded',
    'framesDropped',
    'framesEncoded',
    'framesPerSecond',
    'framesReceived',
    'framesSent',
    'freezeCount',
    'jitter',
    'keyFramesDecoded',
    'keyFramesEncoded',
    'nackCount',
    'packetsLost',
    'packetsReceived',
    'packetsSent',
    'pliCount',
    'qualityLimitationReason',
    'totalDecodeTime',
    'totalEncodeTime',
    'totalFreezesDuration',
  ]);

  const HELPER_VERSION = 1;
  const RUN_METADATA_KEYS = new Set([
    'androidVersion',
    'audioEnabled',
    'audioRoute',
    'bluetoothConnected',
    'browserChannel',
    'browserName',
    'browserVersion',
    'codec',
    'deviceModel',
    'elementLifecycle',
    'globalRunOrdinal',
    'gpu',
    'mediaMode',
    'osName',
    'osVersion',
    'profileFlags',
    'profileId',
    'profileOrder',
    'blockNumber',
    'publisherCodec',
    'publisherInsertDefaultUI',
    'publisherResolution',
    'resolution',
    'runNumber',
    'sdkBuild',
    'sdkElementAttached',
    'sdkVersion',
    'selfPreviewEnabled',
    'subscriberCodec',
    'subscriberInsertDefaultUI',
    'subscriberResolution',
    'testId',
    'webViewVersion',
    'wiredHeadsetConnected',
  ]);
  const streamAliases = new WeakMap();
  const trackAliases = new WeakMap();
  const rtcStatAliases = new Map();
  let nextRtcStatAlias = 1;
  let nextStreamAlias = 1;
  let nextTrackAlias = 1;

  const aliasFor = (object, aliases, prefix, nextAlias) => {
    if (!aliases.has(object)) {
      aliases.set(object, `${prefix}-${nextAlias()}`);
    }
    return aliases.get(object);
  };

  const streamAlias = stream => aliasFor(
    stream,
    streamAliases,
    'stream',
    () => nextStreamAlias++
  );
  const trackAlias = track => aliasFor(
    track,
    trackAliases,
    'track',
    () => nextTrackAlias++
  );
  const rtcStatAlias = (id) => {
    if (!rtcStatAliases.has(id)) {
      rtcStatAliases.set(id, `rtc-stat-${nextRtcStatAlias++}`);
    }
    return rtcStatAliases.get(id);
  };
  const sanitizeText = value => String(value).replace(
    /(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g,
    '$1?[redacted]'
  );
  const delay = ms => new Promise(resolve => window.setTimeout(resolve, ms));

  const safeError = error => error && ({
    code: error.code,
    message: sanitizeText(error.message || error),
    name: error.name,
    stack: error.stack && sanitizeText(error.stack),
  });

  const trackSnapshot = (track) => {
    if (!track) {
      return undefined;
    }

    let settings;
    try {
      settings = track.getSettings ? track.getSettings() : undefined;
      if (settings) {
        settings = { ...settings };
        delete settings.deviceId;
        delete settings.groupId;
      }
    } catch (error) {
      settings = { error: error.message };
    }

    return {
      contentHint: track.contentHint,
      enabled: track.enabled,
      id: trackAlias(track),
      kind: track.kind,
      muted: track.muted,
      readyState: track.readyState,
      settings,
    };
  };

  const streamSnapshot = stream => stream && ({
    active: stream.active,
    id: streamAlias(stream),
    tracks: stream.getTracks().map(trackSnapshot),
  });

  const sdkEventSnapshot = event => event && ({
    message: event.message && sanitizeText(event.message),
    reason: event.reason && sanitizeText(event.reason),
    track: trackSnapshot(event.track),
    type: event.type,
    value: typeof event === 'string' ? sanitizeText(event) : undefined,
  });

  const elementSnapshot = (element, frameState, elementId) => {
    if (!element) {
      return undefined;
    }

    let computedStyle;
    try {
      const style = window.getComputedStyle(element);
      computedStyle = {
        display: style.display,
        objectFit: style.objectFit,
        opacity: style.opacity,
        transform: style.transform,
        visibility: style.visibility,
      };
    } catch (error) {
      computedStyle = { error: error.message };
    }

    return {
      autoplay: element.autoplay,
      clientHeight: element.clientHeight,
      clientWidth: element.clientWidth,
      computedStyle,
      currentTime: element.currentTime,
      ended: element.ended,
      error: safeError(element.error),
      id: elementId,
      frameState: { ...frameState },
      isConnected: element.isConnected,
      muted: element.muted,
      networkState: element.networkState,
      parentClassName: element.parentElement && element.parentElement.className,
      paused: element.paused,
      playsInline: element.playsInline,
      readyState: element.readyState,
      srcObject: streamSnapshot(element.srcObject),
      tagName: element.tagName,
      videoHeight: element.videoHeight,
      videoWidth: element.videoWidth,
      volume: element.volume,
    };
  };

  const collectStats = (value, output, path = '', depth = 0) => {
    if (value === null || value === undefined || depth > 8) {
      return;
    }

    if (Array.isArray(value)) {
      value.forEach((item, index) => collectStats(item, output, `${path}[${index}]`, depth + 1));
      return;
    }

    if (typeof value.forEach === 'function' && typeof value.get === 'function') {
      let index = 0;
      value.forEach((item) => {
        const identity = [
          item.type || 'stat',
          item.kind || item.mediaType,
          item.id ? rtcStatAlias(item.id) : index,
        ].filter(part => part !== undefined).join('-');
        const statPath = path ? `${path}.${identity}` : identity;
        if (item.type) {
          output[`${statPath}.type`] = item.type;
        }
        if (item.kind || item.mediaType) {
          output[`${statPath}.kind`] = item.kind || item.mediaType;
        }
        collectStats(item, output, statPath, depth + 1);
        index += 1;
      });
      return;
    }

    if (typeof value !== 'object') {
      return;
    }

    Object.keys(value).forEach((key) => {
      const nextPath = path ? `${path}.${key}` : key;
      if (STAT_NAMES.has(key)) {
        output[nextPath] = value[key];
      } else {
        collectStats(value[key], output, nextPath, depth + 1);
      }
    });
  };

  const waitForPresentedFrame = (element, timeout) => new Promise((resolve) => {
    if (!element.requestVideoFrameCallback) {
      resolve(false);
      return;
    }

    let settled = false;
    let callbackId;
    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        if (callbackId !== undefined && element.cancelVideoFrameCallback) {
          element.cancelVideoFrameCallback(callbackId);
        }
        resolve(false);
      }
    }, timeout);

    callbackId = element.requestVideoFrameCallback(() => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeoutId);
      if (element.cancelVideoFrameCallback) {
        element.cancelVideoFrameCallback(callbackId);
      }
      resolve(true);
    });
  });

  window.createOTVideoDiagnostics = ({
    consoleLogging = false,
    errorTriggeredStats = true,
    frameMonitoring = true,
    rtcStatsPolling = false,
    runMetadata = {},
    statsInterval = 1000,
    statsPolling = true,
  } = {}) => {
    const records = [];
    const targets = new Map();
    const trackLabels = new Map();
    const elementIds = new WeakMap();
    const cleanup = [];
    const startedAt = performance.now();
    let nextElementId = 1;
    let sequence = 0;
    let originalTrackStop;
    const sanitizedRunMetadata = {};
    Object.keys(runMetadata).forEach((key) => {
      const value = runMetadata[key];
      if (
        RUN_METADATA_KEYS.has(key) &&
        ['boolean', 'number', 'string'].includes(typeof value)
      ) {
        sanitizedRunMetadata[key] = typeof value === 'string' ? sanitizeText(value) : value;
      }
    });

    const record = (type, label, data = {}) => {
      const entry = {
        data,
        label: sanitizeText(label),
        performanceMs: Number((performance.now() - startedAt).toFixed(3)),
        sequence: ++sequence,
        timestamp: new Date().toISOString(),
        type,
      };
      records.push(entry);
      if (consoleLogging) {
        console.log('[OTVideoDiagnostics]', entry);
      }
      return entry;
    };

    const listen = (object, eventName, listener) => {
      object.addEventListener(eventName, listener);
      const remove = () => object.removeEventListener(eventName, listener);
      cleanup.push(remove);
      return remove;
    };

    const listenOT = (object, eventName, listener) => {
      object.on(eventName, listener);
      const remove = () => object.off(eventName, listener);
      cleanup.push(remove);
      return remove;
    };

    const createFrameState = () => ({
      count: 0,
      errorAt: undefined,
      errorSequence: undefined,
      firstFrameAfterErrorAt: undefined,
      lastMediaTime: undefined,
      lastPresentedAt: undefined,
      presentedFrames: undefined,
      supported: undefined,
    });

    const ensureTarget = (label, type, object) => {
      if (!targets.has(label)) {
        targets.set(label, {
          element: undefined,
          elementId: undefined,
          frameState: createFrameState(),
          label,
          monitoredTracks: new WeakSet(),
          object,
          rtcStatsInFlight: false,
          statsInFlight: false,
          stream: undefined,
          type,
        });
      }
      const target = targets.get(label);
      target.object = object || target.object;
      target.type = type || target.type;
      return target;
    };

    const snapshot = (label, reason) => {
      const target = targets.get(label);
      if (!target) {
        return record('snapshot.missing', label, { reason });
      }
      if (target.element?.srcObject && target.element.srcObject !== target.stream) {
        monitorStream(target, target.element.srcObject);
      }
      return record('snapshot', label, {
        element: elementSnapshot(target.element, target.frameState, target.elementId),
        reason,
        stream: streamSnapshot(target.stream),
      });
    };

    const monitorTrack = (target, track) => {
      if (target.monitoredTracks.has(track)) {
        return;
      }
      target.monitoredTracks.add(track);
      if (!trackLabels.has(track)) {
        trackLabels.set(track, new Set());
      }
      trackLabels.get(track).add(target.label);
      TRACK_EVENTS.forEach((eventName) => {
        listen(track, eventName, () => {
          record(`track.${eventName}`, target.label, trackSnapshot(track));
          snapshot(target.label, `track.${eventName}`);
        });
      });
      record('track.attached', target.label, trackSnapshot(track));
    };

    const monitorStream = (target, stream) => {
      if (target.stream === stream) {
        return;
      }
      target.stream = stream;
      stream.getTracks().forEach(track => monitorTrack(target, track));
      ['active', 'addtrack', 'inactive', 'removetrack'].forEach((eventName) => {
        listen(stream, eventName, (event) => {
          if (eventName === 'addtrack' && event.track) {
            monitorTrack(target, event.track);
          }
          record(`stream.${eventName}`, target.label, {
            stream: streamSnapshot(stream),
            track: trackSnapshot(event.track),
          });
        });
      });
      record('stream.attached', target.label, streamSnapshot(stream));
    };

    const startFrameMonitor = (target, element) => {
      if (target.stopFrameMonitor) {
        target.stopFrameMonitor();
      }
      if (!frameMonitoring) {
        return;
      }
      if (!element.requestVideoFrameCallback) {
        target.frameState.supported = false;
        record('frameMonitor.unavailable', target.label, {
          elementId: target.elementId,
        });
        return;
      }
      target.frameState.supported = true;

      let active = true;
      let callbackId;

      const markFrame = (mediaTime, presentedFrames) => {
        const presentedAt = Number((performance.now() - startedAt).toFixed(3));
        target.frameState.count += 1;
        target.frameState.lastMediaTime = mediaTime;
        target.frameState.lastPresentedAt = presentedAt;
        target.frameState.presentedFrames = presentedFrames;
        if (
          target.frameState.errorSequence !== undefined &&
          target.frameState.firstFrameAfterErrorAt === undefined
        ) {
          target.frameState.firstFrameAfterErrorAt = presentedAt;
          record('element.firstFrameAfterError', target.label, {
            elementId: target.elementId,
            errorSequence: target.frameState.errorSequence,
            latencyMs: Number((presentedAt - target.frameState.errorAt).toFixed(3)),
            mediaTime,
            presentedFrames,
          });
        }
      };

      const onFrame = (now, metadata) => {
        if (!active) {
          return;
        }
        markFrame(metadata.mediaTime, metadata.presentedFrames);
        callbackId = element.requestVideoFrameCallback(onFrame);
      };
      callbackId = element.requestVideoFrameCallback(onFrame);

      target.stopFrameMonitor = () => {
        active = false;
        if (callbackId !== undefined && element.cancelVideoFrameCallback) {
          element.cancelVideoFrameCallback(callbackId);
        }
      };
      cleanup.push(target.stopFrameMonitor);
    };

    const recordErrorCohort = (triggerTarget, triggerSequence, waitMs) => {
      const targetSnapshots = [];
      targets.forEach((target) => {
        if (target.element?.srcObject && target.element.srcObject !== target.stream) {
          monitorStream(target, target.element.srcObject);
        }
        targetSnapshots.push({
          element: elementSnapshot(target.element, target.frameState, target.elementId),
          label: target.label,
          stream: streamSnapshot(target.stream),
        });
        if (errorTriggeredStats && [0, 1000, 3000].includes(waitMs)) {
          pollStats(target);
          pollRtcStats(target);
        }
      });
      record('error.cohortSnapshot', 'global', {
        targetSnapshots,
        triggerLabel: triggerTarget.label,
        triggerSequence,
        waitMs,
      });
    };

    const monitorElement = (target, element) => {
      if (target.element === element) {
        return;
      }
      if (target.stopElementMonitor) {
        target.stopElementMonitor();
      }
      target.element = element;
      target.frameState = createFrameState();
      if (!elementIds.has(element)) {
        elementIds.set(element, `element-${nextElementId++}`);
      }
      target.elementId = elementIds.get(element);
      const elementId = target.elementId;
      const frameState = target.frameState;
      const elementCleanup = [];
      startFrameMonitor(target, element);
      ELEMENT_EVENTS.forEach((eventName) => {
        const remove = listen(element, eventName, () => {
          const eventRecord = record(
            `element.${eventName}`,
            target.label,
            elementSnapshot(element, frameState, elementId)
          );
          if (eventName === 'error') {
            frameState.errorAt = eventRecord.performanceMs;
            frameState.errorSequence = eventRecord.sequence;
            frameState.firstFrameAfterErrorAt = undefined;
            const captureAfterError = (wait) => {
              record('snapshot', target.label, {
                element: elementSnapshot(element, frameState, elementId),
                reason: `element.error+${wait}ms`,
                stream: streamSnapshot(element.srcObject),
              });
              recordErrorCohort(target, eventRecord.sequence, wait);
            };
            captureAfterError(0);
            [100, 1000, 2000, 3000].forEach((wait) => {
              const timeoutId = window.setTimeout(() => captureAfterError(wait), wait);
              elementCleanup.push(() => window.clearTimeout(timeoutId));
            });
          }
        });
        elementCleanup.push(remove);
      });
      target.stopElementMonitor = () => elementCleanup.splice(0).forEach(remove => remove());
      cleanup.push(target.stopElementMonitor);
      record(
        'element.attached',
        target.label,
        elementSnapshot(element, frameState, elementId)
      );
    };

    const pollStats = (target) => {
      if (!target.object || typeof target.object.getStats !== 'function' || target.statsInFlight) {
        return;
      }
      target.statsInFlight = true;
      let statsPromise;
      try {
        statsPromise = target.object.getStats();
      } catch (error) {
        target.statsInFlight = false;
        record('stats.error', target.label, safeError(error));
        return;
      }
      Promise.resolve(statsPromise).then((stats) => {
        const selectedStats = {};
        collectStats(stats, selectedStats);
        record('stats', target.label, selectedStats);
      }).catch((error) => {
        record('stats.error', target.label, safeError(error));
      }).finally(() => {
        target.statsInFlight = false;
      });
    };

    const pollRtcStats = (target) => {
      if (
        !target.object ||
        typeof target.object.getRtcStatsReport !== 'function' ||
        target.rtcStatsInFlight
      ) {
        return;
      }
      target.rtcStatsInFlight = true;
      let statsPromise;
      try {
        statsPromise = target.object.getRtcStatsReport();
      } catch (error) {
        target.rtcStatsInFlight = false;
        record('rtcStats.error', target.label, safeError(error));
        return;
      }
      Promise.resolve(statsPromise).then((stats) => {
        const selectedStats = {};
        collectStats(stats, selectedStats);
        record('rtcStats', target.label, selectedStats);
      }).catch((error) => {
        record('rtcStats.error', target.label, safeError(error));
      }).finally(() => {
        target.rtcStatsInFlight = false;
      });
    };

    const instrumentObject = (object, label, type) => {
      const target = ensureTarget(label, type, object);
      listenOT(object, 'mediaStreamAvailable', ({ mediaStream }) => {
        monitorStream(target, mediaStream);
      });
      listenOT(object, 'videoElementCreated', ({ element }) => {
        monitorElement(target, element);
        if (element.srcObject) {
          monitorStream(target, element.srcObject);
        }
      });
      ['destroyed', 'error', 'loaded', 'mediaStopped'].forEach((eventName) => {
        listenOT(object, eventName, event => record(
          `sdk.${eventName}`,
          label,
          sdkEventSnapshot(event)
        ));
      });

      const discoverElement = () => {
        if (typeof object.videoElement !== 'function') {
          return;
        }
        const element = object.videoElement();
        if (!element) {
          return;
        }
        monitorElement(target, element);
        if (element.srcObject) {
          monitorStream(target, element.srcObject);
        }
      };
      discoverElement();
      const discoveryInterval = window.setInterval(discoverElement, 100);
      target.stopDiscovery = () => window.clearInterval(discoveryInterval);
      cleanup.push(target.stopDiscovery);
      listenOT(object, 'destroyed', target.stopDiscovery);

      if (statsPolling || rtcStatsPolling) {
        const intervalId = window.setInterval(() => {
          if (statsPolling) {
            pollStats(target);
          }
          if (rtcStatsPolling) {
            pollRtcStats(target);
          }
        }, statsInterval);
        target.stopStats = () => window.clearInterval(intervalId);
        cleanup.push(target.stopStats);
        listenOT(object, 'destroyed', target.stopStats);
      }
      record('sdk.instrumented', label, {
        frameMonitoring,
        rtcStatsPolling,
        statsPolling,
        type,
      });
      return target;
    };

    const createProbe = async (sourceLabel, {
      appendDelay = 0,
      attachBeforeBind = true,
      explicitPlay = true,
      label = `${sourceLabel}-probe-${targets.size + 1}`,
      muted = true,
      playTimeout = 2500,
      sdkLikeStyles = false,
      streamMode = 'video-only',
    } = {}) => {
      const source = targets.get(sourceLabel);
      if (!source) {
        throw new Error(`No target is available for ${sourceLabel}`);
      }
      if (source.element?.srcObject && source.element.srcObject !== source.stream) {
        monitorStream(source, source.element.srcObject);
      }
      if (!source.stream) {
        throw new Error(`No stream is available for ${sourceLabel}`);
      }

      let probeStream;
      if (streamMode === 'same-stream') {
        probeStream = source.stream;
      } else if (streamMode === 'copied-full-stream') {
        probeStream = new MediaStream(source.stream.getTracks());
      } else if (streamMode === 'video-only') {
        probeStream = new MediaStream(source.stream.getVideoTracks());
      } else {
        throw new Error(`Unknown streamMode: ${streamMode}`);
      }

      const container = document.createElement('div');
      container.dataset.videoDiagnostic = label;
      container.style.background = '#111';
      container.style.height = '240px';
      container.style.width = '320px';

      const element = document.createElement('video');
      element.autoplay = true;
      element.muted = muted;
      element.playsInline = true;
      element.setAttribute('autoplay', '');
      element.setAttribute('playsinline', '');
      if (sdkLikeStyles) {
        container.style.overflow = 'hidden';
        container.style.position = 'relative';
        element.style.height = '100%';
        element.style.objectFit = 'cover';
        element.style.position = 'absolute';
        element.style.transform = 'scale(-1, 1)';
        element.style.transformOrigin = '50% 50%';
        element.style.width = '100%';
      }

      container.appendChild(element);
      let appendPromise;
      if (attachBeforeBind) {
        document.body.appendChild(container);
        appendPromise = Promise.resolve();
      } else {
        appendPromise = delay(appendDelay).then(() => {
          document.body.appendChild(container);
        });
      }

      const target = ensureTarget(label, 'probe');
      monitorStream(target, probeStream);
      monitorElement(target, element);
      element.srcObject = probeStream;

      let playResult = 'autoplay-only';
      if (explicitPlay) {
        playResult = await Promise.race([
          Promise.resolve(element.play())
            .then(() => 'resolved')
            .catch(error => safeError(error)),
          delay(playTimeout).then(() => 'timed-out'),
        ]);
      }
      await appendPromise;

      record('probe.created', label, {
        appendDelay,
        attachBeforeBind,
        explicitPlay,
        muted,
        playResult,
        playTimeout,
        sdkLikeStyles,
        sourceLabel,
        streamMode,
      });

      return {
        container,
        destroy: () => {
          if (target.stopFrameMonitor) {
            target.stopFrameMonitor();
          }
          element.srcObject = null;
          container.remove();
          record('probe.destroyed', label);
        },
        element,
        label,
        stream: probeStream,
      };
    };

    const createGetUserMediaProbe = async ({
      constraints = { audio: false, video: true },
      label = `gum-probe-${targets.size + 1}`,
      probeOptions = {},
    } = {}) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('getUserMedia is unavailable');
      }
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const sourceLabel = `${label}-source`;
      const source = ensureTarget(sourceLabel, 'gum-source');
      monitorStream(source, stream);
      const probe = await createProbe(sourceLabel, {
        ...probeOptions,
        label,
        streamMode: 'same-stream',
      });
      const destroyProbe = probe.destroy;
      probe.destroy = () => {
        destroyProbe();
        stream.getTracks().forEach(track => track.stop());
        record('gumProbe.tracksStopped', label, streamSnapshot(stream));
      };
      record('gumProbe.created', label, streamSnapshot(stream));
      return probe;
    };

    const resetElement = async (label, timeout = 2500) => {
      const target = targets.get(label);
      if (!target || !target.element || !target.element.srcObject) {
        throw new Error(`No bound element is available for ${label}`);
      }

      const element = target.element;
      const stream = element.srcObject;
      const trackIdsBefore = stream.getTracks().map(trackAlias);
      record('recovery.attempt', label, {
        element: elementSnapshot(element, target.frameState, target.elementId),
        trackIdsBefore,
      });

      element.pause();
      element.srcObject = null;
      element.removeAttribute('src');
      element.load();
      await delay(0);
      element.srcObject = stream;

      const framePromise = waitForPresentedFrame(element, timeout);
      const playResult = await Promise.race([
        Promise.resolve(element.play()).then(() => true).catch(() => false),
        delay(timeout).then(() => false),
      ]);
      const frameResult = playResult ? await framePromise : false;
      const trackIdsAfter = stream.getTracks().map(trackAlias);
      const result = playResult && frameResult &&
        trackIdsBefore.join(',') === trackIdsAfter.join(',');

      record(`recovery.${result ? 'success' : 'failure'}`, label, {
        element: elementSnapshot(element, target.frameState, target.elementId),
        frameResult,
        playResult,
        trackIdsAfter,
        trackIdsBefore,
      });
      return result;
    };

    const installTrackStopTracer = () => {
      if (originalTrackStop || typeof MediaStreamTrack === 'undefined') {
        return;
      }
      originalTrackStop = MediaStreamTrack.prototype.stop;
      MediaStreamTrack.prototype.stop = function tracedStop(...args) {
        const labels = trackLabels.has(this) ? Array.from(trackLabels.get(this)) : ['unknown'];
        record('track.stop.called', labels.join(','), {
          stack: sanitizeText(new Error().stack),
          track: trackSnapshot(this),
        });
        return originalTrackStop.apply(this, args);
      };
      record('trackStopTracer.installed', 'global');
    };

    const restoreTrackStopTracer = () => {
      if (!originalTrackStop) {
        return;
      }
      MediaStreamTrack.prototype.stop = originalTrackStop;
      originalTrackStop = undefined;
      record('trackStopTracer.restored', 'global');
    };

    const instrumentOT = (OT) => {
      listenOT(OT, 'exception', event => record('ot.exception', 'global', {
        code: event.code,
        message: event.message && sanitizeText(event.message),
        title: event.title && sanitizeText(event.title),
      }));
    };

    const registerElement = (label, element, type = 'manual') => {
      const target = ensureTarget(label, type);
      monitorElement(target, element);
      if (element.srcObject) {
        monitorStream(target, element.srcObject);
      }
      return target;
    };

    const registerStream = (label, stream, type = 'manual') => {
      const target = ensureTarget(label, type);
      monitorStream(target, stream);
      return target;
    };

    const defaultFilenameParts = [
      'ot-video-diagnostics',
      sanitizedRunMetadata.testId,
      sanitizedRunMetadata.runNumber,
      Date.now(),
    ].filter(value => value !== undefined).map(value =>
      String(value).replace(/[^a-z0-9_.-]+/gi, '-'));
    const defaultFilename = `${defaultFilenameParts.join('-')}.json`;

    const snapshotAll = (reason = 'manual') => {
      targets.forEach(target => snapshot(target.label, reason));
    };

    const getExportData = () => ({
      helperVersion: HELPER_VERSION,
      records: records.slice(),
      runMetadata: { ...sanitizedRunMetadata },
    });

    const download = (filename = defaultFilename) => {
      snapshotAll('download');
      const blob = new window.Blob([JSON.stringify(getExportData(), null, 2)], {
        type: 'application/json',
      });
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.download = filename;
      anchor.href = url;
      anchor.click();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 30000);
      return filename;
    };

    const destroy = () => {
      restoreTrackStopTracer();
      cleanup.splice(0).forEach((remove) => {
        try {
          remove();
        } catch (error) {
          record('cleanup.error', 'global', safeError(error));
        }
      });
      record('diagnostics.destroyed', 'global');
    };

    record('configuration', 'global', {
      consoleLogging,
      errorTriggeredStats,
      frameMonitoring,
      helperVersion: HELPER_VERSION,
      rtcStatsPolling,
      runMetadata: sanitizedRunMetadata,
      statsInterval,
      statsPolling,
    });
    record('environment', 'global', {
      deviceMemory: navigator.deviceMemory,
      hardwareConcurrency: navigator.hardwareConcurrency,
      language: navigator.language,
      platform: navigator.platform,
      screen: {
        devicePixelRatio: window.devicePixelRatio,
        height: window.screen.height,
        width: window.screen.width,
      },
      userAgent: navigator.userAgent,
      visibilityState: document.visibilityState,
    });

    listen(document, 'visibilitychange', () => record('document.visibilitychange', 'global', {
      visibilityState: document.visibilityState,
    }));
    ['offline', 'online', 'orientationchange', 'pagehide', 'pageshow'].forEach((eventName) => {
      listen(window, eventName, () => record(`window.${eventName}`, 'global'));
    });
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      listen(navigator.mediaDevices, 'devicechange', () => record('mediaDevices.devicechange', 'global'));
    }

    return {
      createGetUserMediaProbe,
      createProbe,
      destroy,
      download,
      getExportData,
      getRecords: () => records.slice(),
      getTarget: label => targets.get(label),
      installTrackStopTracer,
      instrumentOT,
      instrumentPublisher: (publisher, label = 'publisher') =>
        instrumentObject(publisher, label, 'publisher'),
      instrumentSubscriber: (subscriber, label = 'subscriber') =>
        instrumentObject(subscriber, label, 'subscriber'),
      record,
      registerElement,
      registerStream,
      resetElement,
      restoreTrackStopTracer,
      snapshot,
      snapshotAll,
    };
  };
})();
