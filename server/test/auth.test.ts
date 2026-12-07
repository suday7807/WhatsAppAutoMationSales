import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-'));

type A = typeof import('../src/auth.js');
let A: A;
let base = '';
let server: import('node:http').Server;

beforeAll(async () => {
  A = await import('../src/auth.js');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', A.authRouter);
  app.use(['/api', '/uploads'], A.requireAuth);
  app.get('/api/secret', (_req, res) => res.json({ ok: true }));
  app.get('/uploads/x.png', (_req, res) => res.send('img'));
  app.get('/', (_req, res) => res.send('dashboard'));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

beforeEach(() => {
  delete process.env.APP_PASSWORD;
  A.resetLoginAttempts();
});

const login = (password: string) =>
  fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

describe('password login', () => {
  it('is off when APP_PASSWORD is not set (laptop setup stays open)', async () => {
    expect((await fetch(`${base}/api/secret`)).status).toBe(200);
    expect(await (await fetch(`${base}/api/auth/me`)).json()).toEqual({ required: false, authenticated: true });
    expect(A.isAuthed(undefined)).toBe(true);
  });

  it('blocks the API and uploads without a session, but not the dashboard page', async () => {
    process.env.APP_PASSWORD = 'pass1234';
    expect((await fetch(`${base}/api/secret`)).status).toBe(401);
    expect((await fetch(`${base}/uploads/x.png`)).status).toBe(401);
    expect((await fetch(`${base}/`)).status).toBe(200);
    expect(await (await fetch(`${base}/api/auth/me`)).json()).toEqual({ required: true, authenticated: false });
  });

  it('logs in with the right password and the cookie unlocks the API and Socket.IO', async () => {
    process.env.APP_PASSWORD = 'pass1234';
    const res = await login('pass1234');
    expect(res.status).toBe(200);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^wa_auth=/);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect((await fetch(`${base}/api/secret`, { headers: { cookie } })).status).toBe(200);
    expect(A.isAuthed(cookie)).toBe(true); // what the Socket.IO handshake check uses
    expect(A.isAuthed('wa_auth=123.fake')).toBe(false);
  });

  it('rejects a wrong password and a session made with an old password', async () => {
    process.env.APP_PASSWORD = 'pass1234';
    expect((await login('nope')).status).toBe(401);
    const cookie = cookieOf(await login('pass1234'));
    process.env.APP_PASSWORD = 'changed99';
    expect((await fetch(`${base}/api/secret`, { headers: { cookie } })).status).toBe(401);
  });

  it('rejects expired sessions', () => {
    process.env.APP_PASSWORD = 'pass1234';
    const old = A.makeToken(Date.now() - 31 * 24 * 3600 * 1000);
    expect(A.validToken(old)).toBe(false);
    expect(A.validToken(A.makeToken())).toBe(true);
  });

  it('limits wrong guesses to 5 per minute', async () => {
    process.env.APP_PASSWORD = 'pass1234';
    for (let i = 0; i < 5; i++) expect((await login('bad')).status).toBe(401);
    expect((await login('pass1234')).status).toBe(429);
  });
});
