import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Textarea } from './ui/textarea'
import { Plus, FileText, TrendingUp, GraduationCap, BookOpen, Trash2, BarChart3 } from 'lucide-react'
import { FilterBar, useListFilters, gradeBand, GRADE_BANDS, GENDER_LABELS, normalizeGender } from './ui/listFilters'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { formatCourseLabel } from '../lib/courseDisplay'
import {
  COMPONENT_DEFS,
  computeStudentGrade,
  componentOf,
  getWeights,
} from '../lib/depedGrading'

// DepEd component presentation
const COMPONENT_COLORS = {
  ww: { header: 'bg-blue-100 text-blue-900', badge: 'bg-blue-600' },
  pt: { header: 'bg-purple-100 text-purple-900', badge: 'bg-purple-600' },
  qa: { header: 'bg-orange-100 text-orange-900', badge: 'bg-orange-600' },
}

const TYPE_COLORS = {
  quiz: 'bg-blue-100 text-blue-800',
  activity: 'bg-green-100 text-green-800',
  exam: 'bg-red-100 text-red-800',
  project: 'bg-purple-100 text-purple-800',
  assignment: 'bg-yellow-100 text-yellow-800',
}

const DESCRIPTOR_BADGES = {
  Advancing: 'bg-green-600',
  Benchmarking: 'bg-blue-600',
  Connecting: 'bg-yellow-600',
  Developing: 'bg-orange-600',
  Emerging: 'bg-red-600',
}

const TYPE_COMPONENT_HINT = {
  quiz: 'Written / Oral Works',
  activity: 'Written / Oral Works',
  project: 'Product / Performance Tasks',
  assignment: 'Product / Performance Tasks',
  exam: 'Summative Tests & Term Exams',
}

