const MIN_ELIGIBLE_ITERATIONS = 12;
const MIN_TRIGGER_ERRORS = 10;
const MAX_CONTROL_TO_TRIGGER_RISK_RATIO = 0.25;
const MAX_FISHER_P_VALUE = 0.05;

const PROFILE_IDS = {
  prebuffer: [
    'M0-stock-prebuffer',
    'M1-transition-only-prebuffer',
    'M2-temporary-player-no-sampling',
  ],
  topology: [
    'T0-publisher-only',
    'T1-subscriber-no-media',
    'T2-subscriber-video-only',
    'T2A-subscriber-audio-only',
    'T3-subscriber-audio-video',
  ],
};

const COMPARISON_PAIRS = {
  prebuffer: [
    ['M1-transition-only-prebuffer', 'M0-stock-prebuffer'],
    ['M1-transition-only-prebuffer', 'M2-temporary-player-no-sampling'],
    ['M2-temporary-player-no-sampling', 'M0-stock-prebuffer'],
  ],
  topology: [
    ['T0-publisher-only', 'T1-subscriber-no-media'],
    ['T0-publisher-only', 'T2-subscriber-video-only'],
    ['T0-publisher-only', 'T2A-subscriber-audio-only'],
    ['T0-publisher-only', 'T3-subscriber-audio-video'],
    ['T1-subscriber-no-media', 'T2-subscriber-video-only'],
    ['T1-subscriber-no-media', 'T2A-subscriber-audio-only'],
    ['T1-subscriber-no-media', 'T3-subscriber-audio-video'],
    ['T2-subscriber-video-only', 'T3-subscriber-audio-video'],
    ['T2A-subscriber-audio-only', 'T3-subscriber-audio-video'],
  ],
};

const logFactorial = (value) => {
  let result = 0;
  for (let number = 2; number <= value; number++) {
    result += Math.log(number);
  }
  return result;
};

const logCombination = (total, selected) =>
  logFactorial(total) - logFactorial(selected) - logFactorial(total - selected);

export const fisherExact = (triggerErrors, triggerTotal, controlErrors, controlTotal) => {
  const totalErrors = triggerErrors + controlErrors;
  const total = triggerTotal + controlTotal;
  const probability = errorsInTrigger => Math.exp(
    logCombination(triggerTotal, errorsInTrigger) +
    logCombination(controlTotal, totalErrors - errorsInTrigger) -
    logCombination(total, totalErrors)
  );
  const observedProbability = probability(triggerErrors);
  const minimum = Math.max(0, totalErrors - controlTotal);
  const maximum = Math.min(triggerTotal, totalErrors);
  let pValue = 0;

  for (let errors = minimum; errors <= maximum; errors++) {
    const candidateProbability = probability(errors);
    if (candidateProbability <= observedProbability * (1 + 1e-10)) {
      pValue += candidateProbability;
    }
  }

  return Number(Math.min(1, pValue).toPrecision(8));
};

const emptyProfile = () => ({
  cleanTeardowns: 0,
  decodeErrors: 0,
  decodeRate: null,
  excludedBeforeProfile: 0,
  invalidSetups: 0,
  invalidTeardowns: 0,
  iterations: 0,
  nonDecodeIterations: 0,
  observedIterations: 0,
  validSetups: 0,
});

const summarizeProfiles = (testPlan, summaries) => {
  const byProfile = {};
  (PROFILE_IDS[testPlan] || []).forEach((profileId) => {
    byProfile[profileId] = emptyProfile();
  });

  summaries.forEach((summary) => {
    const profileId = summary.profileId;
    if (!profileId) {
      return;
    }
    if (!byProfile[profileId]) {
      byProfile[profileId] = emptyProfile();
    }
    const profile = byProfile[profileId];
    profile.observedIterations += 1;
    profile.excludedBeforeProfile += summary.profileApplied ? 0 : 1;
    profile.validSetups += summary.validSetup ? 1 : 0;
    profile.invalidSetups += summary.profileApplied && !summary.validSetup ? 1 : 0;
    profile.cleanTeardowns += summary.teardownClean === true ? 1 : 0;
    profile.invalidTeardowns +=
      summary.profileApplied && summary.teardownClean !== true ? 1 : 0;

    if (!summary.profileApplied || !summary.validSetup || summary.teardownClean !== true) {
      return;
    }

    profile.iterations += 1;
    profile.decodeErrors += summary.mainDecodeError ? 1 : 0;
  });

  Object.values(byProfile).forEach((profile) => {
    profile.nonDecodeIterations = profile.iterations - profile.decodeErrors;
    profile.decodeRate = profile.iterations
      ? Number((profile.decodeErrors / profile.iterations).toFixed(6))
      : null;
  });

  return byProfile;
};

