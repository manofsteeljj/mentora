import { useMemo, useState } from 'react'
import { Search, Filter, X } from 'lucide-react'
import { Input } from './input'

/**
 * Shared advanced filtering for the teacher/admin list and table pages.
 *
 * useListFilters(items, config) manages a text query plus any number of
 * select filters and returns the filtered rows, the discovered options for
 * every filter, and the state needed to render <FilterBar>.
 *
 * Config:
 *   search  (item, queryLower) => boolean        — text match, all terms
 *   filters [{ key, label, allLabel?, labels?,    — select definitions
 *              value: item => string, options?: string[] }]
 *
 * A filter whose `options` is omitted builds its option list from the data
 * (unique values, sorted). `labels` maps raw values to display text
 * (e.g. { male: 'Male' }).
 */
export function useListFilters(items, config) {
  const { search, filters } = config
  const [query, setQuery] = useState('')
  const [values, setValues] = useState({})

  const options = useMemo(() => {
    const byKey = {}
    for (const def of filters) {
      if (def.options) {
        byKey[def.key] = def.options
        continue
      }
      const seen = new Set()
      for (const item of items) {
        const v = def.value(item)
        if (v !== null && v !== undefined && String(v) !== '') seen.add(String(v))
      }
      byKey[def.key] = Array.from(seen).sort((a, b) => a.localeCompare(b))
    }
    return byKey
    // `filters` is expected to be a stable per-render array; recompute is cheap.
  })

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (q && !(search ? search(item, q) : true)) return false
      for (const def of filters) {
        const selected = values[def.key]
        if (!selected) continue
        if (String(def.value(item)) !== selected) return false
      }
      return true
    })
  })

  const setValue = (key, value) => setValues((prev) => ({ ...prev, [key]: value }))
  const reset = () => {
    setQuery('')
    setValues({})
  }

  const activeCount =
    (query.trim() ? 1 : 0) + Object.values(values).filter((v) => v && v !== 'All').length

  const barFilters = filters.map((def) => ({ ...def, options: options[def.key] || [] }))

  return { query, setQuery, values, setValue, reset, filtered, options, barFilters, activeCount }
}

/**
 * Filter bar with a search field, one select per filter definition, active
 * filter chips (individually removable), a "Clear all" action and a result
 * count. Extra page-specific controls (e.g. a sort select) go in `children`.
 */
export function FilterBar({
  query,
  onQueryChange,
  searchPlaceholder = 'Search…',
  filters,
  values,
  onValueChange,
  onReset,
  activeCount = 0,
  resultCount,
  totalCount,
  resultNoun = 'student',
  children,
  className = 'mb-6',
}) {
  const chips = []
  if (query.trim()) {
    chips.push({ key: '__query', label: `Search: "${query.trim()}"`, clear: () => onQueryChange('') })
  }
  for (const def of filters) {
    const v = values[def.key]
    if (v) {
      chips.push({
        key: def.key,
        label: `${def.label}: ${def.labels?.[v] || v}`,
        clear: () => onValueChange(def.key, ''),
      })
    }
  }

  return (
    <div className={className}>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="relative md:col-span-2">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input
            type="text"
            placeholder={searchPlaceholder}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            className="pl-10"
          />
        </div>

        {filters.map((def) => (
          <div className="relative" key={def.key}>
            <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
            <select
              value={values[def.key] || 'All'}
              onChange={(e) => onValueChange(def.key, e.target.value === 'All' ? '' : e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500"
            >
              <option value="All">{def.allLabel || `All ${def.label}s`}</option>
              {(def.options || []).map((opt) => (
                <option key={opt} value={opt}>
                  {def.labels?.[opt] || opt}
                </option>
              ))}
            </select>
          </div>
        ))}

        {children}
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <span className="text-xs font-medium text-gray-500">Active filters:</span>
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-green-200 bg-green-50 py-1 pl-2.5 pr-1.5 text-xs font-medium text-green-800"
            >
              {chip.label}
              <button
                type="button"
                onClick={chip.clear}
                className="rounded-full p-0.5 hover:bg-green-200"
                aria-label={`Clear filter ${chip.label}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={onReset}
            className="text-xs font-medium text-red-600 underline underline-offset-2 hover:text-red-700"
          >
            Clear all
          </button>
        </div>
      )}

      {resultCount != null && (
        <p className="mt-2 text-xs text-gray-500">
          Showing {resultCount} {resultNoun}
          {resultCount === 1 ? '' : 's'}
          {totalCount != null && totalCount !== resultCount ? ` of ${totalCount}` : ''}
        </p>
      )}
    </div>
  )
}

/**
 * Performance band for a grade. `thresholds` defaults to the DepEd bands
 * (90 excellent / 80 good / 75 passing) used by the grading pages.
 */
export function gradeBand(grade, thresholds = [90, 80, 75], labels = ['Excellent', 'Good', 'Passing', 'At Risk']) {
  if (grade === null || grade === undefined || Number.isNaN(Number(grade))) return null
  const g = Number(grade)
  const [excellent, good, passing] = thresholds
  if (g >= excellent) return labels[0]
  if (g >= good) return labels[1]
  if (g >= passing) return labels[2]
  return labels[3]
}

export const GRADE_BANDS = ['Excellent', 'Good', 'Passing', 'At Risk']

export const GENDER_LABELS = { male: 'Male', female: 'Female', Male: 'Male', Female: 'Female', M: 'Male', F: 'Female' }

/** Normalize a gender value for filtering ('M'/'male' → 'male'). */
export function normalizeGender(value) {
  const v = String(value || '').toLowerCase()
  if (v === 'm' || v === 'male') return 'male'
  if (v === 'f' || v === 'female') return 'female'
  return ''
}
