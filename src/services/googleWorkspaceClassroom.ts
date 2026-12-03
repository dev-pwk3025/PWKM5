import {
  INITIAL_ASSIGNMENTS,
  SESSION_WEEKS,
  STUDENTS,
  formatThaiShortLabel,
  getBangkokNowInfo,
  type Assignment,
  type AttendanceRecord,
  type SessionWeek,
  type Student,
  type Submission,
} from '../shared/classroomData';
import { clearCachedAccessToken, getAccessToken } from './googleAuth';

export const TEACHER_EMAILS = new Set(['aek-apisit@pwk.ac.th']);

export const DEFAULT_SPREADSHEET_NAME = 'AI Creative Classroom - ชุมนุมสื่อสร้างสรรค์ ม.5';
export const DEFAULT_DRIVE_FOLDER_NAME = 'AI Creative Classroom - ผลงานนักเรียน';

const STORAGE_KEY_SHEET_ID = 'ai_classroom_google_sheet_id';
const STORAGE_KEY_FOLDER_ID = 'ai_classroom_google_folder_id';

const TAB_STUDENTS = 'Students';
const TAB_ATTENDANCE = 'Attendance';
const TAB_ASSIGNMENTS = 'Assignments';
const TAB_SUBMISSIONS = 'Submissions';
const TAB_WEEKS = 'Weeks';

const STUDENTS_HEADERS = ['order', 'id', 'name', 'grade', 'room', 'number'];
const ATTENDANCE_HEADERS = ['key', 'studentId', 'week', 'status', 'checkedAt', 'source'];
const ASSIGNMENTS_HEADERS = [
  'id',
  'order',
  'title',
  'subtitle',
  'mission',
  'description',
  'stepsJson',
  'samplePrompt',
  'sampleImageUrl',
  'topicOptionsJson',
  'fieldsJson',
  'maxScore',
  'isPublished',
  'createdAt',
];
const SUBMISSIONS_HEADERS = [
  'id',
  'assignmentId',
  'studentId',
  'answersJson',
  'promptText',
  'imageUrl',
  'driveFileId',
  'imageOriginalName',
  'score',
  'feedback',
  'submittedAt',
  'gradedAt',
];
const WEEKS_HEADERS = ['week', 'date', 'isFreeCredit', 'topic', 'startTime', 'endTime'];

export class WorkspaceAuthRequiredError extends Error {
  constructor(message = 'กรุณาเข้าสู่ระบบด้วย Google เพื่อเชื่อมต่อ Google Sheets และ Google Drive') {
    super(message);
    this.name = 'WorkspaceAuthRequiredError';
  }
}

export interface WorkspaceMetadata {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  driveFolderId: string | null;
  driveFolderUrl: string | null;
  sheetIds: Record<string, number>;
  isSheetOwner: boolean;
}

export interface ClassroomSheetSnapshot {
  students: Student[];
  weeks: SessionWeek[];
  assignments: Assignment[];
  attendance: Record<string, AttendanceRecord>;
  submissions: Record<string, Submission>;
}

export function isTeacherUser(email: string | null | undefined, isSheetOwner = false): boolean {
  if (!email) return false;
  return TEACHER_EMAILS.has(email.toLowerCase()) || isSheetOwner;
}

export function buildDefaultAttendanceMap(
  studentsList: Student[] = STUDENTS
): Record<string, AttendanceRecord> {
  const map: Record<string, AttendanceRecord> = {};
  for (const week of SESSION_WEEKS) {
    if (week.isFreeCredit) {
      for (const student of studentsList) {
        map[`${student.id}_${week.week}`] = {
          studentId: student.id,
          week: week.week,
          status: 'present',
          checkedAt: `${week.date}T15:00:00+07:00`,
          source: 'free_credit',
        };
      }
    }
  }
  return map;
}

export function extractSpreadsheetIdFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(trimmed);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{15,120}$/.test(trimmed)) return trimmed;
  return null;
}

export function getStoredSpreadsheetId(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('sheetId');
    if (fromQuery && /^[a-zA-Z0-9-_]{15,120}$/.test(fromQuery)) {
      localStorage.setItem(STORAGE_KEY_SHEET_ID, fromQuery);
      return fromQuery;
    }
    return localStorage.getItem(STORAGE_KEY_SHEET_ID);
  } catch {
    return null;
  }
}

