<?php

use App\Http\Controllers\ProfileController;
use App\Http\Controllers\CourseController;
use App\Http\Controllers\MaterialController;
use App\Http\Controllers\AIController;
use App\Http\Controllers\ChatController;
use App\Http\Controllers\GoogleAuthController;
use App\Http\Controllers\GoogleClassroomController;
use Illuminate\Support\Facades\Route;
use App\Http\Controllers\AssessmentController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\GradingController;
use App\Http\Controllers\GradebookController;
use App\Http\Controllers\StudentController;
use App\Http\Controllers\AttendanceController;
use App\Http\Controllers\FacultyController;
use App\Http\Controllers\LessonPlanController;
use App\Http\Controllers\LessonPlanCommentController;
use App\Http\Controllers\AdminLessonPlanController;
use App\Http\Controllers\DocumentController;
use App\Http\Controllers\OnlyofficeInsertPluginController;
use App\Http\Controllers\UserSettingsController;
use App\Http\Controllers\SchoolController;

Route::middleware(['auth'])->group(function () {
    Route::resource('courses', CourseController::class);
    Route::resource('courses.materials', MaterialController::class);
    Route::post('/materials/{material}/assessments/{assessment}/generate-questions', [AIController::class, 'generateQuestions'])->name('ai.generateQuestions');
    // Temporary: generate questions for a course using latest material
    Route::post('/courses/{course}/generate-questions', [AIController::class, 'generateForCourse'])->name('ai.generateForCourse');
});

Route::get('/', function () {
    return view('welcome');
});

Route::get('/api/schools', [SchoolController::class, 'index'])->name('api.schools.index');

Route::view('/support', 'support')->name('support');
Route::view('/terms', 'terms')->name('terms');
Route::view('/privacy', 'privacy')->name('privacy');
Route::view('/pending-approval', 'auth.pending-approval')->name('approval.pending');

// Polling endpoint — used by the pending page to check approval status in real-time.
// Identified via session (no auth required).
Route::get('/api/auth/approval-status', function (\Illuminate\Http\Request $request) {
    $userId = $request->session()->get('pending_user_id');

    if (!$userId) {
        return response()->json(['status' => 'unknown']);
    }

    $user = \App\Models\User::find($userId);

    if (!$user) {
        return response()->json(['status' => 'unknown']);
    }

    return response()->json([
        'status' => $user->status,   // pending | active | rejected
        'name'   => $user->name,
    ]);
})->name('api.approval.status');

// ── Google OAuth ────────────────────────────────────────────────
Route::get('/auth/google/redirect', [GoogleAuthController::class, 'redirect'])->name('google.redirect');
Route::get('/auth/google/callback', [GoogleAuthController::class, 'callback'])->name('google.callback');

// Show an assessment and its questions (auth required on both)
Route::middleware('auth')->group(function () {
    Route::get('/assessments/{id}', [AssessmentController::class, 'show'])->name('assessments.show');
    Route::get('/assessments/{id}/export-docx', [AssessmentController::class, 'exportDocx'])->name('assessments.export.docx');
});

Route::get('/dashboard', function () {
    return view('dashboard');
})->middleware(['auth', 'verified'])->name('dashboard');

