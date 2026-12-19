import { useEffect, useId, useRef, useState } from 'react';
import { JOB_FILTER_FIELDS, JOB_FILTER_MAX_VALUES } from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterField as CanonicalKey } from '../../../shared/api/v1/job-filters.ts';
import type { JobFilterPreset } from '../../../shared/api/v1/ui-settings.ts';
import { appendFilterValues } from './filter-presets.ts';
import type { ActivePreset, JobsFilterValues } from './filter-presets.ts';
import {
  FILTER_LABELS,
  addDraftFilterValue,
  getSuggestions,
  getWordAtCursor,
  insertSuggestion,
  isCompoundFilterText,
  parseFilterInput,
} from './filter-syntax.ts';
import type { FilterSuggestion } from './filter-syntax.ts';

const FIELD_OPTIONS: Array<{ value: CanonicalKey; label: string }> = [
  { value: 'id', label: 'Job ID' },
  { value: 'partition', label: 'Partition' },
  { value: 'name', label: 'Name' },
  { value: 'user', label: 'User' },
  { value: 'account', label: 'Account' },
  { value: 'state', label: 'State' },
  { value: 'stateReason', label: 'State Reason' },
];

function quickFilterClass(pressed: boolean, edited = false): string {
  return `max-w-full wrap-anywhere rounded border px-3 py-1.5 text-sm font-medium transition-colors ${
    pressed
      ? edited
        ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
        : 'border-blue-600 bg-blue-500 text-white hover:bg-blue-600'
      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
  }`;
}

const REMOVE_CLASS = 'inline-flex h-6 w-[22px] shrink-0 items-center justify-center rounded text-base leading-none text-slate-500 hover:bg-slate-200 hover:text-red-800 focus-visible:outline-2 focus-visible:outline-blue-600';

function FilterChip({ label, values, onRemove }: {
  label: string;
  values?: readonly string[];
  onRemove: (index: number) => void;
}) {
  const multiple = (values?.length ?? 0) > 1;
  return (
    <span
      role={multiple ? 'group' : undefined}
      aria-label={multiple ? `${label} filter` : undefined}
      className="inline-flex min-h-8 min-w-0 max-w-full flex-wrap items-center gap-x-1 rounded-md border border-slate-200 bg-white py-0.5 pr-0.5 pl-2 text-xs leading-5 text-slate-700"
    >
      {(values ?? [undefined]).map((value, index) => (
        <span key={value ?? label} className="inline-flex min-w-0 max-w-full items-center gap-1">
          {index > 0 ? <span className="shrink-0 text-[10px] text-slate-500">OR</span> : null}
          <span className="min-w-0 wrap-anywhere" title={value === undefined ? label : `${label}: ${value}`}>
            {index === 0 && value !== undefined ? <span className="text-slate-500">{label}: </span> : null}
            <span className="font-medium">{value ?? label}</span>
          </span>
          <button
            type="button"
            aria-label={multiple ? `Remove ${label} filter value ${value}` : `Remove ${label} filter`}
            className={REMOVE_CLASS}
            onClick={() => onRemove(index)}
          >
            ×
          </button>
        </span>
      ))}
    </span>
  );
}

interface PresetGroup extends ActivePreset {
  label: string;
  edited: boolean;
}

interface JobsFiltersProps {
  filters: JobsFilterValues;
  partitions: string[];
  partitionsUnavailable: boolean;
  partitionsStale: boolean;
  myJobsAvailable: boolean;
  presets: JobFilterPreset[];
  activePreset?: PresetGroup | undefined;
  onPartitionsRetry: () => void;
  onFiltersChange: (filters: JobsFilterValues) => void;
  onPresetSelect: (preset: JobFilterPreset) => void;
  onPresetRemove: () => void;
  onClear: () => void;
}

