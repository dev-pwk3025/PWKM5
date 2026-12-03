import {
  SESSION_WEEKS,
  formatThaiShortLabel,
  type Assignment,
  type AttendanceRecord,
  type SessionWeek,
  type Student,
  type Submission,
  getBangkokNowInfo,
} from '../shared/classroomData';
import {
  fetchClassroomFromAppsScript,
  fileToBase64,
  postToAppsScript,
} from './appsScriptClassroom';
import {
  type WorkspaceMetadata,
  buildDefaultAttendanceMap,
  submitStudentSelfCheckIn as oauthSelfCheckIn,
  submitStudentWorksheet as oauthSubmitWorksheet,
  teacherBulkSetWeekAttendance as oauthBulkSetWeekAttendance,
  teacherClearAttendance as oauthClearAttendance,
  teacherCreateAssignment as oauthCreateAssignment,
  teacherDeleteStudent as oauthDeleteStudent,
  teacherGradeSubmission as oauthGradeSubmission,
  teacherReplaceAllStudents as oauthReplaceAllStudents,
  teacherSaveStudent as oauthSaveStudent,
  teacherSaveWeeks as oauthSaveWeeks,
  teacherSetAttendance as oauthSetAttendance,
} from './googleWorkspaceClassroom';

export type ClassroomConnectionContext =
  | {
      mode: 'apps_script';
      appsScriptUrl: string;
      teacherPin: string | null;
      workspace: WorkspaceMetadata;
    }
  | {
      mode: 'oauth';
      workspace: WorkspaceMetadata;
    };

export async function loadAppsScriptWorkspace(gasUrl: string): Promise<{
  workspace: WorkspaceMetadata;
  hasTeacherPin: boolean;
  students: Student[];
  weeks: SessionWeek[];
  assignments: Assignment[];
  attendance: Record<string, AttendanceRecord>;
  submissions: Record<string, Submission>;
}> {
  const data = await fetchClassroomFromAppsScript(gasUrl);
  const mergedAttendance = buildDefaultAttendanceMap(data.students);
  for (const [k, v] of Object.entries(data.attendance)) {
    mergedAttendance[k] = v;
  }

  const weeksMap = new Map<number, SessionWeek>();
  for (const w of SESSION_WEEKS) {
    weeksMap.set(w.week, w);
  }
  for (const rawWeek of data.weeks ?? []) {
    if (rawWeek && rawWeek.week && rawWeek.date) {
      weeksMap.set(rawWeek.week, {
        week: Number(rawWeek.week),
        date: String(rawWeek.date).trim(),
        thaiLabel: formatThaiShortLabel(String(rawWeek.date).trim()),
        isFreeCredit: Boolean(rawWeek.isFreeCredit),
        topic: String(rawWeek.topic || `สัปดาห์ที่ ${rawWeek.week}`),
        startTime: String(rawWeek.startTime || '14:55').trim() || '14:55',
        endTime: String(rawWeek.endTime || '15:50').trim() || '15:50',
      });
    }
  }
  const weeks = Array.from(weeksMap.values()).sort((a, b) => a.week - b.week);

  return {
    workspace: {
      spreadsheetId: data.spreadsheetId,
      spreadsheetTitle: data.spreadsheetTitle,
      spreadsheetUrl: data.spreadsheetUrl,
      driveFolderId: data.driveFolderId,
      driveFolderUrl: data.driveFolderUrl,
      sheetIds: {},
      isSheetOwner: false,
    },
    hasTeacherPin: data.hasTeacherPin,
    students: data.students,
    weeks,
    assignments: data.assignments,
    attendance: mergedAttendance,
    submissions: data.submissions,
  };
}

export async function verifyAppsScriptTeacherPin(
  gasUrl: string,
  pin: string
): Promise<string> {
  const res = await postToAppsScript<{ ok: boolean; error?: string; message?: string }>(gasUrl, {
    action: 'setupOrVerifyTeacher',
    pin,
  });
  return res.message || 'เข้าสู่โหมดครูผู้สอนเรียบร้อยแล้ว';
}

export async function saveStudentAction(
  ctx: ClassroomConnectionContext,
  currentStudents: Student[],
  student: Student,
  previousId?: string
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthSaveStudent(ctx.workspace.spreadsheetId, currentStudents, student, previousId);
    return;
  }

  const cleanId = student.id.trim();
  if (!/^[a-zA-Z0-9_-]{1,20}$/.test(cleanId)) {
    throw new Error('รหัสนักเรียนต้องเป็นตัวเลขหรือตัวอักษรภาษาอังกฤษ 1–20 ตัว');
  }
  const cleanName = student.name.trim().slice(0, 160);
  if (!cleanName) throw new Error('กรุณากรอกชื่อ-สกุลนักเรียน');

  const payload: Student = {
    order: Math.max(1, Math.round(Number(student.order) || 1)),
    id: cleanId,
    name: cleanName,
    grade: student.grade.trim().slice(0, 20) || 'ม.5',
    room: student.room.trim().slice(0, 20) || '1',
    number: Math.max(1, Math.round(Number(student.number) || 1)),
  };

  const targetMatchId = previousId ?? payload.id;
  const nextList = currentStudents.filter((s) => s.id !== targetMatchId && s.id !== payload.id);
  nextList.push(payload);
  nextList.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'saveStudent',
    teacherPin: ctx.teacherPin,
    students: nextList,
  });
}

