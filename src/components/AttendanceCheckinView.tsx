import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCog,
  CalendarDays,
  CheckCircle2,
  Clock,
  Pencil,
  RefreshCcw,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AttendanceRecord,
  type BangkokNowInfo,
  type ClassroomStatePayload,
  type SessionWeek,
  type Student,
  CHECKIN_END_MINUTES,
  STUDENTS,
  computeStudentAttendanceSummary,
  formatThaiShortLabel,
  getThaiWeekdayFromIso,
  parseTimeHHMMToMinutes,
} from '../shared/classroomData';
import {
  type ClassroomConnectionContext,
  bulkSetAttendanceAction,
  clearAttendanceAction,
  deleteStudentAction,
  replaceAllStudentsAction,
  saveStudentAction,
  saveWeeksAction,
  selfCheckInAction,
  setAttendanceAction,
} from '../services/classroomStorage';
import { WorkspaceAuthRequiredError } from '../services/googleWorkspaceClassroom';
import { useConfirm } from './WorkspaceConfirmModal';

interface AttendanceCheckinViewProps {
  state: ClassroomStatePayload;
  nowBangkok: BangkokNowInfo;
  selectedStudentId: string;
  onSelectStudent: (studentId: string) => void;
  isTeacher: boolean;
  connectionCtx: ClassroomConnectionContext | null;
  onRefreshData: () => Promise<void>;
  onRequireAuth: () => void;
  onLocalStudentsChange?: (students: Student[]) => void;
  onLocalAttendanceChange?: (attendance: Record<string, AttendanceRecord>) => void;
  onLocalWeeksChange?: (weeks: SessionWeek[]) => void;
  onNotify: (msg: string, tone: 'success' | 'error') => void;
}

function extractWorkspaceErrMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw || fallback;
}

