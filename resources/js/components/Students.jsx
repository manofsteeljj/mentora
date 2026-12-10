import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { toast } from 'sonner'
import {
  User,
  Search,
  TrendingUp,
  TrendingDown,
  Minus,
  BookOpen,
  CheckCircle,
  Award,
  Calendar,
  Filter,
  ChevronDown,
  ChevronUp,
  BarChart3,
  GraduationCap,
  Upload,
  Download,
  FileSpreadsheet
} from 'lucide-react'
import { Progress } from './ui/progress'
import { FilterBar, useListFilters, gradeBand, GENDER_LABELS, normalizeGender } from './ui/listFilters'
import StudentProfile from './StudentProfile'
import {
  computeStudentGrade,
  computeFinalGrade,
  descriptorFor,
  getWeights,
} from '../lib/depedGrading'

function getToken() {
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || ''
}

const calculateWeightedAverage = (activities) => {
  const totalWeight = activities.reduce((sum, a) => sum + (a.weight || 0), 0)
  const weightedSum = activities.reduce((sum, a) => sum + ((a.score !== null && a.maxScore) ? (a.score / a.maxScore * 100 * (a.weight || 0)) : 0), 0)
  if (totalWeight > 0) return weightedSum / totalWeight
  // fallback to simple average if no weights
  const scored = activities.filter(a => a.score !== null && a.maxScore)
  if (scored.length === 0) return 0
  return scored.reduce((acc, a) => acc + (a.score / a.maxScore * 100), 0) / scored.length
}

const calculateSimpleAverage = (activities) => {
  const scored = activities.filter(a => a.score !== null && a.maxScore)
  if (scored.length === 0) return 0
  return scored.reduce((acc, a) => acc + (a.score / a.maxScore * 100), 0) / scored.length
}

// Trimester sections for grouping graded activities
const PERIOD_SECTIONS = ['1st Trimester', '2nd Trimester', '3rd Trimester']

