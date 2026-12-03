import React, { useState } from 'react';
import { CalendarDays, CheckCircle2, Clock, Pencil, X, XCircle } from 'lucide-react';
import {
  type BangkokNowInfo,
  type ClassroomStatePayload,
  type SessionWeek,
  CHECKIN_END_MINUTES,
  formatThaiShortLabel,
  getThaiWeekdayFromIso,
  parseTimeHHMMToMinutes,
} from '../shared/classroomData';
import {
  type ClassroomConnectionContext,
  saveWeeksAction,
  setAttendanceAction,
} from '../services/classroomStorage';
import { WorkspaceAuthRequiredError } from '../services/googleWorkspaceClassroom';
import { useConfirm } from './WorkspaceConfirmModal';

interface ScheduleViewProps {
  state: ClassroomStatePayload;
  nowBangkok: BangkokNowInfo;
  isTeacher?: boolean;
  connectionCtx: ClassroomConnectionContext | null;
  onRefreshData: () => Promise<void>;
  onRequireAuth: () => void;
  onLocalWeeksChange?: (weeks: SessionWeek[]) => void;
  onNotify?: (msg: string, tone: 'success' | 'error') => void;
}

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  state,
  nowBangkok,
  isTeacher = false,
  connectionCtx,
  onRefreshData,
  onRequireAuth,
  onLocalWeeksChange,
  onNotify,
}) => {
  const confirm = useConfirm();
  const [updatingCell, setUpdatingCell] = useState<string | null>(null);

  const [editingWeek, setEditingWeek] = useState<SessionWeek | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('14:55');
  const [editEndTime, setEditEndTime] = useState('15:50');
  const [editTopic, setEditTopic] = useState('');
  const [editFreeCredit, setEditFreeCredit] = useState(false);
  const [savingWeek, setSavingWeek] = useState(false);

  function openEditWeekModal(w: SessionWeek) {
    setEditingWeek(w);
    setEditDate(w.date);
    setEditStartTime(w.startTime || '14:55');
    setEditEndTime(w.endTime || '15:50');
    setEditTopic(w.topic);
    setEditFreeCredit(w.isFreeCredit);
  }

  async function handleSaveWeekEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWeek || !editDate) return;

    const updatedWeek: SessionWeek = {
      week: editingWeek.week,
      date: editDate,
      thaiLabel: formatThaiShortLabel(editDate),
      isFreeCredit: editFreeCredit,
      topic: editTopic.trim() || `สัปดาห์ที่ ${editingWeek.week}`,
      startTime: editStartTime || '14:55',
      endTime: editEndTime || '15:50',
    };

    const nextWeeks = state.weeks.map((w) =>
      w.week === updatedWeek.week ? updatedWeek : w
    );

    if (!connectionCtx) {
      onLocalWeeksChange?.(nextWeeks);
      setEditingWeek(null);
      onNotify?.(
        `ตั้งวันที่เช็คชื่อสัปดาห์ที่ ${updatedWeek.week} เป็น ${getThaiWeekdayFromIso(updatedWeek.date)} ${updatedWeek.thaiLabel} (${updatedWeek.startTime}–${updatedWeek.endTime} น.) ในหน้าเว็บแล้ว (เชื่อมต่อ Google Sheets เพื่อบันทึกถาวร)`,
        'success'
      );
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันเปลี่ยนวัน-เวลาเช็คชื่อลง Google Sheets',
      description: `ต้องการบันทึกสัปดาห์ที่ ${updatedWeek.week} เป็นวันที่ ${getThaiWeekdayFromIso(
        updatedWeek.date
      )}ที่ ${updatedWeek.thaiLabel} เวลา ${updatedWeek.startTime}–${updatedWeek.endTime} น. ลง Google Sheets ใช่หรือไม่?`,
      confirmLabel: 'บันทึกกำหนดการใหม่',
    });
    if (!ok) return;

    setSavingWeek(true);
    try {
      await saveWeeksAction(connectionCtx, nextWeeks);
      await onRefreshData();
      setEditingWeek(null);
      onNotify?.(
        `บันทึกกำหนดการสัปดาห์ที่ ${updatedWeek.week} (${getThaiWeekdayFromIso(updatedWeek.date)} ${updatedWeek.thaiLabel}) ลง Google Sheets แล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) onRequireAuth();
      onNotify?.(
        err instanceof Error ? err.message : 'ไม่สามารถบันทึกวันที่เช็คชื่อได้',
        'error'
      );
    } finally {
      setSavingWeek(false);
    }
  }

  async function handleToggleCell(
    studentId: string,
    studentName: string,
    week: number,
    currentlyPresent: boolean
  ) {
    if (!isTeacher) return;
    if (!connectionCtx) {
      onRequireAuth();
      return;
    }

    const nextStatus = currentlyPresent ? 'absent' : 'present';
    const ok = await confirm({
      title: 'ยืนยันแก้ไขบันทึกการเข้าเรียนใน Google Sheets',
      description: `ต้องการเปลี่ยนสถานะของ ${studentName} ในสัปดาห์ที่ ${week} เป็น "${
        nextStatus === 'present' ? 'มาเรียน' : 'ขาด / ไม่เข้าชุมนุม'
      }" ใช่หรือไม่?`,
      confirmLabel: 'บันทึกการแก้ไข',
    });
    if (!ok) return;

    const cellKey = `${studentId}_${week}`;
    setUpdatingCell(cellKey);
    try {
      await setAttendanceAction(connectionCtx, studentId, week, nextStatus);
      await onRefreshData();
      onNotify?.(
        `อัปเดต ${studentName} สัปดาห์ที่ ${week} เป็น "${nextStatus === 'present' ? 'มาเรียน' : 'ขาด'}" ลง Google Sheets แล้ว`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthRequiredError) {
        onRequireAuth();
      }
      const msg = err instanceof Error ? err.message : 'ไม่สามารถแก้ไขบันทึกการเข้าเรียนได้';
      onNotify?.(msg, 'error');
    } finally {
      setUpdatingCell(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-xs">
        <div className="h-1 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600" />
        <div className="p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                ตารางเรียน 20 สัปดาห์ (พฤหัสบดี 14:55 – 15:50 น. หรือตามวันที่ครูกำหนด)
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                หากมีสัปดาห์ใดเรียนไม่ตรงวันพฤหัสบดี ครูผู้สอนสามารถปรับวันที่และเวลาเช็คชื่อได้รายสัปดาห์ · เกณฑ์ผ่าน 80% (16/20 สัปดาห์)
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700">
              <CalendarDays className="h-4 w-4 text-blue-700" />
              <span className="tabular-nums">รวมทั้งหมด {state.weeks.length} สัปดาห์</span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {state.weeks.map((week) => {
              const isToday = week.date === nowBangkok.isoDate;
              const isPast = week.date < nowBangkok.isoDate;
              const weekdayThai = getThaiWeekdayFromIso(week.date);
              const isCustomWeekday = weekdayThai && weekdayThai !== 'วันพฤหัสบดี';
              const presentCount = state.students.filter(
                (s) => state.attendance[`${s.id}_${week.week}`]?.status === 'present'
              ).length;

              return (
                <div
                  key={week.week}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    isToday
                      ? 'border-blue-600 bg-blue-50/50'
                      : week.isFreeCredit
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : isCustomWeekday
                          ? 'border-amber-300 bg-amber-50/30'
                          : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      สัปดาห์ {week.week} · {week.thaiLabel}
                    </span>
                    {week.isFreeCredit ? (
                      <span className="font-semibold text-emerald-700">ฟรีทุกคน</span>
                    ) : isToday ? (
                      <span className="font-semibold text-blue-700">วันนี้</span>
                    ) : isPast ? (
                      <span className="text-slate-500">ผ่านมาแล้ว</span>
                    ) : (
                      <span className="text-slate-400">กำหนดการ</span>
                    )}
                  </div>
                  {isCustomWeekday && (
                    <div className="mt-1 text-[11px] font-semibold text-amber-700">
                      กำหนดพิเศษ: {weekdayThai}
                    </div>
                  )}
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-700">{week.topic}</p>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>
                      {week.startTime || '14:55'}–{week.endTime || '15:50'} น.
                    </span>
                    <span className="font-medium text-slate-700">
                      มาเรียน {presentCount}/{state.students.length}
                    </span>
                  </div>
                  {isTeacher && (
                    <button
                      type="button"
                      onClick={() => openEditWeekModal(week)}
                      className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>ตั้งวันที่ / เวลาเช็คชื่อ</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Full 20-Week Attendance Matrix */}
      <div className="overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-xs">
        <div className="border-b border-indigo-100 bg-gradient-to-r from-indigo-50/70 via-blue-50/60 to-sky-50/70 px-5 py-4">
          <h3 className="text-base font-bold text-slate-900">
            ตารางสรุปการเข้าเรียนรายสัปดาห์ ({state.weeks.length} สัปดาห์ × {state.students.length} คน)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            เครื่องหมาย ✓ = มาเรียน · ✕ = ขาด / ไม่เข้าชุมนุม · นาฬิกา = ยังไม่ถึงกำหนด
            {isTeacher && ' · (โหมดครู: คลิกที่ช่องเพื่อสลับ มา/ขาด ลง Google Sheets ได้ทันที)'}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2.5 text-left font-semibold">
                  ชื่อ-สกุล
                </th>
                {state.weeks.map((w) => (
                  <th
                    key={w.week}
                    title={`สัปดาห์ ${w.week}: ${getThaiWeekdayFromIso(w.date)} ${w.thaiLabel}`}
                    className={`px-2 py-2.5 text-center font-mono tabular-nums ${
                      w.date === nowBangkok.isoDate ? 'bg-blue-50 text-blue-800' : ''
                    }`}
                  >
                    <div>W{w.week}</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      {w.thaiLabel.replace(' 69', '').replace(' 70', '')}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.students.map((student) => (
                <tr key={student.id} className="hover:bg-slate-50/70">
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 font-medium text-slate-900">
                    {student.order}. {student.name}
                  </td>
                  {state.weeks.map((w) => {
                    const cellKey = `${student.id}_${w.week}`;
                    const rec = state.attendance[cellKey];
                    const isPresent = rec?.status === 'present';
                    const weekEndMinutes = parseTimeHHMMToMinutes(w.endTime, CHECKIN_END_MINUTES);
                    const isPastClosed =
                      !w.isFreeCredit &&
                      (w.date < nowBangkok.isoDate ||
                        (w.date === nowBangkok.isoDate &&
                          nowBangkok.totalMinutes > weekEndMinutes));
                    const isAbsent = rec?.status === 'absent' || (!isPresent && isPastClosed);
                    const isUpdating = updatingCell === cellKey;

                    return (
                      <td
                        key={w.week}
                        className={`px-2 py-2 text-center ${
                          w.date === nowBangkok.isoDate ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        {isTeacher ? (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleToggleCell(student.id, student.name, w.week, isPresent)}
                            title={`สลับสถานะ ${student.name} สัปดาห์ ${w.week}`}
                            className="mx-auto flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-slate-100 disabled:opacity-50"
                          >
                            {isPresent ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="มาเรียน" />
                            ) : isAbsent ? (
                              <XCircle className="h-4 w-4 text-red-600" aria-label="ขาด" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 text-slate-300" aria-label="ยังไม่ถึงเวลา" />
                            )}
                          </button>
                        ) : isPresent ? (
                          <CheckCircle2
                            className="mx-auto h-4 w-4 text-emerald-600"
                            aria-label="มาเรียน"
                          />
                        ) : isAbsent ? (
                          <XCircle
                            className="mx-auto h-4 w-4 text-red-600"
                            aria-label="ขาด"
                          />
                        ) : (
                          <Clock
                            className="mx-auto h-3.5 w-3.5 text-slate-300"
                            aria-label="ยังไม่ถึงเวลา"
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Week Date Modal */}
      {editingWeek && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-indigo-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                ตั้งวันที่เช็คชื่อ — สัปดาห์ที่ {editingWeek.week}
              </h3>
              <button
                type="button"
                onClick={() => setEditingWeek(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveWeekEdit} className="mt-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    วันที่เปิดให้เช็คชื่อ *
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditDate(nowBangkok.isoDate)}
                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    ใช้วันนี้ ({nowBangkok.isoDate})
                  </button>
                </div>
                <input
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
                {editDate && (
                  <p className="mt-1 text-[11px] font-medium text-indigo-700">
                    ตรงกับ{getThaiWeekdayFromIso(editDate)}ที่ {formatThaiShortLabel(editDate)}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">เวลาเริ่มเช็คชื่อ *</label>
                  <input
                    type="time"
                    required
                    value={editStartTime}
                    onChange={(e) => setEditStartTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">เวลาปิดเช็คชื่อ *</label>
                  <input
                    type="time"
                    required
                    value={editEndTime}
                    onChange={(e) => setEditEndTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">หัวข้อการเรียน</label>
                <input
                  type="text"
                  value={editTopic}
                  onChange={(e) => setEditTopic(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={editFreeCredit}
                  onChange={(e) => setEditFreeCredit(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>บันทึกมาเรียนฟรีทุกคนในสัปดาห์นี้</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingWeek(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingWeek}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {savingWeek ? 'กำลังบันทึก...' : 'บันทึกวันเช็คชื่อ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