export default function GradingSystem() {
  const [courses, setCourses] = useState([])
  const [selectedCourse, setSelectedCourse] = useState('')
  const [selectedGradingPeriod, setSelectedGradingPeriod] = useState(() => {
    try {
      return window.localStorage.getItem('mentora_last_grading_period') || '1st'
    } catch {
      return '1st'
    }
  })
  const [showCreateAssessment, setShowCreateAssessment] = useState(false)
  const [students, setStudents] = useState([])
  const [assessments, setAssessments] = useState([])
  const [grades, setGrades] = useState([])

  const [newAssessment, setNewAssessment] = useState({
    name: '',
    description: '',
    type: 'quiz',
    maxScore: 10,
  })

  const selectedCourseInfo = useMemo(
    () => courses.find(c => String(c.id) === String(selectedCourse)),
    [courses, selectedCourse]
  )

  // DepEd component weights for the selected subject (E-Class Record Helper sheet)
  const weights = useMemo(
    () => getWeights(selectedCourseInfo?.course_name || selectedCourseInfo?.name || ''),
    [selectedCourseInfo]
  )

  function getToken() {
    return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || ''
  }

  const fetchCourses = useCallback(async () => {
    const res = await fetch('/api/courses', {
      headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
      credentials: 'same-origin',
    })
    if (!res.ok) throw new Error('Failed to load courses')
    const data = await res.json()
    const list = Array.isArray(data) ? data : []
    setCourses(list)
    if (!selectedCourse && list.length > 0) {
      setSelectedCourse(String(list[0].id))
    }
  }, [selectedCourse])

  const fetchStudents = useCallback(async (courseId) => {
    if (!courseId) return
    const res = await fetch(`/api/students?course_id=${encodeURIComponent(courseId)}`, {
      headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
      credentials: 'same-origin',
    })
    if (!res.ok) throw new Error('Failed to load students')
    const data = await res.json()
    const list = Array.isArray(data?.students) ? data.students : []
    setStudents(list.map(s => ({
      id: String(s.id),
      name: s.name,
      studentId: s.student_number || s.studentId || '',
      gender: s.gender || '',
    })))
  }, [])

  const fetchAssessments = useCallback(async (courseId, gradingPeriod) => {
    if (!courseId || !gradingPeriod) return
    const res = await fetch(`/api/gradebook/assessments?course_id=${encodeURIComponent(courseId)}&grading_period=${encodeURIComponent(gradingPeriod)}`, {
      headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
      credentials: 'same-origin',
    })
    if (!res.ok) throw new Error('Failed to load assessments')
    const data = await res.json()
    const list = Array.isArray(data?.assessments) ? data.assessments : []
    setAssessments(list.map(a => ({
      id: String(a.id),
      name: a.name,
      description: a.description,
      type: a.type,
      maxScore: Number(a.max_score ?? a.maxScore ?? 0),
      gradingPeriod: a.grading_period || a.gradingPeriod || gradingPeriod,
    })))
  }, [])

  const fetchGrades = useCallback(async (courseId, gradingPeriod) => {
    if (!courseId || !gradingPeriod) return
    const res = await fetch(`/api/gradebook/grades?course_id=${encodeURIComponent(courseId)}&grading_period=${encodeURIComponent(gradingPeriod)}`, {
      headers: { 'Accept': 'application/json', 'X-CSRF-TOKEN': getToken() },
      credentials: 'same-origin',
    })
    if (!res.ok) throw new Error('Failed to load grades')
    const data = await res.json()
    const list = Array.isArray(data?.grades) ? data.grades : []
    setGrades(list.map(g => ({
      studentId: String(g.student_id ?? g.studentId),
      assessmentId: String(g.assessment_id ?? g.assessmentId),
      score: g.score === null || g.score === undefined ? null : Number(g.score),
    })))
  }, [])

  const upsertGrades = useCallback(async (rows) => {
    if (!selectedCourse || !selectedGradingPeriod) return
    if (!Array.isArray(rows) || rows.length === 0) return

    await fetch('/api/gradebook/grades', {
      method: 'PUT',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': getToken(),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        course_id: Number(selectedCourse),
        grading_period: selectedGradingPeriod,
        grades: rows.map(r => ({
          student_id: Number(r.studentId),
          assessment_id: Number(r.assessmentId),
          score: r.score === '' || r.score === undefined ? null : r.score,
        })),
      }),
    })
  }, [selectedCourse, selectedGradingPeriod])

  useEffect(() => {
    fetchCourses().catch(() => {})
  }, [fetchCourses])

  useEffect(() => {
    if (!selectedCourse) return
    fetchStudents(selectedCourse).catch(() => {})
  }, [selectedCourse, fetchStudents])

  useEffect(() => {
    if (!selectedCourse || !selectedGradingPeriod) return
    fetchAssessments(selectedCourse, selectedGradingPeriod).catch(() => {})
    fetchGrades(selectedCourse, selectedGradingPeriod).catch(() => {})
  }, [selectedCourse, selectedGradingPeriod, fetchAssessments, fetchGrades])

  useEffect(() => {
    try {
      window.localStorage.setItem('mentora_last_grading_period', selectedGradingPeriod)
    } catch {}
  }, [selectedGradingPeriod])

  const getFilteredAssessments = () => {
    return assessments.filter(a => a.gradingPeriod === selectedGradingPeriod)
  }

  // Group the period's assessments into the DepEd components (WW / PT / ST-TE)
  const componentGroups = useMemo(() => {
    const periodAssessments = getFilteredAssessments()
    return COMPONENT_DEFS.map(def => ({
      ...def,
      items: periodAssessments.filter(a => def.types.includes(a.type)),
    }))
  }, [assessments, selectedGradingPeriod])

  const getGrade = (studentId, assessmentId) => {
    const grade = grades.find(g => g.studentId === studentId && g.assessmentId === assessmentId)
    return grade?.score
  }

  const updateGrade = (studentId, assessmentId, score) => {
    setGrades(prev => {
      const existing = prev.find(g => g.studentId === studentId && g.assessmentId === assessmentId)
      if (existing) {
        return prev.map(g =>
          g.studentId === studentId && g.assessmentId === assessmentId
            ? { ...g, score }
            : g
        )
      }
      return [...prev, { studentId, assessmentId, score }]
    })
  }

  // ─── Running DepEd E-Class Record computation (recomputed on every keystroke) ───
  const periodAssessments = getFilteredAssessments()

  const studentResults = useMemo(() => {
    const map = {}
    for (const student of students) {
      map[student.id] = computeStudentGrade(
        periodAssessments,
        (assessmentId) => getGrade(student.id, assessmentId),
        weights
      )
    }
    return map
  }, [students, grades, periodAssessments, weights])

  const getClassAverageTermGrade = () => {
    const termGrades = students
      .map(s => studentResults[s.id]?.termGrade)
      .filter(g => g !== null && g !== undefined)
    if (termGrades.length === 0) return null
    return termGrades.reduce((acc, g) => acc + g, 0) / termGrades.length
  }

  // Advanced filtering over the grade sheet rows (search, gender, term grade).
  const list = useListFilters(students, {
    search: (s, q) =>
      [s.name, s.studentId].some((f) => String(f || '').toLowerCase().includes(q)),
    filters: [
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
        label: 'Term Grade',
        allLabel: 'All Grades',
        value: (s) => gradeBand(studentResults[s.id]?.termGrade ?? null),
        options: GRADE_BANDS,
        labels: {
          Excellent: 'Excellent (90+)',
          Good: 'Good (80-89)',
          Passing: 'Passing (75-79)',
          'At Risk': 'Below 75',
        },
      },
    ],
  })

  const getNextAssessmentNumber = (type) => {
    const typeAssessments = assessments.filter(
      a => a.type === type && a.gradingPeriod === selectedGradingPeriod
    )
    return typeAssessments.length + 1
  }

  const handleCreateAssessment = async () => {
    if (!selectedCourse) return
    if (!newAssessment.name.trim()) return

    // The DepEd computation derives weights from the assessment's component,
    // so the stored weight mirrors that component's weight percentage.
    const componentKey = componentOf(newAssessment.type)
    const componentWeight = Math.round((weights[componentKey] ?? 0) * 100)

    await fetch('/api/gradebook/assessments', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': getToken(),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        course_id: Number(selectedCourse),
        grading_period: selectedGradingPeriod,
        name: newAssessment.name,
        description: newAssessment.description || null,
        type: newAssessment.type,
        max_score: Number(newAssessment.maxScore) || 1,
        weight: componentWeight,
      }),
    })

    setNewAssessment({ name: '', description: '', type: 'quiz', maxScore: 10 })
    setShowCreateAssessment(false)
    await fetchAssessments(selectedCourse, selectedGradingPeriod).catch(() => {})
  }

  const handleDeleteAssessment = async (assessmentId) => {
    await fetch(`/api/gradebook/assessments/${encodeURIComponent(assessmentId)}`, {
      method: 'DELETE',
      headers: {
        'Accept': 'application/json',
        'X-CSRF-TOKEN': getToken(),
      },
      credentials: 'same-origin',
    })
    await fetchAssessments(selectedCourse, selectedGradingPeriod).catch(() => {})
    await fetchGrades(selectedCourse, selectedGradingPeriod).catch(() => {})
  }

  const descriptorBadge = (descriptor) => (
    <Badge className={DESCRIPTOR_BADGES[descriptor] || 'bg-gray-500'}>
      {descriptor}
    </Badge>
  )

  const classAverage = getClassAverageTermGrade()

  return (
    <div className="flex-1 overflow-auto bg-gray-50 relative">
      <div className="p-6 max-w-[1800px] mx-auto">
        <div className="mb-6">
          <h1 className="text-3xl font-semibold text-gray-900 mb-2">Grading System</h1>
          <p className="text-gray-600">
            DepEd E-Class Record computation — Written Works, Performance Tasks and Summative
            Tests are combined into an Initial Grade, then transmuted to the Term Grade. Grades
            recalculate live as scores are entered.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">Select Course</CardTitle>
            </CardHeader>
            <CardContent>
              <Select value={selectedCourse} onValueChange={setSelectedCourse}>
                <SelectTrigger>
                  <SelectValue placeholder="Select course">
                    {selectedCourseInfo
                      ? formatCourseLabel(selectedCourseInfo, { includeSection: false })
                      : 'Select course'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {courses.map(c => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {formatCourseLabel(c, { includeSection: false })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">Grading Period</CardTitle>
            </CardHeader>
            <CardContent>
              <Select value={selectedGradingPeriod} onValueChange={setSelectedGradingPeriod}>
                <SelectTrigger>
                  <SelectValue placeholder="Select grading period" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1st">1st Trimester</SelectItem>
                  <SelectItem value="2nd">2nd Trimester</SelectItem>
                  <SelectItem value="3rd">3rd Trimester</SelectItem>
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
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
              <div className="text-2xl font-bold text-blue-600">{students.length}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <FileText className="w-4 h-4 text-green-600" />
                Assessments
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">{periodAssessments.length}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-purple-600" />
                Class Average (Term Grade)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-purple-600">
                {classAverage === null ? '—' : classAverage.toFixed(1)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-orange-600" />
                Component Weights
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-sm font-semibold text-orange-600 leading-5">
                <div>WW {Math.round(weights.ww * 100)}%</div>
                <div>PT {Math.round(weights.pt * 100)}%</div>
                <div>ST/TE {Math.round(weights.qa * 100)}%</div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="mb-6">
          <Button className="bg-green-700 hover:bg-green-800" onClick={() => setShowCreateAssessment(true)}>
            <Plus className="w-4 h-4 mr-2" />
            Create New Assessment
          </Button>

          <Dialog open={showCreateAssessment} onOpenChange={setShowCreateAssessment}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create New Assessment</DialogTitle>
                <DialogDescription>
                    Add a quiz, activity, exam, or project for the {selectedGradingPeriod} trimester{selectedCourseInfo?.course_name ? ` (${selectedCourseInfo.course_name})` : ''}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 mt-4">
                <div className="space-y-2">
                  <Label>Assessment Type</Label>
                  <Select
                    value={newAssessment.type}
                    onValueChange={(value) => {
                      setNewAssessment(prev => {
                        const number = assessments.filter(
                          a => a.type === value && a.gradingPeriod === selectedGradingPeriod
                        ).length + 1
                        const typeName = value.charAt(0).toUpperCase() + value.slice(1)
                        return { ...prev, type: value, name: `${typeName} ${number}` }
                      })
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="quiz">Quiz — Written / Oral Works</SelectItem>
                      <SelectItem value="activity">Activity — Written / Oral Works</SelectItem>
                      <SelectItem value="project">Project — Performance Task</SelectItem>
                      <SelectItem value="assignment">Assignment — Performance Task</SelectItem>
                      <SelectItem value="exam">Exam — Summative Test / Term Exam</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-gray-500">
                    Counts toward: {TYPE_COMPONENT_HINT[newAssessment.type]}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>Assessment Name</Label>
                  <Input
                    value={newAssessment.name}
                    onChange={(e) => setNewAssessment(prev => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g., Quiz 1, Activity 2"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Description</Label>
                  <Textarea
                    value={newAssessment.description}
                    onChange={(e) => setNewAssessment(prev => ({ ...prev, description: e.target.value }))}
                    placeholder="Optional notes about coverage, instructions, or scope"
                    rows={3}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Highest Possible Score (HPS)</Label>
                  <Input
                    type="number"
                    value={newAssessment.maxScore}
                    onChange={(e) => setNewAssessment(prev => ({ ...prev, maxScore: Number(e.target.value) }))}
                    min="1"
                  />
                </div>

                <Button onClick={handleCreateAssessment} className="w-full bg-green-700 hover:bg-green-800">
                  <Plus className="w-4 h-4 mr-2" />
                  Create Assessment
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="w-5 h-5" />
              Grade Sheet — {selectedGradingPeriod} Trimester (E-Class Record)
            </CardTitle>
            <CardDescription>
              Scores roll up per component into Total → Percentage Score (PS) → Weighted Score (WS).
              The Initial Grade is the sum of weighted scores; the Term Grade is its DepEd
              transmutation. Every value recalculates as you type.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FilterBar
              query={list.query}
              onQueryChange={list.setQuery}
              searchPlaceholder="Search student in grade sheet..."
              filters={list.barFilters}
              values={list.values}
              onValueChange={list.setValue}
              onReset={list.reset}
              activeCount={list.activeCount}
              resultCount={list.filtered.length}
              totalCount={students.length}
              className="mb-4"
            />
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-gray-300">
                    <th rowSpan={2} className="text-left p-3 bg-gray-50 sticky left-0 z-20 min-w-[200px] border border-gray-200">Student Name</th>
                    <th rowSpan={2} className="text-left p-3 bg-gray-50 min-w-[110px] border border-gray-200">Student ID</th>
                    {componentGroups.map(group => (
                      <th
                        key={group.key}
                        colSpan={group.items.length + 3}
                        className={`p-2 text-center text-xs border border-gray-200 ${COMPONENT_COLORS[group.key].header}`}
                      >
                        {group.label} ({Math.round(weights[group.key] * 100)}%)
                      </th>
                    ))}
                    <th rowSpan={2} className="p-3 bg-green-100 min-w-[110px] sticky right-0 z-20 border border-gray-200">
                      <div className="text-sm font-medium text-green-900">Term Grade</div>
                      <div className="text-xs text-green-700">Transmuted</div>
                    </th>
                  </tr>
                  <tr className="border-b-2 border-gray-300">
                    {componentGroups.map(group => (
                      <Fragment key={group.key}>
                        {group.items.map(assessment => (
                          <th key={assessment.id} className="p-2 bg-gray-50 min-w-[110px] border border-gray-200">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium">{assessment.name}</span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 hover:bg-red-100"
                                  onClick={() => handleDeleteAssessment(assessment.id)}
                                >
                                  <Trash2 className="w-3 h-3 text-red-600" />
                                </Button>
                              </div>
                              <Badge className={`${TYPE_COLORS[assessment.type]} text-xs`}>{assessment.type}</Badge>
                              <div className="text-xs text-gray-500">HPS: {assessment.maxScore}</div>
                            </div>
                          </th>
                        ))}
                        <th className="p-2 bg-gray-100 min-w-[70px] border border-gray-200 text-xs">Total</th>
                        <th className="p-2 bg-gray-100 min-w-[70px] border border-gray-200 text-xs">PS</th>
                        <th className="p-2 bg-gray-100 min-w-[70px] border border-gray-200 text-xs">WS</th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.filtered.map((student, idx) => {
                    const result = studentResults[student.id]
                    return (
                      <tr key={student.id} className={`border-b ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50'}`}>
                        <td className="p-3 font-medium sticky left-0 bg-inherit z-10">{student.name}</td>
                        <td className="p-3 text-sm text-gray-600">{student.studentId}</td>
                        {componentGroups.map(group => {
                          const comp = result?.components[group.key]
                          return (
                            <Fragment key={group.key}>
                              {group.items.map(assessment => (
                                <td key={assessment.id} className="p-3 border border-gray-200">
                                  <Input
                                    type="number"
                                    min="0"
                                    max={assessment.maxScore}
                                    value={getGrade(student.id, assessment.id) ?? ''}
                                    onChange={(e) => {
                                      const raw = e.target.value
                                      if (raw === '') {
                                        updateGrade(student.id, assessment.id, null)
                                        return
                                      }
                                      const score = Number(raw)
                                      if (!Number.isNaN(score) && score <= assessment.maxScore) {
                                        updateGrade(student.id, assessment.id, score)
                                      }
                                    }}
                                    onBlur={() => {
                                      const score = getGrade(student.id, assessment.id)
                                      upsertGrades([{ studentId: student.id, assessmentId: assessment.id, score }]).catch(() => {})
                                    }}
                                    className="w-16 text-center"
                                    placeholder="—"
                                  />
                                </td>
                              ))}
                              <td className="p-2 text-center text-sm border border-gray-200 bg-gray-50">
                                {comp?.ps == null ? '—' : `${comp.raw}/${comp.hps}`}
                              </td>
                              <td className="p-2 text-center text-sm font-medium border border-gray-200 bg-gray-50">
                                {comp?.ps ?? '—'}
                              </td>
                              <td className="p-2 text-center text-sm font-semibold border border-gray-200 bg-gray-50">
                                {comp?.ws ?? '—'}
                              </td>
                            </Fragment>
                          )
                        })}
                        <td className="p-3 sticky right-0 bg-green-100 z-10 border border-gray-200">
                          <div className="text-center space-y-1">
                            {result?.termGrade == null ? (
                              <span className="text-gray-400">—</span>
                            ) : (
                              <>
                                <div className="text-lg font-bold text-green-900">{result.termGrade}</div>
                                {descriptorBadge(result.descriptor)}
                                <div className="text-[10px] text-green-700">IG: {result.initialGrade}</div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 bg-gray-100">
                    <td className="p-3 font-bold sticky left-0 bg-gray-100 z-10" colSpan={2}>Class Average</td>
                    {componentGroups.map(group => (
                      <Fragment key={group.key}>
                        {group.items.map(assessment => {
                          const scores = students
                            .map(s => getGrade(s.id, assessment.id))
                            .filter(s => typeof s === 'number')
                          const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
                          return (
                            <td key={assessment.id} className="p-2 text-center text-sm border border-gray-200">
                              {avg === null ? '—' : avg.toFixed(1)}
                            </td>
                          )
                        })}
                        {['ps', 'ws'].map(field => {
                          const values = students
                            .map(s => studentResults[s.id]?.components[group.key]?.[field])
                            .filter(v => v !== null && v !== undefined)
                          const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
                          return (
                            <td key={field} className="p-2 text-center text-sm font-medium border border-gray-200">
                              {avg === null ? '—' : avg.toFixed(2)}
                            </td>
                          )
                        })}
                        <td className="p-2 border border-gray-200" />
                      </Fragment>
                    ))}
                    <td className="p-3 text-center font-bold text-lg sticky right-0 bg-green-100 z-10">
                      {classAverage === null ? '—' : classAverage.toFixed(1)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5" />
              Term Grades Summary — {selectedGradingPeriod} Trimester
            </CardTitle>
            <CardDescription>
              Transmuted Term Grades with the official DepEd descriptors. The Initial Grade
              (sum of weighted scores) is shown for reference.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {list.filtered.map(student => {
                const result = studentResults[student.id]
                return (
                  <Card key={student.id} className="border-2">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">{student.name}</CardTitle>
                      <CardDescription className="text-xs">{student.studentId}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="text-center space-y-2">
                        {result?.termGrade == null ? (
                          <div className="text-gray-400 text-sm">No scores yet</div>
                        ) : (
                          <>
                            <div className="text-4xl font-bold text-green-700">{result.termGrade}</div>
                            {descriptorBadge(result.descriptor)}
                            <div className="text-xs text-gray-500">Initial Grade: {result.initialGrade}</div>
                          </>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
