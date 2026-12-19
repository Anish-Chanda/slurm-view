import { JOB_STATES } from '../../../shared/api/v1/jobs.ts';
import type { JobState } from '../../../shared/api/v1/jobs.ts';
import { JOB_FILTER_FIELDS, JOB_FILTER_MAX_LENGTHS, isJobFilterTextValue, uniqueFilterValues } from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterCriteria, JobFilterField as CanonicalKey } from '../../../shared/api/v1/job-filters.ts';

const FILTER_LABELS: Record<CanonicalKey, string> = {
  id: 'Job ID',
  partition: 'Partition',
  name: 'Name',
  user: 'User',
  account: 'Account',
  state: 'State',
  stateReason: 'State reason',
};

const KEY_ALIASES: Record<string, CanonicalKey> = {
  id: 'id',
  jobid: 'id',
  partition: 'partition',
  name: 'name',
  user: 'user',
  account: 'account',
  state: 'state',
  statereason: 'stateReason',
};

// Common state-reason suggestions.
const STATE_REASON_SUGGESTIONS = [
  'AssocGrp*',
  'AssocMax*',
  'BeginTime',
  'Dependency',
  'Max*PerAccount',
  'Priority',
  'QOSGrp*',
  'QOSMax*',
  'Resources',
];

// Bare-word completions retain the legacy `jobid:` and `statereason:` aliases.
const KEY_SUGGESTIONS = [
  'jobid:',
  'partition:',
  'name:',
  'user:',
  'account:',
  'state:',
  'statereason:',
];

const QUICK_FILTER_PATTERN = /\b(id|jobid|partition|name|user|account|state|statereason)\s*:\s*\S+/i;

function isCompoundFilterText(text: string): boolean {
  return QUICK_FILTER_PATTERN.test(text);
}

function stripSurroundingQuotes(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

// Split on spaces outside quotes, preserving values such as `name:"my job"`.
function splitFilterTokens(filterString: string): string[] {
  const pairs: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < filterString.length; index++) {
    const char = filterString[index];
    if (char === quote) {
      quote = null;
    } else if (quote === null && (char === '"' || char === "'") && current.indexOf(':') === current.length - 1) {
      quote = char;
    }
    if (char === ' ' && quote === null) {
      if (current.trim() !== '') {
        pairs.push(current.trim());
        current = '';
      }
    } else {
      current += char;
    }
  }
  if (current.trim() !== '') {
    pairs.push(current.trim());
  }
  return pairs;
}

// Match the shared state vocabulary case-insensitively. Return its uppercase
// form, or null so callers do not submit an invalid state to the API.
function parseStateValue(value: string): JobState | null {
  const upper = value.toUpperCase();
  if ((JOB_STATES as readonly string[]).includes(upper)) {
    return upper as JobState;
  }
  return null;
}

function invalidStateMessage(value: string): string {
  return `Invalid State "${value}". Valid states: ${JOB_STATES.join(', ')}.`;
}

function addDraftFilterValue(values: JobFilterCriteria, field: CanonicalKey, value: string): string | undefined {
  if (!value) return `Enter a value for ${FILTER_LABELS[field]}.`;
  if (field === 'state') {
    const state = parseStateValue(value);
    if (state === null) return invalidStateMessage(value);
    (values.state ??= []).push(state);
  } else {
    if (!isJobFilterTextValue(field, value)) {
      if (field === 'partition') {
        return `Partition must be at most ${JOB_FILTER_MAX_LENGTHS.partition} characters and use only letters, numbers, underscores, or hyphens.`;
      }
      return `${FILTER_LABELS[field]} must be at most ${JOB_FILTER_MAX_LENGTHS[field]} characters.`;
    }
    (values[field] ??= []).push(value);
  }
  return undefined;
}

interface ParsedFilterInput {
  values: JobFilterCriteria;
  validCount: number;
  hasColon: boolean;
  errors: string[];
}

function parseFilterInput(text: string): ParsedFilterInput {
  const values: JobFilterCriteria = {};
  const errors: string[] = [];
  const hasColon = text.includes(':');
  for (const token of splitFilterTokens(text)) {
    const colonIndex = token.indexOf(':');
    if (colonIndex <= 0) continue;
    const rawKey = token.substring(0, colonIndex).trim().toLowerCase();
    if (!Object.hasOwn(KEY_ALIASES, rawKey)) continue;
    const canonical = KEY_ALIASES[rawKey];
    const rawValue = token.substring(colonIndex + 1).trim();
    if ((rawValue.startsWith('"') || rawValue.startsWith("'")) &&
        (rawValue.length < 2 || !rawValue.endsWith(rawValue[0]))) {
      errors.push(`Close the quoted value for ${FILTER_LABELS[canonical]}.`);
      continue;
    }
    const error = addDraftFilterValue(values, canonical, stripSurroundingQuotes(rawValue).trim());
    if (error) errors.push(error);
  }
  for (const field of JOB_FILTER_FIELDS) {
    const entries = values[field];
    if (entries) Object.assign(values, { [field]: uniqueFilterValues(field, entries) });
  }
  return { values, validCount: Object.keys(values).length, hasColon, errors };
}