export default function Students() {
  const [students, setStudents] = useState([])
  const [expandedStudents, setExpandedStudents] = useState(new Set())
  const [sortBy, setSortBy] = useState('name')
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(null)
  const [selectedStudentId, setSelectedStudentId] = useState(null)
  // Gradebook data per course per period: { [courseId]: { '1st': {assessments, grades}, … } }
  const [gradebookByCourse, setGradebookByCourse] = useState({})

  const fileInputRef = useRef(null)
  const xlsxModuleRef = useRef(null)

  const loadXlsx = useCallback(async () => {
    if (xlsxModuleRef.current) return xlsxModuleRef.current
    const mod = await import('xlsx')
    xlsxModuleRef.current = mod
    return mod
  }, [])

  const fetchStudents = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/students', {
        headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error('Failed to load students')
      const data = await res.json()

      const mapped = (data.students || []).map((s) => {
        const courseCode = s.course?.course_code || ''
        const courseName = s.course?.course_name || ''
        const courseLabel = courseCode && courseName
          ? `${courseCode} - ${courseName}`
          : (courseCode || courseName || '—')

        return {
          id: String(s.id),
          name: s.name || 'Unknown',
          studentId: s.studentNumber || s.student_number || String(s.id),
          email: s.email || null,
          photoUrl: s.photoUrl || null,
          courseId: s.course?.id ? String(s.course.id) : '',
          courseLabel,
          courseName: s.course?.course_name || '',
          section: s.course?.section || '',
          gender: s.gender || '',
          activities: (s.activities || []).map((a) => ({
            id: a.id || a.assessmentId,
            title: a.title || 'Untitled',
            type: a.type || 'Assignment',
            score: a.score,
            maxScore: a.maxScore || 100,
            submittedDate: a.submittedDate || null,
            weight: a.weight || 0,
            state: a.state,
            late: a.late,
          })),
        }
      })

      setStudents(mapped)
      setError(null)
    } catch (err) {
      console.error(err)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchStudents().catch(() => {})
  }, [fetchStudents])

  // Fetch gradebook (the Grading page's scores) for every course that has
  // students — this is the source of the actual weighted grades.
  useEffect(() => {
    const courseIds = [...new Set(students.map((s) => s.courseId).filter(Boolean))]
    if (courseIds.length === 0) return

    Promise.all(
      courseIds.flatMap((cid) =>
        ['1st', '2nd', '3rd'].map((period) =>
          Promise.all([
            fetch(`/api/gradebook/assessments?course_id=${encodeURIComponent(cid)}&grading_period=${encodeURIComponent(period)}`, {
              headers: { Accept: 'application/json', 'X-CSRF-TOKEN': getToken() },
              credentials: 'same-origin',
            }).then((r) => (r.ok ? r.json() : { assessments: [] })),
            fetch(`/api/gradebook/grades?course_id=${encodeURIComponent(cid)}&grading_period=${encodeURIComponent(period)}`, {
              headers: { Accept: 'application/json', 'X-CSRF-TOKEN': getToken() },
              credentials: 'same-origin',
            }).then((r) => (r.ok ? r.json() : { grades: [] })),
          ]).then(([aData, gData]) => ({
            cid,
            period,
            assessments: aData.assessments || [],
            grades: gData.grades || [],
          }))
        )
      )
    )
      .then((results) => {
        const map = {}
        for (const r of results) {
          if (!map[r.cid]) map[r.cid] = {}
          map[r.cid][r.period] = { assessments: r.assessments, grades: r.grades }
        }
        setGradebookByCourse(map)
      })
      .catch(() => {})
  }, [students])

  // ─── Running DepEd weighted average per student (from the gradebook) ─────
  const depedByStudent = useMemo(() => {
    const PERIOD_KEYS = [['1st', 'first', '1st Trimester'], ['2nd', 'second', '2nd Trimester'], ['3rd', 'third', '3rd Trimester']]
    const map = {}

    for (const s of students) {
      const periodBook = gradebookByCourse[s.courseId] || {}
      const weights = getWeights(s.courseName)

      // Pre-index scores: period -> studentId -> assessmentId -> score
      const scoreIndex = {}
      for (const [period] of PERIOD_KEYS) {
        const data = periodBook[period]
        if (!data) continue
        const idx = {}
        for (const g of data.grades) {
          const sid = String(g.student_id)
          if (!idx[sid]) idx[sid] = {}
          idx[sid][g.assessment_id] = g.score
        }
        scoreIndex[period] = idx
      }

      const termGrades = { first: null, second: null, third: null }
      const initialGrades = []
      const gradebookItems = []
      for (const [period, key, periodLabel] of PERIOD_KEYS) {
        const data = periodBook[period]
        if (!data || !data.assessments.length) continue
        const result = computeStudentGrade(
          data.assessments,
          (aid) => {
            const score = scoreIndex[period]?.[s.id]?.[aid]
            return score != null ? Number(score) : null
          },
          weights
        )
        if (result.initialGrade !== null) initialGrades.push(result.initialGrade)
        termGrades[key] = result.termGrade

        // Individual scored assessments from the Grading page
        for (const a of data.assessments) {
          const score = scoreIndex[period]?.[s.id]?.[a.id]
          if (score == null) continue
          gradebookItems.push({
            id: `${period}-${a.id}`,
            title: a.name || 'Untitled',
            type: a.type,
            maxScore: Number(a.max_score || 0),
            score: Number(score),
            period: periodLabel,
          })
        }
      }

      // The DepEd weighted average: each trimester's Initial Grade is already
      // the weighted (WW/PT/ST-TE) percentage; the running average spans the
      // trimesters that have scores.
      const weightedAvg = initialGrades.length > 0
        ? Math.round((initialGrades.reduce((a, b) => a + b, 0) / initialGrades.length) * 100) / 100
        : null

      const final = computeFinalGrade([termGrades.first, termGrades.second, termGrades.third])

      map[s.id] = {
        weightedAvg,
        termGrades,
        final,
        finalDescriptor: final != null ? descriptorFor(final) : '',
        gradebookItems,
      }
    }
    return map
  }, [students, gradebookByCourse])

  const courseOptions = useMemo(() => {
    const byId = new Map()
    students.forEach((s) => {
      if (!s.courseId) return
      const label = s.section ? `${s.courseLabel} (${s.section})` : s.courseLabel
      if (!byId.has(s.courseId)) byId.set(s.courseId, label)
    })
    return Array.from(byId.entries()).map(([id, label]) => ({ id, label }))
  }, [students])

  const parseStudentsFromWorksheet = (xlsx, worksheet) => {
    const rows = xlsx.utils.sheet_to_json(worksheet, { defval: '' })
    if (!Array.isArray(rows) || rows.length === 0) return []

    const normalizeHeader = (value) => {
      return String(value || '').trim().toLowerCase().replace(/\s+/g, '_')
    }

    return rows
      .map((row) => {
        const normalized = {}
        for (const [k, v] of Object.entries(row)) {
          normalized[normalizeHeader(k)] = v
        }

        const studentNumber = String(
          normalized.student_number ??
            normalized.studentnumber ??
            normalized.id_number ??
            normalized.student_id ??
            normalized.studentid ??
            ''
        ).trim()

        const name = String(normalized.name ?? normalized.full_name ?? normalized.fullname ?? '').trim()
        const email = String(normalized.email ?? '').trim()

        if (!studentNumber || !name) return null
        return { student_number: studentNumber, name, email: email || null }
      })
      .filter(Boolean)
  }

  const handleImportClick = () => {
    if (!list.values.course) {
      toast.error('Select a course in the filters before importing students.')
      return
    }
    fileInputRef.current?.click?.()
  }

  const handleImportFile = async (event) => {
    const file = event.target.files?.[0]
    if (!file) return

    event.target.value = ''
    setImporting(true)

    try {
      const XLSX = await loadXlsx()
      const data = await file.arrayBuffer()
      const workbook = XLSX.read(data)
      const firstSheetName = workbook.SheetNames[0]
      const worksheet = workbook.Sheets[firstSheetName]
      const rows = parseStudentsFromWorksheet(XLSX, worksheet)

      if (rows.length === 0) {
        toast.error('No valid rows found. Required: student_number (or student id) and name.')
        return
      }

      const resp = await fetch('/api/students/import', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-TOKEN': getToken(),
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          course_id: Number(list.values.course),
          students: rows,
        }),
      })

      if (!resp.ok) {
        const err = await resp.json().catch(() => null)
        toast.error(err?.message || 'Import failed')
        return
      }

      const result = await resp.json().catch(() => null)
      toast.success(`Imported ${result?.imported ?? 0}, updated ${result?.updated ?? 0} students`)
      await fetchStudents()
    } catch {
      toast.error('Failed to import students')
    } finally {
      setImporting(false)
    }
  }

  const handleExportStudents = async () => {
    try {
      const XLSX = await loadXlsx()

      // ── Metadata ──────────────────────────────────────────────────────────
      const courseObj  = courseOptions.find(c => c.id === list.values.course)
      const sampleSt   = filteredStudents[0]
      const section    = sampleSt?.section    || ''
      const courseLabel = sampleSt?.courseLabel || courseObj?.label || ''

      let teacherName = ''
      try {
        const r = await fetch('/api/user', {
          headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
          credentials: 'same-origin',
        })
        if (r.ok) { const d = await r.json(); teacherName = d?.name || '' }
      } catch {}

      const hasFemales = filteredStudents.some(s => (s.gender || '').toUpperCase() === 'F')
      const maleList   = hasFemales
        ? filteredStudents.filter(s => (s.gender || '').toUpperCase() !== 'F')
        : filteredStudents
      const femaleList = hasFemales
        ? filteredStudents.filter(s => (s.gender || '').toUpperCase() === 'F')
        : []

      // ── Build aoa — exact column positions from mockup ────────────────────
      const e = (len = 1) => Array(len).fill('')

      // R0: Title
      const r0 = e(36); r0[0] = 'Input Data Sheet for E-Class Record'
      // R1-R2: empty (title merges over R0-R1 in mockup)
      // R3: REGION / DIVISION / DISTRICT
      const r3 = e(29)
      r3[2]='REGION';   r3[6]=1
      r3[11]='DIVISION';r3[14]='LA UNION'
      r3[19]='DISTRICT';r3[23]=''
      // R4: SCHOOL NAME / SCHOOL ID / SCHOOL YEAR
      const r4 = e(35)
      r4[1]='SCHOOL NAME'; r4[6]=''
      r4[19]='SCHOOL ID';  r4[23]=''
      r4[29]='SCHOOL YEAR';r4[32]=''
      // R5: empty
      // R6: QUARTER / GRADE & SECTION / TEACHER / SUBJECT
      const r6 = e(36)
      r6[0]='FIRST QUARTER'
      r6[5]='GRADE & SECTION: '; r6[10]=section
      r6[16]='TEACHER:';          r6[18]=teacherName
      r6[28]='SUBJECT:';          r6[32]=courseLabel
      // R7: LEARNERS' NAMES
      const r7 = e(29); r7[1]="LEARNERS' NAMES"
      // R8-R9: empty
      // R10: MALE header
      const r10 = e(5); r10[1]='MALE '

      const aoa = [r0, e(), e(), r3, r4, e(), r6, r7, e(), e(), r10]

      // Male student rows — [num, name, '', 0, 0]
      maleList.forEach((s, i) => aoa.push([i + 1, s.name || '', '', 0, 0]))

      // 3 blank rows + totals placeholder
      aoa.push(e(), e(), e(), ['', '', 0, 0, 0])

      // FEMALE header
      const femaleHeaderRow = aoa.length
      aoa.push(['', 'FEMALE '])

      // Female student rows — [num, name, 0, 0, 0]
      femaleList.forEach((s, i) => aoa.push([i + 1, s.name || '', 0, 0, 0]))

      // Trailing totals row
      aoa.push(['', '', 0, 0, 0])

      // ── Worksheet + merges ────────────────────────────────────────────────
      const ws = XLSX.utils.aoa_to_sheet(aoa)

      ws['!merges'] = [
        // R0-R1 title
        { s:{r:0,c:0},  e:{r:1,c:35} },
        // R2 empty
        { s:{r:2,c:0},  e:{r:2,c:35} },
        // R3 REGION label, value, DIVISION label, value, DISTRICT label, value
        { s:{r:3,c:2},  e:{r:3,c:5}  },
        { s:{r:3,c:6},  e:{r:3,c:9}  },
        { s:{r:3,c:11}, e:{r:3,c:13} },
        { s:{r:3,c:14}, e:{r:3,c:17} },
        { s:{r:3,c:19}, e:{r:3,c:22} },
        { s:{r:3,c:23}, e:{r:3,c:28} },
        // R4 SCHOOL NAME label, value, SCHOOL ID label, value, SCHOOL YEAR label, value
        { s:{r:4,c:1},  e:{r:4,c:5}  },
        { s:{r:4,c:6},  e:{r:4,c:17} },
        { s:{r:4,c:19}, e:{r:4,c:22} },
        { s:{r:4,c:23}, e:{r:4,c:28} },
        { s:{r:4,c:29}, e:{r:4,c:31} },
        { s:{r:4,c:32}, e:{r:4,c:34} },
        // R6 quarter, GRADE&SECTION label, section value, TEACHER label, teacher value, SUBJECT label, subject value
        { s:{r:6,c:0},  e:{r:6,c:4}  },
        { s:{r:6,c:5},  e:{r:6,c:9}  },
        { s:{r:6,c:10}, e:{r:6,c:15} },
        { s:{r:6,c:16}, e:{r:6,c:17} },
        { s:{r:6,c:18}, e:{r:6,c:27} },
        { s:{r:6,c:28}, e:{r:6,c:31} },
        { s:{r:6,c:32}, e:{r:6,c:35} },
        // R7 LEARNERS' NAMES
        { s:{r:7,c:1},  e:{r:7,c:4}  },
        // R10 MALE header
        { s:{r:10,c:1}, e:{r:10,c:4} },
        // FEMALE header
        { s:{r:femaleHeaderRow,c:1}, e:{r:femaleHeaderRow,c:4} },
      ]

      const wb2 = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb2, ws, 'INPUT DATA')

      const safeName = (section || courseLabel || 'students')
        .replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 30)
      XLSX.writeFile(wb2, `students_${safeName}.xlsx`)
      toast.success('Students exported successfully')
    } catch (err) {
      console.error(err)
      toast.error('Export failed')
    }
  }

  // The student's actual weighted average: the DepEd computation from the
  // Grading page's gradebook scores, falling back to activity scores only
  // when the course has no gradebook data at all.
  const getStudentWeightedAverage = (student) => {
    const deped = depedByStudent[student.id]
    if (deped && deped.weightedAvg !== null) return deped.weightedAvg
    if (student.activities.length > 0) return calculateWeightedAverage(student.activities)
    return null
  }

  const list = useListFilters(students, {
    search: (s, q) =>
      [s.name, s.studentId, s.email, s.courseLabel, s.section].some((f) =>
        String(f || '').toLowerCase().includes(q)
      ),
    filters: [
      {
        key: 'course',
        label: 'Course',
        allLabel: 'All Courses',
        value: (s) => s.courseId,
        options: courseOptions.map((c) => c.id),
        labels: Object.fromEntries(courseOptions.map((c) => [c.id, c.label])),
      },
      {
        key: 'section',
        label: 'Section',
        allLabel: 'All Sections',
        value: (s) => s.section,
      },
      {
        key: 'gender',
        label: 'Gender',
        allLabel: 'All Genders',
        value: (s) => normalizeGender(s.gender),
        options: ['male', 'female'],
        labels: GENDER_LABELS,
      },
      {
        key: 'band',
        label: 'Performance',
        allLabel: 'All Performance Levels',
        value: (s) =>
          gradeBand(getStudentWeightedAverage(s), [90, 80, 70], ['Excellent', 'Good', 'Average', 'At Risk']),
        options: ['Excellent', 'Good', 'Average', 'At Risk'],
        labels: {
          Excellent: 'Excellent (90%+)',
          Good: 'Good (80-89%)',
          Average: 'Average (70-79%)',
          'At Risk': 'Below 70%',
        },
      },
    ],
  })

  const selectedCourseOption = courseOptions.find((c) => c.id === list.values.course)

  const filteredStudents = useMemo(() => {
    const sorted = [...list.filtered]
    if (sortBy === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name))
    else if (sortBy === 'average') {
      sorted.sort((a, b) => {
        const avA = getStudentWeightedAverage(a)
        const avB = getStudentWeightedAverage(b)
        return (avB ?? -1) - (avA ?? -1)
      })
    } else sorted.sort((a, b) => (a.studentId || '').localeCompare(b.studentId || ''))
    return sorted
  }, [list.filtered, sortBy])

  const toggleStudentExpanded = (studentId) => {
    setExpandedStudents(prev => {
      const next = new Set(prev)
      if (next.has(studentId)) next.delete(studentId)
      else next.add(studentId)
      return next
    })
  }

  const getAverageColor = (average) => {
    if (average === null || average === undefined) return 'text-gray-400'
    if (average >= 90) return 'text-green-700'
    if (average >= 80) return 'text-blue-600'
    if (average >= 70) return 'text-yellow-600'
    return 'text-red-600'
  }

  const getAverageBgColor = (average) => {
    if (average === null || average === undefined) return 'bg-gray-100'
    if (average >= 90) return 'bg-green-100'
    if (average >= 80) return 'bg-blue-100'
    if (average >= 70) return 'bg-yellow-100'
    return 'bg-red-100'
  }

  const getPerformanceTrend = (average) => {
    if (average === null || average === undefined) return { icon: Minus, color: 'text-gray-400', label: 'No grades yet' }
    if (average >= 90) return { icon: TrendingUp, color: 'text-green-600', label: 'Excellent' }
    if (average >= 80) return { icon: TrendingUp, color: 'text-blue-600', label: 'Good' }
    if (average >= 70) return { icon: Minus, color: 'text-yellow-600', label: 'Average' }
    return { icon: TrendingDown, color: 'text-red-600', label: 'Needs Improvement' }
  }

  const getTypeColor = (type) => {
    switch (type) {
      case 'Assignment': return 'bg-blue-100 text-blue-800'
      case 'Quiz': return 'bg-purple-100 text-purple-800'
      case 'Exam': return 'bg-red-100 text-red-800'
      case 'Lab': return 'bg-orange-100 text-orange-800'
      case 'Project': return 'bg-green-100 text-green-800'
      default: return 'bg-gray-100 text-gray-800'
    }
  }

  const totalStudents = filteredStudents.length
  const averages = filteredStudents
    .map(s => getStudentWeightedAverage(s))
    .filter(avg => avg !== null && avg !== undefined)
  const overallAverage = averages.length > 0
    ? averages.reduce((sum, avg) => sum + avg, 0) / averages.length
    : null
  const excellentCount = averages.filter(avg => avg >= 90).length
  const strugglingCount = averages.filter(avg => avg < 70).length

  // ─── Student profile view ────────────────────────────────────────────────
  if (selectedStudentId) {
    return (
      <StudentProfile
        studentId={selectedStudentId}
        onBack={() => setSelectedStudentId(null)}
      />
    )
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin h-10 w-10 border-4 border-green-700 border-t-transparent rounded-full mx-auto mb-3" />
          <p className="text-gray-600">Loading students and activities from Google Classroom...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-auto bg-gray-50">
      <div className="p-6 max-w-[1600px] mx-auto">
        <div className="mb-6">
          <h1 className="text-3xl font-semibold text-gray-900 mb-2">Students</h1>
          <p className="text-gray-600">View student performance and grades across all activities</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-blue-600" />
                Total Students
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-blue-600">{totalStudents}</div>
              <p className="text-xs text-gray-600 mt-1">in {selectedCourseOption?.label || 'all courses'}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-green-600" />
                Class Average
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">
                {overallAverage !== null ? `${overallAverage.toFixed(1)}%` : '—'}
              </div>
              <p className="text-xs text-gray-600 mt-1">weighted average</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Award className="w-4 h-4 text-yellow-600" />
                Excellent (90%+)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-yellow-600">{excellentCount}</div>
              <p className="text-xs text-gray-600 mt-1">{totalStudents > 0 ? `${((excellentCount / totalStudents) * 100).toFixed(0)}% of class` : '0%'}</p>
            </CardContent>
          </Card>

          <Card className="border-orange-200 bg-orange-50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-orange-600" />
                At Risk (&lt;70%)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-orange-600">{strugglingCount}</div>
              <p className="text-xs text-orange-600 mt-1">needs attention</p>
            </CardContent>
          </Card>
        </div>

        <Card className="mb-6">
          <CardContent className="pt-6">
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleImportFile} />
            <div className="mb-4 flex items-center justify-end gap-2">
              <Button variant="outline" onClick={handleImportClick} disabled={importing}>
                <Upload className="w-4 h-4 mr-2" />
                {importing ? 'Importing...' : 'Import Students'}
              </Button>
              <Button onClick={handleExportStudents} className="bg-green-700 hover:bg-green-800">
                <Download className="w-4 h-4 mr-2" />
                Export Students
              </Button>
            </div>
            <FilterBar
              query={list.query}
              onQueryChange={list.setQuery}
              searchPlaceholder="Search by name, ID, or email..."
              filters={list.barFilters}
              values={list.values}
              onValueChange={list.setValue}
              onReset={list.reset}
              activeCount={list.activeCount}
              resultCount={filteredStudents.length}
              totalCount={students.length}
              className=""
            >
              <div className="relative">
                <BookOpen className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-green-500">
                  <option value="name">Sort by Name</option>
                  <option value="average">Sort by Average</option>
                  <option value="id">Sort by Student ID</option>
                </select>
              </div>
            </FilterBar>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {filteredStudents.length === 0 ? (
            <Card>
              <CardContent className="pt-6">
                <div className="text-center text-gray-500 py-8">
                  <User className="w-12 h-12 mx-auto mb-3 text-gray-400" />
                  <p>No students found matching your criteria.</p>
                  {list.activeCount > 0 && (
                    <button
                      type="button"
                      onClick={list.reset}
                      className="mt-3 text-sm text-green-700 underline underline-offset-2 hover:text-green-800"
                    >
                      Clear all filters
                    </button>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            filteredStudents.map((student) => {
              const weightedAverage = getStudentWeightedAverage(student)
              const deped = depedByStudent[student.id]
              const isExpanded = expandedStudents.has(student.id)
              const trend = getPerformanceTrend(weightedAverage)
              const TrendIcon = trend.icon

              return (
                <Card key={student.id} className="hover:shadow-md transition-shadow">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-3 mb-2">
                          <div className="bg-green-100 rounded-full p-2">
                            <User className="w-5 h-5 text-green-700" />
                          </div>
                          <div>
                            <CardTitle className="text-lg">
                              <button
                                type="button"
                                className="text-left text-green-700 hover:text-green-800 hover:underline underline-offset-2 cursor-pointer transition-colors"
                                onClick={() => setSelectedStudentId(student.id)}
                                title="View student profile"
                              >
                                {student.name}
                              </button>
                            </CardTitle>
                            <CardDescription className="flex items-center gap-3 mt-1">
                              <span className="flex items-center gap-1">
                                <span className="font-medium">{student.studentId}</span>
                              </span>
                              <span>•</span>
                              <span>{student.email}</span>
                            </CardDescription>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 ml-12 text-sm">
                          <Badge className="bg-blue-100 text-blue-800">
                            <BookOpen className="w-3 h-3 mr-1" />
                            {student.courseLabel}
                          </Badge>
                          <Badge variant="outline">{student.section}</Badge>
                        </div>
                      </div>

                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <div className="flex items-center gap-2 mb-1">
                            <TrendIcon className={`w-4 h-4 ${trend.color}`} />
                            <span className={`text-xs font-medium ${trend.color}`}>{trend.label}</span>
                          </div>
                          <div className={`text-2xl font-bold ${getAverageColor(weightedAverage)}`}>
                            {weightedAverage !== null ? `${weightedAverage.toFixed(1)}%` : '—'}
                          </div>
                          <div className="text-xs text-gray-600">weighted avg (DepEd)</div>
                        </div>

                        <Button variant="outline" size="sm" onClick={() => toggleStudentExpanded(student.id)}>
                          {isExpanded ? (
                            <>
                              <ChevronUp className="w-4 h-4 mr-2" />
                              Hide Details
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-4 h-4 mr-2" />
                              View Details
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  {isExpanded && (
                    <CardContent>
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-4 border-b">
                          <div className={`rounded-lg p-4 ${getAverageBgColor(weightedAverage)}`}>
                            <div className="text-sm text-gray-600 mb-1">Weighted Average</div>
                            <div className={`text-2xl font-bold ${getAverageColor(weightedAverage)}`}>
                              {weightedAverage !== null ? `${weightedAverage.toFixed(2)}%` : '—'}
                            </div>
                            <div className="text-xs text-gray-600 mt-1">DepEd WW/PT/ST-TE computation</div>
                          </div>

                          <div className={`rounded-lg p-4 ${getAverageBgColor(deped?.final ?? null)}`}>
                            <div className="text-sm text-gray-600 mb-1">Final Grade</div>
                            <div className={`text-2xl font-bold ${getAverageColor(deped?.final ?? null)}`}>
                              {deped?.final ?? '—'}
                            </div>
                            <div className="text-xs text-gray-600 mt-1">
                              {deped?.finalDescriptor
                                ? `Transmuted — ${deped.finalDescriptor}`
                                : 'average of the three term grades'}
                            </div>
                          </div>

                          <div className="rounded-lg p-4 bg-gray-100">
                            <div className="text-sm text-gray-600 mb-1">Term Grades</div>
                            <div className="text-sm font-bold text-gray-900 space-x-1">
                              <span>1st: {deped?.termGrades?.first ?? '—'}</span>
                              <span className="text-gray-400">·</span>
                              <span>2nd: {deped?.termGrades?.second ?? '—'}</span>
                              <span className="text-gray-400">·</span>
                              <span>3rd: {deped?.termGrades?.third ?? '—'}</span>
                            </div>
                            <div className="text-xs text-gray-600 mt-1">{student.activities.length} graded submissions</div>
                          </div>
                        </div>

                        <div>
                          <h4 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                            <CheckCircle className="w-4 h-4 text-green-600" />
                            Graded Activities
                          </h4>
                          <div className="space-y-3">
                            {(deped?.gradebookItems?.length || 0) > 0 ? (
                              PERIOD_SECTIONS.map((periodLabel, idx) => {
                                const items = deped.gradebookItems.filter((i) => i.period === periodLabel)
                                if (items.length === 0) return null
                                const termKey = ['first', 'second', 'third'][idx]
                                const termGrade = deped.termGrades?.[termKey] ?? null
                                return (
                                  <div key={periodLabel} className="mb-2">
                                    <div className="flex items-center gap-2 mb-2 mt-1">
                                      <h5 className="text-sm font-bold text-gray-700 uppercase tracking-wide flex items-center gap-2">
                                        <Calendar className="w-3.5 h-3.5 text-green-700" />
                                        {periodLabel}
                                      </h5>
                                      <Badge variant="outline">{items.length} scored</Badge>
                                      {termGrade != null && (
                                        <span className="text-xs font-medium text-gray-600">
                                          Term Grade: <span className={`font-bold ${getAverageColor(termGrade)}`}>{termGrade}</span>
                                        </span>
                                      )}
                                    </div>
                                    <div className="space-y-3">
                                      {items.map((item) => {
                                        const percentage = item.maxScore ? (item.score / item.maxScore) * 100 : 0
                                        return (
                                          <div key={item.id} className="bg-white rounded-lg border border-gray-200 p-4 hover:border-green-300 transition-colors">
                                            <div className="flex items-start justify-between mb-2">
                                              <div className="flex-1">
                                                <div className="flex items-center gap-2 mb-1">
                                                  <h5 className="font-medium text-gray-900">{item.title}</h5>
                                                  <Badge className={getTypeColor(item.type)}>{item.type}</Badge>
                                                </div>
                                                <div className="flex items-center gap-3 text-sm text-gray-600">
                                                  <span className="flex items-center gap-1">
                                                    <Calendar className="w-3 h-3" />
                                                    Score from the Grading page
                                                  </span>
                                                </div>
                                              </div>

                                              <div className="text-right ml-4">
                                                <div className={`text-xl font-bold ${getAverageColor(percentage)}`}>{item.score}/{item.maxScore}</div>
                                                <div className={`text-sm font-medium ${getAverageColor(percentage)}`}>{percentage.toFixed(1)}%</div>
                                              </div>
                                            </div>

                                            <div className="mt-3">
                                              <Progress value={percentage} className={`${percentage >= 90 ? 'bg-green-200' : percentage >= 80 ? 'bg-blue-200' : percentage >= 70 ? 'bg-yellow-200' : 'bg-red-200'} h-2`} />
                                            </div>
                                          </div>
                                        )
                                      })}
                                    </div>
                                  </div>
                                )
                              })
                            ) : student.activities.length > 0 ? (
                              student.activities.map((activity) => {
                                const percentage = (activity.score !== null && activity.maxScore) ? (activity.score / activity.maxScore) * 100 : 0
                                return (
                                  <div key={activity.id} className="bg-white rounded-lg border border-gray-200 p-4 hover:border-green-300 transition-colors">
                                    <div className="flex items-start justify-between mb-2">
                                      <div className="flex-1">
                                        <div className="flex items-center gap-2 mb-1">
                                          <h5 className="font-medium text-gray-900">{activity.title}</h5>
                                          <Badge className={getTypeColor(activity.type)}>{activity.type}</Badge>
                                        </div>
                                        <div className="flex items-center gap-3 text-sm text-gray-600">
                                          <span className="flex items-center gap-1">
                                            <Calendar className="w-3 h-3" />
                                            {activity.submittedDate ? new Date(activity.submittedDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                                          </span>
                                          <span>•</span>
                                          <span className="font-medium">Weight: {activity.weight || 0}%</span>
                                        </div>
                                      </div>

                                      <div className="text-right ml-4">
                                        <div className={`text-xl font-bold ${getAverageColor(percentage)}`}>{activity.score !== null ? `${activity.score}/${activity.maxScore}` : '—'}</div>
                                        <div className={`text-sm font-medium ${getAverageColor(percentage)}`}>{percentage.toFixed(1)}%</div>
                                      </div>
                                    </div>

                                    <div className="mt-3">
                                      <Progress value={percentage} className={`${percentage >= 90 ? 'bg-green-200' : percentage >= 80 ? 'bg-blue-200' : percentage >= 70 ? 'bg-yellow-200' : 'bg-red-200'} h-2`} />
                                    </div>
                                  </div>
                                )
                              })
                            ) : (
                              <p className="text-sm text-gray-500 py-6 text-center">No graded activities yet.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  )}
                </Card>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
