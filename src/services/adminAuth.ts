const STORAGE_KEY_ADMIN_HASH = 'ai_classroom_admin_auth_v1';

interface StoredAdminAuth {
  salt: string;
  hash: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256WithSalt(pin: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function getEnvTeacherPasscode(): string {
  try {
    return (import.meta.env.VITE_TEACHER_PASSCODE || '').trim();
  } catch {
    return '';
  }
}

export function hasLocalAdminPasscode(): boolean {
  if (getEnvTeacherPasscode()) return true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ADMIN_HASH);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
    return Boolean(parsed.salt && parsed.hash);
  } catch {
    return false;
  }
}

export async function setupOrVerifyLocalAdminPasscode(pinInput: string): Promise<string> {
  const pin = pinInput.trim();
  if (pin.length < 4) {
    throw new Error('รหัสผ่าน Admin ต้องมีอย่างน้อย 4 ตัวอักษร');
  }

  const envPin = getEnvTeacherPasscode();
  if (envPin) {
    if (pin !== envPin) {
      throw new Error('รหัสผ่าน Admin ไม่ถูกต้อง');
    }
    return 'เข้าสู่ระบบ Admin เรียบร้อยแล้ว';
  }

  let stored: StoredAdminAuth | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ADMIN_HASH);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
      if (parsed.salt && parsed.hash) {
        stored = { salt: parsed.salt, hash: parsed.hash };
      }
    }
  } catch {
    stored = null;
  }

  if (!stored) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const salt = bytesToHex(saltBytes);
    const hash = await sha256WithSalt(pin, salt);
    try {
      localStorage.setItem(STORAGE_KEY_ADMIN_HASH, JSON.stringify({ salt, hash }));
    } catch {
      // ignore storage errors
    }
    return 'ตั้งรหัสผ่าน Admin และเข้าสู่ระบบเรียบร้อยแล้ว';
  }

  const candidateHash = await sha256WithSalt(pin, stored.salt);
  if (candidateHash !== stored.hash) {
    throw new Error('รหัสผ่าน Admin ไม่ถูกต้อง');
  }
  return 'เข้าสู่ระบบ Admin เรียบร้อยแล้ว';
}
