import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileImage,
  FileSpreadsheet,
  FolderOpen,
  GraduationCap,
  LayoutGrid,
  LogOut,
  RefreshCw,
  Settings2,
  Shield,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  INITIAL_ASSIGNMENTS,
  SESSION_WEEKS,
  STUDENTS,
  type Assignment,
  type AttendanceRecord,
  type BangkokNowInfo,
  type ClassroomStatePayload,
  type SessionWeek,
  type Student,
  type Submission,
  computeStudentAttendanceSummary,
  getBangkokNowInfo,
} from './shared/classroomData';
import {
  UnauthorizedDomainError,
  googleSignIn,
  initAuth,
  logout,
  subscribeTokenChanges,
} from './services/googleAuth';
import {
  WorkspaceAuthRequiredError,
  type WorkspaceMetadata,
  buildDefaultAttendanceMap,
  connectClassroomWorkspace,
  createNewClassroomSpreadsheet,
  fetchClassroomFromSheets,
  isTeacherUser,
} from './services/googleWorkspaceClassroom';
import {
  getStoredAppsScriptUrl,
  saveStoredAppsScriptUrl,
} from './services/appsScriptClassroom';
import {
  type ClassroomConnectionContext,
  loadAppsScriptWorkspace,
  selfCheckInAction,
} from './services/classroomStorage';
import { AttendanceCheckinView } from './components/AttendanceCheckinView';
import { AssignmentsView } from './components/AssignmentsView';
import { SummaryGradebookView } from './components/SummaryGradebookView';
import { ScheduleView } from './components/ScheduleView';
import { TeacherAuthModal } from './components/TeacherAuthModal';
import { SheetConfigModal } from './components/SheetConfigModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { useConfirm } from './components/WorkspaceConfirmModal';

type TabKey = 'attendance' | 'assignments' | 'summary' | 'schedule';

const NAV_TABS: { key: TabKey; label: string; icon: React.FC<{ className?: string }> }[] = [
  { key: 'attendance', label: 'เช็คชื่อเรียน', icon: CalendarCheck },
  { key: 'assignments', label: 'ใบงาน & ส่งภาพ', icon: FileImage },
  { key: 'summary', label: 'รายงานสรุป 100 คะแนน', icon: GraduationCap },
  { key: 'schedule', label: 'ตาราง 20 สัปดาห์', icon: LayoutGrid },
];

