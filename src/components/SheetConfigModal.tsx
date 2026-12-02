import React, { useState } from 'react';
import {
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Link2,
  PlusCircle,
  X,
} from 'lucide-react';
import {
  type WorkspaceMetadata,
  extractSpreadsheetIdFromInput,
} from '../services/googleWorkspaceClassroom';
import { useConfirm } from './WorkspaceConfirmModal';

interface SheetConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: WorkspaceMetadata | null;
  onConnectSheetId: (sheetId: string) => Promise<void>;
  onCreateNewSheet: () => Promise<void>;
  onNotify: (msg: string, tone: 'success' | 'error') => void;
}

export const SheetConfigModal: React.FC<SheetConfigModalProps> = ({
  isOpen,
  onClose,
  workspace,
  onConnectSheetId,
  onCreateNewSheet,
  onNotify,
}) => {
  const confirm = useConfirm();
  const [sheetInput, setSheetInput] = useState('');
  const [busy, setBusy] = useState(false);

  if (!isOpen) return null;

  const shareableUrl = workspace
    ? `${window.location.origin}${window.location.pathname}?sheetId=${workspace.spreadsheetId}`
    : '';

  async function handleCopyShareLink() {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      onNotify('คัดลอกลิงก์แชร์ห้องเรียนไปยังคลิปบอร์ดแล้ว', 'success');
    } catch {
      onNotify('ไม่สามารถคัดลอกลิงก์อัตโนมัติได้', 'error');
    }
  }

  async function handleLinkExisting(e: React.FormEvent) {
    e.preventDefault();
    const extracted = extractSpreadsheetIdFromInput(sheetInput);
    if (!extracted) {
      onNotify('กรุณาวาง URL หรือ Spreadsheet ID ของ Google Sheet ให้ถูกต้อง', 'error');
      return;
    }

    const ok = await confirm({
      title: 'เชื่อมต่อกับ Google Sheet ที่เลือก',
      description: `ระบบจะตรวจสอบและเพิ่มแท็บข้อมูลที่จำเป็น (Students, Attendance, Assignments, Submissions) หากยังไม่มีในไฟล์ Sheet ID: ${extracted}`,
      confirmLabel: 'เชื่อมต่อ Google Sheet นี้',
    });
    if (!ok) return;

    setBusy(true);
    try {
      await onConnectSheetId(extracted);
      setSheetInput('');
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Sheet ที่ระบุได้',
        'error'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFresh() {
    const ok = await confirm({
      title: 'สร้าง Google Sheet ห้องเรียนไฟล์ใหม่',
      description:
        'ระบบจะสร้างไฟล์ Google Sheet ใหม่ใน Google Drive ของคุณ พร้อมแท็บ Students, Attendance, Assignments และ Submissions และใส่ข้อมูลเริ่มต้น 20 คน + 5 ใบงาน',
      confirmLabel: 'สร้างไฟล์ Google Sheet ใหม่',
    });
    if (!ok) return;

    setBusy(true);
    try {
      await onCreateNewSheet();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ไม่สามารถสร้าง Google Sheet ใหม่ได้', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-config-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-1.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-blue-600" />
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <h2 id="sheet-config-title" className="text-lg font-bold text-slate-900">
                  ตั้งค่า Google Sheets & Google Drive
                </h2>
                <p className="text-xs text-slate-500">
                  จัดการไฟล์ฐานข้อมูลสเปรดชีตและโฟลเดอร์เก็บภาพผลงาน
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="ปิดหน้าต่าง"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {workspace && (
            <div className="mt-5 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs">
              <div>
                <div className="font-semibold text-emerald-900">ไฟล์ Google Sheet ที่ใช้งานอยู่</div>
                <div className="mt-0.5 font-medium text-slate-800">{workspace.spreadsheetTitle}</div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
                  ID: {workspace.spreadsheetId}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={workspace.spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 font-semibold text-emerald-800 transition-colors hover:bg-emerald-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>เปิด Google Sheets</span>
                </a>
                {workspace.driveFolderUrl && (
                  <a
                    href={workspace.driveFolderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 font-semibold text-blue-800 transition-colors hover:bg-blue-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>เปิดโฟลเดอร์ Google Drive</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 font-semibold text-indigo-800 transition-colors hover:bg-indigo-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>คัดลอกลิงก์ห้องเรียนให้นักเรียน</span>
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                หมายเหตุ: หากให้นักเรียนเช็คชื่อหรือส่งภาพเข้า Sheet เดียวกัน กรุณากดแชร์ไฟล์ Google Sheet ในหน้า Google Sheets เป็น{' '}
                <strong>ทุกคนที่มีลิงก์ (Editor)</strong> แล้วส่งลิงก์ห้องเรียนด้านบนให้นักเรียนเปิดใช้งาน
              </p>
            </div>
          )}

          <form onSubmit={handleLinkExisting} className="mt-5 space-y-2.5">
            <label htmlFor="link-sheet-input" className="block text-xs font-semibold text-slate-700">
              เชื่อมต่อกับ Google Sheet ที่มีอยู่แล้ว (วาง URL หรือ Spreadsheet ID)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="link-sheet-input"
                type="text"
                value={sheetInput}
                onChange={(e) => setSheetInput(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>เชื่อมต่อ Sheet</span>
              </button>
            </div>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={handleCreateFresh}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <PlusCircle className="h-3.5 w-3.5 text-emerald-600" />
              <span>สร้างไฟล์ Google Sheet ใหม่</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              เสร็จสิ้น
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
