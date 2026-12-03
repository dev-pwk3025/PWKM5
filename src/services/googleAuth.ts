import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
] as const;

const STORAGE_KEY_CUSTOM_GIS_CLIENT_ID = 'ai_classroom_google_client_id';

export class UnauthorizedDomainError extends Error {
  hostname: string;
  constructor(hostname: string) {
    super(
      `โดเมน ${hostname} ยังไม่ได้รับสิทธิ์เข้าสู่ระบบ Google โดยตรง — แนะนำให้เชื่อมต่อผ่าน Google Apps Script (ใช้ได้ทุกโดเมนโดยไม่ต้องใช้ Firebase) หรือระบุ Google OAuth Client ID ของคุณเอง`
    );
    this.name = 'UnauthorizedDomainError';
    this.hostname = hostname;
  }
}

export function isValidGoogleClientId(value: string): boolean {
  const cleaned = value.trim();
  return /^[^\s]+\.apps\.googleusercontent\.com$/i.test(cleaned);
}

export function getCustomGoogleClientId(): string | null {
  try {
    const envId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
    if (envId && isValidGoogleClientId(envId)) return envId;
    const stored = localStorage.getItem(STORAGE_KEY_CUSTOM_GIS_CLIENT_ID)?.trim() || '';
    if (stored && isValidGoogleClientId(stored)) return stored;
    return null;
  } catch {
    return null;
  }
}

export function saveCustomGoogleClientId(clientId: string | null): void {
  try {
    const cleaned = clientId?.trim() || '';
    if (cleaned && isValidGoogleClientId(cleaned)) {
      localStorage.setItem(STORAGE_KEY_CUSTOM_GIS_CLIENT_ID, cleaned);
    } else {
      localStorage.removeItem(STORAGE_KEY_CUSTOM_GIS_CLIENT_ID);
    }
  } catch {
    // ignore storage errors
  }
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account consent',
});

// Strict in-memory caching only — never persist access tokens in localStorage/sessionStorage
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedGisEmail: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners(token: string | null) {
  for (const listener of tokenListeners) {
    listener(token);
  }
}

export function subscribeTokenChanges(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function initAuth(
  onAuthSuccess?: (email: string | null, token: string) => void,
  onAuthFailure?: (email: string | null) => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (cachedAccessToken && cachedGisEmail) {
      onAuthSuccess?.(cachedGisEmail, cachedAccessToken);
      return;
    }
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user.email, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user.email);
      }
    } else {
      if (!cachedGisEmail) {
        cachedAccessToken = null;
        notifyTokenListeners(null);
        onAuthFailure?.(null);
      }
    }
  });
}

function loadGisScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as unknown as { google?: { accounts?: { oauth2?: unknown } } }).google?.accounts?.oauth2) {
      resolve();
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-gis-client="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('โหลด Google Identity Services ไม่สำเร็จ')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.gisClient = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('โหลด Google Identity Services ไม่สำเร็จ'));
    document.head.appendChild(script);
  });
}

async function signInWithPureGis(clientId: string): Promise<{ email: string | null; accessToken: string }> {
  await loadGisScript();
  const googleObj = (
    window as unknown as {
      google?: {
        accounts?: {
          oauth2?: {
            initTokenClient: (cfg: {
              client_id: string;
              scope: string;
              callback: (resp: { access_token?: string; error?: string; error_description?: string }) => void;
              error_callback?: (err: { type?: string; message?: string }) => void;
            }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          };
        };
      };
    }
  ).google;

  const oauth2 = googleObj?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('ไม่สามารถเริ่มต้น Google Identity Services ได้');
  }

  const token = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: [...SCOPES, 'https://www.googleapis.com/auth/userinfo.email'].join(' '),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          const errRaw = `${resp.error || ''} ${resp.error_description || ''}`.toLowerCase();
          if (errRaw.includes('invalid_client') || errRaw.includes('deleted_client')) {
            reject(
              new Error(
                'ไม่พบ OAuth Client ID นี้ (401: invalid_client) — กรุณาตรวจสอบใน Google Cloud Console > APIs & Services > Credentials > OAuth client ID (Web application) และตรวจว่าลงท้ายด้วย .apps.googleusercontent.com หรือใช้โหมด Google Apps Script แทนได้ทันที'
              )
            );
            return;
          }
          reject(new Error(resp.error_description || resp.error || 'การขอสิทธิ์ Google ไม่สำเร็จ'));
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        if (err?.type === 'popup_closed') {
          reject(new Error('ปิดหน้าต่างเข้าสู่ระบบ Google ก่อนเสร็จสิ้น'));
          return;
        }
        if (err?.type === 'popup_failed_to_open') {
          reject(new Error('เบราว์เซอร์บล็อกหน้าต่างเข้าสู่ระบบ Google กรุณาอนุญาตป๊อปอัป'));
          return;
        }
        reject(new Error(err?.message || 'การเชื่อมต่อ Google OAuth ไม่สำเร็จ'));
      },
    });
    client.requestAccessToken({ prompt: 'consent' });
  });

  let email: string | null = null;
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      email = info.email ?? null;
    }
  } catch {
    email = null;
  }

  cachedAccessToken = token;
  cachedGisEmail = email ?? 'ผู้ใช้งาน Google';
  notifyTokenListeners(token);
  return { email: cachedGisEmail, accessToken: token };
}

export async function googleSignIn(): Promise<{ email: string | null; accessToken: string }> {
  const customClientId = getCustomGoogleClientId();
  if (customClientId) {
    try {
      isSigningIn = true;
      return await signInWithPureGis(customClientId);
    } finally {
      isSigningIn = false;
    }
  }

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('ไม่ได้รับสิทธิ์เข้าถึง Google Sheets และ Google Drive จากบัญชี Google');
    }
    cachedAccessToken = credential.accessToken;
    cachedGisEmail = null;
    notifyTokenListeners(cachedAccessToken);
    return { email: result.user.email, accessToken: cachedAccessToken };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/unauthorized-domain') {
      throw new UnauthorizedDomainError(window.location.hostname);
    }
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('ปิดหน้าต่างเข้าสู่ระบบก่อนเสร็จสิ้น');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function getAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  cachedGisEmail = null;
  notifyTokenListeners(null);
}

export async function logout(): Promise<void> {
  try {
    await auth.signOut();
  } catch {
    // ignore if pure GIS mode
  }
  cachedAccessToken = null;
  cachedGisEmail = null;
  notifyTokenListeners(null);
}
