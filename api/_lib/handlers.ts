import { checkPassword, issueToken } from './auth';
import { ledgerAccess, redactSettingsForManager } from './access';
import { missingEnv } from './env';
import { bearer, queryParam, readJson, send, type Req, type Res } from './http';
import type { Json, Patch, Store } from './store';
import { parsePatch } from './validate';
import { mergeStaffShifts } from './staffwork';

export async function health(_req: Req, res: Res) {
  const missing = missingEnv();
  send(res, 200, { ok: true, app: 'fuel-ledger', configured: missing.length === 0, missing });
}

export async function login(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const missing = missingEnv();
  if (missing.length) return send(res, 503, { error: `Server not configured: set ${missing.join(', ')}`, missing });
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return send(res, 400, { error: 'Invalid JSON' });
  }
  const password = (body as { password?: unknown })?.password;
  if (!checkPassword(password)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return send(res, 401, { error: 'Wrong password' });
  }
  send(res, 200, issueToken());
}

export function dataHandler(getStore: () => Store) {
  return async function data(req: Req, res: Res) {
    const missing = missingEnv();
    if (missing.length) return send(res, 503, { error: `Server not configured: set ${missing.join(', ')}`, missing });
    try {
      const store = getStore();
      const access = await ledgerAccess(bearer(req), store);
      if (!access) return send(res, 401, { error: 'Login required' });
      const manager = access.role === 'manager';
      if (req.method === 'GET') {
        const since = Number(queryParam(req, 'rev'));
        if (Number.isFinite(since) && since > 0) {
          const rev = await store.rev();
          if (rev === since) return send(res, 200, { unchanged: true, rev });
        }
        const snap = await store.snapshot();
        return send(res, 200, manager ? { ...snap, settings: redactSettingsForManager(snap.settings) } : snap);
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        let body: unknown;
        try {
          body = await readJson(req);
        } catch {
          return send(res, 400, { error: 'Invalid JSON' });
        }
        const { patch, error } = parsePatch(body);
        if (!patch) return send(res, 400, { error });
        let merged = manager ? await restrictManager(patch, store) : false;
        // Never lose a shift a staff member saved from their phone after this copy was loaded.
        if (patch.days?.length) {
          const now = new Date();
          const stored = await Promise.all(patch.days.map((d) => store.day(String(d.date))));
          patch.days.forEach((d, i) => {
            if (mergeStaffShifts(d, stored[i], now)) merged = true;
          });
        }
        const rev = await store.apply(patch);
        return send(res, 200, merged ? { ok: true, rev, merged: true } : { ok: true, rev });
      }
      return send(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      console.error('[fuel-ledger] data error', err);
      return send(res, 500, { error: 'Database error – check MONGODB_URI and Atlas network access' });
    }
  };
}

/**
 * A manager runs the day but cannot change settings or the team, delete days,
 * or touch a day the owner has locked. Anything not allowed is dropped and the
 * client re-pulls (merged), so the manager's screen shows the real data again.
 */
export async function restrictManager(patch: Patch, store: Store): Promise<boolean> {
  let dropped = false;
  if (patch.settings) {
    delete patch.settings;
    dropped = true;
  }
  for (const k of ['deleteDays', 'deleteLpgDays', 'deleteWineDays'] as const) {
    if (patch[k]?.length) dropped = true;
    delete patch[k];
  }
  const isLocked = (d: Json | null | undefined) => !!d && d.locked === true;
  if (patch.days?.length) {
    const stored = await Promise.all(patch.days.map((d) => store.day(String(d.date))));
    const keep = patch.days.filter((_, i) => !isLocked(stored[i]));
    if (keep.length !== patch.days.length) dropped = true;
    patch.days = keep;
  }
  if (patch.lpgDays?.length || patch.wineDays?.length) {
    const snap = await store.snapshot();
    for (const k of ['lpgDays', 'wineDays'] as const) {
      const list = patch[k];
      if (!list?.length) continue;
      const stored = (snap[k] ?? {}) as Record<string, Json>;
      const keep = list.filter((d) => !isLocked(stored[String(d.date)]));
      if (keep.length !== list.length) dropped = true;
      patch[k] = keep;
    }
  }
  return dropped;
}
