import React, { useState } from 'react';
import { FileSpreadsheet, KeyRound, ShieldCheck, X } from 'lucide-react';
import { UnauthorizedDomainError, googleSignIn } from '../services/googleAuth';
import { verifyAppsScriptTeacherPin } from '../services/classroomStorage';
import { GoogleSignInButton } from './GoogleSignInButton';

interface TeacherAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionMode: 'apps_script' | 'oauth' | 'none';
  appsScriptUrl: string | null;
  hasTeacherPin: boolean;
  onAuthenticatedOAuth: (email: string | null) => void;
  onAuthenticatedAppsScriptTeacher: (pin: string) => void;
  onOpenSheetConfig: () => void;
}

export const TeacherAuthModal: React.FC<TeacherAuthModalProps> = ({
  isOpen,
  onClose,
  connectionMode,
  appsScriptUrl,
  hasTeacherPin,
  onAuthenticatedOAuth,
  onAuthenticatedAppsScriptTeacher,
  onOpenSheetConfig,
}) => {
  const [error, setError] = useState('');
  const [domainBlocked, setDomainBlocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pinInput, setPinInput] = useState('');

  if (!isOpen) return null;

  async function handleGoogleSignIn() {
    setError('');
    setDomainBlocked(false);
    setSubmitting(true);
    try {
      const { email } = await googleSignIn();
      onAuthenticatedOAuth(email);
      onClose();
    } catch (err) {
      if (err instanceof UnauthorizedDomainError) {
        setDomainBlocked(true);
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError('ไม่สามารถเข้าสู่ระบบด้วย Google ได้ กรุณาลองใหม่อีกครั้ง');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAppsScriptPinSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!appsScriptUrl) return;
    setError('');
    setSubmitting(true);
    try {
      await verifyAppsScriptTeacherPin(appsScriptUrl, pinInput.trim());
      onAuthenticatedAppsScriptTeacher(pinInput.trim());
      setPinInput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'รหัสผ่านครูผู้สอนไม่ถูกต้อง');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="teacher-auth-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-2xl">
        <div className="h-1.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500" />
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 id="teacher-auth-title" className="text-lg font-bold text-slate-900">
                  {connectionMode === 'apps_script'
                    ? 'เข้าสู่โหมดครูผู้สอน (Google Sheets)'
                    : 'เชื่อมต่อ Google Sheets & Drive'}
                </h2>
                <p className="text-xs text-slate-500">
                  {connectionMode === 'apps_script'
                    ? hasTeacherPin
                      ? 'กรอกรหัสผ่านครูผู้สอนที่ตั้งไว้ในระบบ Apps Script'
                      : 'ตั้งรหัสผ่านครูผู้สอนครั้งแรก (4 ตัวอักษรขึ้นไป)'
                    : 'เลือกวิธีเชื่อมต่อเพื่อบันทึกข้อมูลลง Google Sheets และ Google Drive'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              aria-label="ปิดหน้าต่าง"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {connectionMode === 'apps_script' ? (
            <form onSubmit={handleAppsScriptPinSubmit} className="mt-5 space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs leading-relaxed text-emerald-900">
                กำลังเชื่อมต่อผ่าน <strong>Google Apps Script Web App</strong> (บันทึกตรงลง Google Sheet และ Google Drive ของครูโดยไม่ต้องใช้ Firebase)
              </div>

              <div>
                <label htmlFor="teacher-pin-input" className="block text-xs font-semibold text-slate-700">
                  {hasTeacherPin ? 'รหัสผ่านครูผู้สอน *' : 'กำหนดรหัสผ่านครูผู้สอนครั้งแรก *'}
                </label>
                <div className="relative mt-1.5">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="teacher-pin-input"
                    type="password"
                    required
                    minLength={4}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="กรอกรหัสผ่าน 4 ตัวอักษรขึ้นไป"
                    className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {submitting ? 'กำลังตรวจสอบ...' : 'เข้าสู่โหมดครู'}
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-xs leading-relaxed text-slate-700">
                <div className="font-bold text-indigo-950">แนะนำสำหรับเว็บจริง (เช่น Vercel):</div>
                <p className="mt-1">
                  ใช้ <strong>Google Apps Script Web App</strong> เพื่อเชื่อมต่อ Google Sheet & Google Drive ของครูโดยตรง — ไม่ต้องใช้ Firebase และนักเรียนทุกคนใช้งานได้ทันทีโดยไม่ต้องล็อกอิน
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSheetConfig();
                  }}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>ตั้งค่าเชื่อมต่อ Google Apps Script (ไม่มี Firebase)</span>
                </button>
              </div>

              {error && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950">
                  <p className="font-semibold">{error}</p>
                  {domainBlocked && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSheetConfig();
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      <span>เปิดหน้าตั้งค่า Apps Script / Google Client ID</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <span className="text-[11px] text-slate-500">หรือเชื่อมต่อผ่าน Google โดยตรง:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    ปิด
                  </button>
                  <GoogleSignInButton
                    onClick={handleGoogleSignIn}
                    disabled={submitting}
                    label={submitting ? 'กำลังเข้าสู่ระบบ...' : 'Sign in with Google'}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
