import type { JobState } from './jobs.js';

export const JOB_FILTER_FIELDS = ['id', 'partition', 'name', 'user', 'account', 'state', 'stateReason'] as const;
export const JOB_FILTER_PRESET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type JobFilterField = (typeof JOB_FILTER_FIELDS)[number];
export type JobFilterCriteria = Partial<Record<Exclude<JobFilterField, 'state'>, string> & {
  state: JobState;
}>;

export interface JobFilterPreset {
  id: string;
  label: string;
  filters: JobFilterCriteria;
}

// Read-only presentation settings from server runtime config. They are fixed
// for the server process lifetime; the client does not load config or policy.
export interface ChartViewPolicy {
  showSecondaryLayer: boolean;
}

export interface NavbarViewPolicy {
  enabled: boolean;
  title: string;
  color: string;
}

export interface MyJobsFilterViewPolicy {
  available: boolean;
}

export interface UiSettingsResponse {
  charts: {
    cpu: ChartViewPolicy;
    memory: ChartViewPolicy;
    gpu: ChartViewPolicy;
  };
  navbar: NavbarViewPolicy;
  filters: {
    myJobs: MyJobsFilterViewPolicy;
    presets: JobFilterPreset[];
  };
}