// Typing edits the draft; Enter or Apply commits it and triggers the request.
function JobsFilters({
  filters,
  partitions,
  partitionsUnavailable,
  partitionsStale,
  myJobsAvailable,
  presets,
  activePreset,
  onPartitionsRetry,
  onFiltersChange,
  onPresetSelect,
  onPresetRemove,
  onClear,
}: JobsFiltersProps) {
  // Start with the Job ID field.
  const [field, setField] = useState<CanonicalKey>('id');
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState<FilterSuggestion[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [hint, setHint] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listboxId = useId();
  const hintId = useId();

  useEffect(() => {
    return () => {
      if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    };
  }, []);

  function refreshSuggestions(text: string, cursorPos: number, selectedField: CanonicalKey) {
    const { word } = getWordAtCursor(text, cursorPos);
    const matches = getSuggestions({ word, selectedField, partitions });
    setSuggestions(matches);
    setDropdownOpen(matches.length > 0);
    setActiveIndex(-1);
  }

  function handleDraftChange(text: string, selectedField: CanonicalKey) {
    setDraft(text);
    setHint(null);
    const cursor = inputRef.current?.selectionStart ?? text.length;
    refreshSuggestions(text, cursor, selectedField);
  }

  function acceptSuggestion(suggestion: FilterSuggestion) {
    const cursor = inputRef.current?.selectionStart ?? draft.length;
    const { start } = getWordAtCursor(draft, cursor);
    const { text, cursorPos } = insertSuggestion(draft, start, cursor, suggestion);
    setDraft(text);
    setHint(null);
    setSuggestions([]);
    setDropdownOpen(false);
    setActiveIndex(-1);
    // Restore focus and the cursor so the user can continue the query.
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(cursorPos, cursorPos);
    });
  }

  function commit(text: string, selectedField: CanonicalKey) {
    const trimmed = text.trim();
    setSuggestions([]);
    setDropdownOpen(false);
    setActiveIndex(-1);
    setHint(null);
    if (trimmed === '') return;

    const parsed = parseFilterInput(trimmed);
    if (parsed.errors.length > 0) {
      setHint(parsed.errors.join(' '));
      return;
    }
    if (parsed.validCount === 0) {
      if (parsed.hasColon) {
        setHint('Invalid format! Use: key1:value1 key2:value2');
        return;
      }
      const error = addDraftFilterValue(parsed.values, selectedField, trimmed);
      if (error) {
        setHint(error);
        return;
      }
    }
    const next = appendFilterValues(filters, parsed.values);
    const overLimit = JOB_FILTER_FIELDS.find((key) => next[key].length > JOB_FILTER_MAX_VALUES);
    if (overLimit) {
      setHint(`${FILTER_LABELS[overLimit]} supports up to ${JOB_FILTER_MAX_VALUES} values.`);
      return;
    }
    onFiltersChange(next);
    setDraft('');
  }

  function removeWithFocus(remove: () => void) {
    remove();
    inputRef.current?.focus();
    setDropdownOpen(false);
    setActiveIndex(-1);
  }

  function renderChip(key: CanonicalKey) {
    return (
      <FilterChip
        key={key}
        label={FILTER_LABELS[key]}
        values={filters[key]}
        onRemove={(index) => removeWithFocus(() => onFiltersChange({
          ...filters,
          [key]: filters[key].filter((_, valueIndex) => valueIndex !== index),
        }))}
      />
    );
  }

  const activeFields = JOB_FILTER_FIELDS.filter((key) => filters[key].length > 0);
  const compound = isCompoundFilterText(draft);

  return (
    <div className="mb-4">
      {myJobsAvailable || presets.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {myJobsAvailable ? (
            <button
              type="button"
              aria-pressed={filters.myJobs}
              className={quickFilterClass(filters.myJobs)}
              onClick={() => onFiltersChange({ ...filters, myJobs: !filters.myJobs })}
            >
              My Jobs
            </button>
          ) : null}
          {myJobsAvailable && presets.length > 0 ? (
            <span aria-hidden="true" className="my-1 border-l border-gray-300" />
          ) : null}
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={activePreset?.id === preset.id}
              className={quickFilterClass(activePreset?.id === preset.id, activePreset?.edited)}
              title="Selecting this preset replaces the current filters."
              onClick={() => onPresetSelect(preset)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          commit(draft, field);
        }}
      >
        <select
          aria-label="Filter field"
          className="rounded border p-2 text-sm disabled:opacity-50"
          value={field}
          // Compound queries specify their own keys, so disable the selector.
          disabled={compound}
          onChange={(event) => {
            const next = event.target.value as CanonicalKey;
            setField(next);
            setHint(null);
            refreshSuggestions(draft, inputRef.current?.selectionStart ?? draft.length, next);
          }}
        >
          {FIELD_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="relative min-w-0 flex-1">
          <input
            ref={inputRef}
            type="text"
            aria-label="Filter value"
            placeholder="Filter value or 'key1:value1 key2:value2' for multiple"
            autoComplete="off"
            role="combobox"
            aria-invalid={hint !== null || undefined}
            aria-describedby={hint !== null ? hintId : undefined}
            aria-expanded={dropdownOpen}
            aria-controls={listboxId}
            aria-activedescendant={
              dropdownOpen && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
            }
            className="w-full rounded border p-2 text-sm"
            value={draft}
            onChange={(event) => handleDraftChange(event.target.value, field)}
            onClick={(event) =>
              refreshSuggestions(
                event.currentTarget.value,
                event.currentTarget.selectionStart ?? event.currentTarget.value.length,
                field
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && dropdownOpen) {
                event.preventDefault();
                setActiveIndex((index) => (index + 1) % suggestions.length);
              } else if (event.key === 'ArrowUp' && dropdownOpen) {
                event.preventDefault();
                setActiveIndex((index) => (index - 1 + suggestions.length) % suggestions.length);
              } else if (event.key === 'Enter' && dropdownOpen && activeIndex >= 0) {
                // Selecting a suggestion edits the draft; a second Enter commits it.
                event.preventDefault();
                const suggestion = suggestions[activeIndex];
                if (suggestion) acceptSuggestion(suggestion);
              } else if (event.key === 'Escape' && dropdownOpen) {
                event.preventDefault();
                setSuggestions([]);
                setDropdownOpen(false);
                setActiveIndex(-1);
              }
            }}
            onBlur={() => {
              // Defer blur handling so suggestion mousedown can run first.
              blurTimer.current = setTimeout(() => {
                setSuggestions([]);
                setDropdownOpen(false);
                setActiveIndex(-1);
              }, 120);
            }}
            onFocus={(event) =>
              refreshSuggestions(
                event.currentTarget.value,
                event.currentTarget.selectionStart ?? event.currentTarget.value.length,
                field
              )
            }
          />
          {dropdownOpen ? (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Filter suggestions"
              className="absolute right-0 left-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded border border-gray-300 bg-white shadow-lg"
            >
              {suggestions.map((suggestion, index) => (
                <div
                  key={`${suggestion.kind}-${suggestion.prefix}-${suggestion.id}`}
                  id={`${listboxId}-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`cursor-pointer border-b p-2 last:border-b-0 hover:bg-gray-100 ${
                    index === activeIndex ? 'bg-blue-100' : ''
                  }`}
                  onMouseDown={(event) => {
                    // Keep focus until the click handler runs.
                    event.preventDefault();
                    acceptSuggestion(suggestion);
                  }}
                >
                  <span className="font-medium">
                    {suggestion.kind === 'key' ? suggestion.id : suggestion.name}
                  </span>{' '}
                  <span className="ml-1 text-xs text-gray-500">
                    {suggestion.kind === 'key'
                      ? '(filter)'
                      : suggestion.prefix !== ''
                        ? `(${suggestion.prefix}${suggestion.id})`
                        : `(${FILTER_LABELS[field]})`}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <button
          type="submit"
          className="rounded bg-blue-500 p-2 text-white transition-colors hover:bg-blue-600"
        >
          {compound ? 'Add Filters' : 'Add Filter'}
        </button>
      </form>
      {hint !== null ? (
        <p id={hintId} className="mt-2 text-sm text-red-600" role="status">
          {hint}
        </p>
      ) : null}
      {partitionsUnavailable ? (
        <p className="mt-2 text-sm text-amber-700" role="status">
          Partition list unavailable.{' '}
          <button type="button" className="font-medium underline" onClick={onPartitionsRetry}>
            Retry
          </button>
        </p>
      ) : partitionsStale ? (
        <p className="mt-2 text-sm text-gray-500" role="status">
          Partition list may be out of date.
        </p>
      ) : null}
      {filters.myJobs || activeFields.length > 0 ? (
        <div id="active-filters" className="mt-2 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {activePreset ? (
            <div
              role="group"
              aria-label={`${activePreset.label} preset`}
              className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5"
            >
              <span className="flex min-h-8 min-w-0 max-w-full items-center gap-1 border-r border-blue-200 pr-1.5 pl-0.5 text-xs font-semibold text-slate-700">
                <span className="min-w-0 wrap-anywhere" title={activePreset.label}>{activePreset.label}</span>
                {activePreset.edited ? <span className="shrink-0 text-xs font-normal text-slate-500">Edited</span> : null}
                <button
                  type="button"
                  aria-label={`Remove ${activePreset.label} preset`}
                  className={REMOVE_CLASS}
                  onClick={() => removeWithFocus(onPresetRemove)}
                >
                  ×
                </button>
              </span>
              {activePreset.fields.map(renderChip)}
            </div>
          ) : null}
          {filters.myJobs ? (
            <FilterChip
              label="My Jobs"
              onRemove={() => removeWithFocus(() => onFiltersChange({ ...filters, myJobs: false }))}
            />
          ) : null}
          {activeFields.filter((key) => !activePreset?.fields.includes(key)).map(renderChip)}
          <button
            type="button"
            className="rounded px-2 py-1 text-xs whitespace-nowrap text-slate-600 underline underline-offset-2 hover:text-red-700"
            onClick={() => removeWithFocus(onClear)}
          >
            Clear all
          </button>
        </div>
      ) : null}
    </div>
  );
}

export { JobsFilters };