export function saveStoredSpreadsheetId(sheetId: string | null): void {
  try {
    if (sheetId) {
      localStorage.setItem(STORAGE_KEY_SHEET_ID, sheetId);
    } else {
      localStorage.removeItem(STORAGE_KEY_SHEET_ID);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function saveStoredDriveFolderId(folderId: string | null): void {
  try {
    if (folderId) {
      localStorage.setItem(STORAGE_KEY_FOLDER_ID, folderId);
    } else {
      localStorage.removeItem(STORAGE_KEY_FOLDER_ID);
    }
  } catch {
    // ignore
  }
}

async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new WorkspaceAuthRequiredError();
  }
  return token;
}

async function googleFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await requireToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearCachedAccessToken();
    throw new WorkspaceAuthRequiredError(
      'สิทธิ์เชื่อมต่อ Google หมดอายุ กรุณากด "Sign in with Google" เพื่อเชื่อมต่อใหม่'
    );
  }
  return res;
}

async function parseGoogleJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const apiMsg =
      (parsed as { error?: { message?: string } })?.error?.message ||
      text ||
      fallbackMessage;
    throw new Error(`${fallbackMessage}: ${apiMsg}`);
  }
  return parsed as T;
}

interface RawSpreadsheetMeta {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
}

async function fetchSpreadsheetMeta(spreadsheetId: string): Promise<RawSpreadsheetMeta> {
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)`
  );
  return parseGoogleJson<RawSpreadsheetMeta>(res, 'ไม่สามารถอ่านข้อมูล Google Sheet ได้');
}

async function checkDriveOwnership(fileId: string): Promise<{ isOwner: boolean; webViewLink?: string }> {
  try {
    const res = await googleFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?fields=id,ownedByMe,webViewLink`
    );
    if (!res.ok) return { isOwner: false };
    const data = (await res.json()) as { ownedByMe?: boolean; webViewLink?: string };
    return { isOwner: Boolean(data.ownedByMe), webViewLink: data.webViewLink };
  } catch {
    return { isOwner: false };
  }
}

function studentToRow(s: Student): (string | number)[] {
  return [s.order, s.id, s.name, s.grade, s.room, s.number];
}

function rowToStudent(row: string[], idx: number): Student | null {
  const id = String(row[1] ?? '').trim();
  const name = String(row[2] ?? '').trim();
  if (!id || !name) return null;
  return {
    order: Number(row[0]) || idx + 1,
    id,
    name,
    grade: String(row[3] ?? 'ม.5').trim() || 'ม.5',
    room: String(row[4] ?? '').trim(),
    number: Number(row[5]) || 1,
  };
}

function attendanceToRow(rec: AttendanceRecord): (string | number)[] {
  return [
    `${rec.studentId}_${rec.week}`,
    rec.studentId,
    rec.week,
    rec.status,
    rec.checkedAt ?? '',
    rec.source,
  ];
}

function rowToAttendance(row: string[]): AttendanceRecord | null {
  const studentId = String(row[1] ?? '').trim();
  const week = Number(row[2]);
  const rawStatus = String(row[3] ?? '').trim();
  if (!studentId || !Number.isFinite(week) || (rawStatus !== 'present' && rawStatus !== 'absent')) {
    return null;
  }
  const rawSource = String(row[5] ?? 'teacher').trim();
  const source: AttendanceRecord['source'] =
    rawSource === 'free_credit' || rawSource === 'self_checkin' ? rawSource : 'teacher';
  return {
    studentId,
    week,
    status: rawStatus,
    checkedAt: row[4] ? String(row[4]) : null,
    source,
  };
}

