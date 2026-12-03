import assert from 'node:assert/strict';
import test from 'node:test';

import { createSuiteAnalysis, fisherExact } from '../public/suite-analysis.js';

const summariesFor = (profileId, total, decodeErrors, override = () => ({})) =>
  Array.from({ length: total }, (_, index) => ({
    mainDecodeError: index < decodeErrors,
    profileApplied: true,
    profileId,
    teardownClean: true,
    validSetup: true,
    ...override(index),
  }));

const analyze = (testPlan, summaries) => createSuiteAnalysis({
  testId: `${testPlan}-test`,
  testPlan,
}, summaries);

const comparisonFor = (analysis, controlProfileId, triggerProfileId) =>
  analysis.comparisons.find(comparison =>
    comparison.controlProfileId === controlProfileId &&
    comparison.triggerProfileId === triggerProfileId);

const topologySummaries = ({
  audioOnly = 0,
  audioVideo = 0,
  noMedia = 0,
  publisherOnly = 0,
  videoOnly = 0,
} = {}) => [
  ...summariesFor('T0-publisher-only', 12, publisherOnly),
  ...summariesFor('T1-subscriber-no-media', 12, noMedia),
  ...summariesFor('T2-subscriber-video-only', 12, videoOnly),
  ...summariesFor('T2A-subscriber-audio-only', 12, audioOnly),
  ...summariesFor('T3-subscriber-audio-video', 12, audioVideo),
];

test('Fisher exact test returns the two-sided probability', () => {
  const pValue = fisherExact(1, 10, 11, 14);

  assert.ok(Math.abs(pValue - 0.0027594562) < 1e-9);
});

test('topology analysis identifies a Subscriber-object pattern', () => {
  const analysis = analyze('topology', topologySummaries({
    audioOnly: 12,
    audioVideo: 12,
    noMedia: 12,
    videoOnly: 12,
  }));

  assert.deepEqual(analysis.deductions, ['SUBSCRIBER_OBJECT_REQUIRED']);
});

test('topology analysis identifies an incoming-video pattern', () => {
  const analysis = analyze('topology', topologySummaries({
    audioVideo: 12,
    videoOnly: 12,
  }));

  assert.deepEqual(analysis.deductions, ['INCOMING_VIDEO_REQUIRED']);
  assert.equal(
    comparisonFor(
      analysis,
      'T1-subscriber-no-media',
      'T2-subscriber-video-only'
    ).strongContrast,
    true
  );
  assert.equal(
    comparisonFor(
      analysis,
      'T2A-subscriber-audio-only',
      'T3-subscriber-audio-video'
    ).strongContrast,
    true
  );
});

test('topology analysis identifies a Subscriber-audio pattern', () => {
  const analysis = analyze('topology', topologySummaries({
    audioOnly: 12,
    audioVideo: 12,
  }));

  assert.deepEqual(analysis.deductions, ['SUBSCRIBER_AUDIO_SUFFICIENT']);
});

test('topology analysis requires both media kinds for the combined pattern', () => {
  const analysis = analyze('topology', topologySummaries({ audioVideo: 12 }));

  assert.deepEqual(analysis.deductions, ['COMBINED_AUDIO_VIDEO_REQUIRED']);
});

test('one topology block cannot produce a causal deduction', () => {
  const analysis = analyze('topology', [
    ...summariesFor('T0-publisher-only', 1, 0),
    ...summariesFor('T1-subscriber-no-media', 1, 1),
    ...summariesFor('T2-subscriber-video-only', 1, 1),
    ...summariesFor('T2A-subscriber-audio-only', 1, 1),
    ...summariesFor('T3-subscriber-audio-video', 1, 1),
  ]);

  assert.deepEqual(analysis.deductions, [
    'INSUFFICIENT_OR_NO_IDENTIFIED_PROFILE_EFFECT',
  ]);
  assert.equal(analysis.comparisons.every(comparison => !comparison.strongContrast), true);
});

test('prebuffer analysis identifies the temporary player as sufficient', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 12),
    ...summariesFor('M1-transition-only-prebuffer', 12, 0),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 12),
  ]);

  assert.deepEqual(analysis.deductions, [
    'INITIAL_PREBUFFER_COMPONENT',
    'TEMP_PLAYER_SUFFICIENT',
  ]);
});

