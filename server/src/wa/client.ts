import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import pkg from 'whatsapp-web.js';
import type { Client as WAClient, Message } from 'whatsapp-web.js';
import { CHROME_PATH, SESSION_DIR } from '../config.js';
import { toWaDigits } from '../engine/phone.js';

const { Client, LocalAuth, MessageMedia } = pkg;

export type WaState = 'disconnected' | 'initializing' | 'qr' | 'authenticated' | 'ready';

export interface WaStatus {
  state: WaState;
  qr: string | null; // data URL
  me: { phone: string; name: string } | null;
  error: string | null;
  /** 8-character code for "Link with phone number" (refreshed by WhatsApp every ~3 min). */
  pairingCode: string | null;
  /** When the current state started (ms), so the panel can show "connecting for 4 min". */
  stateSince: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Automatic retries (20 s, 40 s, … apart) when WhatsApp fails to start, before giving up. */
const MAX_CONNECT_RETRIES = 5;
/** A start with no QR code and no login after this long counts as failed (the page load can hang forever). */
export const START_TIMEOUT_MS = 6 * 60_000;

/**
 * Kills Chrome/Edge processes still using our session folder (left behind when the app was
 * force-closed) and waits for them to exit, so the profile lock is free. Returns how many it killed.
 */
function killOrphanBrowsers(): number {
  try {
    if (process.platform === 'win32') {
      const needle = SESSION_DIR.replace(/\//g, '\\').toLowerCase().replace(/'/g, "''");
      const ps =
        `$p = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe' OR Name='chrome-headless-shell.exe'" | ` +
        `Where-Object { $_.CommandLine -and $_.CommandLine.Replace('/', '\\').ToLower().Contains('${needle}') }); ` +
        `foreach ($x in $p) { Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }; ` +
        `foreach ($x in $p) { Wait-Process -Id $x.ProcessId -Timeout 5 -ErrorAction SilentlyContinue }; ` +
        `Write-Output $p.Count`;
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30000 });
      return Number(out.trim()) || 0;
    }
    execFileSync('pkill', ['-f', SESSION_DIR], { stdio: 'ignore' });
    return 1;
  } catch {
    return 0; // nothing to kill
  }
}

/**
 * Deletes the saved WhatsApp login. Windows can keep Chrome's files locked for a few seconds after
 * Chrome is killed, so retry, and if deleting still fails move the folder aside instead (a new,
 * empty login folder is what matters). Returns false if neither worked.
 */
async function removeSessionDir(): Promise<boolean> {
  const dir = path.join(SESSION_DIR, 'session');
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      return true;
    } catch {
      killOrphanBrowsers();
      await sleep(2000);
    }
  }
  try {
    fs.renameSync(dir, path.join(SESSION_DIR, `session-old-${Date.now()}`));
    console.log('[wa] old login folder was locked; moved it aside');
    return true;
  } catch (e) {
    console.error('[wa] could not delete old session:', (e as Error).message);
    return false;
  }
}

/**
 * Wraps one whatsapp-web.js client (one WhatsApp number).
 * Events: 'status' (WaStatus), 'ack' (waId, ack), 'incoming' (Message)
 */
class WaManager extends EventEmitter {
  private client: WAClient | null = null;
  private status: WaStatus = { state: 'disconnected', qr: null, me: null, error: null, pairingCode: null, stateSince: Date.now() };

  getStatus(): WaStatus {
    return { ...this.status };
  }

  isReady() {
    return this.status.state === 'ready' && this.client !== null;
  }

  hasSavedSession() {
    return fs.existsSync(path.join(SESSION_DIR, 'session'));
  }

  private setStatus(patch: Partial<WaStatus>) {
    const changed = patch.state !== undefined && patch.state !== this.status.state;
    this.status = { ...this.status, ...patch, ...(changed ? { stateSince: Date.now() } : {}) };
    this.emit('status', this.getStatus());
  }

  private connecting = false;

  /** Bumped by Stop/Retry/Logout/shutdown so a start that is still getting ready gives up. */
  private generation = 0;