function assignmentToRow(a: Assignment): (string | number | boolean)[] {
  return [
    a.id,
    a.order,
    a.title,
    a.subtitle,
    a.mission,
    a.description,
    JSON.stringify(a.steps ?? []),
    a.samplePrompt ?? '',
    a.sampleImageUrl ?? '',
    JSON.stringify(a.topicOptions ?? []),
    JSON.stringify(a.fields ?? []),
    a.maxScore,
    a.isPublished ? 'TRUE' : 'FALSE',
    a.createdAt,
  ];
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToAssignment(row: string[], idx: number): Assignment | null {
  const id = String(row[0] ?? '').trim();
  const title = String(row[2] ?? '').trim();
  if (!id || !title) return null;
  const steps = safeJsonParse<string[]>(row[6], []);
  const topicOptions = safeJsonParse<string[]>(row[9], []);
  const fields = safeJsonParse<Assignment['fields']>(row[10], []);
  const publishedRaw = String(row[12] ?? 'TRUE').trim().toUpperCase();

  return {
    id,
    order: Number(row[1]) || idx + 1,
    title,
    subtitle: String(row[3] ?? ''),
    mission: String(row[4] ?? ''),
    description: String(row[5] ?? ''),
    ...(steps.length > 0 ? { steps } : {}),
    ...(row[7] ? { samplePrompt: String(row[7]) } : {}),
    ...(row[8] ? { sampleImageUrl: String(row[8]) } : {}),
    ...(topicOptions.length > 0 ? { topicOptions } : {}),
    fields,
    maxScore: Number(row[11]) || 20,
    isPublished: publishedRaw !== 'FALSE' && publishedRaw !== '0',
    createdAt: String(row[13] ?? new Date().toISOString()),
  };
}

function submissionToRow(sub: Submission): (string | number)[] {
  return [
    sub.id,
    sub.assignmentId,
    sub.studentId,
    JSON.stringify(sub.answers ?? {}),
    sub.promptText ?? '',
    sub.imageUrl ?? '',
    sub.driveFileId ?? '',
    sub.imageOriginalName ?? '',
    sub.score !== null && sub.score !== undefined ? sub.score : '',
    sub.feedback ?? '',
    sub.submittedAt,
    sub.gradedAt ?? '',
  ];
}

function rowToSubmission(row: string[]): Submission | null {
  const id = String(row[0] ?? '').trim();
  const assignmentId = String(row[1] ?? '').trim();
  const studentId = String(row[2] ?? '').trim();
  if (!id || !assignmentId || !studentId) return null;

  const rawScore = row[8];
  const parsedScore =
    rawScore !== undefined && rawScore !== null && String(rawScore).trim() !== ''
      ? Number(rawScore)
      : null;

  return {
    id,
    assignmentId,
    studentId,
    answers: safeJsonParse<Record<string, string>>(row[3], {}),
    promptText: String(row[4] ?? ''),
    imageUrl: row[5] ? String(row[5]) : null,
    driveFileId: row[6] ? String(row[6]) : null,
    imageOriginalName: row[7] ? String(row[7]) : null,
    score: parsedScore !== null && Number.isFinite(parsedScore) ? parsedScore : null,
    feedback: String(row[9] ?? ''),
    submittedAt: String(row[10] ?? new Date().toISOString()),
    gradedAt: row[11] ? String(row[11]) : null,
  };
}

function weekToRow(w: SessionWeek): (string | number | boolean)[] {
  return [
    w.week,
    w.date,
    w.isFreeCredit ? 'TRUE' : 'FALSE',
    w.topic,
    w.startTime || '14:55',
    w.endTime || '15:50',
  ];
}

function rowToWeek(row: string[]): SessionWeek | null {
  const weekNum = Number(row[0]);
  const dateStr = String(row[1] ?? '').trim();
  if (!Number.isFinite(weekNum) || weekNum < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const freeRaw = String(row[2] ?? 'FALSE').trim().toUpperCase();
  const topic = String(row[3] ?? '').trim() || `สัปดาห์ที่ ${weekNum}`;
  const startTime = String(row[4] ?? '14:55').trim() || '14:55';
  const endTime = String(row[5] ?? '15:50').trim() || '15:50';
  return {
    week: weekNum,
    date: dateStr,
    thaiLabel: formatThaiShortLabel(dateStr),
    isFreeCredit: freeRaw === 'TRUE' || freeRaw === '1',
    topic,
    startTime,
    endTime,
  };
}

export async function ensureClassroomDriveFolder(): Promise<{
  folderId: string;
  folderUrl: string;
}> {
  const cachedFolderId = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY_FOLDER_ID);
    } catch {
      return null;
    }
  })();

  if (cachedFolderId) {
    try {
      const checkRes = await googleFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          cachedFolderId
        )}?fields=id,trashed,webViewLink`
      );
      if (checkRes.ok) {
        const info = (await checkRes.json()) as {
          id: string;
          trashed?: boolean;
          webViewLink?: string;
        };
        if (!info.trashed) {
          return {
            folderId: info.id,
            folderUrl: info.webViewLink || `https://drive.google.com/drive/folders/${info.id}`,
          };
        }
      }
    } catch {
      // Create or find a fresh folder if cached folder isn't accessible
    }
  }

  const query = `name='${DEFAULT_DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const searchRes = await googleFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query
    )}&fields=files(id,name,webViewLink)&pageSize=5`
  );
  const searchData = await parseGoogleJson<{
    files?: Array<{ id: string; webViewLink?: string }>;
  }>(searchRes, 'ไม่สามารถค้นหาโฟลเดอร์ใน Google Drive ได้');

  const existing = searchData.files?.[0];
  if (existing) {
    saveStoredDriveFolderId(existing.id);
    return {
      folderId: existing.id,
      folderUrl: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await googleFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,webViewLink',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DEFAULT_DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  const created = await parseGoogleJson<{ id: string; webViewLink?: string }>(
    createRes,
    'ไม่สามารถสร้างโฟลเดอร์ใน Google Drive ได้'
  );
  saveStoredDriveFolderId(created.id);
  return {
    folderId: created.id,
    folderUrl: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

async function ensureRequiredTabsAndSeed(meta: RawSpreadsheetMeta): Promise<Record<string, number>> {
  const sheetIds: Record<string, number> = {};
  for (const s of meta.sheets ?? []) {
    if (s.properties?.title && typeof s.properties.sheetId === 'number') {
      sheetIds[s.properties.title] = s.properties.sheetId;
    }
  }

  const requiredTabs = [TAB_STUDENTS, TAB_ATTENDANCE, TAB_ASSIGNMENTS, TAB_SUBMISSIONS, TAB_WEEKS];
  const missingTabs = requiredTabs.filter((tab) => !(tab in sheetIds));

  if (missingTabs.length > 0) {
    const batchRes = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        meta.spreadsheetId
      )}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      }
    );
    const batchData = await parseGoogleJson<{
      replies?: Array<{ addSheet?: { properties?: { sheetId?: number; title?: string } } }>;
    }>(batchRes, 'ไม่สามารถสร้างแท็บข้อมูลใน Google Sheet ได้');

    for (const reply of batchData.replies ?? []) {
      const props = reply.addSheet?.properties;
      if (props?.title && typeof props.sheetId === 'number') {
        sheetIds[props.title] = props.sheetId;
      }
    }
  }

  // Check existing header/data rows to initialize empty tabs cleanly
  const checkRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      meta.spreadsheetId
    )}/values:batchGet?ranges=${TAB_STUDENTS}!A1:F2&ranges=${TAB_ATTENDANCE}!A1:F2&ranges=${TAB_ASSIGNMENTS}!A1:N2&ranges=${TAB_SUBMISSIONS}!A1:L2&ranges=${TAB_WEEKS}!A1:F2`
  );
  const checkData = await parseGoogleJson<{
    valueRanges?: Array<{ range?: string; values?: string[][] }>;
  }>(checkRes, 'ไม่สามารถตรวจสอบโครงสร้างแท็บใน Google Sheet ได้');

  const vr = checkData.valueRanges ?? [];
  const studentsHasData = (vr[0]?.values?.length ?? 0) > 0;
  const attendanceHasData = (vr[1]?.values?.length ?? 0) > 0;
  const assignmentsHasData = (vr[2]?.values?.length ?? 0) > 0;
  const submissionsHasData = (vr[3]?.values?.length ?? 0) > 0;
  const weeksHasData = (vr[4]?.values?.length ?? 0) > 0;

  const updates: Array<{ range: string; values: (string | number | boolean)[][] }> = [];

  if (!studentsHasData) {
    updates.push({
      range: `${TAB_STUDENTS}!A1:F${STUDENTS.length + 1}`,
      values: [STUDENTS_HEADERS, ...STUDENTS.map(studentToRow)],
    });
  }
  if (!attendanceHasData) {
    const defaultAttendance = Object.values(buildDefaultAttendanceMap(STUDENTS));
    updates.push({
      range: `${TAB_ATTENDANCE}!A1:F${defaultAttendance.length + 1}`,
      values: [ATTENDANCE_HEADERS, ...defaultAttendance.map(attendanceToRow)],
    });
  }
  if (!assignmentsHasData) {
    updates.push({
      range: `${TAB_ASSIGNMENTS}!A1:N${INITIAL_ASSIGNMENTS.length + 1}`,
      values: [ASSIGNMENTS_HEADERS, ...INITIAL_ASSIGNMENTS.map(assignmentToRow)],
    });
  }
  if (!submissionsHasData) {
    updates.push({
      range: `${TAB_SUBMISSIONS}!A1:L1`,
      values: [SUBMISSIONS_HEADERS],
    });
  }
  if (!weeksHasData) {
    updates.push({
      range: `${TAB_WEEKS}!A1:F${SESSION_WEEKS.length + 1}`,
      values: [WEEKS_HEADERS, ...SESSION_WEEKS.map(weekToRow)],
    });
  }

  if (updates.length > 0) {
    const writeRes = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        meta.spreadsheetId
      )}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: updates,
        }),
      }
    );
    await parseGoogleJson(writeRes, 'ไม่สามารถบันทึกข้อมูลเริ่มต้นลง Google Sheet ได้');
  }

  return sheetIds;
}

export async function createNewClassroomSpreadsheet(): Promise<WorkspaceMetadata> {
  const createRes = await googleFetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: DEFAULT_SPREADSHEET_NAME },
      sheets: [
        { properties: { title: TAB_STUDENTS } },
        { properties: { title: TAB_ATTENDANCE } },
        { properties: { title: TAB_ASSIGNMENTS } },
        { properties: { title: TAB_SUBMISSIONS } },
        { properties: { title: TAB_WEEKS } },
      ],
    }),
  });

  const created = await parseGoogleJson<RawSpreadsheetMeta>(
    createRes,
    'ไม่สามารถสร้างไฟล์ Google Sheet ใหม่ได้'
  );

  saveStoredSpreadsheetId(created.spreadsheetId);
  const sheetIds = await ensureRequiredTabsAndSeed(created);

  let folderInfo: { folderId: string; folderUrl: string } | null = null;
  try {
    folderInfo = await ensureClassroomDriveFolder();
  } catch {
    folderInfo = null;
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetTitle: created.properties?.title || DEFAULT_SPREADSHEET_NAME,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    driveFolderId: folderInfo?.folderId ?? null,
    driveFolderUrl: folderInfo?.folderUrl ?? null,
    sheetIds,
    isSheetOwner: true,
  };
}

export async function connectClassroomWorkspace(
  preferredSheetId?: string | null
): Promise<WorkspaceMetadata> {
  const targetId = preferredSheetId ?? getStoredSpreadsheetId();

  let meta: RawSpreadsheetMeta | null = null;

  if (targetId) {
    try {
      meta = await fetchSpreadsheetMeta(targetId);
      saveStoredSpreadsheetId(meta.spreadsheetId);
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) throw err;
      if (preferredSheetId) {
        throw new Error(
          'ไม่สามารถเปิด Google Sheet ที่ระบุได้ (กรุณาตรวจสอบรหัส Sheet หรือสิทธิ์การเข้าถึง)'
        );
      }
      meta = null;
    }
  }

  if (!meta) {
    const query = `name='${DEFAULT_SPREADSHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const searchRes = await googleFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        query
      )}&fields=files(id,name,webViewLink)&pageSize=5`
    );
    const searchData = await parseGoogleJson<{ files?: Array<{ id: string }> }>(
      searchRes,
      'ไม่สามารถค้นหา Google Sheet ใน Drive ได้'
    );
    const foundId = searchData.files?.[0]?.id;
    if (foundId) {
      meta = await fetchSpreadsheetMeta(foundId);
      saveStoredSpreadsheetId(meta.spreadsheetId);
    }
  }

  if (!meta) {
    return createNewClassroomSpreadsheet();
  }

  const sheetIds = await ensureRequiredTabsAndSeed(meta);
  const driveMeta = await checkDriveOwnership(meta.spreadsheetId);

  let folderInfo: { folderId: string; folderUrl: string } | null = null;
  try {
    folderInfo = await ensureClassroomDriveFolder();
  } catch {
    folderInfo = null;
  }

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.properties?.title || DEFAULT_SPREADSHEET_NAME,
    spreadsheetUrl:
      meta.spreadsheetUrl ||
      driveMeta.webViewLink ||
      `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
    driveFolderId: folderInfo?.folderId ?? null,
    driveFolderUrl: folderInfo?.folderUrl ?? null,
    sheetIds,
    isSheetOwner: driveMeta.isOwner,
  };
}

