export interface AppleUserRecord {
  sub: string;
  email: string;
  updatedAt: string;
}

const appleUsersBySub = new Map<string, AppleUserRecord>();

export function getAppleUserBySub(sub: string): AppleUserRecord | null {
  const key = sub.trim();
  if (!key) return null;
  return appleUsersBySub.get(key) ?? null;
}

export function upsertAppleUser(sub: string, email: string): AppleUserRecord {
  const key = sub.trim();
  const normalizedEmail = email.trim().toLowerCase();
  if (!key || !normalizedEmail) {
    throw new Error("Both Apple sub and email are required");
  }
  const record: AppleUserRecord = {
    sub: key,
    email: normalizedEmail,
    updatedAt: new Date().toISOString(),
  };
  appleUsersBySub.set(key, record);
  return record;
}

export function clearAppleUserStore(): void {
  appleUsersBySub.clear();
}
