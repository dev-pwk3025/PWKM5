import React, { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  Link2,
  PlusCircle,
  Sparkles,
  Unplug,
  X,
} from 'lucide-react';
import {
  type WorkspaceMetadata,
  extractSpreadsheetIdFromInput,
} from '../services/googleWorkspaceClassroom';
import {
  getStoredAppsScriptUrl,
  isValidAppsScriptUrl,
} from '../services/appsScriptClassroom';
import { buildAppsScriptCodeTemplate } from '../services/appsScriptTemplate';
import {
  getCustomGoogleClientId,
  isValidGoogleClientId,
  saveCustomGoogleClientId,
} from '../services/googleAuth';
import { useConfirm } from './WorkspaceConfirmModal';

interface SheetConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: WorkspaceMetadata | null;
  connectionMode: 'apps_script' | 'oauth' | 'none';
  onConnectAppsScript: (url: string) => Promise<void>;
  onDisconnectAppsScript: () => void;
  onConnectSheetId: (sheetId: string) => Promise<void>;
  onCreateNewSheet: () => Promise<void>;
  onNotify: (msg: string, tone: 'success' | 'error') => void;
}

export const SheetConfigModal: React.FC<SheetConfigModalProps> = ({
  isOpen,
  onClose,
  workspace,
  connectionMode,
  onConnectAppsScript,
  onDisconnectAppsScript,
  onConnectSheetId,
  onCreateNewSheet,
  onNotify,
}) => {
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<'apps_script' | 'oauth_sheet'>('apps_script');
  const [gasUrlInput, setGasUrlInput] = useState(() => getStoredAppsScriptUrl() ?? '');
  const [customClientIdInput, setCustomClientIdInput] = useState(
    () => getCustomGoogleClientId() ?? ''
  );
  const [sheetInput, setSheetInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [showCodePreview, setShowCodePreview] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!isOpen) return null;

  const activeGasUrl = getStoredAppsScriptUrl();
  const shareableUrl = activeGasUrl
    ? `${window.location.origin}${window.location.pathname}?gasUrl=${encodeURIComponent(activeGasUrl)}`
    : workspace
      ? `${window.location.origin}${window.location.pathname}?sheetId=${workspace.spreadsheetId}`
      : '';

  async function handleCopyAppsScriptCode() {
    try {
      await navigator.clipboard.writeText(buildAppsScriptCodeTemplate());
      setCopiedCode(true);
      onNotify('คัดลอกโค้ด Google Apps Script (Code.gs) แล้ว นำไปวางใน Google Sheet ได้เลย', 'success');
      window.setTimeout(() => setCopiedCode(false), 3000);
    } catch {
      setShowCodePreview(true);
      onNotify('กรุณาคัดลอกโค้ดจากกล่องด้านล่าง', 'error');
    }
  }

  async function handleCopyShareLink() {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      onNotify('คัดลอกลิงก์ห้องเรียนให้นักเรียนแล้ว', 'success');
    } catch {
      onNotify('ไม่สามารถคัดลอกลิงก์อัตโนมัติได้', 'error');
    }
  }

  async function handleSaveAppsScriptUrl(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = gasUrlInput.trim();
    if (!isValidAppsScriptUrl(cleaned)) {
      onNotify(
        'กรุณาวาง URL ของ Google Apps Script Web App ให้ถูกต้อง (ขึ้นต้นด้วย https://script.google.com/macros/s/... และลงท้ายด้วย /exec)',
        'error'
      );
      return;
    }

    const ok = await confirm({
      title: 'ยืนยันเชื่อมต่อผ่าน Google Apps Script',
      description:
        'ระบบจะซิงค์ข้อมูลรายชื่อนักเรียน การเช็คชื่อ ใบงาน และอัปโหลดรูปภาพไปยัง Google Sheets และ Google Drive ของคุณผ่าน Web App นี้โดยตรง (ไม่ต้องใช้ Firebase)',
      confirmLabel: 'เชื่อมต่อทันที',
    });
    if (!ok) return;

    setBusy(true);
    try {
      await onConnectAppsScript(cleaned);
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Apps Script URL นี้ได้',
        'error'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectGas() {
    const ok = await confirm({
      title: 'ยกเลิกการเชื่อมต่อ Apps Script',
      description: 'ต้องการถอดการเชื่อมต่อ Google Apps Script URL ออกจากเบราว์เซอร์นี้ใช่หรือไม่?',
      confirmLabel: 'ยกเลิกการเชื่อมต่อ',
      tone: 'danger',
    });
    if (!ok) return;
    onDisconnectAppsScript();
    setGasUrlInput('');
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

  function handleSaveCustomClientId(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = customClientIdInput.trim();
    if (cleaned && !isValidGoogleClientId(cleaned)) {
      onNotify(
        'รูปแบบ OAuth Client ID ไม่ถูกต้อง — ต้องไม่มีช่องว่าง และลงท้ายด้วย .apps.googleusercontent.com',
        'error'
      );
      return;
    }
    saveCustomGoogleClientId(cleaned || null);
    setCustomClientIdInput(cleaned);
    onNotify(
      cleaned
        ? 'บันทึก Google OAuth Client ID แล้ว — กรุณากดปุ่มเข้าสู่ระบบด้วย Google เพื่อใช้งาน'
        : 'ล้างค่า Google OAuth Client ID แล้ว',
      'success'
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-config-title"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-indigo-200 bg-white shadow-2xl"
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
                  เชื่อมต่อ Google Sheets & Google Drive (100%)
                </h2>
                <p className="text-xs text-slate-500">
                  รองรับการใช้งานบนเว็บจริง (Vercel / ทุกโดเมน) โดยไม่ต้องใช้ Firebase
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
            <div className="mt-4 space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-emerald-900">
                    เชื่อมต่อสำเร็จ ({connectionMode === 'apps_script' ? 'โหมด Apps Script' : 'โหมด Google OAuth'}):{' '}
                  </span>
                  <span className="font-medium text-slate-800">{workspace.spreadsheetTitle}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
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
                {shareableUrl && (
                  <button
                    type="button"
                    onClick={handleCopyShareLink}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 font-semibold text-indigo-800 transition-colors hover:bg-indigo-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>คัดลอกลิงก์ให้นักเรียนเข้าใช้งาน</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Mode Tabs */}
          <div className="mt-5 flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('apps_script')}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                activeTab === 'apps_script'
                  ? 'bg-white text-indigo-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Google Apps Script (แนะนำสำหรับเว็บจริง / Vercel)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('oauth_sheet')}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                activeTab === 'oauth_sheet'
                  ? 'bg-white text-indigo-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Google OAuth / จัดการ Sheet ID
            </button>
          </div>

          {activeTab === 'apps_script' ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 text-xs leading-relaxed text-slate-700">
                <div className="flex items-center gap-1.5 font-bold text-blue-950">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  <span>วิธีเชื่อมต่อใน 3 ขั้นตอน (ไม่ใช้ Firebase และไม่ติดปัญหา Unauthorized Domain)</span>
                </div>
                <ol className="mt-2 list-decimal space-y-1 pl-4">
                  <li>
                    สร้าง Google Sheet เปล่า 1 ไฟล์ แล้วเข้าเมนู{' '}
                    <strong>ส่วนขยาย (Extensions) &gt; Apps Script</strong>
                  </li>
                  <li>
                    ลบโค้ดเดิมออก กดปุ่ม <strong>คัดลอกโค้ด Code.gs</strong> ด้านล่างไปวางแล้วบันทึก → กด{' '}
                    <strong>Deploy &gt; New deployment &gt; Web app</strong> (เลือก Execute as: <strong>Me</strong>, Who has access: <strong>Anyone</strong>)
                  </li>
                  <li>
                    นำ URL ที่ได้ (ลงท้ายด้วย <code className="rounded bg-white px-1">/exec</code>) มาวางด้านล่าง แล้วกด{' '}
                    <strong>เชื่อมต่อ</strong> ได้ทันที (นักเรียนทุกคนใช้งานได้เลยโดยไม่ต้องล็อกอิน!)
                  </li>
                </ol>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCopyAppsScriptCode}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-800"
                  >
                    {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedCode ? 'คัดลอกโค้ดเรียบร้อยแล้ว' : 'คัดลอกโค้ด Code.gs'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCodePreview((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>{showCodePreview ? 'ซ่อนโค้ด' : 'ดูโค้ด Code.gs'}</span>
                  </button>
                </div>

                {showCodePreview && (
                  <textarea
                    readOnly
                    rows={8}
                    value={buildAppsScriptCodeTemplate()}
                    className="mt-3 w-full rounded-lg border border-slate-300 bg-slate-900 p-3 font-mono text-[11px] text-emerald-300"
                  />
                )}
              </div>

              <form onSubmit={handleSaveAppsScriptUrl} className="space-y-2.5">
                <label htmlFor="gas-url-input" className="block text-xs font-semibold text-slate-700">
                  วาง URL ของ Google Apps Script Web App (/exec) *
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="gas-url-input"
                    type="url"
                    required
                    value={gasUrlInput}
                    onChange={(e) => setGasUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-60"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>{busy ? 'กำลังเชื่อมต่อ...' : 'เชื่อมต่อทันที'}</span>
                  </button>
                </div>
              </form>

              {activeGasUrl && (
                <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-500">
                    เคล็ดลับ: สามารถตั้งค่าถาวรใน Vercel Environment Variable ชื่อ{' '}
                    <code className="rounded bg-slate-100 px-1 font-mono">VITE_APPS_SCRIPT_URL</code> ได้
                  </span>
                  <button
                    type="button"
                    onClick={handleDisconnectGas}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    <span>ถอดการเชื่อมต่อ</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {connectionMode === 'oauth' && (
                <>
                  <form onSubmit={handleLinkExisting} className="space-y-2.5">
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

                  <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCreateFresh}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
                    >
                      <PlusCircle className="h-3.5 w-3.5 text-emerald-600" />
                      <span>สร้างไฟล์ Google Sheet ใหม่</span>
                    </button>
                  </div>
                </>
              )}

              <form
                onSubmit={handleSaveCustomClientId}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-600" />
                  <span>วิธีแก้ Error 401: invalid_client &amp; จุดกำหนด Google OAuth Client ID</span>
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-slate-600">
                  <li>
                    ไปที่{' '}
                    <strong>Google Cloud Console (console.cloud.google.com)</strong> &gt;{' '}
                    <strong>APIs &amp; Services &gt; Library</strong> แล้วเปิดใช้งาน{' '}
                    <strong>Google Sheets API</strong> และ <strong>Google Drive API</strong>
                  </li>
                  <li>
                    เข้าเมนู <strong>OAuth consent screen</strong> ตั้งค่าชื่อแอปและเพิ่มอีเมลครูใน{' '}
                    <strong>Test users</strong> (หากยังไม่ Publish)
                  </li>
                  <li>
                    เข้าเมนู <strong>Credentials &gt; + Create Credentials &gt; OAuth client ID</strong>{' '}
                    เลือก Application type: <strong>Web application</strong>
                  </li>
                  <li>
                    ในช่อง <strong>Authorized JavaScript origins</strong> ให้เพิ่ม{' '}
                    <code className="rounded bg-white px-1 font-mono text-indigo-700">
                      {window.location.origin}
                    </code>{' '}
                    แล้วกด Create
                  </li>
                  <li>
                    คัดลอก <strong>Client ID</strong> (ลงท้ายด้วย{' '}
                    <code className="rounded bg-white px-1 font-mono">.apps.googleusercontent.com</code>)
                    มาวางในช่องด้านล่าง (หรือตั้งใน Vercel Environment Variable ชื่อ{' '}
                    <code className="rounded bg-white px-1 font-mono">VITE_GOOGLE_CLIENT_ID</code>)
                  </li>
                </ol>
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  <strong>ทางลัดที่ง่ายกว่า:</strong> หากไม่อยากตั้งค่า Google Cloud Console หรือติด{' '}
                  <code className="font-mono">401: invalid_client</code> ให้สลับไปใช้แท็บ{' '}
                  <strong>1. Google Apps Script</strong> ด้านบนได้เลย — ไม่ต้องใช้ OAuth Client ID และใช้งานได้ทันทีทุกโดเมน
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={customClientIdInput}
                    onChange={(e) => setCustomClientIdInput(e.target.value)}
                    placeholder="1234567890-xxxx.apps.googleusercontent.com"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    บันทึก Client ID
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
