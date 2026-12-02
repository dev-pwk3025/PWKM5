import React, { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { googleSignIn } from '../services/googleAuth';
import { GoogleSignInButton } from './GoogleSignInButton';

interface TeacherAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (email: string) => void;
}

export const TeacherAuthModal: React.FC<TeacherAuthModalProps> = ({
  isOpen,
  onClose,
  onAuthenticated,
}) => {
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  async function handleGoogleSignIn() {
    setError('');
    setSubmitting(true);
    try {
      const { user } = await googleSignIn();
      onAuthenticated(user.email || 'ผู้ใช้งาน Google');
      onClose();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          `โดเมน ${window.location.hostname} ยังไม่ได้รับอนุญาตสำหรับการเข้าสู่ระบบ กรุณาตรวจสอบการตั้งค่า Authorized domains`
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setError('ปิดหน้าต่างเข้าสู่ระบบก่อนเสร็จสิ้น');
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError('ไม่สามารถเข้าสู่ระบบด้วย Google ได้ กรุณาลองใหม่อีกครั้ง');
      }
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
                  เชื่อมต่อ Google Sheets & Drive
                </h2>
                <p className="text-xs text-slate-500">
                  เข้าสู่ระบบด้วยบัญชี Google เพื่อบันทึกและซิงค์ข้อมูลห้องเรียน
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

          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
              เมื่อเข้าสู่ระบบด้วย Google แล้ว:
              <ul className="mt-1.5 space-y-1">
                <li>
                  • <strong>นักเรียน:</strong> เช็คชื่อและอัปโหลดภาพใบงานลง Google Drive / Google Sheets ได้ทันที
                </li>
                <li>
                  • <strong>ครูผู้สอน ({`aek-apisit@pwk.ac.th`} หรือเจ้าของ Sheet):</strong>{' '}
                  จัดการรายชื่อ แก้ไขเวลาเรียน ให้คะแนน และมอบหมายใบงานใหม่ได้ครบทุกฟังก์ชัน
                </li>
              </ul>
            </div>

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium leading-relaxed text-red-700">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <GoogleSignInButton
                onClick={handleGoogleSignIn}
                disabled={submitting}
                label={submitting ? 'กำลังเข้าสู่ระบบ...' : 'Sign in with Google'}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
