<?php

namespace App\Http\Controllers;

use App\Models\Attendance;
use App\Models\Course;
use App\Models\GradebookAssessment;
use App\Models\GradebookGrade;
use App\Models\Student;
use App\Models\Assessment;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class StudentController extends Controller
{
    private function inferDepartmentName(?Course $course): string
    {
        if (!$course) {
            return 'General Studies';
        }

        $name = Str::lower((string) $course->course_name);
        $code = Str::upper((string) $course->course_code);

        if (str_contains($name, 'network')) {
            return 'Network Engineering';
        }

        if (str_contains($name, 'information technology') || preg_match('/\bIT\b/', $code)) {
            return 'Information Technology';
        }

        if (str_contains($name, 'computer science') || str_starts_with($code, 'CS')) {
            return 'Computer Science';
        }

        return 'General Studies';
    }

    /**
     * Return all students for the authenticated teacher's courses,
     * with their submission/grade data grouped as activities.
     */
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $courseId = $request->query('course_id');

        $courseIds = Course::where('user_id', $user->id)->pluck('id');
        
        // Filter by specific course if provided
        if ($courseId) {
            $courseIds = $courseIds->filter(fn($id) => $id == $courseId);
        }

        // Eager-load course, submissions, and each submission's assessment
        $studentRows = Student::whereIn('course_id', $courseIds)
            ->with([
                'course:id,course_code,course_name,section',
                'submissions.assessment:id,course_id,title,type,max_points,total_points,due_date,state',
            ])
            ->orderBy('name')
            ->get();

        $students = $studentRows->map(function ($s) {
            $activities = $s->submissions->map(function ($sub) {
                $assessment = $sub->assessment;
                $maxPoints = $assessment->max_points ?? $assessment->total_points ?? 100;

                $score = null;
                if ($sub->assigned_grade !== null) {
                    $score = (float) $sub->assigned_grade;
                } elseif ($sub->draft_grade !== null) {
                    $score = (float) $sub->draft_grade;
                }

                return [
                    'id'            => $sub->id,
                    'assessmentId'  => $assessment?->id,
                    'title'         => $assessment?->title ?? 'Untitled',
                    'type'          => $assessment?->type ?? 'Assignment',
                    'score'         => $score,
                    'maxScore'      => $maxPoints,
                    'submittedDate' => $sub->submitted_at?->toISOString() ?? $sub->created_at?->toISOString(),
                    'state'         => $sub->state,
                    'late'          => (bool) $sub->late,
                    'feedback'      => $sub->feedback,
                ];
            })->values()->toArray();

            // Calculate average
            $scored = collect($activities)->whereNotNull('score');
            $average = $scored->count() > 0
                ? $scored->sum(fn($a) => ($a['score'] / ($a['maxScore'] ?: 100)) * 100) / $scored->count()
                : null;

            return [
                'id'          => $s->id,
                'name'        => $s->name,
                'email'       => $s->email,
                'photoUrl'    => $s->photo_url,
                'studentNumber' => $s->student_number,
                'gender'      => $s->gender,
                'status'      => $s->status ?? 'enrolled',
                'droppedAt'   => $s->dropped_at?->toISOString(),
                'dropReason'  => $s->drop_reason,
                'course'      => [
                    'id'          => $s->course?->id,
                    'course_code' => $s->course?->course_code,
                    'course_name' => $s->course?->course_name,
                    'section'     => $s->course?->section,
                ],
                'activities'  => $activities,
                'average'     => $average !== null ? round($average, 2) : null,
                'totalActivities' => count($activities),
            ];
        });

        return response()->json([
            'students' => $students,
            'total'    => $students->count(),
        ]);
    }

    /**
     * Full profile for one student: info, graded activities, gradebook
     * data per trimester (for the DepEd E-Class Record computation), and
     * attendance records with aggregates.
     */
    public function profile(Request $request, Student $student): JsonResponse
    {
        $user = $request->user();

        $course = $student->course;
        if (!$course || $course->user_id !== $user->id) {
            return response()->json(['message' => 'Student not found.'], 404);
        }

        // ── Gradebook per trimester (DepEd computation happens on the client) ──
        // The gradebook (the Grading page) is the source of truth for grades:
        // every assessment the student has a score for also surfaces as a
        // graded activity on the profile.
        $gradebook = [];
        $gradebookActivities = collect();
        foreach (['1st', '2nd', '3rd'] as $period) {
            $assessments = GradebookAssessment::query()
                ->where('course_id', $course->id)
                ->where('grading_period', $period)
                ->orderBy('created_at')
                ->get(['id', 'name', 'type', 'max_score', 'weight', 'created_at']);

            $grades = GradebookGrade::query()
                ->where('student_id', $student->id)
                ->whereIn('assessment_id', $assessments->pluck('id'))
                ->get(['assessment_id', 'score', 'updated_at'])
                ->keyBy('assessment_id');

            $gradebook[$period] = [
                'assessments' => $assessments,
                'grades'      => $grades->values(),
            ];

            foreach ($assessments as $assessment) {
                $grade = $grades->get($assessment->id);
                if (!$grade || $grade->score === null) continue;

                $gradebookActivities->push([
                    'id'            => 'gradebook-' . $assessment->id,
                    'assessmentId'  => $assessment->id,
                    'title'         => $assessment->name ?: 'Untitled',
                    'type'          => ucfirst((string) $assessment->type),
                    'score'         => (float) $grade->score,
                    'maxScore'      => (float) $assessment->max_score,
                    'gradingPeriod' => $period,
                    'submittedDate' => $grade->updated_at?->toISOString() ?? $assessment->created_at?->toISOString(),
                    'state'         => 'graded',
                    'late'          => false,
                    'feedback'      => null,
                ]);
            }
        }

        // ── Graded activities ────────────────────────────────────────────────
        // Gradebook scores first, then any online submissions.
        $student->loadMissing([
            'submissions.assessment:id,course_id,title,type,max_points,total_points,due_date,state',
        ]);

        $submissionActivities = $student->submissions->map(function ($sub) {
            $assessment = $sub->assessment;
            $maxPoints = $assessment->max_points ?? $assessment->total_points ?? 100;

            $score = null;
            if ($sub->assigned_grade !== null) {
                $score = (float) $sub->assigned_grade;
            } elseif ($sub->draft_grade !== null) {
                $score = (float) $sub->draft_grade;
            }

            return [
                'id'            => $sub->id,
                'assessmentId'  => $assessment?->id,
                'title'         => $assessment?->title ?? 'Untitled',
                'type'          => $assessment?->type ?? 'Assignment',
                'score'         => $score,
                'maxScore'      => $maxPoints,
                'submittedDate' => $sub->submitted_at?->toISOString() ?? $sub->created_at?->toISOString(),
                'state'         => $sub->state,
                'late'          => (bool) $sub->late,
                'feedback'      => $sub->feedback,
            ];
        });

        $activities = $gradebookActivities
            ->merge($submissionActivities)
            ->values()
            ->toArray();

        // ── Attendance ───────────────────────────────────────────────────────
        $attendanceRows = Attendance::where('student_id', $student->id)
            ->where('course_id', $course->id)
            ->orderByDesc('date')
            ->get(['date', 'status', 'remarks']);

        $counts = ['present' => 0, 'absent' => 0, 'late' => 0, 'excused' => 0];
        foreach ($attendanceRows as $row) {
            if (isset($counts[$row->status])) {
                $counts[$row->status]++;
            }
        }
        $total = array_sum($counts);
        $attendanceRate = $total > 0
            ? (int) round((($counts['present'] + $counts['excused']) / $total) * 100)
            : null;

        return response()->json([
            'student' => [
                'id'            => (string) $student->id,
                'name'          => $student->name,
                'email'         => $student->email,
                'studentNumber' => $student->student_number,
                'photoUrl'      => $student->photo_url,
                'gender'        => $student->gender,
                'status'        => $student->status ?? 'enrolled',
                'enrolledAt'     => $student->created_at?->toDateString(),
            ],
            'course' => [
                'id'          => (string) $course->id,
                'code'        => $course->course_code,
                'name'        => $course->course_name,
                'section'     => $course->section,
            ],
            'activities' => $activities,
            'gradebook'  => $gradebook,
            'attendance' => [
                'records' => $attendanceRows->map(fn ($row) => [
                    'date'    => $row->date instanceof \Carbon\Carbon ? $row->date->toDateString() : (string) $row->date,
                    'status'  => $row->status,
                    'remarks' => $row->remarks,
                ])->values(),
                'stats' => [
                    'present'        => $counts['present'],
                    'absent'         => $counts['absent'],
                    'late'           => $counts['late'],
                    'excused'        => $counts['excused'],
                    'total'          => $total,
                    'attendanceRate' => $attendanceRate,
                ],
            ],
        ]);
    }

    /**
     * Import students into a specific course (JSON payload).
     * Used by the Dashboard Excel import.
     */
    public function import(Request $request): JsonResponse
    {
        $data = $request->validate([
            'course_id' => ['required', 'integer', 'exists:courses,id'],
            'students' => ['required', 'array', 'min:1'],
            'students.*.student_number' => ['required', 'string', 'max:255'],
            'students.*.name' => ['required', 'string', 'max:255'],
            'students.*.email' => ['nullable', 'string', 'max:255'],
        ]);

        $course = Course::where('id', $data['course_id'])
            ->where('user_id', $request->user()->id)
            ->firstOrFail();

        $imported = 0;
        $updated = 0;

        foreach ($data['students'] as $row) {
            $student = Student::updateOrCreate(
                ['course_id' => $course->id, 'student_number' => $row['student_number']],
                ['name' => $row['name'], 'email' => $row['email'] ?? null]
            );

            if ($student->wasRecentlyCreated) {
                $imported++;
            } else {
                $updated++;
            }
        }

        return response()->json([
            'imported' => $imported,
            'updated' => $updated,
            'total' => $imported + $updated,
        ]);
    }

    /**
     * Return all students system-wide for admin pages.
     */
    public function adminIndex(Request $request): JsonResponse
    {
        if (! $request->user()->isAdmin()) {
            return response()->json([
                'message' => 'Forbidden',
            ], 403);
        }

        $rows = Student::with(['course:id,course_code,course_name,section,status'])
            ->orderBy('name')
            ->get();

        $students = $rows->map(function (Student $student) {
            $course = $student->course;
            $courseCode = (string) ($course?->course_code ?? 'N/A');
            $courseName = (string) ($course?->course_name ?? 'Unassigned Course');

            return [
                'id' => (string) $student->id,
                'name' => (string) $student->name,
                'studentId' => (string) ($student->student_number ?? $student->id),
                'email' => (string) ($student->email ?? ''),
                'gender' => $student->gender,
                'course' => $courseCode !== 'N/A' ? "{$courseName} ({$courseCode})" : $courseName,
                'section' => (string) ($course?->section ?? 'N/A'),
                'department' => $this->inferDepartmentName($course),
                'enrollmentDate' => optional($student->created_at)->toDateString(),
                'status' => ucfirst($student->status ?? 'enrolled'),
                'droppedAt' => $student->dropped_at?->toDateString(),
                'dropReason' => $student->drop_reason,
            ];
        })->values();

        return response()->json([
            'students' => $students,
            'total' => $students->count(),
        ]);
    }

    /**
     * Drop a student (mark as dropped without deleting).
     */
    public function drop(Request $request, Student $student): JsonResponse
    {
        $user = $request->user();

        // Check if user owns this student's course
        $course = $student->course;
        if (!$course || $course->user_id !== $user->id) {
            return response()->json([
                'message' => 'Unauthorized to drop this student.',
            ], 403);
        }

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:1000'],
        ]);

        $student->drop($data['reason'] ?? null);

        return response()->json([
            'message' => 'Student dropped successfully.',
            'student' => [
                'id' => $student->id,
                'name' => $student->name,
                'status' => $student->status,
                'droppedAt' => $student->dropped_at?->toISOString(),
                'dropReason' => $student->drop_reason,
            ],
        ]);
    }

    /**
     * Reinstate a dropped student.
     */
    public function reinstate(Request $request, Student $student): JsonResponse
    {
        $user = $request->user();

        // Check if user owns this student's course
        $course = $student->course;
        if (!$course || $course->user_id !== $user->id) {
            return response()->json([
                'message' => 'Unauthorized to reinstate this student.',
            ], 403);
        }

        $student->reinstate();

        return response()->json([
            'message' => 'Student reinstated successfully.',
            'student' => [
                'id' => $student->id,
                'name' => $student->name,
                'status' => $student->status,
            ],
        ]);
    }

    /**
     * Admin drop a student.
     */
    public function adminDrop(Request $request, Student $student): JsonResponse
    {
        if (! $request->user()->isAdmin()) {
            return response()->json([
                'message' => 'Forbidden',
            ], 403);
        }

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:1000'],
        ]);

        $student->drop($data['reason'] ?? null);

        return response()->json([
            'message' => 'Student dropped successfully.',
            'student' => [
                'id' => $student->id,
                'name' => $student->name,
                'status' => $student->status,
                'droppedAt' => $student->dropped_at?->toDateString(),
                'dropReason' => $student->drop_reason,
            ],
        ]);
    }

    /**
     * Admin reinstate a dropped student.
     */
    public function adminReinstate(Request $request, Student $student): JsonResponse
    {
        if (! $request->user()->isAdmin()) {
            return response()->json([
                'message' => 'Forbidden',
            ], 403);
        }

        $student->reinstate();

        return response()->json([
            'message' => 'Student reinstated successfully.',
            'student' => [
                'id' => $student->id,
                'name' => $student->name,
                'status' => $student->status,
            ],
        ]);
    }
}