export async function deleteStudentAction(
  ctx: ClassroomConnectionContext,
  currentStudents: Student[],
  studentId: string
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthDeleteStudent(ctx.workspace.spreadsheetId, currentStudents, studentId);
    return;
  }

  const nextList = currentStudents
    .filter((s) => s.id !== studentId)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'saveStudent',
    teacherPin: ctx.teacherPin,
    students: nextList,
  });
}

export async function replaceAllStudentsAction(
  ctx: ClassroomConnectionContext,
  nextStudents: Student[]
): Promise<void> {
  const sorted = [...nextStudents].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (ctx.mode === 'oauth') {
    await oauthReplaceAllStudents(ctx.workspace.spreadsheetId, sorted);
    return;
  }
  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'saveStudent',
    teacherPin: ctx.teacherPin,
    students: sorted,
  });
}

export async function saveWeeksAction(
  ctx: ClassroomConnectionContext,
  weeksList: SessionWeek[]
): Promise<void> {
  const sorted = [...weeksList].sort((a, b) => a.week - b.week);
  if (ctx.mode === 'oauth') {
    await oauthSaveWeeks(ctx.workspace.spreadsheetId, sorted);
    return;
  }
  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'saveWeeks',
    teacherPin: ctx.teacherPin,
    weeks: sorted,
  });
}

export async function selfCheckInAction(
  ctx: ClassroomConnectionContext,
  studentId: string,
  studentsList: Student[],
  weeksList: SessionWeek[] = SESSION_WEEKS
): Promise<string> {
  if (ctx.mode === 'oauth') {
    return oauthSelfCheckIn(ctx.workspace.spreadsheetId, studentId, studentsList, weeksList);
  }

  const student = studentsList.find((s) => s.id === studentId);
  if (!student) throw new Error('ไม่พบข้อมูลนักเรียนที่เลือก');
  const nowInfo = getBangkokNowInfo(new Date(), weeksList);
  if (!nowInfo.currentWeek) {
    throw new Error(
      `ไม่สามารถเช็คชื่อได้: วันนี้${nowInfo.weekdayThai} ยังไม่ได้กำหนดเป็นวันเช็คชื่อในตาราง 20 สัปดาห์`
    );
  }
  if (nowInfo.currentWeek.isFreeCredit) {
    return `สัปดาห์ที่ ${nowInfo.currentWeek.week} (${nowInfo.currentWeek.thaiLabel}) บันทึกมาเรียนฟรีทุกคนแล้ว`;
  }
  if (!nowInfo.isWithinCheckinWindow) {
    const startLabel = nowInfo.currentWeek.startTime || '14:55';
    const endLabel = nowInfo.currentWeek.endTime || '15:50';
    throw new Error(
      `อยู่นอกเวลาเช็คชื่อ (${nowInfo.timeHHMM} น.) — เช็คชื่อได้เฉพาะ ${startLabel} – ${endLabel} น.`
    );
  }

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'checkin',
    studentId: student.id,
  });
  return `เช็คชื่อสำเร็จ! ${student.name} บันทึกลง Google Sheets แล้ว (สัปดาห์ที่ ${nowInfo.currentWeek.week} เวลา ${nowInfo.timeHHMM} น.)`;
}

export async function setAttendanceAction(
  ctx: ClassroomConnectionContext,
  studentId: string,
  week: number,
  status: 'present' | 'absent'
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthSetAttendance(ctx.workspace.spreadsheetId, studentId, week, status);
    return;
  }
  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'setAttendance',
    teacherPin: ctx.teacherPin,
    studentId,
    week,
    status,
  });
}

export async function clearAttendanceAction(
  ctx: ClassroomConnectionContext,
  studentId: string,
  week: number
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthClearAttendance(
      ctx.workspace.spreadsheetId,
      ctx.workspace.sheetIds['Attendance'],
      studentId,
      week
    );
    return;
  }
  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'clearAttendance',
    teacherPin: ctx.teacherPin,
    studentId,
    week,
  });
}

export async function bulkSetAttendanceAction(
  ctx: ClassroomConnectionContext,
  currentAttendance: Record<string, AttendanceRecord>,
  studentsList: Student[],
  week: number,
  status: 'present' | 'absent'
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthBulkSetWeekAttendance(
      ctx.workspace.spreadsheetId,
      currentAttendance,
      studentsList,
      week,
      status
    );
    return;
  }

  const nextMap: Record<string, AttendanceRecord> = { ...currentAttendance };
  const nowIso = new Date().toISOString();
  for (const s of studentsList) {
    nextMap[`${s.id}_${week}`] = {
      studentId: s.id,
      week,
      status,
      source: 'teacher',
      checkedAt: nowIso,
    };
  }
  const records = Object.values(nextMap).sort(
    (a, b) => a.week - b.week || a.studentId.localeCompare(b.studentId)
  );
  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'bulkAttendance',
    teacherPin: ctx.teacherPin,
    records,
  });
}

