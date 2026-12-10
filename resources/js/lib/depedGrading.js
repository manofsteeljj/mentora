// ─────────────────────────────────────────────────────────────────────────────
// DepEd E-Class Record grading computation (trisemester).
//
// Extracted verbatim from the official E-Class Record workbook
// (INPUT / TERM1-3 / SUMMARY OF GRADES sheets, "NewTransmu" + "DESCRIPTORS"
// named ranges on the Helper sheet).
//
// Per-term computation for every learner:
//   1. Each assessment belongs to one of three components:
//        Written/Oral Works (WW), Product/Performance Tasks (PT),
//        Summative Tests & Term Examinations (ST/TE).
//   2. Per component:  Total  = Σ raw scores
//                      HPS    = Σ highest possible scores (max_score)
//                      PS     = ROUND(Total / HPS * 100, 2)      (Percentage Score)
//                      WS     = ROUND(PS * component weight, 2) (Weighted Score)
//   3. Initial Grade = ROUND(Σ WS, 2)
//   4. Term Grade     = transmutation-table lookup of the Initial Grade
//   5. Descriptor     = descriptor-table lookup of the Term Grade
//   6. Final Grade    = ROUND(AVERAGE(Term1, Term2, Term3), 0)
// ─────────────────────────────────────────────────────────────────────────────

// DepEd Transmutation Table — the E-Class Record "NewTransmu" named range.
export const TRANSMUTATION_TABLE = [
  [0, 39.99, 60], [40, 42.99, 61], [43, 45.99, 62], [46, 47.99, 63], [48, 49.99, 64],
  [50, 51.99, 65], [52, 53.99, 66], [54, 55.99, 67], [56, 57.99, 68], [58, 59.99, 69],
  [60, 61.99, 70], [62, 63.99, 71], [64, 65.99, 72], [66, 67.99, 73], [68, 69.99, 74],
  [70, 72.99, 75], [73, 74.99, 76], [75, 75.99, 77], [76, 76.99, 78], [77, 77.99, 79],
  [78, 78.99, 80], [79, 79.99, 81], [80, 80.99, 82], [81, 81.99, 83], [82, 82.99, 84],
  [83, 83.99, 85], [84, 84.99, 86], [85, 85.99, 87], [86, 86.99, 88], [87, 87.99, 89],
  [88, 88.99, 90], [89, 89.99, 91], [90, 90.99, 92], [91, 91.99, 93], [92, 92.99, 94],
  [93, 93.99, 95], [94, 94.99, 96], [95, 95.99, 97], [96, 97.49, 98], [97.5, 99.49, 99],
  [99.5, 100, 100],
]

// DepEd Descriptor Table — the E-Class Record "DESCRIPTORS" named range.
export const DESCRIPTOR_TABLE = [
  [0, 64, 'Emerging'], [65, 74, 'Developing'], [75, 79, 'Connecting'],
  [80, 89, 'Benchmarking'], [90, 100, 'Advancing'],
]

/** Map an Initial Grade to its transmuted Term Grade. */
export function transmute(grade) {
  const g = Number(grade)
  if (Number.isNaN(g)) return null
  if (g >= 100) return 100
  if (g < 0) return 60
  // Same semantics as VLOOKUP(..., TRUE) against the NewTransmu table:
  // use the last row whose lower bound is <= the Initial Grade.
  let result = 60
  for (const [lo, , out] of TRANSMUTATION_TABLE) {
    if (g >= lo) result = out
    else break
  }
  return result
}

/** Map a Term Grade to its descriptor (Emerging … Advancing). */
export function descriptorFor(termGrade) {
  const g = Number(termGrade)
  if (Number.isNaN(g)) return ''
  for (const [lo, hi, label] of DESCRIPTOR_TABLE) {
    if (g >= lo && g <= hi) return label
  }
  return ''
}

/**
 * Component weights per subject — mirrors the E-Class Record Helper sheet.
 * EPP/TLE use WW 20% / PT 60% / ST-TE 20%; every other subject (and the
 * default) uses WW 20% / PT 50% / ST-TE 30%.
 */
