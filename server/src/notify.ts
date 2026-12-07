import { randomBytes } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { get, getSetting, setSetting } from './db/db.js';

/**
 * Phone alerts through ntfy (https://ntfy.sh): the user installs the free ntfy app and subscribes
 * to a secret topic; we POST to that topic. Works even when WhatsApp itself is down.
 */

export type NotifyEvent = 'paused' | 'wa_down' | 'completed' | 'reply';
export const NOTIFY_EVENTS: NotifyEvent[] = ['paused', 'wa_down', 'completed', 'reply'];
export type NotifyEvents = Record<NotifyEvent, boolean>;

export interface NotifyConfig {
  topic: string;
  server: string;
  events: NotifyEvents;
}

export const TOPIC_RE = /^[A-Za-z0-9_-]{6,64}$/;
const DEFAULT_SERVER = 'https://ntfy.sh';
const THROTTLE_MS = 10 * 60_000;
const RETRY_DELAYS_MS = [30_000, 120_000];
/** How long WhatsApp may stay not-ready (while a campaign runs) before we alert. */
export const WA_DOWN_GRACE_MS = 10 * 60_000;

export function getNotifyConfig(): NotifyConfig {
  let events: Partial<NotifyEvents> = {};
  try {
    events = JSON.parse(getSetting('notify_events', '{}'));
  } catch {
    /* use defaults */
  }
  return {
    topic: getSetting('ntfy_topic', ''),
    server: getSetting('ntfy_server', DEFAULT_SERVER).replace(/\/+$/, '') || DEFAULT_SERVER,
    events: Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, events[e] !== false])) as NotifyEvents,
  };
}

export function saveNotifyConfig(cfg: { topic: string; events: Partial<NotifyEvents> }) {
  setSetting('ntfy_topic', cfg.topic);
  setSetting('notify_events', JSON.stringify(Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, cfg.events[e] !== false]))));
}

export function suggestTopic() {
  return 'wa-outreach-' + randomBytes(8).toString('hex').slice(0, 12);
}

export interface Alert {
  title: string;
  message: string;
  priority?: 1 | 2 | 3 | 4 | 5; // ntfy: 1 min … 3 default … 5 max
  tags?: string[];
  click?: string;
}

const lastSent = new Map<string, number>();

/** Test hook: forget throttle state. */
export function resetNotifyState() {
  lastSent.clear();
}

async function post(server: string, topic: string, a: Alert) {
  const res = await fetch(server, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, title: a.title, message: a.message, priority: a.priority ?? 3, tags: a.tags, click: a.click }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ntfy answered ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

/**
 * Sends a phone alert if a topic is set and this event is switched on. Never throws.
 * `key` throttles repeats: the same key is sent at most once per 10 minutes.
 */
export function notify(event: NotifyEvent, a: Alert, key: string = event): void {
  const cfg = getNotifyConfig();
  if (!cfg.topic || !cfg.events[event]) return;
  const now = Date.now();
  if (now - (lastSent.get(key) ?? 0) < THROTTLE_MS) return;
  lastSent.set(key, now);

  const attempt = (n: number) => {
    post(cfg.server, cfg.topic, a).catch((e) => {
      if (n < RETRY_DELAYS_MS.length) {
        setTimeout(() => attempt(n + 1), RETRY_DELAYS_MS[n]).unref?.();
      } else {
        console.error(`[notify] could not send "${a.title}":`, (e as Error).message);
      }
    });
  };
  attempt(0);
}

/** Used by the Test button: sends right away (no throttle, no event filter) and reports errors. */
export async function sendTest(topic?: string) {
  const cfg = getNotifyConfig();
  const t = topic || cfg.topic;
  if (!t) throw new Error('Set a topic first.');
  await post(cfg.server, t, {
    title: 'WA Outreach test',
    message: 'Alerts are working. You will get a message here if a campaign stops or WhatsApp disconnects.',
    tags: ['white_check_mark'],
  });
}

/**
 * Watches WhatsApp status changes and alerts when WhatsApp goes down for real:
 *  - logged out from the phone (ready → qr): right away
 *  - stopped with an error (gave up restarting, failed to start): right away
 *  - not back to ready within 10 minutes while a campaign is running
 * Short self-recoveries (a browser restart that is ready again in a minute or two) stay silent.
 */
export function watchWhatsApp(wa: EventEmitter) {
  let prev = 'disconnected';
  let wasReady = false;
  let lastError: string | null = null; // the error we already alerted about
  let downTimer: NodeJS.Timeout | null = null;
  const clearDown = () => {
    if (downTimer) clearTimeout(downTimer);
    downTimer = null;
  };
  const runningCampaigns = () => get<{ n: number }>("SELECT COUNT(*) n FROM campaigns WHERE status = 'running'")?.n ?? 0;

  wa.on('status', (s: { state: string; error: string | null }) => {
    if (s.state === 'ready') {
      wasReady = true;
      lastError = null;
      clearDown();
      prev = s.state;
      return;
    }

    if (wasReady && s.state === 'qr' && prev !== 'qr') {
      notify('wa_down', {
        title: 'WhatsApp logged out',
        message: 'WhatsApp was logged out. Open WA Outreach on the laptop and scan the new QR code. Campaigns are waiting.',
        priority: 5,
        tags: ['warning'],
      });
    } else if (s.state === 'disconnected' && s.error && s.error !== lastError) {
      // The error can arrive in the same event as the state or right after it, so key on the error text.
      lastError = s.error;
      notify('wa_down', {
        title: 'WhatsApp disconnected',
        message: `${s.error}\nCampaigns are waiting until WhatsApp is connected again.`,
        priority: 5,
        tags: ['warning'],
      });
    }

    // Any time WhatsApp is not ready (including stuck at startup), alert if it stays that way.
    if (!downTimer) {
      downTimer = setTimeout(() => {
        downTimer = null;
        const n = runningCampaigns();
        if (n > 0)
          notify('wa_down', {
            title: 'WhatsApp not connected',
            message: `WhatsApp has not been connected for 10 minutes. ${n} running campaign${n === 1 ? '' : 's'} waiting. Check the laptop.`,
            priority: 4,
            tags: ['warning'],
          });
      }, WA_DOWN_GRACE_MS);
      downTimer.unref?.();
    }
    prev = s.state;
  });
}