export async function submitWorksheetAction(
  ctx: ClassroomConnectionContext,
  params: {
    studentId: string;
    studentsList: Student[];
    assignment: Assignment;
    answers: Record<string, string>;
    promptText: string;
    imageFile: File | null;
    existingSubmission?: Submission;
  }
): Promise<string> {
  if (ctx.mode === 'oauth') {
    return oauthSubmitWorksheet({
      spreadsheetId: ctx.workspace.spreadsheetId,
      driveFolderId: ctx.workspace.driveFolderId,
      ...params,
    });
  }

  const { studentId, studentsList, assignment, answers, promptText, imageFile, existingSubmission } =
    params;
  const student = studentsList.find((s) => s.id === studentId);
  if (!student) throw new Error('กรุณาเลือกชื่อนักเรียนก่อนส่งงาน');

  let imageBase64: string | null = null;
  let imageMimeType: string | null = null;
  if (imageFile) {
    const encoded = await fileToBase64(imageFile);
    imageBase64 = encoded.base64;
    imageMimeType = encoded.mimeType;
  }

  if (!imageBase64 && !existingSubmission?.imageUrl) {
    throw new Error('กรุณาแนบไฟล์ภาพผลงานก่อนกดส่งใบงาน');
  }

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'submitWorksheet',
    studentId: student.id,
    assignmentId: assignment.id,
    answers,
    promptText: promptText.trim().slice(0, 4000),
    imageBase64,
    imageMimeType,
    imageOriginalName: imageFile?.name ?? existingSubmission?.imageOriginalName ?? '',
    existingImageUrl: existingSubmission?.imageUrl ?? '',
    existingDriveFileId: existingSubmission?.driveFileId ?? '',
    existingScore: existingSubmission?.score ?? null,
    existingFeedback: existingSubmission?.feedback ?? '',
    existingGradedAt: existingSubmission?.gradedAt ?? '',
  });

  return `ส่ง${assignment.title} ไปยัง Google Drive และ Google Sheets เรียบร้อยแล้ว`;
}

export async function gradeSubmissionAction(
  ctx: ClassroomConnectionContext,
  params: {
    assignment: Assignment;
    studentId: string;
    score: number | null;
    feedback: string;
    existingSubmission?: Submission;
  }
): Promise<void> {
  if (ctx.mode === 'oauth') {
    await oauthGradeSubmission({
      spreadsheetId: ctx.workspace.spreadsheetId,
      ...params,
    });
    return;
  }

  const { assignment, studentId, score, feedback, existingSubmission } = params;
  if (score !== null && (!Number.isFinite(score) || score < 0 || score > assignment.maxScore)) {
    throw new Error(`คะแนนต้องอยู่ระหว่าง 0 ถึง ${assignment.maxScore}`);
  }

  const nowIso = new Date().toISOString();
  const submission: Submission = existingSubmission
    ? {
        ...existingSubmission,
        score,
        feedback: feedback.trim().slice(0, 1000),
        gradedAt: nowIso,
      }
    : {
        id: `${assignment.id}_${studentId}`,
        assignmentId: assignment.id,
        studentId,
        answers: {},
        promptText: '',
        imageUrl: null,
        driveFileId: null,
        imageOriginalName: null,
        score,
        feedback: feedback.trim().slice(0, 1000),
        submittedAt: nowIso,
        gradedAt: nowIso,
      };

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'gradeSubmission',
    teacherPin: ctx.teacherPin,
    submission,
  });
}

export async function createAssignmentAction(
  ctx: ClassroomConnectionContext,
  params: {
    nextOrder: number;
    title: string;
    subtitle: string;
    mission: string;
    samplePrompt: string;
    maxScore: number;
  }
): Promise<Assignment> {
  if (ctx.mode === 'oauth') {
    return oauthCreateAssignment({
      spreadsheetId: ctx.workspace.spreadsheetId,
      ...params,
    });
  }

  const id = `worksheet-${Date.now()}`;
  const assignment: Assignment = {
    id,
    order: params.nextOrder,
    title: params.title.trim().slice(0, 180),
    subtitle: params.subtitle.trim().slice(0, 240) || 'ภารกิจมอบหมายเพิ่มเติมแบบเรียลไทม์',
    mission: params.mission.trim().slice(0, 1500),
    description: params.mission.trim().slice(0, 1500),
    ...(params.samplePrompt.trim()
      ? { samplePrompt: params.samplePrompt.trim().slice(0, 1500) }
      : {}),
    fields: [
      {
        key: 'notes',
        label: 'คำอธิบายผลงาน / แนวคิด',
        placeholder: 'อธิบายแนวคิดหรือขั้นตอนการสร้างภาพของนักเรียน',
        multiline: true,
      },
    ],
    maxScore: Math.round(params.maxScore),
    isPublished: true,
    createdAt: new Date().toISOString(),
  };

  await postToAppsScript(ctx.appsScriptUrl, {
    action: 'createAssignment',
    teacherPin: ctx.teacherPin,
    assignment,
  });
  return assignment;
}
