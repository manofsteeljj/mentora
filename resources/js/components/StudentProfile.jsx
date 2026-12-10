import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Progress } from './ui/progress'
import {
  ArrowLeft,
  User,
  Calendar,
  CheckCircle,
  Award,
  TrendingUp,
  TrendingDown,
  Minus,
  BookOpen,
  Mail,
  GraduationCap,
  BarChart3,
} from 'lucide-react'
import {
  COMPONENT_DEFS,
  computeStudentGrade,
  computeFinalGrade,
  descriptorFor,
  getWeights,
} from '../lib/depedGrading'

function getToken() {
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || ''
}

const DESCRIPTOR_BADGES = {
  Advancing: 'bg-green-600',
  Benchmarking: 'bg-blue-600',
  Connecting: 'bg-yellow-600',
  Developing: 'bg-orange-600',
  Emerging: 'bg-red-600',
}

const ATTENDANCE_META = {
  present: { label: 'Present', tile: 'bg-green-100', text: 'text-green-700', badge: 'bg-green-600' },
  absent: { label: 'Absent', tile: 'bg-red-100', text: 'text-red-700', badge: 'bg-red-600' },
  late: { label: 'Late', tile: 'bg-amber-100', text: 'text-amber-700', badge: 'bg-amber-600' },
  excused: { label: 'Excused', tile: 'bg-blue-100', text: 'text-blue-700', badge: 'bg-blue-600' },
}

const PERIODS = [
  { key: '1st', label: '1st Trimester' },
  { key: '2nd', label: '2nd Trimester' },
  { key: '3rd', label: '3rd Trimester' },
]

