import { Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert, Button, inputCls } from '../components/ui';
import { api } from '../lib/api';

export function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/login', { body: { password } });
      window.location.reload(); // reconnect the live feed with the new session
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-600 text-white">
            <Send size={18} />
          </div>
          <span className="text-lg font-semibold">WA Outreach</span>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-zinc-800">Password</span>
          <input
            type="password"
            autoComplete="current-password"
            autoFocus
            className={inputCls}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <div className="mt-3">
            <Alert tone="red">{error}</Alert>
          </div>
        )}
        <Button type="submit" variant="primary" className="mt-4 w-full" disabled={busy || !password}>
          {busy ? 'Logging in…' : 'Log in'}
        </Button>
      </form>
    </div>
  );
}
