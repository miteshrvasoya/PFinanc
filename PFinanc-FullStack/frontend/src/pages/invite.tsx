import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { api } from '../lib/api';

/** Public page a family member opens from an invite link: shows who invited them, then lets them set a password (or sign in) to join. */
export default function InvitePage() {
  const router = useRouter();
  const token = typeof router.query.token === 'string' ? router.query.token : '';
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!router.isReady) return;
    if (!token) { setError('This invite link is incomplete.'); return; }
    api.getPublicInvitation(token).then((res: any) => {
      if (res.success) { setInfo(res.data); setName(res.data.name || ''); }
      else setError(res.error?.message || 'This invitation is invalid or has expired.');
    });
  }, [router.isReady, token]);

  const accept = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    const res: any = await api.acceptPublicInvitation(token, { name: name.trim() || undefined, password });
    setBusy(false);
    if (!res.success) { setError(res.error?.message || 'Could not accept the invitation.'); return; }
    localStorage.setItem('pfinanc_token', res.data.token);
    localStorage.setItem('pfinanc_household_id', res.data.householdId);
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 text-sm text-slate-300">
        <h1 className="text-xl font-bold text-white">Join your family on PFinanc</h1>
        {!info && !error && <p>Checking your invitation…</p>}
        {error && <p className="rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 px-3 py-2 text-xs">{error}</p>}
        {info && (
          <form onSubmit={accept} className="space-y-3">
            <p>
              <b className="text-white">{info.inviter_name}</b> invited <b className="text-white">{info.email}</b> to <b className="text-white">{info.household_name}</b> as <b className="text-indigo-300">{info.role}</b>.
            </p>
            <div>
              <label className="block text-xs mb-1">Your name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" />
            </div>
            <div>
              <label className="block text-xs mb-1">Password</label>
              <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" />
              <p className="text-[11px] text-slate-500 mt-1">New here? This becomes your password. Already have an account with this email? Enter your existing password.</p>
            </div>
            <button disabled={busy || password.length < 6} className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold">
              {busy ? 'Joining…' : 'Accept and join'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