export async function fetchClassroomFromSheets(
  spreadsheetId: string
): Promise<ClassroomSheetSnapshot> {
  let res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchGet?ranges=${TAB_STUDENTS}!A2:F&ranges=${TAB_ATTENDANCE}!A2:F&ranges=${TAB_ASSIGNMENTS}!A2:N&ranges=${TAB_SUBMISSIONS}!A2:L&ranges=${TAB_WEEKS}!A2:F`
  );
  if (!res.ok) {
    // Fallback for older sheets without Weeks tab yet
    res = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchGet?ranges=${TAB_STUDENTS}!A2:F&ranges=${TAB_ATTENDANCE}!A2:F&ranges=${TAB_ASSIGNMENTS}!A2:N&ranges=${TAB_SUBMISSIONS}!A2:L`
    );
  }
  const data = await parseGoogleJson<{
    valueRanges?: Array<{ values?: string[][] }>;
  }>(res, 'ไม่สามารถโหลดข้อมูลจาก Google Sheets ได้');

  const vr = data.valueRanges ?? [];
  const rawStudents = vr[0]?.values ?? [];
  const rawAttendance = vr[1]?.values ?? [];
  const rawAssignments = vr[2]?.values ?? [];
  const rawSubmissions = vr[3]?.values ?? [];
  const rawWeeks = vr[4]?.values ?? [];

  const students = rawStudents
    .map((row, idx) => rowToStudent(row, idx))
    .filter((s): s is Student => s !== null)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  const weeksMap = new Map<number, SessionWeek>();
  for (const w of SESSION_WEEKS) {
    weeksMap.set(w.week, w);
  }
  for (const row of rawWeeks) {
    const parsedWeek = rowToWeek(row);
    if (parsedWeek) {
      weeksMap.set(parsedWeek.week, parsedWeek);
    }
  }
  const weeks = Array.from(weeksMap.values()).sort((a, b) => a.week - b.week);

  const assignmentsMap = new Map<string, Assignment>();
  for (const a of INITIAL_ASSIGNMENTS) {
    assignmentsMap.set(a.id, a);
  }
  rawAssignments.forEach((row, idx) => {
    const parsed = rowToAssignment(row, idx);
    if (parsed) {
      assignmentsMap.set(parsed.id, parsed);
    }
  });
  const assignments = Array.from(assignmentsMap.values()).sort((a, b) => a.order - b.order);

  const attendance = buildDefaultAttendanceMap(students);
  for (const row of rawAttendance) {
    const rec = rowToAttendance(row);
    if (rec) {
      attendance[`${rec.studentId}_${rec.week}`] = rec;
    }
  }

  const submissions: Record<string, Submission> = {};
  for (const row of rawSubmissions) {
    const sub = rowToSubmission(row);
    if (sub) {
      submissions[sub.id] = sub;
    }
  }

  return { students, weeks, assignments, attendance, submissions };
}

