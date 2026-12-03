import type {
  Assignment,
  AttendanceRecord,
  SessionWeek,
  Student,
  Submission,
} from '../shared/classroomData';

const STORAGE_KEY_APPS_SCRIPT_URL = 'ai_classroom_apps_script_url';

export interface AppsScriptStateResponse {
  ok: boolean;
  error?: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  driveFolderId: string;
  driveFolderUrl: string;
  hasTeacherPin: boolean;
  students: Student[];
  weeks?: SessionWeek[];
  assignments: Assignment[];
  attendance: Record<string, AttendanceRecord>;
  submissions: Record<string, Submission>;
}

export function isValidAppsScriptUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec/.test(trimmed);
}

export function getStoredAppsScriptUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('gasUrl');
    if (fromQuery && isValidAppsScriptUrl(fromQuery)) {
      localStorage.setItem(STORAGE_KEY_APPS_SCRIPT_URL, fromQuery.trim());
      return fromQuery.trim();
    }
    const envUrl = (import.meta.env.VITE_APPS_SCRIPT_URL || '').trim();
    if (envUrl && isValidAppsScriptUrl(envUrl)) {
      return envUrl;
    }
    const stored = localStorage.getItem(STORAGE_KEY_APPS_SCRIPT_URL);
    return stored && isValidAppsScriptUrl(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function saveStoredAppsScriptUrl(url: string | null): void {
  try {
    if (url && isValidAppsScriptUrl(url)) {
      localStorage.setItem(STORAGE_KEY_APPS_SCRIPT_URL, url.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY_APPS_SCRIPT_URL);
    }
  } catch {
    // ignore storage errors
  }
}

export async function fetchClassroomFromAppsScript(
  gasUrl: string
): Promise<AppsScriptStateResponse> {
  const sep = gasUrl.includes('?') ? '&' : '?';
  const res = await fetch(`${gasUrl}${sep}action=state&_ts=${Date.now()}`, {
    method: 'GET',
  });
  const data = (await res.json()) as AppsScriptStateResponse;
  if (!data.ok) {
    throw new Error(data.error || 'ไม่สามารถอ่านข้อมูลจาก Google Apps Script ได้');
  }
  return data;
}

export async function postToAppsScript<T extends { ok: boolean; error?: string; message?: string }>(
  gasUrl: string,
  payload: Record<string, unknown>
): Promise<T> {
  // Using text/plain avoids CORS preflight OPTIONS requests in Google Apps Script Web Apps
  const res = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as T;
  if (!data.ok) {
    throw new Error(data.error || 'ไม่สามารถบันทึกลง Google Sheets / Google Drive ได้');
  }
  return data;
}

export function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error('รูปแบบไฟล์ภาพไม่ถูกต้อง'));
        return;
      }
      resolve({
        base64: result.slice(commaIdx + 1),
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.readAsDataURL(file);
  });
}