const getGradeColor = (grade) => {
  if (grade === null || grade === undefined) return 'text-gray-400'
  if (grade >= 90) return 'text-green-700'
  if (grade >= 80) return 'text-blue-600'
  if (grade >= 75) return 'text-yellow-600'
  return 'text-red-600'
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

export default function StudentProfile({ studentId, onBack }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchProfile = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/profile`, {
        headers: { Accept: 'application/json', 'X-CSRF-TOKEN': getToken() },
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || 'Failed to load student profile')
      setData(await res.json())
      setError(null)
    } catch (err) {
      console.error(err)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [studentId])

  useEffect(() => {
    fetchProfile().catch(() => {})
  }, [fetchProfile])

  // ─── DepEd computation per trimester (same model as Grading / Class Record) ───
  const termResults = useMemo(() => {
    if (!data?.gradebook) return null
    const weights = getWeights(data.course?.name || '')

    return PERIODS.map(({ key, label }) => {
      const periodData = data.gradebook[key]
      const assessments = periodData?.assessments || []
      const scoreMap = {}
      for (const g of periodData?.grades || []) scoreMap[g.assessment_id] = g.score

      const result = assessments.length
        ? computeStudentGrade(
            assessments,
            (aid) => (scoreMap[aid] != null ? Number(scoreMap[aid]) : null),
            weights
          )
        : null

      return { key, label, result, weights }
    })
  }, [data])

  const finalGrade = useMemo(() => {
    if (!termResults) return null
    return computeFinalGrade(termResults.map((t) => t.result?.termGrade ?? null))
  }, [termResults])

  const finalDescriptor = finalGrade != null ? descriptorFor(finalGrade) : ''

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin h-10 w-10 border-4 border-green-700 border-t-transparent rounded-full mx-auto mb-3" />
          <p className="text-gray-600">Loading student profile…</p>
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="flex-1 overflow-auto bg-gray-50 p-6">
        <div className="max-w-[1600px] mx-auto">
          <Button variant="outline" className="mb-4 gap-2" onClick={onBack}>
            <ArrowLeft className="w-4 h-4" />
            Back to Students
          </Button>
          <Card className="border-red-200">
            <CardContent className="pt-6 text-center text-red-700">
              {error || 'Student not found.'}
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  const { student, course, activities, attendance } = data
  const stats = attendance?.stats || {}
  const gradedActivities = (activities || []).filter((a) => a.score !== null && a.score !== undefined)

  return (
    <div className="flex-1 overflow-auto bg-gray-50">
      <div className="p-6 max-w-[1600px] mx-auto">
        <Button variant="outline" size="sm" className="mb-4 gap-2" onClick={onBack}>
          <ArrowLeft className="w-4 h-4" />
          Back to Students
        </Button>

        {/* ─── Header ─────────────────────────────────────────────────────── */}
        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="bg-green-100 rounded-full p-4">
                  {student.photoUrl ? (
                    <img src={student.photoUrl} alt={student.name} className="w-10 h-10 rounded-full object-cover" />
                  ) : (
                    <User className="w-8 h-8 text-green-700" />
                  )}
                </div>
                <div>
                  <CardTitle className="text-2xl">{student.name}</CardTitle>
                  <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                    <span className="flex items-center gap-1 font-medium">
                      <GraduationCap className="w-3 h-3" />
                      {student.studentNumber || student.id}
                    </span>
                    {student.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="w-3 h-3" />
                        {student.email}
                      </span>
                    )}
                  </CardDescription>
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <Badge className="bg-blue-100 text-blue-800">
                      <BookOpen className="w-3 h-3 mr-1" />
                      {course.code ? `${course.code} - ${course.name}` : course.name}
                    </Badge>
                    {course.section && <Badge variant="outline">{course.section}</Badge>}
                    <Badge className={student.status === 'enrolled' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}>
                      {student.status}
                    </Badge>
                  </div>
                </div>
              </div>

              <div className="text-right">
                <div className="text-xs text-gray-500 mb-1">Final Grade</div>
                <div className={`text-4xl font-bold ${getGradeColor(finalGrade)}`}>
                  {finalGrade ?? '—'}
                </div>
                {finalDescriptor && (
                  <Badge className={`mt-2 ${DESCRIPTOR_BADGES[finalDescriptor]}`}>
                    {finalDescriptor}
                  </Badge>
                )}
                <div className="text-xs text-gray-500 mt-2">
                  average of the three term grades
                </div>
              </div>
            </div>
          </CardHeader>
        </Card>

        {/* ─── KPI stat tiles ──────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Calendar className="w-4 h-4 text-green-600" />
                Attendance Rate
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">
                {stats.attendanceRate != null ? `${stats.attendanceRate}%` : '—'}
              </div>
              <Progress value={stats.attendanceRate || 0} className="mt-2 h-1.5 bg-green-100" />
              <p className="text-xs text-gray-600 mt-2">{stats.total || 0} recorded days</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-blue-600" />
                Days Present
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-blue-600">{stats.present || 0}</div>
              <p className="text-xs text-gray-600 mt-1">
                {(stats.late || 0) > 0 ? `${stats.late} late, ` : ''}
                {(stats.excused || 0) > 0 ? `${stats.excused} excused, ` : ''}
                {stats.absent || 0} absent
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Award className="w-4 h-4 text-yellow-600" />
                Graded Activities
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-yellow-600">{gradedActivities.length}</div>
              <p className="text-xs text-gray-600 mt-1">{activities.length} total activities</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-purple-600" />
                Component Weights
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(() => {
                const weights = termResults?.[0]?.weights || getWeights(course.name || '')
                return (
                  <div className="text-sm font-semibold text-purple-600 leading-5">
                    <div>WW {Math.round(weights.ww * 100)}%</div>
                    <div>PT {Math.round(weights.pt * 100)}%</div>
                    <div>ST/TE {Math.round(weights.qa * 100)}%</div>
                  </div>
                )
              })()}
            </CardContent>
          </Card>
        </div>

        {/* ─── Academic performance per trimester ──────────────────────────── */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5" />
              Academic Performance — DepEd E-Class Record
            </CardTitle>
            <CardDescription>
              Scores per component (Written Works, Performance Tasks, Summative Tests) are
              converted to Percentage Score (PS) and Weighted Score (WS). The Initial Grade is
              their sum; the Term Grade is its official DepEd transmutation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {termResults.map(({ key, label, result, weights }) => {
                const termGrade = result?.termGrade ?? null
                const descriptor = termGrade != null ? descriptorFor(termGrade) : ''
                return (
                  <div key={key} className="rounded-lg border border-gray-200 p-4">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="font-semibold text-gray-900">{label}</h4>
                      {descriptor && (
                        <Badge className={DESCRIPTOR_BADGES[descriptor]}>{descriptor}</Badge>
                      )}
                    </div>

                    {termGrade == null ? (
                      <p className="text-sm text-gray-500 py-4 text-center">No scores yet</p>
                    ) : (
                      <>
                        <div className="text-center mb-3">
                          <span className={`text-3xl font-bold ${getGradeColor(termGrade)}`}>
                            {termGrade}
                          </span>
                          <span className="text-xs text-gray-500 block mt-1">
                            Initial Grade: {result.initialGrade}
                          </span>
                        </div>
                        <div className="space-y-2">
                          {COMPONENT_DEFS.map((def) => {
                            const comp = result.components[def.key]
                            const pct = comp.ps != null ? Math.min(comp.ps, 100) : 0
                            return (
                              <div key={def.key}>
                                <div className="flex items-center justify-between text-xs text-gray-600 mb-1">
                                  <span className="font-medium">{def.shortLabel} ({Math.round((weights[def.key] || 0) * 100)}%)</span>
                                  <span>
                                    {comp.ps != null
                                      ? `${comp.raw}/${comp.hps} · PS ${comp.ps} · WS ${comp.ws}`
                                      : '—'}
                                  </span>
                                </div>
                                <Progress value={pct} className="h-1.5" />
                              </div>
                            )
                          })}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* ─── Attendance ───────────────────────────────────────────────────── */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5" />
              Attendance
            </CardTitle>
            <CardDescription>Recorded daily attendance for this course</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              {Object.entries(ATTENDANCE_META).map(([statusKey, meta]) => (
                <div key={statusKey} className={`rounded-lg p-4 ${meta.tile}`}>
                  <div className="text-sm text-gray-600 mb-1">{meta.label}</div>
                  <div className={`text-2xl font-bold ${meta.text}`}>{stats[statusKey] || 0}</div>
                </div>
              ))}
            </div>

            {attendance.records.length === 0 ? (
              <p className="text-sm text-gray-500 py-6 text-center">No attendance records yet.</p>
            ) : (
              <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className="text-left py-2 px-3 font-semibold text-sm text-gray-700 bg-gray-50">Date</th>
                      <th className="text-left py-2 px-3 font-semibold text-sm text-gray-700 bg-gray-50">Status</th>
                      <th className="text-left py-2 px-3 font-semibold text-sm text-gray-700 bg-gray-50">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attendance.records.map((rec, i) => {
                      const meta = ATTENDANCE_META[rec.status] || ATTENDANCE_META.present
                      return (
                        <tr key={`${rec.date}-${i}`} className="border-b border-gray-100">
                          <td className="py-2 px-3 text-sm text-gray-900">
                            {new Date(rec.date).toLocaleDateString('en-US', {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </td>
                          <td className="py-2 px-3">
                            <Badge className={meta.badge}>{meta.label}</Badge>
                          </td>
                          <td className="py-2 px-3 text-sm text-gray-600">{rec.remarks || '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ─── Graded activities ────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" />
              Graded Activities
            </CardTitle>
            <CardDescription>Scores recorded on the Grading page and submitted course work</CardDescription>
          </CardHeader>
          <CardContent>
            {gradedActivities.length === 0 ? (
              <p className="text-sm text-gray-500 py-6 text-center">No graded activities yet.</p>
            ) : (
              <div className="space-y-3">
                {gradedActivities.map((activity) => {
                  const percentage = activity.maxScore
                    ? (activity.score / activity.maxScore) * 100
                    : 0
                  const trend = percentage >= 85
                    ? { icon: TrendingUp, color: 'text-green-600' }
                    : percentage >= 75
                      ? { icon: Minus, color: 'text-yellow-600' }
                      : { icon: TrendingDown, color: 'text-red-600' }
                  const TrendIcon = trend.icon
                  return (
                    <div key={activity.id} className="bg-white rounded-lg border border-gray-200 p-4 hover:border-green-300 transition-colors">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <h5 className="font-medium text-gray-900">{activity.title}</h5>
                            <Badge className={getTypeColor(activity.type)}>{activity.type}</Badge>
                            {activity.late && <Badge className="bg-amber-100 text-amber-800">Late</Badge>}
                          </div>
                          <div className="flex items-center gap-3 text-sm text-gray-600">
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {activity.submittedDate
                                ? new Date(activity.submittedDate).toLocaleDateString('en-US', {
                                    month: 'short',
                                    day: 'numeric',
                                    year: 'numeric',
                                  })
                                : '—'}
                            </span>
                          </div>
                        </div>
                        <div className="text-right ml-4">
                          <div className="flex items-center gap-2 justify-end">
                            <TrendIcon className={`w-4 h-4 ${trend.color}`} />
                            <div className={`text-xl font-bold ${getGradeColor(percentage)}`}>
                              {activity.score}/{activity.maxScore}
                            </div>
                          </div>
                          <div className={`text-sm font-medium ${getGradeColor(percentage)}`}>
                            {percentage.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      <div className="mt-3">
                        <Progress
                          value={percentage}
                          className={`${percentage >= 90 ? 'bg-green-200' : percentage >= 80 ? 'bg-blue-200' : percentage >= 70 ? 'bg-yellow-200' : 'bg-red-200'} h-2`}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