async function replaceSheetRows(
  spreadsheetId: string,
  tabName: string,
  endColumn: string,
  headers: string[],
  rows: (string | number | boolean)[][]
): Promise<void> {
  const clearRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${tabName}!A:${endColumn}`)}:clear`,
    { method: 'POST' }
  );
  await parseGoogleJson(clearRes, `ไม่สามารถล้างข้อมูลเดิมในแท็บ ${tabName} ได้`);

  const allValues = [headers, ...rows];
  const updateRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${tabName}!A1:${endColumn}${allValues.length}`)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: allValues }),
    }
  );
  await parseGoogleJson(updateRes, `ไม่สามารถอัปเดตข้อมูลในแท็บ ${tabName} ได้`);
}

async function upsertRowByKey(params: {
  spreadsheetId: string;
  tabName: string;
  endColumn: string;
  keyValue: string;
  rowValues: (string | number | boolean)[];
}): Promise<void> {
  const { spreadsheetId, tabName, endColumn, keyValue, rowValues } = params;
  const getRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${tabName}!A2:A`)}`
  );
  const getData = await parseGoogleJson<{ values?: string[][] }>(
    getRes,
    `ไม่สามารถค้นหาแถวในแท็บ ${tabName} ได้`
  );

  const keys = getData.values ?? [];
  const existingIdx = keys.findIndex((r) => String(r[0] ?? '').trim() === keyValue);

  if (existingIdx >= 0) {
    const rowNumber = existingIdx + 2;
    const putRes = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(
        `${tabName}!A${rowNumber}:${endColumn}${rowNumber}`
      )}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [rowValues] }),
      }
    );
    await parseGoogleJson(putRes, `ไม่สามารถอัปเดตแถวในแท็บ ${tabName} ได้`);
  } else {
    const appendRes = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(
        `${tabName}!A:${endColumn}`
      )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [rowValues] }),
      }
    );
    await parseGoogleJson(appendRes, `ไม่สามารถเพิ่มข้อมูลในแท็บ ${tabName} ได้`);
  }
}

export async function teacherSaveStudent(
  spreadsheetId: string,
  currentStudents: Student[],
  student: Student,
  previousId?: string
): Promise<void> {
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

  await replaceSheetRows(
    spreadsheetId,
    TAB_STUDENTS,
    'F',
    STUDENTS_HEADERS,
    nextList.map(studentToRow)
  );
}

export async function teacherDeleteStudent(
  spreadsheetId: string,
  currentStudents: Student[],
  studentId: string
): Promise<void> {
  const nextList = currentStudents
    .filter((s) => s.id !== studentId)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  await replaceSheetRows(
    spreadsheetId,
    TAB_STUDENTS,
    'F',
    STUDENTS_HEADERS,
    nextList.map(studentToRow)
  );
}

export async function teacherReplaceAllStudents(
  spreadsheetId: string,
  nextStudents: Student[]
): Promise<void> {
  const sorted = [...nextStudents].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  await replaceSheetRows(
    spreadsheetId,
    TAB_STUDENTS,
    'F',
    STUDENTS_HEADERS,
    sorted.map(studentToRow)
  );
}

export async function teacherSaveWeeks(
  spreadsheetId: string,
  weeksList: SessionWeek[]
): Promise<void> {
  // Ensure Weeks tab exists before writing
  const meta = await fetchSpreadsheetMeta(spreadsheetId);
  const hasWeeksTab = (meta.sheets ?? []).some((s) => s.properties?.title === TAB_WEEKS);
  if (!hasWeeksTab) {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: TAB_WEEKS } } }],
        }),
      }
    );
  }

  const sorted = [...weeksList].sort((a, b) => a.week - b.week);
  await replaceSheetRows(
    spreadsheetId,
    TAB_WEEKS,
    'F',
    WEEKS_HEADERS,
    sorted.map(weekToRow)
  );
}

export async function submitStudentSelfCheckIn(
  spreadsheetId: string,
  studentId: string,
  studentsList: Student[],
  weeksList: SessionWeek[] = SESSION_WEEKS
): Promise<string> {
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

  const recordId = `${student.id}_${nowInfo.currentWeek.week}`;
  const payload: AttendanceRecord = {
    studentId: student.id,
    week: nowInfo.currentWeek.week,
    status: 'present',
    source: 'self_checkin',
    checkedAt: new Date().toISOString(),
  };

  await upsertRowByKey({
    spreadsheetId,
    tabName: TAB_ATTENDANCE,
    endColumn: 'F',
    keyValue: recordId,
    rowValues: attendanceToRow(payload),
  });

  return `เช็คชื่อสำเร็จ! ${student.name} บันทึกลง Google Sheets แล้ว (สัปดาห์ที่ ${nowInfo.currentWeek.week} เวลา ${nowInfo.timeHHMM} น.)`;
}

export async function teacherSetAttendance(
  spreadsheetId: string,
  studentId: string,
  week: number,
  status: 'present' | 'absent'
): Promise<void> {
  const recordId = `${studentId}_${week}`;
  const payload: AttendanceRecord = {
    studentId,
    week,
    status,
    source: 'teacher',
    checkedAt: new Date().toISOString(),
  };

  await upsertRowByKey({
    spreadsheetId,
    tabName: TAB_ATTENDANCE,
    endColumn: 'F',
    keyValue: recordId,
    rowValues: attendanceToRow(payload),
  });
}

export async function teacherClearAttendance(
  spreadsheetId: string,
  attendanceSheetId: number | undefined,
  studentId: string,
  week: number
): Promise<void> {
  const recordId = `${studentId}_${week}`;
  const getRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${TAB_ATTENDANCE}!A2:F`)}`
  );
  const data = await parseGoogleJson<{ values?: string[][] }>(
    getRes,
    'ไม่สามารถอ่านข้อมูลการเช็คชื่อได้'
  );
  const rows = data.values ?? [];
  const idx = rows.findIndex((r) => String(r[0] ?? '').trim() === recordId);
  if (idx < 0) return;

  if (typeof attendanceSheetId === 'number') {
    const rowIndexZeroBased = idx + 1;
    const delRes = await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: attendanceSheetId,
                  dimension: 'ROWS',
                  startIndex: rowIndexZeroBased,
                  endIndex: rowIndexZeroBased + 1,
                },
              },
            },
          ],
        }),
      }
    );
    await parseGoogleJson(delRes, 'ไม่สามารถลบแถวเช็คชื่อใน Google Sheet ได้');
    return;
  }

  const remaining = rows
    .filter((r) => String(r[0] ?? '').trim() !== recordId)
    .map((r) => rowToAttendance(r))
    .filter((r): r is AttendanceRecord => r !== null);
  await replaceSheetRows(
    spreadsheetId,
    TAB_ATTENDANCE,
    'F',
    ATTENDANCE_HEADERS,
    remaining.map(attendanceToRow)
  );
}

export async function teacherBulkSetWeekAttendance(
  spreadsheetId: string,
  currentAttendance: Record<string, AttendanceRecord>,
  studentsList: Student[],
  week: number,
  status: 'present' | 'absent'
): Promise<void> {
  const nextMap: Record<string, AttendanceRecord> = { ...currentAttendance };
  const nowIso = new Date().toISOString();
  for (const student of studentsList) {
    const key = `${student.id}_${week}`;
    nextMap[key] = {
      studentId: student.id,
      week,
      status,
      source: 'teacher',
      checkedAt: nowIso,
    };
  }

  const sortedRows = Object.values(nextMap).sort(
    (a, b) => a.week - b.week || a.studentId.localeCompare(b.studentId)
  );
  await replaceSheetRows(
    spreadsheetId,
    TAB_ATTENDANCE,
    'F',
    ATTENDANCE_HEADERS,
    sortedRows.map(attendanceToRow)
  );
}

async function uploadImageToGoogleDrive(params: {
  file: File;
  assignmentId: string;
  studentId: string;
  driveFolderId: string | null;
}): Promise<{ fileId: string; imageUrl: string; originalName: string }> {
  const { file, assignmentId, studentId, driveFolderId } = params;
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    throw new Error('รองรับเฉพาะไฟล์ภาพ PNG, JPG, WEBP หรือ GIF เท่านั้น');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('ขนาดไฟล์ภาพต้องไม่เกิน 5 MB');
  }

  const folderId = driveFolderId ?? (await ensureClassroomDriveFolder()).folderId;
  const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const uploadName = `${assignmentId}_${studentId}_${Date.now()}.${ext}`;

  const metadata = {
    name: uploadName,
    parents: [folderId],
    mimeType: file.type,
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', file);

  const uploadRes = await googleFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,thumbnailLink',
    {
      method: 'POST',
      body: form,
    }
  );
  const uploaded = await parseGoogleJson<{ id: string; name: string }>(
    uploadRes,
    'ไม่สามารถอัปโหลดไฟล์ภาพไปยัง Google Drive ได้'
  );

  // Best-effort share as reader so thumbnails work for the whole class
  try {
    await googleFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploaded.id)}/permissions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
        }),
      }
    );
  } catch {
    // Workspace policies may block 'anyone' sharing; DriveImage handles authenticated fallback
  }

  return {
    fileId: uploaded.id,
    imageUrl: `https://drive.google.com/thumbnail?id=${uploaded.id}&sz=w1200`,
    originalName: file.name,
  };
}