  async connect() {
    if (this.client || this.connecting) return;
    this.clearRetry(); // a manual Connect replaces a scheduled retry
    const gen = this.generation;
    this.connecting = true;
    this.setStatus({ state: 'initializing', qr: null, error: null });
    try {
      // A Chrome left over from a crash/force-close keeps the session locked; close it first.
      if (killOrphanBrowsers() > 0) {
        console.log('[wa] closed a leftover Chrome that was holding the WhatsApp session');
        await sleep(1500);
      }
    } finally {
      this.connecting = false;
    }
    // Stop (or Retry/Logout) was pressed while we were getting ready: don't launch Chrome.
    if (gen !== this.generation || this.client) return;

    const client = new Client({
      authStrategy: new LocalAuth({ dataPath: SESSION_DIR }),
      // Each startup step of whatsapp-web.js (page load, WhatsApp opening its connection) waits 30 s by
      // default and fails with "Waiting failed: 30000ms exceeded" on a slow start. Give it 3 minutes.
      authTimeoutMs: 180_000,
      puppeteer: {
        headless: true,
        executablePath: CHROME_PATH,
        // Chrome can take over 30 s (puppeteer's default) to start right after the laptop wakes up or
        // under load. On Windows puppeteer then wrongly reports "The browser is already running".
        timeout: 120_000,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          // whatsapp-web.js polls the page with requestAnimationFrame; if Chrome throttles a
          // background/headless page those polls stop and startup fails with "auth timeout"
          // (wwebjs issue #201940). Keep rendering and timers running.
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
        ],
      },
    });
    this.client = client;