export function getWeights(subject) {
  const upper = (subject || '').toUpperCase()
  if (upper.includes('EPP') || upper.includes('TLE') || upper.includes('PANTAHANAN'))
    return { ww: 0.20, pt: 0.60, qa: 0.20 }
  return { ww: 0.20, pt: 0.50, qa: 0.30 }
}

// Assessment-type → component grouping (consistent with DepEdImporter and
// the Class Record export):
//   Written/Oral Works        ← quiz, activity
//   Product/Performance Tasks ← project, assignment
//   Summative Tests & Term Exams ← exam
export const COMPONENT_DEFS = [
  {
    key: 'ww',
    label: 'Written / Oral Works',
    shortLabel: 'WW',
    types: ['quiz', 'activity'],
  },
  {
    key: 'pt',
    label: 'Product / Performance Tasks',
    shortLabel: 'PT',
    types: ['project', 'assignment'],
  },
  {
    key: 'qa',
    label: 'Summative Tests & Term Exams',
    shortLabel: 'ST/TE',
    types: ['exam'],
  },
]

export function componentOf(type) {
  for (const def of COMPONENT_DEFS) {
    if (def.types.includes(type)) return def.key
  }
  return 'ww'
}

const round2 = (n) => Math.round(n * 100) / 100

/**
 * Running DepEd grade computation for one student in one grading period.
 *
 * @param {Array}  assessments  Assessments for the course + grading period
 *                              ({ id, type, max_score, ... })
 * @param {Function} getScore   (assessmentId) => numeric score or null
 * @param {Object} weights      { ww, pt, qa } component weights (0-1)
 * @returns {Object} Per-component tallies plus the Initial Grade,
 *                   transmuted Term Grade and Descriptor. Values are null
 *                   while a component has no entered scores yet — mirroring
 *                   the "" blanks in the E-Class Record formulas.
 */
export function computeStudentGrade(assessments, getScore, weights = getWeights()) {
  const components = {}
  for (const def of COMPONENT_DEFS) {
    const items = assessments.filter((a) => def.types.includes(a.type))
    let raw = 0
    let enteredCount = 0
    for (const a of items) {
      const score = getScore(a.id)
      if (typeof score === 'number' && !Number.isNaN(score)) {
        raw += score
        enteredCount++
      }
    }
    // HPS = sum of highest possible scores of ALL assessments in the
    // component (the E-Class Record HPS row covers every defined column).
    const hps = items.reduce((sum, a) => sum + Number(a.max_score || 0), 0)
    const hasScores = enteredCount > 0 && hps > 0
    const ps = hasScores ? round2((raw / hps) * 100) : null
    const weight = weights[def.key] ?? 0
    const ws = ps === null ? null : round2(ps * weight)
    components[def.key] = {
      key: def.key,
      assessments: items,
      raw,
      hps,
      enteredCount,
      ps,
      ws,
      weight,
    }
  }

  // Initial Grade = Σ WS — same as ROUND(SUM(M,S,Y),2) over the blank-safe
  // weighted-score cells in the template.
  const anyScore = COMPONENT_DEFS.some((d) => components[d.key].ps !== null)
  let initialGrade = null
  if (anyScore) {
    initialGrade = 0
    for (const def of COMPONENT_DEFS) {
      const c = components[def.key]
      if (c.ws !== null) initialGrade += c.ws
    }
    initialGrade = round2(initialGrade)
  }

  const termGrade = initialGrade === null ? null : transmute(initialGrade)
  const descriptor = termGrade === null ? '' : descriptorFor(termGrade)

  return { components, initialGrade, termGrade, descriptor }
}

/**
 * Final grade across all three terms (SUMMARY OF GRADES sheet):
 * ROUND(AVERAGE(T1, T2, T3), 0) — the sheet leaves it blank until every
 * term grade exists, so this returns null while any term is missing.
 */
export function computeFinalGrade(termGrades) {
  const grades = termGrades.map((g) =>
    g === null || g === undefined || Number.isNaN(Number(g)) ? null : Number(g)
  )
  if (grades.some((g) => g === null)) return null
  const sum = grades.reduce((acc, g) => acc + g, 0)
  return Math.round(sum / grades.length)
}