export async function submitStudentWorksheet(params: {
  spreadsheetId: string;
  driveFolderId: string | null;
  studentId: string;
  studentsList: Student[];
  assignment: Assignment;
  answers: Record<string, string>;
  promptText: string;
  imageFile: File | null;
  existingSubmission?: Submission;
}): Promise<string> {
  const {
    spreadsheetId,
    driveFolderId,
    studentId,
    studentsList,
    assignment,
    answers,
    promptText,
    imageFile,
    existingSubmission,
  } = params;
  const student = studentsList.find((s) => s.id === studentId);
  if (!student) throw new Error('กรุณาเลือกชื่อนักเรียนก่อนส่งงาน');

  let imageUrl = existingSubmission?.imageUrl ?? null;
  let driveFileId = existingSubmission?.driveFileId ?? null;
  let imageOriginalName = existingSubmission?.imageOriginalName ?? null;

  if (imageFile) {
    const uploaded = await uploadImageToGoogleDrive({
      file: imageFile,
      assignmentId: assignment.id,
      studentId: student.id,
      driveFolderId,
    });
    imageUrl = uploaded.imageUrl;
    driveFileId = uploaded.fileId;
    imageOriginalName = uploaded.originalName;
  }

  if (!imageUrl) {
    throw new Error('กรุณาแนบไฟล์ภาพผลงานก่อนกดส่งใบงาน');
  }

  const submissionId = `${assignment.id}_${student.id}`;
  const submittedAt = new Date().toISOString();
  const nextSub: Submission = {
    id: submissionId,
    assignmentId: assignment.id,
    studentId: student.id,
    answers,
    promptText: promptText.trim().slice(0, 4000),
    imageUrl,
    driveFileId,
    imageOriginalName,
    score: existingSubmission?.score ?? null,
    feedback: existingSubmission?.feedback ?? '',
    submittedAt,
    gradedAt: existingSubmission?.gradedAt ?? null,
  };

  await upsertRowByKey({
    spreadsheetId,
    tabName: TAB_SUBMISSIONS,
    endColumn: 'L',
    keyValue: submissionId,
    rowValues: submissionToRow(nextSub),
  });

  return `ส่ง${assignment.title} ไปยัง Google Drive และ Google Sheets เรียบร้อยแล้ว`;
}

