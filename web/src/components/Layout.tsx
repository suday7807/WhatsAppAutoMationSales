import { Ban, Inbox, LayoutGrid, LogOut, Megaphone, Menu, MonitorSmartphone, Moon, Send, Smartphone, Sun, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useWaStatus } from '../lib/hooks';
import { useTheme } from '../lib/theme';
import { cx } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/whatsapp', label: 'WhatsApp', icon: Smartphone },
  { to: '/contacts', label: 'Contacts', icon: Users },
  { to: '/demo-kits', label: 'Demo kits', icon: MonitorSmartphone },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { to: '/replies', label: 'Replies', icon: Inbox },
  { to: '/opt-outs', label: 'Opt-outs', icon: Ban },
];

/** Phone bottom bar: the 4 screens used most; everything else is under "More". */
const TABS = [
  { to: '/', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { to: '/replies', label: 'Replies', icon: Inbox },
  { to: '/whatsapp', label: 'WhatsApp', icon: Smartphone },
];

export function Layout() {
  const wa = useWaStatus();
  const { theme, toggle: toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [loginOn, setLoginOn] = useState(false);
  const location = useLocation();
  const connected = wa.state === 'ready';
  const dot = connected ? 'bg-green-500' : wa.state === 'disconnected' ? 'bg-red-500' : 'bg-amber-500';
  const waLabel = connected ? 'WhatsApp connected' : wa.state === 'disconnected' ? 'Not connected' : wa.state === 'qr' ? 'Scan the QR code' : 'Connecting…';
  const moreActive = !TABS.some((t) => (t.end ? location.pathname === t.to : location.pathname.startsWith(t.to)));

  useEffect(() => {
    api<{ required: boolean }>('/auth/me').then((r) => setLoginOn(r.required)).catch(() => {});
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.reload();
  }

  const sidebar = (
    <div className="pt-safe pb-safe flex h-full flex-col">
      <div className="flex items-center gap-2 px-5 py-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600 text-white">
          <Send size={16} />
        </div>
        <span className="text-[15px] font-semibold">WA Outreach</span>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setOpen(false)}
            className={({ isActive }) =>
              cx(
                'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-colors md:py-2',
                isActive ? 'bg-zinc-100 font-medium text-zinc-900' : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900',
              )
            }
          >
            <Icon size={16} />
            {label}
          </NavLink>
        ))}
        <button onClick={toggleTheme} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 md:py-2">
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
        {loginOn && (
          <button onClick={logout} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 md:py-2">
            <LogOut size={16} />
            Log out
          </button>
        )}
      </nav>
      <NavLink to="/whatsapp" onClick={() => setOpen(false)} className="m-3 flex items-center gap-2.5 rounded-lg border border-zinc-200 px-3 py-2.5 text-xs hover:bg-zinc-50">
        <span className={cx('h-2 w-2 shrink-0 rounded-full', dot)} />
        <span className="min-w-0">
          <span className="block font-medium text-zinc-800">{waLabel}</span>
          {wa.me && <span className="block truncate text-zinc-500">{wa.me.phone}</span>}
        </span>
      </NavLink>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 border-r border-zinc-200 bg-white md:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <aside className="absolute inset-y-0 left-0 w-64 bg-white" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* Phone top bar: name + live WhatsApp status */}
        <div className="pt-safe sticky top-0 z-30 border-b border-zinc-200 bg-white md:hidden">
          <div className="flex items-center gap-3 px-4 py-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-green-600 text-white">
              <Send size={14} />
            </div>
            <span className="font-semibold">WA Outreach</span>
            <button
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 text-zinc-700"
              style={{ minHeight: 0 }}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <NavLink to="/whatsapp" className="flex items-center gap-1.5 rounded-full border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700">
              <span className={cx('h-2 w-2 rounded-full', dot)} />
              {connected ? 'Connected' : wa.state === 'disconnected' ? 'Offline' : wa.state === 'qr' ? 'Scan QR' : 'Connecting'}
            </NavLink>
          </div>
        </div>
        {/* Extra bottom padding on phones so the tab bar never covers content. */}
        <div className="mx-auto max-w-6xl px-4 pt-5 pb-28 md:px-8 md:py-8">
          <Outlet />
        </div>
      </main>

      {/* Phone bottom tab bar */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white md:hidden">
        <div className="grid grid-cols-5">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'font-medium text-green-700' : 'text-zinc-500')
              }
            >
              <Icon size={20} />
              {label}
            </NavLink>
          ))}
          <button onClick={() => setOpen(true)} className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', moreActive ? 'font-medium text-green-700' : 'text-zinc-500')}>
            <Menu size={20} />
            More
          </button>
        </div>
      </nav>
    </div>
  );
}
