import { readToken } from './auth';
import type { Json, Store } from './store';

export interface StaffRecord {
  id: string;
  name: string;
  phone?: string;
  active?: boolean;
  pinHash?: string;
  businesses?: string[];
  role?: string;
}

export type Access = { role: 'owner' } | { role: 'manager'; staff: StaffRecord };

export function staffRecords(settings: Json | null): StaffRecord[] {
  const list = settings?.staff as StaffRecord[] | undefined;
  return Array.isArray(list) ? list : [];
}

/**
 * Who is calling the ledger API: the owner (password login), or a manager whose
 * record is still active, still a manager and still has the same PIN.
 * Staff tokens never get ledger access.
 */
export async function ledgerAccess(token: string | undefined, store: Store, settings?: Json | null): Promise<Access | null> {
  const p = readToken(token);
  if (!p) return null;
  if (p.role === undefined || p.role === 'owner') return { role: 'owner' };
  if (p.role !== 'manager') return null;
  const s = settings !== undefined ? settings : await store.settings();
  const staff = staffRecords(s).find((x) => x.id === p.sid);
  if (!staff || staff.active === false || staff.role !== 'manager' || !staff.pinHash || staff.pinHash.slice(0, 12) !== p.ph) return null;
  return { role: 'manager', staff };
}

/** Never send PIN hashes to a manager's device. */
export function redactSettingsForManager(settings: Json | null): Json | null {
  if (!settings) return settings;
  return { ...settings, staff: staffRecords(settings).map((s) => (s.pinHash ? { ...s, pinHash: '•' } : s)) };
}