export default function App() {
  const confirm = useConfirm();

  const [students, setStudents] = useState<Student[]>(STUDENTS);
  const [weeks, setWeeks] = useState<SessionWeek[]>(SESSION_WEEKS);
  const [assignments, setAssignments] = useState<Assignment[]>(INITIAL_ASSIGNMENTS);
  const [attendance, setAttendance] = useState<Record<string, AttendanceRecord>>(() =>
    buildDefaultAttendanceMap(STUDENTS)
  );
  const [submissions, setSubmissions] = useState<Record<string, Submission>>({});

  // Connection mode state: Apps Script (zero-Firebase, works on any domain) OR Google OAuth
  const [appsScriptUrl, setAppsScriptUrl] = useState<string | null>(() => getStoredAppsScriptUrl());
  const [appsScriptHasPin, setAppsScriptHasPin] = useState(false);
  const [appsScriptTeacherPin, setAppsScriptTeacherPin] = useState<string | null>(null);

  const [needsAuth, setNeedsAuth] = useState(() => !getStoredAppsScriptUrl());
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [isTeacherEligible, setIsTeacherEligible] = useState(false);
  const [isTeacher, setIsTeacher] = useState(false);

  const [workspace, setWorkspace] = useState<WorkspaceMetadata | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [workspaceWarning, setWorkspaceWarning] = useState('');

  const [activeTab, setActiveTab] = useState<TabKey>('attendance');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [showTeacherModal, setShowTeacherModal] = useState(false);
  const [showSheetConfigModal, setShowSheetConfigModal] = useState(false);
  const [nowDate, setNowDate] = useState<Date>(() => new Date());
  const nowBangkok: BangkokNowInfo = useMemo(
    () => getBangkokNowInfo(nowDate, weeks),
    [nowDate, weeks]
  );
  const [notification, setNotification] = useState<{
    message: string;
    tone: 'success' | 'error';
  } | null>(null);
  const [quickCheckingIn, setQuickCheckingIn] = useState(false);

  const showNotification = useCallback((message: string, tone: 'success' | 'error') => {
    setNotification({ message, tone });
  }, []);

  useEffect(() => {
    if (!notification) return;
    const timer = window.setTimeout(() => setNotification(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notification]);

  const connectionMode: 'apps_script' | 'oauth' | 'none' = appsScriptUrl
    ? 'apps_script'
    : !needsAuth && workspace
      ? 'oauth'
      : 'none';

  const connectionCtx: ClassroomConnectionContext | null = useMemo(() => {
    if (appsScriptUrl && workspace) {
      return {
        mode: 'apps_script',
        appsScriptUrl,
        teacherPin: appsScriptTeacherPin,
        workspace,
      };
    }
    if (!needsAuth && workspace) {
      return {
        mode: 'oauth',
        workspace,
      };
    }
    return null;
  }, [appsScriptUrl, appsScriptTeacherPin, needsAuth, workspace]);

  const loadViaAppsScript = useCallback(async (url: string) => {
    setSyncing(true);
    setWorkspaceWarning('');
    try {
      const res = await loadAppsScriptWorkspace(url);
      setWorkspace(res.workspace);
      setAppsScriptHasPin(res.hasTeacherPin);
      setStudents(res.students);
      setWeeks(res.weeks);
      setAssignments(res.assignments);
      setAttendance(res.attendance);
      setSubmissions(res.submissions);
      setLastSyncedAt(getBangkokNowInfo(new Date(), res.weeks).timeHHMMSS);
      setNeedsAuth(false);
    } catch (err) {
      setWorkspaceWarning(
        err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลจาก Google Apps Script ได้'
      );
    } finally {
      setSyncing(false);
    }
  }, []);

  const loadWorkspaceAndData = useCallback(
    async (email: string | null, preferredSheetId?: string | null) => {
      setSyncing(true);
      setWorkspaceWarning('');
      try {
        const ws = await connectClassroomWorkspace(preferredSheetId);
        setWorkspace(ws);
        const snapshot = await fetchClassroomFromSheets(ws.spreadsheetId);
        setStudents(snapshot.students);
        setWeeks(snapshot.weeks);
        setAssignments(snapshot.assignments);
        setAttendance(snapshot.attendance);
        setSubmissions(snapshot.submissions);
        setLastSyncedAt(getBangkokNowInfo(new Date(), snapshot.weeks).timeHHMMSS);

        const eligible = isTeacherUser(email, ws.isSheetOwner);
        setIsTeacherEligible(eligible);
        setIsTeacher(eligible);
        setNeedsAuth(false);
      } catch (err) {
        if (err instanceof WorkspaceAuthRequiredError) {
          setNeedsAuth(true);
          setWorkspace(null);
        } else {
          const msg = err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Sheets ได้';
          setWorkspaceWarning(msg);
        }
      } finally {
        setSyncing(false);
      }
    },
    []
  );

  const refreshData = useCallback(async () => {
    if (appsScriptUrl) {
      await loadViaAppsScript(appsScriptUrl);
      return;
    }
    if (!workspace?.spreadsheetId) return;
    setSyncing(true);
    try {
      const snapshot = await fetchClassroomFromSheets(workspace.spreadsheetId);
      setStudents(snapshot.students);
      setWeeks(snapshot.weeks);
      setAssignments(snapshot.assignments);
      setAttendance(snapshot.attendance);
      setSubmissions(snapshot.submissions);
      setLastSyncedAt(getBangkokNowInfo(new Date(), snapshot.weeks).timeHHMMSS);
      setWorkspaceWarning('');
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) {
        setNeedsAuth(true);
        setWorkspaceWarning(err.message);
      } else {
        setWorkspaceWarning(
          err instanceof Error ? err.message : 'ซิงค์ข้อมูลจาก Google Sheets ไม่สำเร็จ'
        );
      }
    } finally {
      setSyncing(false);
    }
  }, [appsScriptUrl, loadViaAppsScript, workspace?.spreadsheetId]);

  useEffect(() => {
    if (appsScriptUrl) {
      void loadViaAppsScript(appsScriptUrl);
      return;
    }

    const unsubAuth = initAuth(
      (email) => {
        setAuthEmail(email);
        setNeedsAuth(false);
        void loadWorkspaceAndData(email);
      },
      (email) => {
        setAuthEmail(email);
        setNeedsAuth(true);
        setWorkspace(null);
        setIsTeacherEligible(false);
        setIsTeacher(false);
      }
    );

    const unsubToken = subscribeTokenChanges((token) => {
      if (!token && !appsScriptUrl) {
        setNeedsAuth(true);
      }
    });

    return () => {
      unsubAuth();
      unsubToken();
    };
  }, [appsScriptUrl, loadViaAppsScript, loadWorkspaceAndData]);

  // Periodic background sync with Google Sheets every 30s while connected
  useEffect(() => {
    if (!connectionCtx) return;
    const timer = window.setInterval(() => {
      void refreshData();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [connectionCtx, refreshData]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowDate(new Date());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  async function handleGoogleLogin() {
    setIsLoggingIn(true);
    try {
      const { email } = await googleSignIn();
      setAuthEmail(email);
      setNeedsAuth(false);
      await loadWorkspaceAndData(email);
      showNotification(`เชื่อมต่อ Google Sheets & Google Drive (${email || 'Google'}) แล้ว`, 'success');
    } catch (err) {
      if (err instanceof UnauthorizedDomainError) {
        setShowTeacherModal(true);
        showNotification(
          'โดเมนนี้ต้องเข้าสู่ระบบ Admin ก่อนเพื่อปลดล็อกการตั้งค่า Apps Script',
          'error'
        );
      } else {
        const msg = err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้';
        showNotification(msg, 'error');
      }
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleConnectAppsScript(url: string) {
    saveStoredAppsScriptUrl(url);
    setAppsScriptUrl(url);
    setAppsScriptTeacherPin(null);
    setIsTeacher(false);
    setIsTeacherEligible(false);
    await loadViaAppsScript(url);
    showNotification('เชื่อมต่อ Google Sheets & Google Drive ผ่าน Apps Script เรียบร้อยแล้ว', 'success');
  }

  function handleDisconnectAppsScript() {
    saveStoredAppsScriptUrl(null);
    setAppsScriptUrl(null);
    setAppsScriptTeacherPin(null);
    setWorkspace(null);
    setIsTeacher(false);
    setIsTeacherEligible(false);
    setNeedsAuth(true);
    showNotification('ถอดการเชื่อมต่อ Google Apps Script แล้ว', 'success');
  }

  async function handleLogout() {
    if (appsScriptUrl) {
      setAppsScriptTeacherPin(null);
      setIsTeacher(false);
      showNotification('ออกจากโหมดครูผู้สอนแล้ว', 'success');
      return;
    }
    await logout();
    setAuthEmail(null);
    setNeedsAuth(true);
    setWorkspace(null);
    setIsTeacherEligible(false);
    setIsTeacher(false);
    showNotification('ออกจากระบบ Google แล้ว', 'success');
  }

  async function handleConnectSheetId(sheetId: string) {
    await loadWorkspaceAndData(authEmail, sheetId);
    showNotification('เชื่อมต่อ Google Sheet ที่เลือกเรียบร้อยแล้ว', 'success');
  }

  async function handleCreateNewSheet() {
    setSyncing(true);
    try {
      const ws = await createNewClassroomSpreadsheet();
      setWorkspace(ws);
      const snapshot = await fetchClassroomFromSheets(ws.spreadsheetId);
      setStudents(snapshot.students);
      setWeeks(snapshot.weeks);
      setAssignments(snapshot.assignments);
      setAttendance(snapshot.attendance);
      setSubmissions(snapshot.submissions);
      setIsTeacherEligible(true);
      setIsTeacher(true);
      setLastSyncedAt(getBangkokNowInfo(new Date(), snapshot.weeks).timeHHMMSS);
      showNotification('สร้างไฟล์ Google Sheet ห้องเรียนใหม่เรียบร้อยแล้ว', 'success');
    } finally {
      setSyncing(false);
    }
  }

  const state: ClassroomStatePayload = useMemo(
    () => ({
      students,
      weeks,
      assignments,
      attendance,
      submissions,
      teacherAuth: {
        hasConfiguredPasscode: true,
        usesEnvPasscode: false,
      },
      serverNowBangkok: nowBangkok,
    }),
    [students, weeks, assignments, attendance, submissions, nowBangkok]
  );

  const selectedStudent = useMemo(() => {
    if (!selectedStudentId) return null;
    return students.find((s) => s.id === selectedStudentId) ?? null;
  }, [students, selectedStudentId]);

  const selectedStudentStats = useMemo(() => {
    if (!selectedStudent) return null;
    const att = computeStudentAttendanceSummary(selectedStudent.id, attendance, nowBangkok, weeks);
    const published = assignments.filter((a) => a.isPublished);
    const maxScore = published.reduce((acc, a) => acc + a.maxScore, 0);
    const earnedScore = published.reduce((acc, a) => {
      const sub = submissions[`${a.id}_${selectedStudent.id}`];
      return acc + (sub?.score ?? 0);
    }, 0);
    const submittedCount = published.filter((a) =>
      Boolean(submissions[`${a.id}_${selectedStudent.id}`])
    ).length;

    const currentWeekNumber = nowBangkok.currentWeek?.week;
    const checkedToday = currentWeekNumber
      ? attendance[`${selectedStudent.id}_${currentWeekNumber}`]?.status === 'present'
      : false;

    return {
      attendance: att,
      maxScore,
      earnedScore,
      submittedCount,
      totalAssignments: published.length,
      checkedToday,
    };
  }, [selectedStudent, attendance, assignments, submissions, nowBangkok]);

  async function handleQuickCheckIn() {
    if (!selectedStudent) return;
    if (!connectionCtx) {
      if (isTeacher) {
        setShowSheetConfigModal(true);
      } else {
        showNotification('กรุณาแจ้งครูผู้สอน (Admin) ให้เชื่อมต่อ Google Sheets ก่อนเช็คชื่อ', 'error');
      }
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันการเช็คชื่อเข้าชุมนุม',
      description: `ต้องการบันทึกการเช็คชื่อของ ${selectedStudent.name} (${selectedStudent.id}) ลง Google Sheets ใช่หรือไม่?`,
      details: [
        nowBangkok.currentWeek
          ? `สัปดาห์ที่ ${nowBangkok.currentWeek.week} (${nowBangkok.currentWeek.thaiLabel})`
          : 'ตรวจสอบช่วงเวลาเช็คชื่อ',
        `เวลาประเทศไทยขณะนี้ ${nowBangkok.timeHHMM} น.`,
      ],
      confirmLabel: 'ยืนยันเช็คชื่อ',
    });
    if (!ok) return;

    setQuickCheckingIn(true);
    try {
      const msg = await selfCheckInAction(connectionCtx, selectedStudent.id, students, weeks);
      await refreshData();
      showNotification(msg, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) {
        setNeedsAuth(true);
        setShowTeacherModal(true);
      }
      const raw = err instanceof Error ? err.message : 'ไม่สามารถเช็คชื่อได้';
      showNotification(raw, 'error');
    } finally {
      setQuickCheckingIn(false);
    }
  }

  const distinctRooms = useMemo(
    () =>
      Array.from(new Set(students.map((s) => s.room)))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(', '),
    [students]
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50 via-[#F8FAFC] to-indigo-50/70 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-indigo-100 bg-white/95 shadow-xs backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:gap-8 sm:px-6">
          <button
            type="button"
            onClick={() => setActiveTab('attendance')}
            className="flex shrink-0 flex-col items-start text-left"
          >
            <span className="whitespace-nowrap bg-gradient-to-r from-blue-700 via-indigo-700 to-cyan-600 bg-clip-text text-lg font-bold tracking-tight text-transparent sm:text-xl">
              AI Creative Classroom
            </span>
            <span className="mt-1 inline-flex items-center whitespace-nowrap rounded-lg bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500 p-[1.5px] shadow-xs">
              <span className="rounded-[6.5px] bg-gradient-to-r from-blue-50 via-indigo-50 to-cyan-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-900">
                ชุมนุมสื่อสร้างสรรค์ ม.5
              </span>
            </span>
          </button>

          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            {NAV_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`whitespace-nowrap shrink-0 border-b-2 py-1.5 transition-colors ${
                  activeTab === tab.key
                    ? 'border-indigo-600 font-semibold text-indigo-800'
                    : 'border-transparent hover:text-indigo-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {connectionMode === 'apps_script' ? (
              <>
                {isTeacher ? (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-900 transition-colors hover:bg-indigo-100"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>ออกจากโหมดครู</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowTeacherModal(true)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-r from-slate-900 to-indigo-950 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-95"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>โหมดครูผู้สอน</span>
                  </button>
                )}
              </>
            ) : needsAuth ? (
              <div className="flex items-center gap-2">
                {isTeacher ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowSheetConfigModal(true)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      <span>ตั้งค่า Apps Script</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsTeacher(false);
                        setIsTeacherEligible(false);
                        showNotification('ออกจากโหมด Admin แล้ว', 'success');
                      }}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-900 transition-colors hover:bg-indigo-100"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>ออกจาก Admin</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowTeacherModal(true)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-r from-slate-900 to-indigo-950 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-95"
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>เข้าสู่ระบบ Admin</span>
                    </button>
                    <GoogleSignInButton
                      onClick={handleGoogleLogin}
                      disabled={isLoggingIn}
                      label={isLoggingIn ? 'กำลังเชื่อมต่อ...' : 'Sign in with Google'}
                    />
                  </>
                )}
              </div>
            ) : (
              <>
                {isTeacherEligible && (
                  <button
                    type="button"
                    onClick={() => setIsTeacher((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      isTeacher
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>{isTeacher ? 'โหมดครูผู้สอน (เปิดอยู่)' : 'สลับเข้าโหมดครู'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">ออกจาก Google</span>
                </button>
              </>
            )}
          </div>
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto border-t border-indigo-100/80 bg-indigo-50/30 px-3 py-1.5 md:hidden">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === tab.key
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
        {/* Google Sheets & Google Drive Connection Bar */}
        {connectionMode === 'none' ? (
          isTeacher ? (
            <div className="no-print flex flex-col justify-between gap-4 rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-blue-50 to-emerald-50 p-4 shadow-xs lg:flex-row lg:items-center">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-white text-emerald-700 shadow-xs">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    โหมด Admin พร้อมตั้งค่าเชื่อมต่อ Google Sheets & Google Drive
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                    เชื่อมต่อ Google Apps Script Web App หรือเข้าสู่ระบบ Google ของครู เพื่อซิงค์ข้อมูลทั้งหมดลง Google Sheets & Drive
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSheetConfigModal(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-800"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>ตั้งค่า Apps Script (เว็บจริง)</span>
                </button>
                <GoogleSignInButton
                  onClick={handleGoogleLogin}
                  disabled={isLoggingIn}
                  label={isLoggingIn ? 'กำลังเชื่อมต่อ...' : 'Sign in with Google'}
                />
              </div>
            </div>
          ) : null
        ) : (
          <div className="no-print flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50/80 via-white to-sky-50/80 px-4 py-3 shadow-xs sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                เชื่อมต่อ Google Sheets & Drive แล้ว (
                {connectionMode === 'apps_script' ? 'Apps Script' : 'Google OAuth'})
              </span>
              {workspace && (
                <span className="font-medium text-slate-700">
                  ไฟล์: {workspace.spreadsheetTitle}
                </span>
              )}
              {authEmail && <span className="text-slate-500">({authEmail})</span>}
              {lastSyncedAt && (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  ซิงค์ล่าสุด {lastSyncedAt} น.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void refreshData()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'กำลังซิงค์...' : 'ซิงค์ข้อมูล'}</span>
              </button>
              {workspace && (
                <>
                  <a
                    href={workspace.spreadsheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>เปิด Sheets</span>
                  </a>
                  {workspace.driveFolderUrl && (
                    <a
                      href={workspace.driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>เปิด Drive</span>
                    </a>
                  )}
                </>
              )}
              {isTeacher && (
                <button
                  type="button"
                  onClick={() => setShowSheetConfigModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>ตั้งค่า / แชร์ลิงก์</span>
                </button>
              )}
            </div>
          </div>
        )}

        {workspaceWarning && (
          <div className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium leading-relaxed text-amber-900 shadow-xs">
            {workspaceWarning}
          </div>
        )}

        {notification && (
          <div
            role="status"
            className={`no-print flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium shadow-xs ${
              notification.tone === 'success'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-red-300 bg-red-50 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {notification.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-red-600" />
              )}
              <span>{notification.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotification(null)}
              className="text-xs font-semibold underline"
            >
              ปิด
            </button>
          </div>
        )}

        <section className="no-print space-y-4">
          <div className="rounded-2xl bg-gradient-to-r from-blue-600 via-cyan-500 to-indigo-600 p-[2px] shadow-sm">
            <div className="grid grid-cols-1 items-stretch overflow-hidden rounded-[14px] bg-white lg:grid-cols-12">
              <div className="flex flex-col justify-between p-6 lg:col-span-7 lg:p-7">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="font-semibold text-indigo-700">ชุมนุมสื่อสร้างสรรค์ ม.5</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      ม.5 ห้อง {distinctRooms || '-'} ({students.length} คน)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={connectionCtx ? 'font-medium text-emerald-700' : 'text-amber-700'}>
                      {connectionCtx
                        ? 'บันทึกตรงลง Google Sheets & Drive'
                        : 'รอเชื่อมต่อ Google Sheets & Drive'}
                    </span>
                    {isTeacher && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-blue-700">
                          โหมดครูผู้สอน{authEmail ? `: ${authEmail}` : ''}
                        </span>
                      </>
                    )}
                  </div>
                  <h1 className="mt-2 text-balance text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                    ระบบเช็คชื่อและส่งผลงานสร้างภาพ AI
                  </h1>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
                    เช็คชื่อด้วยตนเองทุกวันพฤหัสบดี เวลา 14:55 – 15:50 น. รวม 20 สัปดาห์
                    (ฟรีวันที่ 5, 12, 19 พ.ย. 69 · เริ่มเช็คชื่อจริง 26 พ.ย. 69) เกณฑ์ผ่านเวลาเรียน
                    80% และเก็บคะแนนใบงาน 5 ชิ้นรวม 100 คะแนน
                  </p>
                </div>

                <div className="mt-5 rounded-xl border border-indigo-200/80 bg-gradient-to-br from-blue-50/70 via-indigo-50/50 to-cyan-50/60 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label
                        htmlFor="global-student-select"
                        className="block text-xs font-semibold text-indigo-950"
                      >
                        เลือกชื่อนักเรียนของคุณ (เพื่อเช็คชื่อ / ดูคะแนน / ส่งใบงาน)
                      </label>
                      <select
                        id="global-student-select"
                        value={selectedStudentId}
                        onChange={(e) => setSelectedStudentId(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-indigo-600"
                      >
                        <option value="">-- เลือกชื่อจากรายชื่อ {students.length} คน --</option>
                        {students.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.order}. [{s.id}] {s.name} ({s.grade}/{s.room} เลขที่ {s.number})
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedStudent && (
                      <button
                        type="button"
                        disabled={
                          quickCheckingIn ||
                          !nowBangkok.isWithinCheckinWindow ||
                          Boolean(selectedStudentStats?.checkedToday)
                        }
                        onClick={handleQuickCheckIn}
                        className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors ${
                          selectedStudentStats?.checkedToday
                            ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                            : nowBangkok.isWithinCheckinWindow
                              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs hover:opacity-95'
                              : 'cursor-not-allowed border border-slate-200 bg-slate-200/80 text-slate-500'
                        }`}
                      >
                        <UserCheck className="h-4 w-4" />
                        <span>
                          {quickCheckingIn
                            ? 'กำลังเช็คชื่อ...'
                            : selectedStudentStats?.checkedToday
                              ? 'เช็คชื่อวันนี้แล้ว'
                              : nowBangkok.isWithinCheckinWindow
                                ? 'เช็คชื่อเข้าชุมนุมทันที'
                                : 'ปิดรับเช็คชื่อ'}
                        </span>
                      </button>
                    )}
                  </div>

                  {selectedStudent && selectedStudentStats && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-indigo-200/70 pt-2.5 text-xs text-slate-700 tabular-nums">
                      <span>
                        เวลาเรียน:{' '}
                        <strong className="text-slate-900">
                          {selectedStudentStats.attendance.presentCount}/20 สัปดาห์ (
                          {selectedStudentStats.attendance.percentOf20.toFixed(0)}%)
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        ส่งใบงานแล้ว:{' '}
                        <strong className="text-slate-900">
                          {selectedStudentStats.submittedCount}/
                          {selectedStudentStats.totalAssignments} ชิ้น
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        คะแนนรวม:{' '}
                        <strong className="text-indigo-800">
                          {selectedStudentStats.earnedScore}/{selectedStudentStats.maxScore} คะแนน
                        </strong>
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="relative min-h-[200px] bg-slate-100 lg:col-span-5">
                <img
                  src="/src/assets/images/classroom_ai_studio_banner_1795676944840.jpg"
                  alt="ห้องเรียนสร้างสรรค์ภาพด้วย AI"
                  referrerPolicy="no-referrer"
                  className="h-56 w-full object-cover lg:h-full"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="overflow-hidden rounded-xl border border-sky-200 bg-white shadow-xs">
              <div className="h-1 bg-gradient-to-r from-sky-500 to-blue-600" />
              <div className="p-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-sky-800">
                  <Clock className="h-3.5 w-3.5 text-sky-600" />
                  <span>เวลาประเทศไทยขณะนี้</span>
                </div>
                <div className="mt-1.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {nowBangkok.timeHHMMSS} น.
                </div>
                <div className="mt-0.5 text-xs text-slate-600">
                  {nowBangkok.weekdayThai} · เช็คชื่อ 14:55–15:50 น.
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-xs">
              <div className="h-1 bg-gradient-to-r from-emerald-500 to-teal-500" />
              <div className="p-4">
                <div className="text-xs font-medium text-emerald-800">สถานะเช็คชื่อวันนี้</div>
                <div className="mt-1.5 text-base font-bold">
                  {nowBangkok.isWithinCheckinWindow ? (
                    <span className="text-emerald-700">เปิดให้เช็คชื่อ</span>
                  ) : nowBangkok.currentWeek ? (
                    <span className="text-amber-700">
                      {nowBangkok.currentWeek.isFreeCredit
                        ? 'สัปดาห์ฟรีเวลาเรียน'
                        : `นอกเวลา ${nowBangkok.currentWeek.startTime || '14:55'}–${nowBangkok.currentWeek.endTime || '15:50'}`}
                    </span>
                  ) : (
                    <span className="text-amber-700">วันนี้ยังไม่เปิดเช็คชื่อ</span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {nowBangkok.currentWeek
                    ? `สัปดาห์ที่ ${nowBangkok.currentWeek.week} (${nowBangkok.currentWeek.thaiLabel})`
                    : 'พฤหัสบดีหรือวันที่ครูกำหนด'}
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-violet-200 bg-white shadow-xs">
              <div className="h-1 bg-gradient-to-r from-violet-500 to-indigo-600" />
              <div className="p-4">
                <div className="text-xs font-medium text-violet-800">เกณฑ์เวลาเรียน 20 สัปดาห์</div>
                <div className="mt-1.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  ≥ 80% <span className="text-xs font-normal text-slate-500">(16/20 ครั้ง)</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  ฟรี 3 สัปดาห์ (5, 12, 19 พ.ย. 69)
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-amber-200 bg-white shadow-xs">
              <div className="h-1 bg-gradient-to-r from-amber-500 to-orange-500" />
              <div className="p-4">
                <div className="text-xs font-medium text-amber-800">คะแนนเก็บใบงานทั้งหมด</div>
                <div className="mt-1.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {assignments
                    .filter((a) => a.isPublished)
                    .reduce((s, a) => s + a.maxScore, 0)}{' '}
                  คะแนน
                </div>
                <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {assignments.filter((a) => a.isPublished).length} ใบงาน · Google Drive & Sheets
                </div>
              </div>
            </div>
          </div>
        </section>

        {activeTab === 'attendance' && (
          <AttendanceCheckinView
            state={state}
            nowBangkok={nowBangkok}
            selectedStudentId={selectedStudentId}
            onSelectStudent={setSelectedStudentId}
            isTeacher={isTeacher}
            connectionCtx={connectionCtx}
            onRefreshData={refreshData}
            onRequireAuth={() =>
              isTeacher ? setShowSheetConfigModal(true) : setShowTeacherModal(true)
            }
            onLocalStudentsChange={setStudents}
            onLocalAttendanceChange={setAttendance}
            onLocalWeeksChange={setWeeks}
            onNotify={showNotification}
          />
        )}

        {activeTab === 'assignments' && (
          <AssignmentsView
            state={state}
            selectedStudentId={selectedStudentId}
            onSelectStudent={setSelectedStudentId}
            isTeacher={isTeacher}
            connectionCtx={connectionCtx}
            onRefreshData={refreshData}
            onRequireAuth={() =>
              isTeacher ? setShowSheetConfigModal(true) : setShowTeacherModal(true)
            }
            onNotify={showNotification}
          />
        )}

        {activeTab === 'summary' && (
          <SummaryGradebookView
            state={state}
            nowBangkok={nowBangkok}
            selectedStudentId={selectedStudentId}
            onSelectStudent={setSelectedStudentId}
          />
        )}

        {activeTab === 'schedule' && (
          <ScheduleView
            state={state}
            nowBangkok={nowBangkok}
            isTeacher={isTeacher}
            connectionCtx={connectionCtx}
            onRefreshData={refreshData}
            onRequireAuth={() =>
              isTeacher ? setShowSheetConfigModal(true) : setShowTeacherModal(true)
            }
            onLocalWeeksChange={setWeeks}
            onNotify={showNotification}
          />
        )}
      </main>

      <footer className="mt-12 border-t border-indigo-200/80 bg-gradient-to-r from-white via-indigo-50/40 to-sky-50/50 py-6">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 text-center text-xs sm:flex-row sm:px-6 sm:text-left">
          <div className="space-y-0.5">
            <div className="font-semibold text-indigo-950">
              AI Creative Classroom · ชุมนุมสื่อสร้างสรรค์ ม.5
            </div>
            <div className="font-medium text-blue-800">
              โดย ครูเอกอภิสิทธิ์ ดอกศรีจันทร์ ครูชำนาญการพิเศษ โรงเรียนประสาทวิทยาคาร
            </div>
          </div>
          <span className="text-slate-500 tabular-nums">
            บันทึกข้อมูลบน Google Sheets & Google Drive · เช็คชื่อทุกวันพฤหัสบดี 14:55–15:50 น.
          </span>
        </div>
      </footer>

      <TeacherAuthModal
        isOpen={showTeacherModal}
        onClose={() => setShowTeacherModal(false)}
        connectionMode={connectionMode}
        appsScriptUrl={appsScriptUrl}
        hasTeacherPin={appsScriptHasPin}
        onAuthenticatedOAuth={(email) => {
          setAuthEmail(email);
          setNeedsAuth(false);
          void loadWorkspaceAndData(email);
          showNotification(`เชื่อมต่อบัญชี Google (${email || 'Google'}) เรียบร้อยแล้ว`, 'success');
        }}
        onAuthenticatedAppsScriptTeacher={(pin) => {
          setAppsScriptTeacherPin(pin);
          setAppsScriptHasPin(true);
          setIsTeacher(true);
          setIsTeacherEligible(true);
          showNotification('เข้าสู่โหมดครูผู้สอนเรียบร้อยแล้ว', 'success');
        }}
        onAuthenticatedLocalAdmin={(message) => {
          setIsTeacher(true);
          setIsTeacherEligible(true);
          showNotification(message, 'success');
          if (connectionMode === 'none') {
            setShowSheetConfigModal(true);
          }
        }}
      />

      {isTeacher && (
        <SheetConfigModal
          isOpen={showSheetConfigModal}
          onClose={() => setShowSheetConfigModal(false)}
          workspace={workspace}
          connectionMode={connectionMode}
          onConnectAppsScript={handleConnectAppsScript}
          onDisconnectAppsScript={handleDisconnectAppsScript}
          onConnectSheetId={handleConnectSheetId}
          onCreateNewSheet={handleCreateNewSheet}
          onNotify={showNotification}
        />
      )}
    </div>
  );
}