    client.on('qr', async (qr: string) => {
      if (this.client !== client) return;
      this.clearStartTimer();
      const dataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 280 });
      this.setStatus({ state: 'qr', qr: dataUrl });
    });
    client.on('code', (code: string) => {
      if (this.client === client) this.setStatus({ pairingCode: code });
    });
    client.on('authenticated', () => {
      this.clearStartTimer();
      this.setStatus({ state: 'authenticated', qr: null, pairingCode: null });
      this.armReadyWatchdog(client);
    });
    client.on('auth_failure', (msg: string) => {
      this.setStatus({ error: `Login failed: ${msg}` });
      void this.teardown('disconnected');
    });
    client.on('ready', () => {
      this.clearReadyWatchdog();
      this.readyRetries = 0;
      this.connectFailures = 0;
      this.startHealthCheck(client);
      // If Chrome or the WhatsApp tab dies, restart instead of pretending to be connected.
      client.pupPage?.once('close', () => void this.recoverIfCurrent(client, 'WhatsApp tab closed'));
      client.pupBrowser?.once('disconnected', () => void this.recoverIfCurrent(client, 'Chrome closed'));
      const info = client.info;
      this.setStatus({
        state: 'ready',
        qr: null,
        error: null,
        me: info ? { phone: '+' + info.wid.user, name: info.pushname ?? '' } : null,
      });
    });
    client.on('disconnected', (reason: string) => {
      if (this.client !== client) return;
      if (reason === 'LOGOUT') {
        // The library tries to wipe the session while Chrome still holds it open, which fails on
        // Windows (EBUSY). Do a clean restart ourselves instead: close Chrome, wipe, new QR.
        const wasReady = this.status.state === 'ready';
        this.setStatus({
          state: 'initializing',
          qr: null,
          me: null,
          error: wasReady ? 'This device was logged out from the phone. Scan the new QR code to link again.' : null,
        });
        void this.restartFresh();
        return;
      }
      // Any other reason: the library destroys the client on its own; just drop our reference.
      this.setStatus({ error: `Disconnected: ${reason}` });
      void this.teardown('disconnected');
    });
    client.on('message_ack', (msg: Message, ack: number) => {
      this.emit('ack', msg.id._serialized, ack);
    });
    client.on('message', (msg: Message) => {
      this.emit('incoming', msg);
    });

    // whatsapp-web.js opens the WhatsApp page with no time limit; on an overloaded computer it can hang
    // forever without an error. If nothing happens (no QR, no login) within 6 minutes, count it as a failed start.
    this.clearStartTimer();
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.client === client && this.status.state === 'initializing')
        void this.handleStartFailure(client, 'WhatsApp Web did not load within 6 minutes');
    }, START_TIMEOUT_MS);

    try {
      await client.initialize();
    } catch (e) {
      if (this.client !== client) return; // superseded by a restart
      console.error('[wa] initialize failed:', e);
      const reason = (e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e)) || 'unknown error (see terminal)';
      await this.handleStartFailure(client, reason);
    }
  }

  /** A start that failed or hung: close Chrome and try again a few times (20 s, 40 s, …), then give up. */
  private async handleStartFailure(client: WAClient, reason: string) {
    if (this.client !== client) return;
    this.clearStartTimer();
    this.connectFailures++;
    if (this.connectFailures <= MAX_CONNECT_RETRIES) {
      // Usually temporary (slow Chrome start, a Chrome still closing). Close leftovers and try again.
      const waitS = 20 * this.connectFailures;
      console.log(`[wa] start failed (${reason}); trying again in ${waitS}s (attempt ${this.connectFailures}/${MAX_CONNECT_RETRIES})`);
      this.setStatus({ error: `Could not start WhatsApp (${reason}). Trying again in ${waitS} s (attempt ${this.connectFailures}/${MAX_CONNECT_RETRIES})…` });
      await this.teardown('initializing');
      killOrphanBrowsers();
      this.clearRetry();
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.connect();
      }, waitS * 1000);
      return;
    }
    this.connectFailures = 0;
    this.setStatus({ error: `Could not start WhatsApp: ${reason}. Click Connect to try again.` });
    await this.teardown('disconnected');
    killOrphanBrowsers();
  }

  private connectFailures = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;

  private clearStartTimer() {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  /** Retry button: start WhatsApp again from scratch, keeping the saved login (no new QR needed). */
  async restart() {
    this.generation++;
    this.clearRetry();
    this.connectFailures = 0;
    await this.teardown('initializing');
    killOrphanBrowsers();
    await sleep(2000);
    await this.connect();
  }

  /** Stop button: stop trying to connect. Keeps the saved login (unlike Logout, which unlinks). */
  async cancel() {
    this.generation++;
    this.clearRetry();
    this.connectFailures = 0;
    this.setStatus({ error: null });
    await this.teardown('disconnected');
    killOrphanBrowsers();
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private restarts: number[] = [];

  /** Closes the browser, deletes the saved session and starts again with a new QR code. */
  private async restartFresh() {
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < 5 * 60_000);
    this.restarts.push(now);
    this.generation++;
    await this.teardown('initializing');
    killOrphanBrowsers();
    await removeSessionDir();
    if (this.restarts.length > 3) {
      this.setStatus({ state: 'disconnected', error: 'WhatsApp keeps logging out. Wait a few minutes, then click Connect again.' });
      return;
    }
    await sleep(1500);
    await this.connect();
  }

  private readyTimer: NodeJS.Timeout | null = null;
  private readyRetries = 0;

  private clearReadyWatchdog() {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
  }

  /**
   * whatsapp-web.js sometimes logs in ("authenticated") but never fires "ready" (wwebjs issue
   * #201946). If that happens, restart the browser with the same saved session (no new QR).
   */
  private armReadyWatchdog(client: WAClient) {
    this.clearReadyWatchdog();
    this.readyTimer = setTimeout(async () => {
      if (this.client !== client || this.status.state === 'ready') return;
      this.readyRetries++;
      if (this.readyRetries > 3) {
        this.readyRetries = 0;
        await this.teardown('disconnected');
        this.setStatus({
          error: 'WhatsApp logged in but never finished loading. Open WhatsApp on your phone, check its internet, then click Connect again.',
        });
        return;
      }
      console.log(`[wa] logged in but not ready after 2 min, restarting browser (attempt ${this.readyRetries}/3)`);
      await this.teardown('initializing');
      killOrphanBrowsers();
      await sleep(2000);
      await this.connect();
    }, 120_000);
  }

  private healthTimer: NodeJS.Timeout | null = null;
  private recovering = false;
  private recoveries: number[] = [];

  private stopHealthCheck() {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
  }

  /** Every minute, asks the WhatsApp page for its state. A broken page ("detached Frame") throws. */
  private startHealthCheck(client: WAClient) {
    this.stopHealthCheck();
    this.healthTimer = setInterval(async () => {
      if (this.client !== client || this.status.state !== 'ready') return;
      try {
        await Promise.race([client.getState(), sleep(30_000).then(() => Promise.reject(new Error('health check timed out')))]);
      } catch (e) {
        await this.recoverIfCurrent(client, (e as Error).message ?? String(e));
      }
    }, 60_000);
  }

  private async recoverIfCurrent(client: WAClient, reason: string) {
    if (this.client === client) await this.recover(reason);
  }

  /**
   * The browser page broke while we thought we were connected. Restart Chrome with the saved
   * session (no new QR). Limited to 5 tries in 15 minutes so a real outage doesn't loop forever.
   */
  async recover(reason: string) {
    if (this.recovering || !this.client) return;
    this.recovering = true;
    try {
      const now = Date.now();
      this.recoveries = this.recoveries.filter((t) => now - t < 15 * 60_000);
      this.recoveries.push(now);
      if (this.recoveries.length > 5) {
        await this.teardown('disconnected');
        this.setStatus({ error: `WhatsApp keeps crashing (${reason}). Click Connect to try again.` });
        return;
      }
      console.log(`[wa] browser problem (${reason}), restarting WhatsApp with the saved session`);
      await this.teardown('initializing');
      killOrphanBrowsers();
      await sleep(2000);
    } finally {
      this.recovering = false;
    }
    await this.connect();
  }

  private async teardown(state: WaState) {
    this.clearReadyWatchdog();
    this.clearStartTimer();
    this.stopHealthCheck();
    const c = this.client;
    this.client = null;
    this.setStatus({ state, qr: null, pairingCode: null, me: state === 'disconnected' ? null : this.status.me });
    if (c) {
      try {
        await c.destroy();
      } catch {
        /* browser may already be gone */
      }
    }
  }

  /** Unlinks the device (next connect needs a fresh QR scan). */
  async logout() {
    this.generation++;
    this.clearRetry();
    this.connectFailures = 0;
    if (this.client) {
      try {
        await this.client.logout();
      } catch {
        /* ignore */
      }
    }
    await this.teardown('disconnected');
    killOrphanBrowsers();
    if (!(await removeSessionDir()))
      this.setStatus({ error: 'Could not remove the old WhatsApp login (files are locked). Restart the app, then click Connect.' });
  }

  /** Closes the browser but keeps the session (used on shutdown). */
  async shutdown() {
    this.generation++;
    this.clearRetry();
    await this.teardown('disconnected');
  }

  /**
   * "Link with phone number": returns an 8-character code to type in WhatsApp on the phone
   * (Linked devices → Link a device → Link with phone number instead). Only while waiting for a QR scan.
   */
  async requestPairingCode(phoneDigits: string): Promise<string> {
    if (!this.client || this.status.state !== 'qr') throw new Error('Wait until the QR code is shown, then try again.');
    const code = await this.client.requestPairingCode(phoneDigits, true);
    this.setStatus({ pairingCode: code });
    return code;
  }

  private requireClient(): WAClient {
    if (!this.client || !this.isReady()) throw new Error('WhatsApp is not connected');
    return this.client;
  }

  /** Returns the WhatsApp chat id for a phone, or null if the number is not on WhatsApp. */
  async resolveChatId(phoneE164: string): Promise<string | null> {
    const wid = await this.requireClient().getNumberId(toWaDigits(phoneE164));
    return wid ? wid._serialized : null;
  }

  /** Shows "typing…" for a moment, then sends the text. Returns the WhatsApp message id. */
  async sendText(chatId: string, text: string, typingMs = 0): Promise<string> {
    const client = this.requireClient();
    if (typingMs > 0) {
      try {
        const chat = await client.getChatById(chatId);
        await chat.sendStateTyping();
        await sleep(typingMs);
        await chat.clearState();
      } catch {
        /* typing indicator is cosmetic */
      }
    }
    const msg = await client.sendMessage(chatId, text, { linkPreview: true });
    return msg.id._serialized;
  }

  async sendImage(chatId: string, filePath: string, caption?: string): Promise<string> {
    const client = this.requireClient();
    const media = MessageMedia.fromFilePath(filePath);
    const msg = await client.sendMessage(chatId, media, caption ? { caption } : {});
    return msg.id._serialized;
  }

  /** Best-effort phone number for an incoming message sender (handles @c.us and @lid ids). */
  async senderPhone(msg: Message): Promise<string | null> {
    if (msg.from.endsWith('@c.us')) return '+' + msg.from.split('@')[0];
    try {
      const contact = await msg.getContact();
      if (contact?.number) return '+' + contact.number.replace(/\D/g, '');
    } catch {
      /* ignore */
    }
    return null;
  }
}

export const wa = new WaManager();
