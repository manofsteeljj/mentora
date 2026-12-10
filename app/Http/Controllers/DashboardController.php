<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\Course;
use App\Models\Student;
use App\Models\Submission;
use App\Models\GradebookAssessment;
use App\Models\GradebookGrade;
use App\Models\Material;
use App\Models\Conversation;
use App\Models\User;
use Illuminate\Support\Str;

class DashboardController extends Controller
{
    private function inferDepartmentName(Course $course): string
    {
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
     * Return all dashboard data for the authenticated user.
     */
    public function index(Request $request)
    {
        $user = $request->user();

        // ── Courses ─────────────────────────────────────────
        $courses = Course::where('user_id', $user->id)
            ->withCount(['students', 'assessments', 'materials'])
            ->orderBy('course_code')
            ->get();

        $courseIds = $courses->pluck('id');

        // ── Students with grade data ────────────────────────
        // Grades come from the gradebook (the Grading page) — the same source
        // of truth the Class Record uses. Each student's standing is the DepEd
        // E-Class Record computation: per term, each component's percentage
        // score (WW / PT / ST-TE) is weighted and summed into an Initial
        // Grade, which is transmuted into a Term Grade. The Final Grade is
        // the average of all three term grades; until every term exists, the
        // most recent available term grade is the student's standing.
        $students = [];

        $assessmentCountByCourse = collect();

        if ($courseIds->isNotEmpty()) {
            $studentRows = Student::whereIn('course_id', $courseIds)
                ->select(['id', 'course_id', 'name', 'email', 'student_number'])
                ->with(['course:id,course_code,course_name,section'])
                ->get();

            $gbAssessments = GradebookAssessment::whereIn('course_id', $courseIds)
                ->get(['id', 'course_id', 'type', 'max_score', 'grading_period']);

            $gbGrades = $gbAssessments->isNotEmpty()
                ? GradebookGrade::whereIn('assessment_id', $gbAssessments->pluck('id'))
                    ->get(['assessment_id', 'student_id', 'score'])
                : collect();

            // Entered scores per student: [student_id][assessment_id] => score
            $scoresByStudent = [];
            foreach ($gbGrades as $g) {
                if ($g->score === null) continue;
                $scoresByStudent[$g->student_id][$g->assessment_id] = (float) $g->score;
            }

            // Assessments per course, flat and per grading period.
            $itemsByCourse = [];
            $itemsByCoursePeriod = [];
            foreach ($gbAssessments as $a) {
                $item = [
                    'id' => $a->id,
                    'type' => $a->type,
                    'max_score' => (float) $a->max_score,
                ];
                $itemsByCourse[$a->course_id][] = $item;
                $itemsByCoursePeriod[$a->course_id][$a->grading_period][] = $item;
            }

            $assessmentCountByCourse = collect($itemsByCourse)->map(
                fn (array $items) => count($items)
            );

            foreach ($studentRows as $s) {
                $courseItems = $itemsByCourse[$s->course_id] ?? [];
                $courseItemsByPeriod = $itemsByCoursePeriod[$s->course_id] ?? [];
                $scores = $scoresByStudent[$s->id] ?? [];

                $averageGrade = $this->computeStanding(
                    $courseItemsByPeriod,
                    $scores,
                    $this->weightsFor($s->course->course_name ?? '')
                );

                $completedAssessments = 0;
                foreach ($courseItems as $item) {
                    if (array_key_exists($item['id'], $scores)) $completedAssessments++;
                }

                $status = 'no-data';
                if ($averageGrade !== null) {
                    if ($averageGrade >= 90) $status = 'excellent';
                    elseif ($averageGrade >= 75) $status = 'good';
                    else $status = 'at-risk';
                }

                $students[] = [
                    'id' => $s->id,
                    'name' => $s->name,
                    'email' => $s->email ?? '',
                    'studentNumber' => $s->student_number,
                    'courseId' => $s->course_id,
                    'courseCode' => $s->course->course_code ?? '',
                    'courseName' => $s->course->course_name ?? '',
                    'section' => $s->course->section ?? '',
                    'averageGrade' => $averageGrade,
                    'totalAssessments' => count($courseItems),
                    'completedAssessments' => $completedAssessments,
                    'status' => $status,
                ];
            }
        }

        // ── Course summaries ────────────────────────────────
        $courseSummaries = $courses->map(function ($c) use ($students, $assessmentCountByCourse) {
            $courseStudents = collect($students)->where('courseId', $c->id);
            $graded = $courseStudents->where('status', '!=', 'no-data');
            $avgGrade = $graded->count() > 0
                ? round($graded->avg('averageGrade'))
                : 0;
            $atRisk = $graded->where('status', 'at-risk')->count();

            return [
                'id' => $c->id,
                'code' => $c->course_code,
                'name' => $c->course_name,
                'section' => $c->section ?? '',
                'room' => $c->room ?? '',
                'status' => $c->status ?? 'ACTIVE',
                'academicTerm' => $c->academic_term ?? '',
                'schoolYear'   => $c->school_year ?? '',
                'trimester'    => $c->trimester ?? '',
                'googleClassroomId' => $c->google_classroom_id,
                'studentCount' => $c->students_count,
                'assessmentCount' => (int) ($assessmentCountByCourse[$c->id] ?? 0),
                'materialCount' => $c->materials_count,
                'avgGrade' => $avgGrade,
                'atRisk' => $atRisk,
            ];
        });

        // ── Aggregate stats ─────────────────────────────────
        $totalStudents = collect($students)->count();
        $gradedStudents = collect($students)->where('status', '!=', 'no-data');
        $averageClassGrade = $gradedStudents->count() > 0
            ? round($gradedStudents->avg('averageGrade'))
            : 0;
        $topPerformers = $gradedStudents->where('averageGrade', '>=', 90)->count();
        $atRiskCount = $gradedStudents->where('averageGrade', '<', 75)->count();

        $totalMaterials = $courseIds->isNotEmpty()
            ? Material::whereIn('course_id', $courseIds)->count()
            : 0;
        $totalAssessments = $courseIds->isNotEmpty()
            ? GradebookAssessment::whereIn('course_id', $courseIds)->count()
            : 0;
        $totalConversations = Conversation::where('user_id', $user->id)->count();

        return response()->json([
            'courses' => $courseSummaries,
            'students' => $students,
            'stats' => [
                'totalCourses' => $courses->count(),
                'totalStudents' => $totalStudents,
                'averageClassGrade' => $averageClassGrade,
                'topPerformers' => $topPerformers,
                'atRiskStudents' => $atRiskCount,
                'totalMaterials' => $totalMaterials,
                'totalAssessments' => $totalAssessments,
                'totalConversations' => $totalConversations,
            ],
        ]);
    }

    /**
     * Return real, system-wide admin dashboard data.
     */
    public function adminOverview(Request $request)
    {
        $currentUser = $request->user();
        abort_if(! $currentUser->isAdmin(), 403, 'Forbidden');

        $totalStudents = Student::count();
        $totalFaculty = User::where('school_id', $currentUser->school_id)->count();
        $totalCourses = Course::count();
        $totalMaterials = Material::count();

        $activeStudentIds = Submission::distinct('student_id')->count('student_id');
        $activeCourses = Course::where('status', 'ACTIVE')->count();
        $materialsThisMonth = Material::whereMonth('created_at', now()->month)
            ->whereYear('created_at', now()->year)
            ->count();
        $newFacultyThisMonth = User::where('school_id', $currentUser->school_id)
            ->whereMonth('created_at', now()->month)
            ->whereYear('created_at', now()->year)
            ->count();

        $courseRows = Course::withCount('students')->get();
        $coursesByDepartment = $courseRows
            ->groupBy(fn (Course $course) => $this->inferDepartmentName($course))
            ->map(function ($items, $department) {
                return [
                    'department' => $department,
                    'courses' => $items->count(),
                    'students' => $items->sum('students_count'),
                ];
            })
            ->values();

        $courseEvents = Course::with('user:id,name')
            ->latest('updated_at')
            ->limit(8)
            ->get()
            ->map(function (Course $course) {
                $isUpdated = $course->updated_at && $course->created_at
                    ? $course->updated_at->gt($course->created_at)
                    : false;

                return [
                    'id' => "course-{$course->id}",
                    'action' => $isUpdated ? 'Course updated' : 'New course created',
                    'user' => $course->user->name ?? 'System',
                    'course' => trim((string) $course->course_name) !== '' ? $course->course_name : '-',
                    'time' => optional($course->updated_at ?? $course->created_at)->diffForHumans() ?? 'just now',
                    'sortAt' => $course->updated_at ?? $course->created_at,
                ];
            });

        $materialEvents = Material::with(['course:id,course_name,user_id', 'course.user:id,name'])
            ->latest('created_at')
            ->limit(8)
            ->get()
            ->map(function (Material $material) {
                return [
                    'id' => "material-{$material->id}",
                    'action' => 'Material uploaded',
                    'user' => $material->course?->user?->name ?? 'System',
                    'course' => $material->course?->course_name ?? '-',
                    'time' => optional($material->created_at)->diffForHumans() ?? 'just now',
                    'sortAt' => $material->created_at,
                ];
            });

        $facultyEvents = User::where('school_id', $currentUser->school_id)
            ->latest('created_at')
            ->limit(6)
            ->get()
            ->map(function (User $user) use ($currentUser) {
                return [
                    'id' => "faculty-{$user->id}",
                    'action' => 'New faculty member',
                    'user' => $user->name,
                    'course' => '-',
                    'time' => optional($user->created_at)->diffForHumans() ?? 'just now',
                    'sortAt' => $user->created_at,
                ];
            })
            ->reject(fn (array $event) => $currentUser && $event['user'] === $currentUser->name && $totalFaculty === 1);

        $recentActivity = collect()
            ->merge($courseEvents)
            ->merge($materialEvents)
            ->merge($facultyEvents)
            ->filter(fn (array $event) => !empty($event['sortAt']))
            ->sortByDesc('sortAt')
            ->take(5)
            ->values()
            ->map(function (array $event, int $index) {
                return [
                    'id' => $index + 1,
                    'action' => $event['action'],
                    'user' => $event['user'],
                    'course' => $event['course'],
                    'time' => $event['time'],
                ];
            });

        return response()->json([
            'stats' => [
                'totalStudents' => $totalStudents,
                'totalFaculty' => $totalFaculty,
                'totalCourses' => $totalCourses,
                'totalMaterials' => $totalMaterials,
                'activeStudents' => $activeStudentIds,
                'activeCourses' => $activeCourses,
                'materialsThisMonth' => $materialsThisMonth,
                'newFacultyThisMonth' => $newFacultyThisMonth,
            ],
            'recentActivity' => $recentActivity,
            'coursesByDepartment' => $coursesByDepartment,
        ]);
    }

    // ─────────────────────────────────────────────────────────────────────
    // DepEd E-Class Record grade computation — the same logic the Grading
    // page and Class Record use (resources/js/lib/depedGrading.js).
    // ─────────────────────────────────────────────────────────────────────

    /**
     * Component → gradebook assessment types, mirroring COMPONENT_DEFS in
     * depedGrading.js.
     */
    private const COMPONENT_TYPES = [
        'ww' => ['quiz', 'activity'],       // Written / Oral Works
        'pt' => ['project', 'assignment'],  // Product / Performance Tasks
        'qa' => ['exam'],                   // Summative Tests & Term Exams
    ];

    /**
     * DepEd transmutation table (Initial Grade lower bound → Term Grade),
     * descending — mirrors the NewTransmu named range in depedGrading.js.
     */
    private const TRANSMUTATION = [
        [99.5, 100], [97.5, 99], [96, 98], [95, 97], [94, 96], [93, 95],
        [92, 94], [91, 93], [90, 92], [89, 91], [88, 90], [87, 89],
        [86, 88], [85, 87], [84, 86], [83, 85], [82, 84], [81, 83],
        [80, 82], [79, 81], [78, 80], [77, 79], [76, 78], [75, 77],
        [73, 76], [70, 75], [68, 74], [66, 73], [64, 72], [62, 71],
        [60, 70], [58, 69], [56, 68], [54, 67], [52, 66], [50, 65],
        [48, 64], [46, 63], [43, 62], [40, 61], [0, 60],
    ];

    /**
     * Component weights per subject — mirrors getWeights() in depedGrading.js.
     */
    private function weightsFor(string $subject): array
    {
        $upper = strtoupper($subject ?? '');
        if (str_contains($upper, 'EPP') || str_contains($upper, 'TLE') || str_contains($upper, 'PANTAHANAN')) {
            return ['ww' => 0.20, 'pt' => 0.60, 'qa' => 0.20];
        }
        return ['ww' => 0.20, 'pt' => 0.50, 'qa' => 0.30];
    }

    /** Map an Initial Grade to its transmuted Term Grade. */
    private function transmute(float $initialGrade): int
    {
        foreach (self::TRANSMUTATION as [$lowerBound, $grade]) {
            if ($initialGrade >= $lowerBound) {
                return $grade;
            }
        }
        return 60;
    }

    /**
     * DepEd running grade for one student across the three terms.
     *
     * Per term: each component's percentage score is Σ entered scores ÷
     * Σ highest possible scores × 100 over ALL of that component's
     * assessments, weighted into WS; the Initial Grade is Σ WS and the
     * Term Grade is its transmutation — mirroring computeStudentGrade().
     *
     * Returns the Final Grade (average of all three term grades) when every
     * term exists, otherwise the most recent available term grade, or null
     * when no scores have been entered at all.
     *
     * @param array $assessmentsByPeriod [period][index] => ['id','type','max_score']
     * @param array $scores              [assessment_id] => score
     * @param array $weights             ['ww','pt','qa'] weights (0-1)
     */
    private function computeStanding(array $assessmentsByPeriod, array $scores, array $weights): ?int
    {
        $termGrades = [];
        foreach (['1st', '2nd', '3rd'] as $period) {
            $periodAssessments = $assessmentsByPeriod[$period] ?? [];
            if (count($periodAssessments) === 0) {
                $termGrades[$period] = null;
                continue;
            }

            $initialGrade = null;
            foreach (self::COMPONENT_TYPES as $key => $types) {
                $raw = 0.0;
                $hps = 0.0;
                $entered = 0;
                foreach ($periodAssessments as $a) {
                    if (! in_array($a['type'], $types, true)) continue;
                    $hps += $a['max_score'];
                    if (array_key_exists($a['id'], $scores)) {
                        $raw += $scores[$a['id']];
                        $entered++;
                    }
                }
                if ($entered === 0 || $hps <= 0) continue;
                $ps = round($raw / $hps * 100, 2);
                $initialGrade = ($initialGrade ?? 0) + round($ps * $weights[$key], 2);
            }

            $termGrades[$period] = $initialGrade === null ? null : $this->transmute($initialGrade);
        }

        $present = array_values(array_filter($termGrades, fn ($g) => $g !== null));
        if (count($present) === 0) return null;
        if (count($present) === 3) return (int) round(array_sum($present) / 3);
        return (int) end($present);
    }
}
