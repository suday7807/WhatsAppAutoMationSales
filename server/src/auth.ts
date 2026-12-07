import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { getSetting, setSetting } from './db/db.js';

/**
 * Optional password login. Off unless APP_PASSWORD is set (the laptop setup stays open on
 * localhost); on the public server it protects the API, uploads and the live Socket.IO feed.
 */

const COOKIE = 'wa_auth';
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const LOGIN_TRIES_PER_MIN = 5;

/** Read on every call so tests (and a restart with a new password) pick it up. */
export const authPassword = () => process.env.APP_PASSWORD ?? '';
export const authEnabled = () => authPassword().length > 0;

function secret(): string {
  let s = getSetting('auth_secret', '');
  if (!s) {
    s = randomBytes(32).toString('hex');
    setSetting('auth_secret', s);
  }
  return s;
}

// The password's hash is part of the signature, so changing APP_PASSWORD logs everyone out.
const sign = (exp: number) =>
  createHmac('sha256', secret())
    .update(`${exp}|${createHash('sha256').update(authPassword()).digest('hex')}`)
    .digest('hex');

export function makeToken(now = Date.now()) {
  const exp = now + MAX_AGE_MS;
  return `${exp}.${sign(exp)}`;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function validToken(token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now || !sig) return false;
  return safeEqual(sig, sign(exp));
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** True when login is off, or the cookie header carries a valid session. */
export function isAuthed(cookieHeader: string | undefined) {
  return !authEnabled() || validToken(readCookie(cookieHeader, COOKIE));
}

/** Blocks requests without a session (when login is on). Mount on /api and /uploads. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.originalUrl.startsWith('/api/auth/') || isAuthed(req.headers.cookie)) return next();
  res.status(401).json({ error: 'Please log in', login: true });
}

const attempts = new Map<string, number[]>();

/** Test hook. */
export function resetLoginAttempts() {
  attempts.clear();
}

export const authRouter = Router();

authRouter.get('/me', (req, res) => {
  res.json({ required: authEnabled(), authenticated: isAuthed(req.headers.cookie) });
});

authRouter.post('/login', (req, res) => {
  if (!authEnabled()) return void res.json({ ok: true });
  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= LOGIN_TRIES_PER_MIN) {
    attempts.set(ip, recent);
    return void res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
  }
  const given = String(req.body?.password ?? '');
  // Compare hashes so the comparison is constant-time whatever the lengths.
  const ok = safeEqual(createHash('sha256').update(given).digest('hex'), createHash('sha256').update(authPassword()).digest('hex'));
  if (!ok) {
    recent.push(now);
    attempts.set(ip, recent);
    return void res.status(401).json({ error: 'Wrong password' });
  }
  attempts.delete(ip);
  res.cookie(COOKIE, makeToken(now), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: MAX_AGE_MS, path: '/' });
  res.json({ ok: true });
});

authRouter.post('/logout', (req, res) => {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });
  res.json({ ok: true });
});
