import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-client-'));

// Fake whatsapp-web.js: initialize() never finishes, like a WhatsApp page that hangs while loading.
const instances: FakeClient[] = [];
class FakeClient extends EventEmitter {
  destroyed = false;
  constructor() {
    super();
    instances.push(this);
  }
  initialize() {
    return new Promise<void>(() => {});
  }
  async destroy() {
    this.destroyed = true;
  }
}
vi.mock('whatsapp-web.js', () => ({
  default: { Client: FakeClient, LocalAuth: class {}, MessageMedia: class {} },
}));
// No PowerShell / Chrome killing in tests. `killed.n` = how many leftover Chromes the next check "finds".
const killed = vi.hoisted(() => ({ n: '0' }));
vi.mock('node:child_process', () => ({ execFileSync: () => killed.n }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,QR' } }));

type C = typeof import('../src/wa/client.js');
let C: C;

beforeAll(async () => {
  C = await import('../src/wa/client.js');
});

beforeEach(async () => {
  vi.useFakeTimers();
  killed.n = '0';
  await C.wa.cancel(); // start every test disconnected with no timers
  instances.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

const last = () => instances[instances.length - 1];

describe('WhatsApp start: timeout, Retry and Stop', () => {
  it('a start that hangs with no QR is retried after 6 minutes', async () => {
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(instances).toHaveLength(1);
    expect(C.wa.getStatus().state).toBe('initializing');

    await vi.advanceTimersByTimeAsync(C.START_TIMEOUT_MS);
    expect(instances[0].destroyed).toBe(true);
    expect(C.wa.getStatus().state).toBe('initializing');
    expect(C.wa.getStatus().error).toContain('Trying again in 20 s (attempt 1/5)');

    await vi.advanceTimersByTimeAsync(20_000);
    expect(instances).toHaveLength(2); // a fresh start
  });

  it('a QR code before 6 minutes means it loaded: no retry', async () => {
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(0);
    last().emit('qr', 'qr-data');
    await vi.advanceTimersByTimeAsync(0);
    expect(C.wa.getStatus().state).toBe('qr');

    await vi.advanceTimersByTimeAsync(C.START_TIMEOUT_MS + 60_000);
    expect(instances).toHaveLength(1);
    expect(C.wa.getStatus().state).toBe('qr');
  });

  it('Stop ends the attempt and nothing restarts later; the saved login is kept', async () => {
    const session = path.join(process.env.DATA_DIR!, 'wa-session', 'session');
    fs.mkdirSync(session, { recursive: true });
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(0);

    await C.wa.cancel();
    expect(C.wa.getStatus()).toMatchObject({ state: 'disconnected', error: null });
    expect(last().destroyed).toBe(true);

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(instances).toHaveLength(1);
    expect(fs.existsSync(session)).toBe(true);
  });

  it('Stop also cancels a scheduled automatic retry', async () => {
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(C.START_TIMEOUT_MS); // fails, retry scheduled in 20 s
    await C.wa.cancel();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(instances).toHaveLength(1);
    expect(C.wa.getStatus().state).toBe('disconnected');
  });

  it('Retry closes the current attempt and starts a fresh one', async () => {
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(0);
    void C.wa.restart();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(instances).toHaveLength(2);
    expect(instances[0].destroyed).toBe(true);
    expect(C.wa.getStatus().state).toBe('initializing');
  });

  it('Stop pressed while a start is still getting ready: Chrome is never launched', async () => {
    killed.n = '1'; // connect() finds a leftover Chrome and waits 1.5 s before launching
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(100);
    await C.wa.cancel();
    killed.n = '0';
    await vi.advanceTimersByTimeAsync(5_000);
    expect(instances).toHaveLength(0);
    expect(C.wa.getStatus().state).toBe('disconnected');
  });

  it('reports when the current state started', async () => {
    const before = Date.now();
    void C.wa.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(C.wa.getStatus().stateSince).toBeGreaterThanOrEqual(before);
  });
});