interface WordContext {
  word: string;
  start: number;
}

function getWordAtCursor(text: string, cursorPos: number): WordContext {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const textBeforeCursor = text.substring(0, safeCursor);
  const lastSpaceIndex = textBeforeCursor.lastIndexOf(' ');
  const start = lastSpaceIndex + 1;
  return { word: text.substring(start, safeCursor), start };
}

interface FilterSuggestion {
  id: string;
  name: string;
  // Prefix added when inserting this value, if any.
  prefix: string;
  kind: 'key' | 'value';
}

function toValueSuggestion(id: string, prefix: string): FilterSuggestion {
  return { id, name: id, prefix, kind: 'value' };
}

// Value suggestions come from live partitions, JOB_STATES, or common state
// reasons. Free-text fields have no value suggestions.
function getSuggestionsForPrefixedWord(word: string): FilterSuggestion[] | null {
  const lower = word.toLowerCase();
  if (lower.startsWith('partition:')) {
    return null; // Resolved from live partitions by getSuggestions.
  }
  if (lower.startsWith('state:')) {
    const needle = word.substring(6).toLowerCase();
    return (JOB_STATES as readonly string[])
      .filter((state) => state.toLowerCase().includes(needle))
      .map((state) => toValueSuggestion(state, 'state:'));
  }
  if (lower.startsWith('statereason:')) {
    const needle = word.substring('statereason:'.length).toLowerCase();
    return STATE_REASON_SUGGESTIONS.filter((reason) =>
      reason.toLowerCase().includes(needle)
    ).map((reason) => toValueSuggestion(reason, 'statereason:'));
  }
  return null;
}

interface SuggestionContext {
  word: string;
  selectedField: CanonicalKey;
  partitions: string[];
}

function getSuggestions({ word, selectedField, partitions }: SuggestionContext): FilterSuggestion[] {
  // Resolve partition suggestions from the live partition list.
  if (word.toLowerCase().startsWith('partition:')) {
    const needle = word.substring('partition:'.length).toLowerCase();
    return partitions
      .filter((partition) => partition.toLowerCase().includes(needle))
      .map((partition) => toValueSuggestion(partition, 'partition:'));
  }
  const prefixed = getSuggestionsForPrefixedWord(word);
  if (prefixed !== null) {
    return prefixed;
  }

  if (word.includes(':')) {
    return [];
  }

  const needle = word.toLowerCase();
  const keys: FilterSuggestion[] = KEY_SUGGESTIONS.filter((key) =>
    key.toLowerCase().startsWith(needle)
  ).map((key) => ({ id: key, name: key, prefix: '', kind: 'key' as const }));

  // Without a `key:` prefix, suggest selected-field values before generic
  // keys so useful completions stay near the top.
  let values: FilterSuggestion[] = [];
  if (selectedField === 'partition') {
    values = partitions
      .filter((partition) => partition.toLowerCase().includes(needle))
      .map((partition) => toValueSuggestion(partition, ''));
  } else if (selectedField === 'state') {
    values = (JOB_STATES as readonly string[])
      .filter((state) => state.toLowerCase().includes(needle))
      .map((state) => toValueSuggestion(state, ''));
  } else if (selectedField === 'stateReason') {
    values = STATE_REASON_SUGGESTIONS.filter((reason) =>
      reason.toLowerCase().includes(needle)
    ).map((reason) => toValueSuggestion(reason, ''));
  }
  return [...values, ...keys].slice(0, 10);
}

// Replace the word under the cursor. This edits the draft; Enter or Apply
// commits it.
function insertSuggestion(
  draftText: string,
  wordStart: number,
  cursorPos: number,
  suggestion: FilterSuggestion
): { text: string; cursorPos: number } {
  const safeCursor = Math.max(0, Math.min(cursorPos, draftText.length));
  const safeStart = Math.max(0, Math.min(wordStart, safeCursor));
  const nextSpace = draftText.indexOf(' ', safeCursor);
  const wordEnd = nextSpace === -1 ? draftText.length : nextSpace;
  const replacement =
    suggestion.kind === 'key' ? suggestion.id : `${suggestion.prefix}${suggestion.id}`;
  const text = draftText.substring(0, safeStart) + replacement + draftText.substring(wordEnd);
  return { text, cursorPos: safeStart + replacement.length };
}

export {
  FILTER_LABELS,
  KEY_SUGGESTIONS,
  STATE_REASON_SUGGESTIONS,
  addDraftFilterValue,
  getSuggestions,
  getWordAtCursor,
  insertSuggestion,
  isCompoundFilterText,
  parseFilterInput,
  parseStateValue,
  splitFilterTokens,
};
export type { FilterSuggestion, ParsedFilterInput };