export const AttendanceCheckinView: React.FC<AttendanceCheckinViewProps> = ({
  state,
  nowBangkok,
  selectedStudentId,
  onSelectStudent,
  isTeacher,
  connectionCtx,
  onRefreshData,
  onRequireAuth,
  onLocalStudentsChange,
  onLocalAttendanceChange,
  onLocalWeeksChange,
  onNotify,
}) => {
  const confirm = useConfirm();
  const [roomFilter, setRoomFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkingStudentId, setCheckingStudentId] = useState<string | null>(null);
  const [teacherSelectedWeek, setTeacherSelectedWeek] = useState<number>(
    nowBangkok.currentWeek?.week ?? 4
  );

  // Add/Edit Student modal state
  const [studentFormOpen, setStudentFormOpen] = useState(false);
  const [editingPreviousId, setEditingPreviousId] = useState<string | undefined>(undefined);
  const [formOrder, setFormOrder] = useState('1');
  const [formId, setFormId] = useState('');
  const [formName, setFormName] = useState('');
  const [formGrade, setFormGrade] = useState('ม.5');
  const [formRoom, setFormRoom] = useState('4');
  const [formNumber, setFormNumber] = useState('1');
  const [savingStudent, setSavingStudent] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);

  // Per-student 20-week attendance editor modal
  const [attendanceModalStudent, setAttendanceModalStudent] = useState<Student | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [resettingRoster, setResettingRoster] = useState(false);

  // Custom Check-in Date modal state (for non-Thursday classes)
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [dateWeekNumber, setDateWeekNumber] = useState<number>(
    nowBangkok.currentWeek?.week ?? 4
  );
  const [dateValue, setDateValue] = useState('');
  const [startTimeValue, setStartTimeValue] = useState('14:55');
  const [endTimeValue, setEndTimeValue] = useState('15:50');
  const [topicValue, setTopicValue] = useState('');
  const [freeCreditValue, setFreeCreditValue] = useState(false);
  const [savingDateConfig, setSavingDateConfig] = useState(false);

  const roomFilters = useMemo(() => {
    const rooms = Array.from(new Set(state.students.map((s) => s.room))).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
    return [
      { id: 'all', label: `ทุกห้อง (${state.students.length} คน)` },
      ...rooms.map((r) => ({ id: r, label: `ม.5/${r}` })),
    ];
  }, [state.students]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.students.filter((s) => {
      if (roomFilter !== 'all' && s.room !== roomFilter) return false;
      if (!q) return true;
      return s.id.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
    });
  }, [state.students, roomFilter, searchQuery]);

  const activeWeek = nowBangkok.currentWeek;
  const displayWeekNumber = isTeacher ? teacherSelectedWeek : activeWeek?.week ?? 4;
  const displayWeekObj =
    state.weeks.find((w) => w.week === displayWeekNumber) ?? state.weeks[3] ?? state.weeks[0];

  function openCustomDateModal(targetWeekNumber?: number) {
    const wkNum = targetWeekNumber ?? (isTeacher ? teacherSelectedWeek : activeWeek?.week ?? 4);
    const wk = state.weeks.find((w) => w.week === wkNum) ?? state.weeks[0];
    if (!wk) return;
    setDateWeekNumber(wk.week);
    setDateValue(wk.date);
    setStartTimeValue(wk.startTime || '14:55');
    setEndTimeValue(wk.endTime || '15:50');
    setTopicValue(wk.topic);
    setFreeCreditValue(wk.isFreeCredit);
    setDateModalOpen(true);
  }

  function handleSelectWeekInDateModal(wkNum: number) {
    setDateWeekNumber(wkNum);
    const wk = state.weeks.find((w) => w.week === wkNum);
    if (wk) {
      setDateValue(wk.date);
      setStartTimeValue(wk.startTime || '14:55');
      setEndTimeValue(wk.endTime || '15:50');
      setTopicValue(wk.topic);
      setFreeCreditValue(wk.isFreeCredit);
    }
  }

  async function handleSaveCustomDateConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!dateValue) return;

    const updatedWeek: SessionWeek = {
      week: dateWeekNumber,
      date: dateValue,
      thaiLabel: formatThaiShortLabel(dateValue),
      isFreeCredit: freeCreditValue,
      topic: topicValue.trim() || `สัปดาห์ที่ ${dateWeekNumber}`,
      startTime: startTimeValue || '14:55',
      endTime: endTimeValue || '15:50',
    };

    const nextWeeks = state.weeks.map((w) =>
      w.week === updatedWeek.week ? updatedWeek : w
    );

    if (!connectionCtx) {
      onLocalWeeksChange?.(nextWeeks);
      setTeacherSelectedWeek(updatedWeek.week);
      setDateModalOpen(false);
      onNotify(
        `ตั้งวันที่เช็คชื่อสัปดาห์ที่ ${updatedWeek.week} เป็น${getThaiWeekdayFromIso(updatedWeek.date)}ที่ ${updatedWeek.thaiLabel} (${updatedWeek.startTime}–${updatedWeek.endTime} น.) ในหน้าเว็บแล้ว (เชื่อมต่อ Google Sheets เพื่อบันทึกถาวร)`,
        'success'
      );
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันตั้งวันที่เช็คชื่อลง Google Sheets',
      description: `ต้องการบันทึกสัปดาห์ที่ ${updatedWeek.week} เป็น${getThaiWeekdayFromIso(
        updatedWeek.date
      )}ที่ ${updatedWeek.thaiLabel} เวลา ${updatedWeek.startTime}–${updatedWeek.endTime} น. ลง Google Sheets ใช่หรือไม่?`,
      confirmLabel: 'บันทึกกำหนดการเช็คชื่อ',
    });
    if (!ok) return;

    setSavingDateConfig(true);
    try {
      await saveWeeksAction(connectionCtx, nextWeeks);
      await onRefreshData();
      setTeacherSelectedWeek(updatedWeek.week);
      setDateModalOpen(false);
      onNotify(
        `ตั้งวันที่เช็คชื่อสัปดาห์ที่ ${updatedWeek.week} เป็น ${getThaiWeekdayFromIso(updatedWeek.date)} ${updatedWeek.thaiLabel} (${updatedWeek.startTime}–${updatedWeek.endTime} น.) เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'ไม่สามารถบันทึกวันที่เช็คชื่อได้'), 'error');
    } finally {
      setSavingDateConfig(false);
    }
  }

  async function handleResetToNew20Students() {
    const ok = await confirm({
      title: 'รีเซ็ตและใช้รายชื่อนักเรียนใหม่ทั้งหมด 20 คน',
      description:
        'ระบบจะลบรายชื่อนักเรียนชุดเก่าทั้งหมดออก และบันทึกข้อมูลนักเรียนชุดใหม่ 20 คน (ลำดับ 1–20: รหัส 29717 ถึง 32269) เข้าสู่ระบบแทนที่ทั้งหมด ต้องการดำเนินการต่อหรือไม่?',
      confirmLabel: 'ยืนยันใช้รายชื่อใหม่ 20 คน',
      tone: 'danger',
    });
    if (!ok) return;

    if (!connectionCtx) {
      onLocalStudentsChange?.(STUDENTS);
      onNotify('อัปเดตรายชื่อนักเรียนชุดใหม่ 20 คนในหน้าเว็บแล้ว', 'success');
      return;
    }

    setResettingRoster(true);
    try {
      await replaceAllStudentsAction(connectionCtx, STUDENTS);
      await onRefreshData();
      onNotify('ลบรายชื่อเก่าและบันทึกรายชื่อนักเรียนชุดใหม่ 20 คนลง Google Sheets แล้ว', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'ไม่สามารถรีเซ็ตรายชื่อใน Google Sheets ได้'), 'error');
    } finally {
      setResettingRoster(false);
    }
  }

  async function handleSelfCheckIn(student: Student) {
    onSelectStudent(student.id);
    if (!connectionCtx) {
      onRequireAuth();
      return;
    }
    const ok = await confirm({
      title: 'ยืนยันการเช็คชื่อเข้าชุมนุม',
      description: `ต้องการบันทึกเวลาเช็คชื่อของ ${student.name} (${student.id}) ลงใน Google Sheets ใช่หรือไม่?`,
      details: [
        `สัปดาห์ที่ ${displayWeekObj.week} (${displayWeekObj.thaiLabel})`,
        `เวลาประเทศไทยขณะนี้ ${nowBangkok.timeHHMM} น.`,
      ],
      confirmLabel: 'ยืนยันเช็คชื่อ',
    });
    if (!ok) return;

    setCheckingStudentId(student.id);
    try {
      const msg = await selfCheckInAction(connectionCtx, student.id, state.students, state.weeks);
      await onRefreshData();
      onNotify(msg, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'ไม่สามารถเช็คชื่อได้'), 'error');
    } finally {
      setCheckingStudentId(null);
    }
  }

  async function handleTeacherToggleAttendance(
    student: Student,
    week: number,
    nextStatus: 'present' | 'absent'
  ) {
    if (!isTeacher) return;

    if (!connectionCtx) {
      const nextAttendance = {
        ...state.attendance,
        [`${student.id}_${week}`]: {
          studentId: student.id,
          week,
          status: nextStatus,
          checkedAt: new Date().toISOString(),
          source: 'teacher' as const,
        },
      };
      onLocalAttendanceChange?.(nextAttendance);
      onNotify(
        `บันทึก "${nextStatus === 'present' ? 'มาเรียน' : 'ขาด'}" ให้ ${student.name} (สัปดาห์ที่ ${week}) ในหน้าเว็บแล้ว`,
        'success'
      );
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันแก้ไขสถานะการเข้าเรียนใน Google Sheets',
      description: `ต้องการบันทึกสถานะ "${
        nextStatus === 'present' ? 'มาเรียน' : 'ขาด / ไม่เข้าชุมนุม'
      }" ให้ ${student.name} ในสัปดาห์ที่ ${week} ใช่หรือไม่?`,
      confirmLabel: 'บันทึกการแก้ไข',
    });
    if (!ok) return;

    setCheckingStudentId(student.id);
    try {
      await setAttendanceAction(connectionCtx, student.id, week, nextStatus);
      await onRefreshData();
      onNotify(
        `บันทึก "${nextStatus === 'present' ? 'มาเรียน' : 'ขาด'}" ให้ ${student.name} (สัปดาห์ที่ ${week}) ลง Google Sheets แล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'เกิดข้อผิดพลาดในการบันทึกข้อมูล'), 'error');
    } finally {
      setCheckingStudentId(null);
    }
  }

  async function handleTeacherClearWeek(student: Student, week: number) {
    if (!isTeacher) return;

    if (!connectionCtx) {
      const nextAttendance = { ...state.attendance };
      delete nextAttendance[`${student.id}_${week}`];
      onLocalAttendanceChange?.(nextAttendance);
      onNotify(`ล้างสถานะสัปดาห์ที่ ${week} ของ ${student.name} ในหน้าเว็บแล้ว`, 'success');
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันลบแถวบันทึกสัปดาห์ใน Google Sheets',
      description: `ต้องการรีเซ็ตสถานะการเช็คชื่อสัปดาห์ที่ ${week} ของ ${student.name} ออกจาก Google Sheets ใช่หรือไม่?`,
      confirmLabel: 'รีเซ็ตสถานะ',
      tone: 'danger',
    });
    if (!ok) return;

    setCheckingStudentId(student.id);
    try {
      await clearAttendanceAction(connectionCtx, student.id, week);
      await onRefreshData();
      onNotify(`ล้างสถานะสัปดาห์ที่ ${week} ของ ${student.name} แล้ว`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'ไม่สามารถล้างสถานะได้'), 'error');
    } finally {
      setCheckingStudentId(null);
    }
  }

  async function handleBulkMarkWeek(status: 'present' | 'absent') {
    if (!isTeacher || filteredStudents.length === 0) return;

    if (!connectionCtx) {
      const nextAttendance = { ...state.attendance };
      const nowIso = new Date().toISOString();
      for (const s of filteredStudents) {
        nextAttendance[`${s.id}_${displayWeekObj.week}`] = {
          studentId: s.id,
          week: displayWeekObj.week,
          status,
          checkedAt: nowIso,
          source: 'teacher',
        };
      }
      onLocalAttendanceChange?.(nextAttendance);
      onNotify(
        `บันทึก "${status === 'present' ? 'มาเรียน' : 'ขาด'}" ให้ ${filteredStudents.length} คน ในสัปดาห์ที่ ${displayWeekObj.week} ในหน้าเว็บแล้ว`,
        'success'
      );
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันบันทึกการเข้าเรียนแบบกลุ่มลง Google Sheets',
      description: `ต้องการอัปเดตสถานะสัปดาห์ที่ ${displayWeekObj.week} (${displayWeekObj.thaiLabel}) เป็น "${
        status === 'present' ? 'มาเรียน' : 'ขาด / ไม่เข้าชุมนุม'
      }" สำหรับนักเรียน ${filteredStudents.length} คนในมุมมองนี้ใช่หรือไม่?`,
      confirmLabel: `บันทึกทั้งหมด ${filteredStudents.length} คน`,
      tone: status === 'absent' ? 'danger' : 'primary',
    });
    if (!ok) return;

    setBulkBusy(true);
    try {
      await bulkSetAttendanceAction(
        connectionCtx,
        state.attendance,
        filteredStudents,
        displayWeekObj.week,
        status
      );
      await onRefreshData();
      onNotify(
        `บันทึก "${status === 'present' ? 'มาเรียน' : 'ขาด'}" ให้ ${filteredStudents.length} คน ในสัปดาห์ที่ ${displayWeekObj.week} ลง Google Sheets แล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'บันทึกแบบกลุ่มไม่สำเร็จ'), 'error');
    } finally {
      setBulkBusy(false);
    }
  }

  function openAddStudentModal() {
    const nextOrder =
      state.students.reduce((max, s) => Math.max(max, s.order), 0) + 1;
    setEditingPreviousId(undefined);
    setFormOrder(String(nextOrder));
    setFormId('');
    setFormName('');
    setFormGrade('ม.5');
    setFormRoom(roomFilter !== 'all' ? roomFilter : state.students[0]?.room ?? '4');
    setFormNumber('1');
    setStudentFormOpen(true);
  }

  function openEditStudentModal(student: Student) {
    setEditingPreviousId(student.id);
    setFormOrder(String(student.order));
    setFormId(student.id);
    setFormName(student.name);
    setFormGrade(student.grade);
    setFormRoom(student.room);
    setFormNumber(String(student.number));
    setStudentFormOpen(true);
  }

  async function handleSaveStudentForm(e: React.FormEvent) {
    e.preventDefault();
    const cleanId = formId.trim();
    const cleanName = formName.trim();
    if (!/^[a-zA-Z0-9_-]{1,20}$/.test(cleanId)) {
      onNotify('รหัสนักเรียนต้องเป็นตัวเลขหรือตัวอักษรภาษาอังกฤษ 1–20 ตัว', 'error');
      return;
    }
    if (!cleanName) {
      onNotify('กรุณากรอกชื่อ-สกุลนักเรียน', 'error');
      return;
    }

    const newStudent: Student = {
      order: Math.max(1, Number(formOrder) || 1),
      id: cleanId,
      name: cleanName,
      grade: formGrade.trim() || 'ม.5',
      room: formRoom.trim() || '1',
      number: Math.max(1, Number(formNumber) || 1),
    };

    if (!connectionCtx) {
      const targetMatchId = editingPreviousId ?? newStudent.id;
      const nextList = state.students.filter(
        (s) => s.id !== targetMatchId && s.id !== newStudent.id
      );
      nextList.push(newStudent);
      nextList.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      onLocalStudentsChange?.(nextList);
      setStudentFormOpen(false);
      onNotify(
        editingPreviousId
          ? `แก้ไขข้อมูล ${cleanName} ในหน้าเว็บแล้ว (เชื่อมต่อ Google Sheets เพื่อบันทึกถาวร)`
          : `เพิ่มนักเรียน ${cleanName} ในหน้าเว็บแล้ว (เชื่อมต่อ Google Sheets เพื่อบันทึกถาวร)`,
        'success'
      );
      return;
    }

    const ok = await confirm({
      title: editingPreviousId
        ? 'ยืนยันแก้ไขข้อมูลนักเรียนใน Google Sheets'
        : 'ยืนยันเพิ่มนักเรียนใหม่ลง Google Sheets',
      description: editingPreviousId
        ? `ต้องการอัปเดตข้อมูลของ "${cleanName}" (รหัส ${cleanId}) ในแท็บ Students ใช่หรือไม่?`
        : `ต้องการเพิ่มรายชื่อ "${cleanName}" (รหัส ${cleanId}) ลงในแท็บ Students ของ Google Sheets ใช่หรือไม่?`,
      confirmLabel: 'บันทึกลง Google Sheets',
    });
    if (!ok) return;

    setSavingStudent(true);
    try {
      await saveStudentAction(
        connectionCtx,
        state.students,
        newStudent,
        editingPreviousId
      );
      await onRefreshData();
      setStudentFormOpen(false);
      onNotify(
        editingPreviousId
          ? `แก้ไขข้อมูล ${cleanName} ลง Google Sheets เรียบร้อยแล้ว`
          : `เพิ่มนักเรียน ${cleanName} ลง Google Sheets เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'บันทึกข้อมูลนักเรียนไม่สำเร็จ'), 'error');
    } finally {
      setSavingStudent(false);
    }
  }

  async function handleConfirmDeleteStudent() {
    if (!deleteTarget) return;

    if (!connectionCtx) {
      const nextList = state.students
        .filter((s) => s.id !== deleteTarget.id)
        .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      onLocalStudentsChange?.(nextList);
      if (selectedStudentId === deleteTarget.id) {
        onSelectStudent('');
      }
      onNotify(`ลบรายชื่อ ${deleteTarget.name} ในหน้าเว็บแล้ว`, 'success');
      setDeleteTarget(null);
      return;
    }

    setDeletingStudent(true);
    try {
      await deleteStudentAction(connectionCtx, state.students, deleteTarget.id);
      await onRefreshData();
      if (selectedStudentId === deleteTarget.id) {
        onSelectStudent('');
      }
      onNotify(`ลบรายชื่อ ${deleteTarget.name} ออกจาก Google Sheets เรียบร้อยแล้ว`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify(extractWorkspaceErrMessage(err, 'ลบรายชื่อไม่สำเร็จ'), 'error');
    } finally {
      setDeletingStudent(false);
    }
  }

  const todayStats = useMemo(() => {
    let present = 0;
    let absentOrNotChecked = 0;
    for (const s of state.students) {
      const rec = state.attendance[`${s.id}_${displayWeekNumber}`];
      if (rec?.status === 'present') present++;
      else absentOrNotChecked++;
    }
    return { present, absentOrNotChecked };
  }, [state.students, state.attendance, displayWeekNumber]);

  const activeStartLabel = activeWeek?.startTime || '14:55';
  const activeEndLabel = activeWeek?.endTime || '15:50';

  return (
    <section className="space-y-6">
      <div className="overflow-hidden rounded-xl border border-blue-200 bg-white shadow-xs">
        <div className="h-1 bg-gradient-to-r from-blue-600 via-cyan-500 to-emerald-500" />
        <div className="p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
                <span>{nowBangkok.weekdayThai}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{nowBangkok.isoDate}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">เวลาไทย {nowBangkok.timeHHMMSS} น.</span>
                <span aria-hidden="true">·</span>
                <span>เกณฑ์ผ่าน 80% (16/20 สัปดาห์)</span>
              </div>
              <h2 className="text-xl font-bold text-slate-900">
                เช็คชื่อนักเรียนด้วยตนเอง (ทุกวันพฤหัสบดี {activeStartLabel} – {activeEndLabel} น. หรือตามวันที่ครูกำหนด)
              </h2>
              <p className="text-sm text-slate-600">{nowBangkok.windowMessage}</p>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {nowBangkok.isWithinCheckinWindow ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  <span>
                    เปิดรับเช็คชื่อ ({activeStartLabel}–{activeEndLabel} น.)
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800">
                  <Clock className="h-5 w-5 text-amber-600" />
                  <span>
                    {nowBangkok.currentWeek
                      ? nowBangkok.windowStatus === 'before_window'
                        ? `ยังไม่ถึงเวลา ${activeStartLabel} น.`
                        : nowBangkok.currentWeek.isFreeCredit
                          ? 'สัปดาห์ฟรีมาเรียน'
                          : 'ปิดรับเช็คชื่อ (นอกเวลา)'
                      : 'วันนี้ยังไม่เปิดเช็คชื่อ'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {isTeacher && (
            <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openAddStudentModal}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>เพิ่มนักเรียน</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCustomDateModal(teacherSelectedWeek)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
                >
                  <CalendarDays className="h-4 w-4" />
                  <span>ตั้งวันที่เช็คชื่อ (วันไม่ตรงพฤหัส)</span>
                </button>
                <button
                  type="button"
                  disabled={resettingRoster}
                  onClick={handleResetToNew20Students}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-60"
                >
                  <RefreshCcw className="h-3.5 w-3.5" />
                  <span>{resettingRoster ? 'กำลังอัปเดต...' : 'ใช้รายชื่อใหม่ 20 คน'}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || filteredStudents.length === 0}
                  onClick={() => handleBulkMarkWeek('present')}
                  className="whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-60"
                >
                  เช็คมาทุกคนในมุมมองนี้
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || filteredStudents.length === 0}
                  onClick={() => handleBulkMarkWeek('absent')}
                  className="whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 transition-colors hover:bg-red-100 disabled:opacity-60"
                >
                  เช็คขาดทุกคนในมุมมองนี้
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="teacher-week-select"
                  className="whitespace-nowrap text-xs font-medium text-slate-500"
                >
                  สัปดาห์ที่แก้ไข:
                </label>
                <select
                  id="teacher-week-select"
                  value={teacherSelectedWeek}
                  onChange={(e) => setTeacherSelectedWeek(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-blue-600"
                >
                  {state.weeks.map((w) => (
                    <option key={w.week} value={w.week}>
                      สัปดาห์ {w.week} ({getThaiWeekdayFromIso(w.date)} {w.thaiLabel}) {w.isFreeCredit ? '· ฟรีมาทุกคน' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
          {roomFilters.map((room) => (
            <button
              key={room.id}
              type="button"
              onClick={() => setRoomFilter(room.id)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                roomFilter === room.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {room.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="text-xs text-slate-500 tabular-nums">
            สัปดาห์ที่ {displayWeekObj.week} ({displayWeekObj.thaiLabel}): มาเรียน{' '}
            <span className="font-semibold text-emerald-700">{todayStats.present}</span> /{' '}
            {state.students.length} คน
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อ หรือ รหัสนักเรียน..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
            />
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-indigo-100 bg-gradient-to-r from-indigo-50/80 via-blue-50/70 to-sky-50/80 text-xs font-semibold text-indigo-950">
                <th className="px-4 py-3 text-center">ลำดับ</th>
                <th className="px-4 py-3">รหัส</th>
                <th className="px-4 py-3">ชื่อ-สกุล</th>
                <th className="px-4 py-3">ชั้น / ห้อง / เลขที่</th>
                <th className="px-4 py-3 text-right">มาเรียนสะสม</th>
                <th className="px-4 py-3">สถานะสัปดาห์ที่ {displayWeekObj.week}</th>
                <th className="px-4 py-3 text-right">เช็คชื่อ / จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.map((student) => {
                const summary = computeStudentAttendanceSummary(
                  student.id,
                  state.attendance,
                  nowBangkok,
                  state.weeks
                );
                const rec = state.attendance[`${student.id}_${displayWeekObj.week}`];
                const isPresentThisWeek = rec?.status === 'present';
                const weekEndMinutes = parseTimeHHMMToMinutes(
                  displayWeekObj.endTime,
                  CHECKIN_END_MINUTES
                );
                const isPastOrClosed =
                  !displayWeekObj.isFreeCredit &&
                  (displayWeekObj.date < nowBangkok.isoDate ||
                    (displayWeekObj.date === nowBangkok.isoDate &&
                      nowBangkok.totalMinutes > weekEndMinutes));
                const isAbsent = rec?.status === 'absent' || (!isPresentThisWeek && isPastOrClosed);
                const isSelected = selectedStudentId === student.id;
                const isBusy = checkingStudentId === student.id;

                return (
                  <tr
                    key={student.id}
                    className={`transition-colors hover:bg-slate-50/80 ${
                      isSelected ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="px-4 py-3 text-center font-mono text-xs text-slate-500 tabular-nums">
                      {student.order}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-700 tabular-nums">
                      {student.id}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectStudent(student.id)}
                        className="text-left font-medium text-slate-900 hover:text-blue-700"
                      >
                        {student.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {student.grade}/{student.room} · เลขที่ {student.number}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div className="font-semibold text-slate-900">
                        {summary.presentCount}/20{' '}
                        <span className="text-xs font-normal text-slate-500">
                          ({summary.percentOf20.toFixed(0)}%)
                        </span>
                      </div>
                      <div
                        className={`text-[11px] font-medium ${
                          summary.meets80Now
                            ? 'text-emerald-700'
                            : summary.canStillPass80
                              ? 'text-slate-500'
                              : 'text-red-700'
                        }`}
                      >
                        {summary.meets80Now
                          ? 'ผ่านเกณฑ์ 80%'
                          : summary.canStillPass80
                            ? `ต้องการอีก ${Math.max(0, summary.requiredWeeks - summary.presentCount)} ครั้ง`
                            : 'ไม่ถึงเกณฑ์ 80%'}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {isPresentThisWeek ? (
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>
                            {rec?.source === 'free_credit'
                              ? 'มาเรียน (ฟรีทุกคน)'
                              : rec?.source === 'teacher'
                                ? 'มาเรียน (ครูบันทึก)'
                                : 'มาเรียนแล้ว'}
                          </span>
                        </div>
                      ) : isAbsent ? (
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                          <XCircle className="h-4 w-4 shrink-0" />
                          <span>ขาด / ไม่เข้าชุมนุม</span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                          <span>
                            {nowBangkok.isWithinCheckinWindow ? 'รอเช็คชื่อ' : 'ยังไม่ถึงเวลา'}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {isTeacher ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleTeacherToggleAttendance(student, displayWeekObj.week, 'present')
                            }
                            className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              isPresentThisWeek
                                ? 'bg-emerald-700 text-white'
                                : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-800'
                            }`}
                          >
                            มา
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleTeacherToggleAttendance(student, displayWeekObj.week, 'absent')
                            }
                            className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              rec?.status === 'absent'
                                ? 'bg-red-700 text-white'
                                : 'border border-slate-200 bg-white text-slate-700 hover:bg-red-50 hover:text-red-800'
                            }`}
                          >
                            ขาด
                          </button>
                          <button
                            type="button"
                            onClick={() => setAttendanceModalStudent(student)}
                            title="แก้ไขประวัติเข้าเรียนทั้ง 20 สัปดาห์"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <CalendarCog className="h-3.5 w-3.5" />
                            <span>20 สัปดาห์</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditStudentModal(student)}
                            title="แก้ไขข้อมูลนักเรียน"
                            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-blue-700"
                            aria-label={`แก้ไข ${student.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(student)}
                            title="ลบนักเรียน"
                            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                            aria-label={`ลบ ${student.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            isBusy || isPresentThisWeek || !nowBangkok.isWithinCheckinWindow
                          }
                          onClick={() => handleSelfCheckIn(student)}
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                            isPresentThisWeek
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                              : nowBangkok.isWithinCheckinWindow
                                ? 'bg-blue-700 text-white hover:bg-blue-800'
                                : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400'
                          }`}
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>
                            {isBusy
                              ? 'กำลังบันทึก...'
                              : isPresentThisWeek
                                ? 'เช็คชื่อแล้ว'
                                : nowBangkok.isWithinCheckinWindow
                                  ? 'เช็คชื่อเข้าชุมนุม'
                                  : 'ปิดรับเช็คชื่อ'}
                          </span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredStudents.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                    ไม่พบรายชื่อนักเรียนที่ตรงกับคำค้นหา
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Student Modal */}
      {studentFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingPreviousId ? 'แก้ไขข้อมูลนักเรียน' : 'เพิ่มนักเรียนใหม่'}
              </h3>
              <button
                type="button"
                onClick={() => setStudentFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStudentForm} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">ลำดับ *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={formOrder}
                    onChange={(e) => setFormOrder(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">รหัสนักเรียน *</label>
                  <input
                    type="text"
                    required
                    value={formId}
                    onChange={(e) => setFormId(e.target.value)}
                    placeholder="เช่น 29717"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">ชื่อ-สกุล *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="เช่น นายสมชาย ใจดี"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">ชั้น *</label>
                  <input
                    type="text"
                    required
                    value={formGrade}
                    onChange={(e) => setFormGrade(e.target.value)}
                    placeholder="ม.5"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">ห้อง *</label>
                  <input
                    type="text"
                    required
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="4"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">เลขที่ *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={formNumber}
                    onChange={(e) => setFormNumber(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStudentFormOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingStudent}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {savingStudent ? 'กำลังบันทึก...' : 'บันทึกข้อมูลนักเรียน'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Check-in Date Modal */}
      {dateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-indigo-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                ตั้งวันที่เช็คชื่อ (กรณีเรียนไม่ตรงวันพฤหัส)
              </h3>
              <button
                type="button"
                onClick={() => setDateModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomDateConfig} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">เลือกสัปดาห์ที่ต้องการกำหนดวัน *</label>
                <select
                  value={dateWeekNumber}
                  onChange={(e) => handleSelectWeekInDateModal(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-600"
                >
                  {state.weeks.map((w) => (
                    <option key={w.week} value={w.week}>
                      สัปดาห์ {w.week} (เดิม: {getThaiWeekdayFromIso(w.date)} {w.thaiLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    วันที่เปิดให้เช็คชื่อ *
                  </label>
                  <button
                    type="button"
                    onClick={() => setDateValue(nowBangkok.isoDate)}
                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    ตั้งเป็นวันนี้ ({nowBangkok.isoDate})
                  </button>
                </div>
                <input
                  type="date"
                  required
                  value={dateValue}
                  onChange={(e) => setDateValue(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
                {dateValue && (
                  <p className="mt-1 text-[11px] font-medium text-indigo-700">
                    ตรงกับ{getThaiWeekdayFromIso(dateValue)}ที่ {formatThaiShortLabel(dateValue)}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">เวลาเริ่มเช็คชื่อ *</label>
                  <input
                    type="time"
                    required
                    value={startTimeValue}
                    onChange={(e) => setStartTimeValue(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">เวลาปิดเช็คชื่อ *</label>
                  <input
                    type="time"
                    required
                    value={endTimeValue}
                    onChange={(e) => setEndTimeValue(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">หัวข้อการเรียน</label>
                <input
                  type="text"
                  value={topicValue}
                  onChange={(e) => setTopicValue(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={freeCreditValue}
                  onChange={(e) => setFreeCreditValue(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>บันทึกมาเรียนฟรีทุกคนในสัปดาห์นี้</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDateModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingDateConfig}
                  className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
                >
                  {savingDateConfig ? 'กำลังบันทึก...' : 'บันทึกวันเช็คชื่อ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Student Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">ยืนยันการลบนักเรียน</h3>
            <p className="mt-2 text-sm text-slate-600">
              ต้องการลบรายชื่อ <strong>{deleteTarget.name}</strong> (รหัส {deleteTarget.id})
              ออกจากห้องเรียนใช่หรือไม่?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deletingStudent}
                onClick={handleConfirmDeleteStudent}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {deletingStudent ? 'กำลังลบ...' : 'ยืนยันลบ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-student 20-week Attendance Editor Modal */}
      {attendanceModalStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setAttendanceModalStudent(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <div className="font-mono text-xs text-slate-500 tabular-nums">
                  รหัส {attendanceModalStudent.id} · {attendanceModalStudent.grade}/
                  {attendanceModalStudent.room} เลขที่ {attendanceModalStudent.number}
                </div>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  แก้ไขบันทึกการเข้าเรียน 20 สัปดาห์ — {attendanceModalStudent.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAttendanceModalStudent(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {state.weeks.map((week) => {
                const rec = state.attendance[`${attendanceModalStudent.id}_${week.week}`];
                const isPresent = rec?.status === 'present';
                const isAbsent = rec?.status === 'absent';
                const busy = checkingStudentId === attendanceModalStudent.id;

                return (
                  <div
                    key={week.week}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        สัปดาห์ {week.week} · {week.thaiLabel} ({getThaiWeekdayFromIso(week.date)})
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {week.isFreeCredit ? 'ฟรีมาทุกคน' : week.topic}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleTeacherToggleAttendance(attendanceModalStudent, week.week, 'present')
                        }
                        className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                          isPresent
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                        }`}
                      >
                        มา
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleTeacherToggleAttendance(attendanceModalStudent, week.week, 'absent')
                        }
                        className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                          isAbsent
                            ? 'bg-red-700 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-red-50'
                        }`}
                      >
                        ขาด
                      </button>
                      {!week.isFreeCredit && rec && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTeacherClearWeek(attendanceModalStudent, week.week)}
                          className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
                        >
                          รีเซ็ต
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