Route::middleware('auth')->group(function () {
    Route::get('/api/csrf-token', function () {
        return response()
            ->json(['token' => csrf_token()])
            ->header('Cache-Control', 'no-store, private');
    })->name('api.csrf-token');

    Route::get('/api/settings', [UserSettingsController::class, 'show'])->name('api.settings.show');
    Route::patch('/api/settings', [UserSettingsController::class, 'update'])->name('api.settings.update');

    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');

    // AI Chat API
    Route::post('/api/chat', [ChatController::class, 'send'])->name('chat.send');
    Route::post('/api/chat/export-docx', [ChatController::class, 'exportDocx'])->name('chat.exportDocx');
    Route::get('/api/chat/conversations', [ChatController::class, 'conversations'])->name('chat.conversations');
    Route::get('/api/chat/history/{conversationId?}', [ChatController::class, 'history'])->name('chat.history');
    Route::delete('/api/chat/conversations/{conversationId}', [ChatController::class, 'deleteConversation'])->name('chat.deleteConversation');
    Route::delete('/api/chat/conversations', [ChatController::class, 'deleteAllConversations'])->name('chat.deleteAllConversations');

    // Materials API
    Route::get('/api/materials', [MaterialController::class, 'apiIndex'])->name('api.materials.index');
    Route::post('/api/materials', [MaterialController::class, 'apiStore'])->name('api.materials.store');
    Route::delete('/api/materials/{id}', [MaterialController::class, 'apiDestroy'])->name('api.materials.destroy');
    Route::get('/api/materials/{id}/download', [MaterialController::class, 'apiDownload'])->name('api.materials.download');
    Route::get('/api/courses/{courseId}/materials', [MaterialController::class, 'apiCourseMaterials'])->name('api.course.materials');

    // Courses API (for dropdowns)
    Route::get('/api/courses', function (\Illuminate\Http\Request $request) {
        return response()->json(
            \App\Models\Course::where('user_id', $request->user()->id)
                ->withCount('students')
                ->orderBy('course_code')
                ->get(['id', 'course_code', 'course_name', 'description', 'section', 'room', 'status', 'academic_term', 'school_year', 'trimester', 'google_classroom_id'])
        );
    })->name('api.courses.index');

    Route::post('/api/courses', function (\Illuminate\Http\Request $request) {
        $data = $request->validate([
            'course_code'   => ['required', 'string', 'max:50'],
            'course_name'   => ['required', 'string', 'max:255'],
            'description'   => ['nullable', 'string'],
            'academic_term' => ['nullable', 'string', 'max:255'],
            'academic_year' => ['nullable', 'string', 'max:20'],
            'school_year'   => ['nullable', 'string', 'max:20'],
            'semester'      => ['nullable', 'string', 'in:1st-semester,2nd-semester,3rd-semester,summer,1st-trimester,2nd-trimester,3rd-trimester'],
            'trimester'     => ['nullable', 'string', 'in:1st-trimester,2nd-trimester,3rd-trimester'],
            'section'       => ['nullable', 'string', 'max:100'],
        ]);

        $semesterMap = [
            '1st-semester' => '1st-trimester',
            '2nd-semester' => '2nd-trimester',
            '3rd-semester' => '3rd-trimester',
            'summer'       => '3rd-trimester',
            '1st-trimester' => '1st-trimester',
            '2nd-trimester' => '2nd-trimester',
            '3rd-trimester' => '3rd-trimester',
        ];

        $schoolYear = $data['school_year'] ?? $data['academic_year'] ?? null;
        $trimester = $data['trimester'] ?? (isset($data['semester']) ? ($semesterMap[$data['semester']] ?? null) : null);

        $academicTerm = $data['academic_term'] ?? (
            $schoolYear && $trimester
                ? sprintf('%s / %s', $schoolYear, ucfirst(str_replace('-trimester', ' Trimester', $trimester)))
                : null
        );

        $course = \App\Models\Course::create([
            'user_id'       => $request->user()->id,
            'school_id'     => $request->user()->school_id,
            'course_code'   => $data['course_code'],
            'course_name'   => $data['course_name'],
            'description'   => $data['description'] ?? null,
            'academic_term' => $academicTerm,
            'school_year'   => $schoolYear,
            'trimester'     => $trimester,
            'section'       => $data['section'] ?? null,
            'status'        => 'ACTIVE',
        ]);

        return response()->json([
            'id'                  => $course->id,
            'course_code'         => $course->course_code,
            'course_name'         => $course->course_name,
            'description'         => $course->description,
            'section'             => $course->section,
            'room'                => $course->room,
            'status'              => $course->status,
            'academic_term'       => $course->academic_term,
            'school_year'         => $course->school_year,
            'trimester'           => $course->trimester,
            'google_classroom_id' => $course->google_classroom_id,
            'students_count'      => 0,
        ], 201);
    })->name('api.courses.store');

    // Dashboard API
    Route::get('/api/dashboard', [DashboardController::class, 'index'])->name('api.dashboard');
    Route::get('/api/dashboard/admin', [DashboardController::class, 'adminOverview'])->name('api.dashboard.admin');

    // User Profile API
    Route::get('/api/user', function (\Illuminate\Http\Request $request) {
        $user = $request->user();
        return response()->json([
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $user->role,
            'school_id' => $user->school_id,
            'school' => $user->school?->only(['id', 'code', 'name']),
            'region' => $user->settings['region'] ?? '',
            'division' => $user->settings['division'] ?? '',
            'school_name' => $user->settings['school_name'] ?? $user->school?->name,
            'school_id_setting' => $user->settings['school_id'] ?? '',
            'schoolName' => $user->settings['school_name'] ?? $user->school?->name,
            'schoolId' => $user->settings['school_id'] ?? '',
            'avatar' => $user->avatar,
            'google_connected' => !empty($user->google_id),
            'email_verified_at' => $user->email_verified_at,
            'created_at' => $user->created_at,
        ]);
    })->name('api.user');

    // Google Classroom API
    Route::get('/api/google/status', [GoogleAuthController::class, 'status'])->name('google.status');
    Route::get('/api/google/classroom/courses', [GoogleClassroomController::class, 'listCourses'])->name('google.classroom.courses');
    Route::post('/api/google/classroom/import', [GoogleClassroomController::class, 'importCourses'])->name('google.classroom.import');
    Route::post('/api/google/classroom/sync', [GoogleClassroomController::class, 'sync'])->name('google.classroom.sync');
    Route::get('/api/google/classroom/sync-status', [GoogleClassroomController::class, 'syncStatus'])->name('google.classroom.syncStatus');
    Route::get('/api/google/classroom/courses/{courseId}/students', [GoogleClassroomController::class, 'listStudents'])->name('google.classroom.students');

    // Students API
    Route::get('/api/students', [StudentController::class, 'index'])->name('api.students.index');
    Route::get('/api/students/{student}/profile', [StudentController::class, 'profile'])->name('api.students.profile');
    Route::post('/api/students/{student}/drop', [StudentController::class, 'drop'])->name('api.students.drop');
    Route::post('/api/students/{student}/reinstate', [StudentController::class, 'reinstate'])->name('api.students.reinstate');
    Route::get('/api/admin/students', [StudentController::class, 'adminIndex'])->name('api.admin.students.index');
    Route::post('/api/admin/students/{student}/drop', [StudentController::class, 'adminDrop'])->name('api.admin.students.drop');
    Route::post('/api/admin/students/{student}/reinstate', [StudentController::class, 'adminReinstate'])->name('api.admin.students.reinstate');
    Route::get('/api/admin/courses', [CourseController::class, 'adminIndex'])->name('api.admin.courses.index');
    Route::get('/api/admin/materials', [MaterialController::class, 'adminIndex'])->name('api.admin.materials.index');
    Route::get('/api/admin/faculty', [FacultyController::class, 'adminIndex'])->name('api.admin.faculty.index');
    Route::get('/api/admin/faculty/pending', [FacultyController::class, 'pendingIndex'])->name('api.admin.faculty.pending');
    Route::post('/api/admin/faculty/{id}/approve', [FacultyController::class, 'approve'])->name('api.admin.faculty.approve');
    Route::post('/api/admin/faculty/{id}/reject', [FacultyController::class, 'reject'])->name('api.admin.faculty.reject');
    Route::post('/api/students/import', [StudentController::class, 'import'])->name('api.students.import');

    // Grading API
    Route::get('/api/grading/submissions', [GradingController::class, 'index'])->name('api.grading.index');
    Route::patch('/api/grading/submissions/{id}', [GradingController::class, 'update'])->name('api.grading.update');

    // Gradebook API (Grading page)
    Route::get('/api/gradebook/assessments', [GradebookController::class, 'assessmentsIndex'])->name('api.gradebook.assessments.index');
    Route::post('/api/gradebook/assessments', [GradebookController::class, 'assessmentsStore'])->name('api.gradebook.assessments.store');
    Route::delete('/api/gradebook/assessments/{assessment}', [GradebookController::class, 'assessmentsDestroy'])->name('api.gradebook.assessments.destroy');
    Route::get('/api/gradebook/grades', [GradebookController::class, 'gradesIndex'])->name('api.gradebook.grades.index');
    Route::put('/api/gradebook/grades', [GradebookController::class, 'gradesUpsert'])->name('api.gradebook.grades.upsert');

    // Lesson Plan API
    Route::get('/api/lesson-plans',                          [LessonPlanController::class, 'index'])      ->name('api.lesson-plans.index');
    Route::post('/api/lesson-plans/generate',                [LessonPlanController::class, 'generate'])   ->name('api.lesson-plans.generate');
    Route::get('/api/lesson-plans/{id}',                     [LessonPlanController::class, 'show'])       ->name('api.lesson-plans.show');
    Route::put('/api/lesson-plans/{id}',                     [LessonPlanController::class, 'update'])     ->name('api.lesson-plans.update');
    Route::post('/api/lesson-plans/{id}/submit',             [LessonPlanController::class, 'submit'])     ->name('api.lesson-plans.submit');
    Route::delete('/api/lesson-plans/{id}',                  [LessonPlanController::class, 'destroy'])    ->name('api.lesson-plans.destroy');
    Route::get('/api/lesson-plans/{id}/export-docx',         [LessonPlanController::class, 'exportDocx'])->name('api.lesson-plans.export-docx');

    // Lesson Plan Comments (owner teacher + admin reviewer)
    Route::get('/api/lesson-plans/{id}/comments',                 [LessonPlanCommentController::class, 'index'])  ->name('api.lesson-plans.comments.index');
    Route::post('/api/lesson-plans/{id}/comments',                [LessonPlanCommentController::class, 'store']) ->name('api.lesson-plans.comments.store');
    Route::delete('/api/lesson-plans/{id}/comments/{commentId}',  [LessonPlanCommentController::class, 'destroy'])->name('api.lesson-plans.comments.destroy');

    // Lesson Plan Admin Review API
    Route::get('/api/admin/lesson-plans',                          [AdminLessonPlanController::class, 'index'])           ->name('api.admin.lesson-plans.index');
    Route::get('/api/admin/lesson-plans/{id}',                     [AdminLessonPlanController::class, 'show'])            ->name('api.admin.lesson-plans.show');
    Route::post('/api/admin/lesson-plans/{id}/approve',            [AdminLessonPlanController::class, 'approve'])         ->name('api.admin.lesson-plans.approve');
    Route::post('/api/admin/lesson-plans/{id}/deny',               [AdminLessonPlanController::class, 'deny'])            ->name('api.admin.lesson-plans.deny');
    Route::post('/api/admin/lesson-plans/{id}/request-revision',   [AdminLessonPlanController::class, 'requestRevision']) ->name('api.admin.lesson-plans.request-revision');

    // ONLYOFFICE Document API
    Route::get('/api/documents/personal', [DocumentController::class, 'personalIndex'])->name('api.documents.personal.index');
    Route::post('/api/documents/personal/upload', [DocumentController::class, 'personalUpload'])->name('api.documents.personal.upload');
    Route::post('/api/documents/personal/template', [DocumentController::class, 'personalTemplate'])->name('api.documents.personal.template');
    Route::get('/api/documents/personal/{id}/editor', [DocumentController::class, 'personalEditor'])->name('api.documents.personal.editor');
    Route::get('/api/documents/personal/{id}/download', [DocumentController::class, 'personalDownload'])->name('api.documents.personal.download');
    Route::patch('/api/documents/personal/{id}', [DocumentController::class, 'personalRename'])->name('api.documents.personal.rename');
    Route::delete('/api/documents/personal/{id}', [DocumentController::class, 'personalDelete'])->name('api.documents.personal.delete');
    Route::post('/api/documents/{type}/upload',             [DocumentController::class, 'upload']) ->name('api.documents.upload');
    Route::post('/api/documents/attendance-sf2/generate',   [DocumentController::class, 'generateSf2']) ->name('api.documents.attendance-sf2.generate');
    Route::post('/api/documents/class-record-sf1/generate', [DocumentController::class, 'generateSf1']) ->name('api.documents.class-record-sf1.generate');
    Route::get('/api/documents/{type}/{id}/editor',          [DocumentController::class, 'editor'])  ->name('api.documents.editor');

    // Attendance API
    Route::get('/api/attendance/records', [AttendanceController::class, 'index'])->name('api.attendance.records');
    Route::put('/api/attendance/records', [AttendanceController::class, 'upsert'])->name('api.attendance.upsert');
    Route::post('/api/attendance/excuse-letters/{excuseLetter}/review', [AttendanceController::class, 'reviewExcuseLetter'])->name('api.attendance.reviewExcuse');
    Route::get('/api/attendance/export-sf2', [AttendanceController::class, 'exportSF2'])->name('api.attendance.export-sf2');

    // Gradebook API
    Route::get('/api/gradebook/assessments', [GradebookController::class, 'assessmentsIndex'])->name('api.gradebook.assessments.index');
    Route::post('/api/gradebook/assessments', [GradebookController::class, 'assessmentsStore'])->name('api.gradebook.assessments.store');
    Route::delete('/api/gradebook/assessments/{assessment}', [GradebookController::class, 'assessmentsDestroy'])->name('api.gradebook.assessments.destroy');
    Route::get('/api/gradebook/grades', [GradebookController::class, 'gradesIndex'])->name('api.gradebook.grades.index');
    Route::put('/api/gradebook/grades', [GradebookController::class, 'gradesUpsert'])->name('api.gradebook.grades.upsert');
    Route::get('/api/gradebook/export-sf1', [GradebookController::class, 'exportSF1'])->name('api.gradebook.export-sf1');
});

require __DIR__.'/auth.php';

// ONLYOFFICE callback — called by the ONLYOFFICE server, no user session
Route::post('/api/documents/onlyoffice/callback', [DocumentController::class, 'callback'])
    ->name('api.documents.callback');

// ONLYOFFICE content download — accessed by ONLYOFFICE server using short-lived JWT query token
Route::get('/api/documents/personal/{id}/content', [DocumentController::class, 'personalContent'])
    ->name('api.documents.personal.content');

Route::get('/api/documents/{type}/{id}/content', [DocumentController::class, 'content'])
    ->name('api.documents.content');

// ONLYOFFICE "insert bridge" plugin — fetched by the editor iframe (cross-origin, no session)
Route::get('/plugins/mentora-insert/config.json', [OnlyofficeInsertPluginController::class, 'config'])
    ->name('plugins.onlyoffice-insert.config');
Route::get('/plugins/mentora-insert/index.html', [OnlyofficeInsertPluginController::class, 'page'])
    ->name('plugins.onlyoffice-insert.page');