test('prebuffer analysis identifies black-frame sampling as required', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 12),
    ...summariesFor('M1-transition-only-prebuffer', 12, 0),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 0),
  ]);

  assert.deepEqual(analysis.deductions, [
    'INITIAL_PREBUFFER_COMPONENT',
    'BLACK_FRAME_SAMPLING_REQUIRED',
  ]);
});

test('prebuffer analysis does not over-attribute a graded M2 result', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 100, 100),
    ...summariesFor('M1-transition-only-prebuffer', 100, 0),
    ...summariesFor('M2-temporary-player-no-sampling', 100, 25),
  ]);

  assert.deepEqual(analysis.deductions, ['INITIAL_PREBUFFER_COMPONENT']);
});

test('invalid setup is excluded and prevents a twelve-run contrast', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 12),
    ...summariesFor('M1-transition-only-prebuffer', 12, 0, index => (
      index === 0 ? { validSetup: false } : {}
    )),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 0),
  ]);
  const comparison = comparisonFor(
    analysis,
    'M1-transition-only-prebuffer',
    'M0-stock-prebuffer'
  );

  assert.equal(analysis.byProfile['M1-transition-only-prebuffer'].iterations, 11);
  assert.equal(comparison.criteria.controlHasMinimumIterations, false);
  assert.equal(comparison.strongContrast, false);
  assert.deepEqual(analysis.deductions, [
    'INSUFFICIENT_OR_NO_IDENTIFIED_PROFILE_EFFECT',
  ]);
});

test('unapplied and unclean iterations are excluded from incidence', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 12),
    ...summariesFor('M1-transition-only-prebuffer', 14, 0, index => {
      if (index === 0) return { profileApplied: false };
      if (index === 1) return { teardownClean: false };
      return {};
    }),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 0),
  ]);
  const profile = analysis.byProfile['M1-transition-only-prebuffer'];

  assert.equal(profile.observedIterations, 14);
  assert.equal(profile.excludedBeforeProfile, 1);
  assert.equal(profile.invalidTeardowns, 1);
  assert.equal(profile.iterations, 12);
});

test('fewer than ten trigger errors cannot establish a strong contrast', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 9),
    ...summariesFor('M1-transition-only-prebuffer', 12, 0),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 0),
  ]);
  const comparison = comparisonFor(
    analysis,
    'M1-transition-only-prebuffer',
    'M0-stock-prebuffer'
  );

  assert.equal(comparison.criteria.triggerHasMinimumErrors, false);
  assert.equal(comparison.strongContrast, false);
});

test('a control rate above one quarter of trigger rate is rejected', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 12, 10),
    ...summariesFor('M1-transition-only-prebuffer', 12, 3),
    ...summariesFor('M2-temporary-player-no-sampling', 12, 3),
  ]);
  const comparison = comparisonFor(
    analysis,
    'M1-transition-only-prebuffer',
    'M0-stock-prebuffer'
  );

  assert.equal(comparison.controlToTriggerRiskRatio, 0.3);
  assert.equal(comparison.criteria.controlRateAtMostQuarterOfTrigger, false);
  assert.equal(comparison.strongContrast, false);
});

test('a non-significant Fisher result is rejected after other gates pass', () => {
  const analysis = analyze('prebuffer', [
    ...summariesFor('M0-stock-prebuffer', 100, 10),
    ...summariesFor('M1-transition-only-prebuffer', 40, 1),
    ...summariesFor('M2-temporary-player-no-sampling', 40, 1),
  ]);
  const comparison = comparisonFor(
    analysis,
    'M1-transition-only-prebuffer',
    'M0-stock-prebuffer'
  );

  assert.equal(comparison.controlToTriggerRiskRatio, 0.25);
  assert.equal(comparison.criteria.controlHasMinimumIterations, true);
  assert.equal(comparison.criteria.triggerHasMinimumErrors, true);
  assert.equal(comparison.criteria.triggerHasMinimumIterations, true);
  assert.ok(comparison.fisherExactTwoSidedPValue >= 0.05);
  assert.equal(comparison.criteria.fisherExactPValueBelowThreshold, false);
  assert.equal(comparison.strongContrast, false);
});
