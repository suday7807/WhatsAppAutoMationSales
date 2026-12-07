import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-notify-'));

type N = typeof import('../src/notify.js');
type Db = typeof import('../src/db/db.js');
let N: N;
let db: Db;

const calls: any[] = [];
const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
  calls.push(JSON.parse(init.body));
  return new Response('{}', { status: 200 });
});

beforeAll(async () => {
  db = await import('../src/db/db.js');
  N = await import('../src/notify.js');
});

beforeEach(() => {
  calls.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  N.resetNotifyState();
  N.saveNotifyConfig({ topic: 'wa-outreach-test1', events: {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = () => new Promise((r) => setImmediate(r));

describe('notify', () => {
  it('does nothing without a topic', async () => {
    N.saveNotifyConfig({ topic: '', events: {} });
    N.notify('paused', { title: 'x', message: 'y' });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respects switched-off events', async () => {
    N.saveNotifyConfig({ topic: 'wa-outreach-test1', events: { reply: false } });
    N.notify('reply', { title: 'x', message: 'y' });
    N.notify('paused', { title: 'p', message: 'q' });
    await flush();
    expect(calls.map((c) => c.title)).toEqual(['p']);
  });

  it('posts topic, title, message, priority and click link to ntfy', async () => {
    N.notify('reply', { title: 'Reply from Cafe', message: '+91…: price?', priority: 4, click: 'https://wa.me/919876543210' });
    await flush();
    expect(fetchMock.mock.calls[0][0]).toBe('https://ntfy.sh');
    expect(calls[0]).toMatchObject({
      topic: 'wa-outreach-test1', title: 'Reply from Cafe', message: '+91…: price?', priority: 4, click: 'https://wa.me/919876543210',
    });
  });

  it('throttles the same key for 10 minutes', async () => {
    N.notify('wa_down', { title: 'a', message: 'a' });
    N.notify('wa_down', { title: 'b', message: 'b' });
    N.notify('reply', { title: 'r1', message: 'x' }, 'reply:+911');
    N.notify('reply', { title: 'r2', message: 'x' }, 'reply:+912');
    await flush();
    expect(calls.map((c) => c.title)).toEqual(['a', 'r1', 'r2']);
  });
});

describe('watchWhatsApp', () => {
  const setup = () => {
    const wa = new EventEmitter();
    N.watchWhatsApp(wa);
    const emit = (state: string, error: string | null = null) => wa.emit('status', { state, error });
    return emit;
  };

  it('alerts right away when logged out from the phone (ready → qr)', async () => {
    const emit = setup();
    emit('ready');
    emit('initializing');
    emit('qr');
    await flush();
    expect(calls.map((c) => c.title)).toEqual(['WhatsApp logged out']);
  });

  it('alerts when WhatsApp stops with an error, even if the error comes after the state', async () => {
    const emit = setup();
    emit('ready');
    emit('disconnected');
    emit('disconnected', 'WhatsApp keeps crashing (detached Frame). Click Connect to try again.');
    await flush();
    expect(calls[0].title).toBe('WhatsApp disconnected');
    expect(calls[0].message).toContain('keeps crashing');
  });

  it('stays silent for a quick self-recovery, alerts if down for 10 minutes with a running campaign', async () => {
    vi.useFakeTimers();
    const emit = setup();
    emit('ready');
    emit('initializing'); // browser restart
    vi.advanceTimersByTime(60_000);
    emit('ready');
    vi.advanceTimersByTime(N.WA_DOWN_GRACE_MS);
    expect(fetchMock).not.toHaveBeenCalled();

    db.run(
      `INSERT INTO campaigns (name, status, intro_variations, link_variations, min_gap_s, max_gap_s, max_per_day,
         part_gap_min_s, part_gap_max_s, start_time, stop_time, days, created_at)
       VALUES ('C', 'running', '[]', '[]', 60, 60, 10, 0, 0, '00:00', '23:59', '[]', 0)`,
    );
    emit('initializing');
    vi.advanceTimersByTime(N.WA_DOWN_GRACE_MS + 1000);
    expect(calls.map((c) => c.title)).toEqual(['WhatsApp not connected']);
    expect(calls[0].message).toContain('1 running campaign');
  });
});
