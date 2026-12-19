import {
  TERMINAL_JOB_STATES,
  UNSUCCESSFUL_TERMINAL_JOB_STATES,
  isEfficiencyEligibleJob,
  requiresIncompleteAccountingNote,
} from '../../../src/shared/api/v1/index.js';
import type { JobState } from '../../../src/shared/api/v1/index.js';

const START = '2026-09-12T14:20:00.000Z';
const END = '2026-09-12T15:20:00.000Z';
const CANCELLED_AT = '2026-09-12T14:20:00.000Z';
const ALLOCATED = {
  cpus: 1,
  memoryMiB: 512,
  nodes: 1,
  gpus: { total: 0, byType: {} },
};
const NO_ALLOCATION = {
  cpus: null,
  memoryMiB: null,
  nodes: null,
  gpus: { total: 0, byType: {} },
};

describe('job efficiency eligibility', () => {
  test.each(UNSUCCESSFUL_TERMINAL_JOB_STATES.filter((state) => state !== 'BOOT_FAIL'))(
    'accepts a started %s job with execution evidence',
    (state) => {
      expect(
        isEfficiencyEligibleJob({ state, startTime: START, endTime: END, allocated: ALLOCATED })
      ).toBe(true);
      expect(
        isEfficiencyEligibleJob({
          state,
          startTime: new Date(START),
          endTime: new Date(END),
          allocated: ALLOCATED,
        })
      ).toBe(true);
      expect(requiresIncompleteAccountingNote({ state })).toBe(true);
    }
  );

  test.each(UNSUCCESSFUL_TERMINAL_JOB_STATES.filter((state) => state !== 'BOOT_FAIL'))(
    'accepts a genuinely short-lived %s job when an allocation was recorded',
    (state) => {
      expect(
        isEfficiencyEligibleJob({
          state,
          startTime: START,
          endTime: START,
          allocated: ALLOCATED,
        })
      ).toBe(true);
    }
  );

  test('completed jobs keep their existing eligibility without a start time', () => {
    expect(isEfficiencyEligibleJob({ state: 'COMPLETED' })).toBe(true);
    expect(isEfficiencyEligibleJob({ state: 'COMPLETED', startTime: null })).toBe(true);
    expect(requiresIncompleteAccountingNote({ state: 'COMPLETED' })).toBe(false);
  });

  test.each<JobState>(['PENDING', 'RUNNING', 'SUSPENDED', 'UNKNOWN'])(
    'rejects active or unknown %s jobs even with execution evidence',
    (state) => {
      expect(
        isEfficiencyEligibleJob({ state, startTime: START, endTime: END, allocated: ALLOCATED })
      ).toBe(false);
      expect(requiresIncompleteAccountingNote({ state })).toBe(false);
    }
  );

  test.each([
    ['stateFlags', { stateFlags: ['COMPLETING'] }],
    ['flags', { flags: ['COMPLETING'] }],
    ['stateFlags', { stateFlags: ['REQUEUED'] }],
    ['flags', { flags: ['REQUEUE_FED'] }],
    ['mixed case', { stateFlags: [' requeue_hold '] }],
  ])('rejects terminal jobs with a non-final flag in %s', (_label, overrides) => {
    expect(
      isEfficiencyEligibleJob({
        state: 'FAILED',
        startTime: START,
        endTime: END,
        allocated: ALLOCATED,
        ...overrides,
      })
    ).toBe(false);
  });

  test.each([
    ['COMPLETING', { stateFlags: ['COMPLETING'] }],
    ['REQUEUED', { stateFlags: ['REQUEUED'] }],
    ['REQUEUE_FED', { flags: ['REQUEUE_FED'] }],
    ['REQUEUE_HOLD', { stateFlags: ['REQUEUE_HOLD'] }],
  ])('rejects completed jobs carrying a %s flag', (_label, overrides) => {
    expect(isEfficiencyEligibleJob({ state: 'COMPLETED', ...overrides })).toBe(false);
  });

  test('rejects boot failures even when timestamps and allocation look complete', () => {
    expect(
      isEfficiencyEligibleJob({
        state: 'BOOT_FAIL',
        startTime: START,
        endTime: END,
        allocated: ALLOCATED,
      })
    ).toBe(false);
  });

  test('rejects unsuccessful jobs that never started', () => {
    for (const state of UNSUCCESSFUL_TERMINAL_JOB_STATES) {
      expect(isEfficiencyEligibleJob({ state, startTime: null, endTime: null })).toBe(false);
    }
  });

  test('rejects pending jobs cancelled before start when Slurm records equal timestamps', () => {
    expect(
      isEfficiencyEligibleJob({
        state: 'CANCELLED',
        startTime: CANCELLED_AT,
        endTime: CANCELLED_AT,
        allocated: NO_ALLOCATION,
      })
    ).toBe(false);
  });

  test('rejects equal timestamps when allocation data is unavailable', () => {
    expect(
      isEfficiencyEligibleJob({
        state: 'CANCELLED',
        startTime: START,
        endTime: START,
        allocated: null,
      })
    ).toBe(false);
  });

  test('accepts a nonzero duration as execution evidence without allocation data', () => {
    expect(
      isEfficiencyEligibleJob({
        state: 'FAILED',
        startTime: START,
        endTime: END,
        allocated: null,
      })
    ).toBe(true);
  });

  test.each([
    ['empty', ''],
    ['whitespace', '   '],
    ['invalid date', 'not-a-date'],
    ['invalid Date', new Date('invalid')],
    ['missing', undefined],
  ])('rejects an unsuccessful job with %s start time', (_label, startTime) => {
    expect(
      isEfficiencyEligibleJob({ state: 'TIMEOUT', startTime, endTime: END, allocated: ALLOCATED })
    ).toBe(false);
  });

  test.each(TERMINAL_JOB_STATES)(
    'the incomplete-accounting note follows the terminal outcome for %s',
    (state) => {
      expect(requiresIncompleteAccountingNote({ state })).toBe(
        state !== 'COMPLETED'
      );
    }
  );
});
