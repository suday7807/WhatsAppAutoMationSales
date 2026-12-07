import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import './index.css';
import { api } from './lib/api';
import { CampaignDetail } from './pages/CampaignDetail';
import { CampaignForm } from './pages/CampaignForm';
import { Campaigns } from './pages/Campaigns';
import { Contacts } from './pages/Contacts';
import { DemoKits } from './pages/DemoKits';
import { Login } from './pages/Login';
import { OptOuts } from './pages/OptOuts';
import { Overview } from './pages/Overview';
import { Replies } from './pages/Replies';
import { WhatsApp } from './pages/WhatsApp';

/** Shows the login page when the server has a password set and we are not logged in. */
function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'ok' | 'login'>('checking');
  useEffect(() => {
    api<{ required: boolean; authenticated: boolean }>('/auth/me')
      .then((r) => setState(r.authenticated ? 'ok' : 'login'))
      .catch(() => setState('ok')); // server unreachable: let the pages show their own errors
    const onRequired = () => setState('login');
    window.addEventListener('auth:required', onRequired);
    return () => window.removeEventListener('auth:required', onRequired);
  }, []);
  if (state === 'checking') return null;
  if (state === 'login') return <Login />;
  return <>{children}</>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Overview />} />
            <Route path="whatsapp" element={<WhatsApp />} />
            <Route path="contacts" element={<Contacts />} />
            <Route path="demo-kits" element={<DemoKits />} />
            <Route path="campaigns" element={<Campaigns />} />
            <Route path="campaigns/new" element={<CampaignForm />} />
            <Route path="campaigns/:id" element={<CampaignDetail />} />
            <Route path="campaigns/:id/edit" element={<CampaignForm />} />
            <Route path="replies" element={<Replies />} />
            <Route path="opt-outs" element={<OptOuts />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthGate>
  </StrictMode>,
);

// Home-screen app (PWA): register the service worker in production builds.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