const compareProfiles = (byProfile, controlProfileId, triggerProfileId) => {
  const control = byProfile[controlProfileId] || emptyProfile();
  const trigger = byProfile[triggerProfileId] || emptyProfile();
  const controlRate = control.iterations ? control.decodeErrors / control.iterations : null;
  const triggerRate = trigger.iterations ? trigger.decodeErrors / trigger.iterations : null;
  const rawRiskRatio = triggerRate > 0 && controlRate !== null
    ? controlRate / triggerRate
    : null;
  const fisherExactTwoSidedPValue = control.iterations && trigger.iterations
    ? fisherExact(
      trigger.decodeErrors,
      trigger.iterations,
      control.decodeErrors,
      control.iterations
    )
    : null;
  const criteria = {
    controlHasMinimumIterations: control.iterations >= MIN_ELIGIBLE_ITERATIONS,
    controlRateAtMostQuarterOfTrigger:
      rawRiskRatio !== null && rawRiskRatio <= MAX_CONTROL_TO_TRIGGER_RISK_RATIO,
    fisherExactPValueBelowThreshold:
      fisherExactTwoSidedPValue !== null &&
      fisherExactTwoSidedPValue < MAX_FISHER_P_VALUE,
    triggerHasMinimumErrors: trigger.decodeErrors >= MIN_TRIGGER_ERRORS,
    triggerHasMinimumIterations: trigger.iterations >= MIN_ELIGIBLE_ITERATIONS,
  };

  return {
    contingencyTable: {
      control: {
        decodeErrors: control.decodeErrors,
        noDecodeError: control.nonDecodeIterations,
        total: control.iterations,
      },
      trigger: {
        decodeErrors: trigger.decodeErrors,
        noDecodeError: trigger.nonDecodeIterations,
        total: trigger.iterations,
      },
    },
    controlDecodeRate: controlRate === null ? null : Number(controlRate.toFixed(6)),
    controlProfileId,
    controlToTriggerRiskRatio:
      rawRiskRatio === null ? null : Number(rawRiskRatio.toFixed(6)),
    criteria,
    fisherExactTwoSidedPValue,
    strongContrast: Object.values(criteria).every(Boolean),
    triggerDecodeRate: triggerRate === null ? null : Number(triggerRate.toFixed(6)),
    triggerProfileId,
  };
};

const hasStrongContrast = (comparisonMap, controlProfileId, triggerProfileId) =>
  comparisonMap.get(`${controlProfileId}:${triggerProfileId}`)?.strongContrast === true;

const topologyDeductions = (comparisonMap) => {
  const strong = (controlProfileId, triggerProfileId) =>
    hasStrongContrast(comparisonMap, controlProfileId, triggerProfileId);
  const deductions = [];

  if (strong('T0-publisher-only', 'T1-subscriber-no-media')) {
    deductions.push('SUBSCRIBER_OBJECT_REQUIRED');
  }

  if (
    strong('T0-publisher-only', 'T2-subscriber-video-only') &&
    strong('T1-subscriber-no-media', 'T2-subscriber-video-only') &&
    strong('T2A-subscriber-audio-only', 'T3-subscriber-audio-video')
  ) {
    deductions.push('INCOMING_VIDEO_REQUIRED');
  }

  if (
    strong('T0-publisher-only', 'T2A-subscriber-audio-only') &&
    strong('T1-subscriber-no-media', 'T2A-subscriber-audio-only') &&
    strong('T2-subscriber-video-only', 'T3-subscriber-audio-video')
  ) {
    deductions.push('SUBSCRIBER_AUDIO_SUFFICIENT');
  }

  if (
    strong('T0-publisher-only', 'T3-subscriber-audio-video') &&
    strong('T1-subscriber-no-media', 'T3-subscriber-audio-video') &&
    strong('T2-subscriber-video-only', 'T3-subscriber-audio-video') &&
    strong('T2A-subscriber-audio-only', 'T3-subscriber-audio-video')
  ) {
    deductions.push('COMBINED_AUDIO_VIDEO_REQUIRED');
  }

  return deductions;
};

const prebufferDeductions = (comparisonMap) => {
  const strong = (controlProfileId, triggerProfileId) =>
    hasStrongContrast(comparisonMap, controlProfileId, triggerProfileId);
  const initialPrebuffer = strong(
    'M1-transition-only-prebuffer',
    'M0-stock-prebuffer'
  );
  if (!initialPrebuffer) {
    return [];
  }

  const deductions = ['INITIAL_PREBUFFER_COMPONENT'];
  const temporaryPlayer = strong(
    'M1-transition-only-prebuffer',
    'M2-temporary-player-no-sampling'
  );
  const blackFrameSampling = strong(
    'M2-temporary-player-no-sampling',
    'M0-stock-prebuffer'
  );

  if (temporaryPlayer && !blackFrameSampling) {
    deductions.push('TEMP_PLAYER_SUFFICIENT');
  } else if (blackFrameSampling && !temporaryPlayer) {
    deductions.push('BLACK_FRAME_SAMPLING_REQUIRED');
  }

  return deductions;
};

export const createSuiteAnalysis = (config, summaries) => {
  const byProfile = summarizeProfiles(config.testPlan, summaries);
  const comparisons = (COMPARISON_PAIRS[config.testPlan] || [])
    .map(([controlProfileId, triggerProfileId]) =>
      compareProfiles(byProfile, controlProfileId, triggerProfileId));
  const comparisonMap = new Map(comparisons.map(comparison => [
    `${comparison.controlProfileId}:${comparison.triggerProfileId}`,
    comparison,
  ]));
  const deductions = config.testPlan === 'topology'
    ? topologyDeductions(comparisonMap)
    : prebufferDeductions(comparisonMap);

  if (!deductions.length) {
    deductions.push('INSUFFICIENT_OR_NO_IDENTIFIED_PROFILE_EFFECT');
  }

  return {
    acceptanceCriteria: {
      maximumControlToTriggerRiskRatio: MAX_CONTROL_TO_TRIGGER_RISK_RATIO,
      maximumFisherExactTwoSidedPValue: MAX_FISHER_P_VALUE,
      minimumEligibleIterationsPerProfile: MIN_ELIGIBLE_ITERATIONS,
      minimumTriggerDecodeErrors: MIN_TRIGGER_ERRORS,
    },
    byProfile,
    comparisons,
    deductions,
    generatedAt: new Date().toISOString(),
    invalidBeforeProfile: summaries.filter(summary => !summary.profileApplied).length,
    invalidSetup: summaries.filter(summary =>
      summary.profileApplied && !summary.validSetup).length,
    invalidTeardown: summaries.filter(summary =>
      summary.profileApplied && summary.teardownClean !== true).length,
    testId: config.testId,
    testPlan: config.testPlan,
  };
};