export async function teacherGradeSubmission(params: {
  spreadsheetId: string;
  assignment: Assignment;
  studentId: string;
  score: number | null;
  feedback: string;
  existingSubmission?: Submission;
}): Promise<void> {
  const { spreadsheetId, assignment, studentId, score, feedback, existingSubmission } = params;
  if (score !== null && (!Number.isFinite(score) || score < 0 || score > assignment.maxScore)) {
    throw new Error(`คะแนนต้องอยู่ระหว่าง 0 ถึง ${assignment.maxScore}`);
  }

  const submissionId = `${assignment.id}_${studentId}`;
  const cleanFeedback = feedback.trim().slice(0, 1000);
  const nowIso = new Date().toISOString();

  const record: Submission = existingSubmission
    ? {
        ...existingSubmission,
        score,
        feedback: cleanFeedback,
        gradedAt: nowIso,
      }
    : {
        id: submissionId,
        assignmentId: assignment.id,
        studentId,
        answers: {},
        promptText: '',
        imageUrl: null,
        driveFileId: null,
        imageOriginalName: null,
        score,
        feedback: cleanFeedback,
        submittedAt: nowIso,
        gradedAt: nowIso,
      };

  await upsertRowByKey({
    spreadsheetId,
    tabName: TAB_SUBMISSIONS,
    endColumn: 'L',
    keyValue: submissionId,
    rowValues: submissionToRow(record),
  });
}

export async function teacherCreateAssignment(params: {
  spreadsheetId: string;
  nextOrder: number;
  title: string;
  subtitle: string;
  mission: string;
  samplePrompt: string;
  maxScore: number;
}): Promise<Assignment> {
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

  await upsertRowByKey({
    spreadsheetId: params.spreadsheetId,
    tabName: TAB_ASSIGNMENTS,
    endColumn: 'N',
    keyValue: id,
    rowValues: assignmentToRow(assignment),
  });

  return assignment;
}
