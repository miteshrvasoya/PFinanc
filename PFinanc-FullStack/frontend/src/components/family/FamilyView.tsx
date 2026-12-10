import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/formatters';
import { Users, UserPlus, Shield, ShieldCheck, Eye, RefreshCw, X, Mail, Copy, Trash2, Ban, CheckCircle, LogOut, Crown } from 'lucide-react';

const SWITCHES: Array<{ key: string; label: string; hint: string }> = [
  { key: 'add_transactions', label: 'Add and edit transactions', hint: 'Not available to viewers' },
  { key: 'view_investments', label: 'See investments and portfolio', hint: '' },
  { key: 'use_ai', label: 'Use the AI advisor and voice entry', hint: '' },
];
const ROLE_STYLE: Record<string, string> = {
  OWNER: 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30',
  ADMIN: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
  MEMBER: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
  VIEWER: 'bg-slate-800 text-slate-400',
};

const Toggle: React.FC<{ on: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = ({ on, disabled, onChange }) => (
  <button type="button" disabled={disabled} onClick={() => onChange(!on)} aria-pressed={on}
    className={`w-9 h-5 rounded-full relative transition-colors ${on ? 'bg-emerald-500' : 'bg-slate-700'} ${disabled ? 'opacity-50' : ''}`}>
    <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${on ? 'left-4' : 'left-0.5'}`} />
  </button>
);

export const FamilyView: React.FC = () => {
  const { currentHousehold, user } = useAuth();
  const hid = currentHousehold?.id;
  const [data, setData] = useState<any>(null);
  const [invites, setInvites] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [form, setForm] = useState<{ email: string; name: string; role: string; permissions: Record<string, boolean> }>({ email: '', name: '', role: 'MEMBER', permissions: {} });
  const [created, setCreated] = useState<any>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const myRole = data?.my_role || currentHousehold?.role;
  const isOwner = myRole === 'OWNER';
  const isManager = isOwner || myRole === 'ADMIN';

  const load = useCallback(async () => {
    if (!hid) return;
    setLoading(true);
    const res: any = await api.getHousehold(hid);
    if (res.success) setData(res.data);
    if (res.success && ['OWNER', 'ADMIN'].includes(res.data.my_role)) {
      const inv: any = await api.getInvitations();
      if (inv.success) setInvites(inv.data || []);
    } else setInvites([]);
    setLoading(false);
  }, [hid]);
  useEffect(() => { load(); }, [load]);

  const say = (ok: boolean, text: string) => { setNotice({ ok, text }); setTimeout(() => setNotice(null), 5000); };
  const run = async (p: Promise<any>, okText: string) => {
    const res = await p;
    if (res.success) { say(true, okText); await load(); } else say(false, res.error?.message || 'That did not work.');
    return res.success;
  };

  const canManage = (m: any) => m.role !== 'OWNER' && m.user_id !== user?.id && (isOwner || (myRole === 'ADMIN' && m.role !== 'ADMIN'));
  const joinText = (inv: any) => inv.invite_url || `Invite code: ${inv.invite_code}`;
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); say(true, 'Copied.'); } catch { say(false, 'Could not copy. Select and copy it by hand.'); } };

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const res: any = await api.createInvitation({ email: form.email, name: form.name || undefined, role: form.role, permissions: form.permissions });
    if (res.success) { setCreated(res.data); setForm({ email: '', name: '', role: 'MEMBER', permissions: {} }); load(); }
    else say(false, res.error?.message || 'Could not create the invitation.');
  };

  const pending = invites.filter((i) => i.status === 'PENDING');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">Family</h2>
          <p className="text-sm text-slate-400">Invite family, choose what each person can do, and take access away any time.</p>
        </div>
        <div className="flex gap-2">
          {myRole && !isOwner && hid && (
            <button onClick={() => { if (confirm('Leave this household? You will lose access to its data.')) run(api.leaveHousehold(hid), 'You left the household.').then(() => window.location.reload()); }}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"><LogOut className="w-4 h-4" />Leave</button>
          )}
          {isManager && (
            <button onClick={() => { setCreated(null); setShowInvite(true); }} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-500/20">
              <UserPlus className="w-4 h-4" /><span>Invite family member</span>
            </button>
          )}
        </div>
      </div>

      {notice && <div className={`rounded-lg px-3 py-2 text-xs border ${notice.ok ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>{notice.text}</div>}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        {[
          { r: 'OWNER', icon: <ShieldCheck className="w-4 h-4" />, t: 'Everything, including roles, ownership and removing people.' },
          { r: 'ADMIN', icon: <Shield className="w-4 h-4" />, t: 'Invites members, manages accounts, sets member switches. Cannot manage other admins.' },
          { r: 'MEMBER', icon: <Users className="w-4 h-4" />, t: 'Records transactions in their own and shared accounts. Switches below can limit this.' },
          { r: 'VIEWER', icon: <Eye className="w-4 h-4" />, t: 'Read-only.' },
        ].map((x) => (
          <div key={x.r} className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
            <span className="font-bold text-slate-200 flex items-center gap-1.5">{x.icon}{x.r}</span>
            <p className="text-slate-400 text-[11px]">{x.t}</p>
          </div>
        ))}
      </div>

      {pending.length > 0 && (
        <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden">
          <div className="px-4 py-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wide border-b border-slate-800">Waiting to join</div>
          {pending.map((i) => (
            <div key={i.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs border-b border-slate-800/60 last:border-0">
              <div><span className="text-white font-semibold">{i.name || i.email}</span> <span className="text-slate-500">{i.name ? i.email : ''}</span>
                <div className="text-[11px] text-slate-500">{i.role} · expires {formatDate(i.expires_at)}</div></div>
              <div className="flex gap-2">
                <button onClick={() => copy(joinText(i))} className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"><Copy className="w-3.5 h-3.5" />{i.invite_url ? 'Copy link' : 'Copy code'}</button>
                <button onClick={() => run(api.revokeInvitation(i.id), 'Invitation cancelled.')} className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20">Cancel</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden">
        {loading && !data ? (
          <div className="flex items-center justify-center py-24 text-slate-400"><RefreshCw className="w-6 h-6 animate-spin text-indigo-500 mr-2" /><span>Loading members…</span></div>
        ) : (
          <div className="divide-y divide-slate-800/60">
            {(data?.members || []).map((m: any) => {
              const manage = isManager && canManage(m);
              const open = expanded === m.id;
              return (
                <div key={m.id} className="p-4 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <img src={m.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(m.name)}`} alt="" className="w-10 h-10 rounded-full border border-slate-700 bg-slate-800 object-cover" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white text-sm">{m.name}</span>
                          {m.user_id === user?.id && <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold border border-indigo-500/30">You</span>}
                          {m.status === 'SUSPENDED' && <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-semibold border border-amber-500/30">Suspended</span>}
                        </div>
                        <p className="text-slate-400 text-[11px]">{m.email} · joined {formatDate(m.joined_at)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {isOwner && manage ? (
                        <select value={m.role} onChange={(e) => run(api.updateMember(hid!, m.id, { role: e.target.value }), 'Role updated.')}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white">
                          <option value="ADMIN">ADMIN</option><option value="MEMBER">MEMBER</option><option value="VIEWER">VIEWER</option>
                        </select>
                      ) : <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${ROLE_STYLE[m.role]}`}>{m.role}</span>}
                      {manage && <button onClick={() => setExpanded(open ? null : m.id)} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">{open ? 'Close' : 'Access'}</button>}
                    </div>
                  </div>

                  {manage && open && (
                    <div className="mt-3 rounded-xl bg-slate-900/60 border border-slate-800 p-3 space-y-3">
                      {SWITCHES.map((sw) => {
                        const locked = m.role === 'ADMIN' || (m.role === 'VIEWER' && sw.key === 'add_transactions');
                        return (
                          <div key={sw.key} className="flex items-center justify-between gap-3">
                            <div><div className="text-slate-200">{sw.label}</div>{locked && <div className="text-[10px] text-slate-500">{m.role === 'ADMIN' ? 'Admins always have this' : 'Viewers are read-only'}</div>}</div>
                            <Toggle on={!!m.effective_permissions?.[sw.key]} disabled={locked} onChange={(v) => run(api.updateMember(hid!, m.id, { permissions: { [sw.key]: v } }), 'Access updated.')} />
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
                        <button onClick={() => run(api.updateMember(hid!, m.id, { status: m.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' }), m.status === 'SUSPENDED' ? 'Access restored.' : 'Access paused.')}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/10 text-amber-300 hover:bg-amber-500/20">
                          {m.status === 'SUSPENDED' ? <CheckCircle className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}{m.status === 'SUSPENDED' ? 'Restore access' : 'Pause access'}
                        </button>
                        {isOwner && m.status === 'ACTIVE' && (
                          <button onClick={() => { if (confirm(`Make ${m.name} the owner? You will become an admin.`)) run(api.transferOwnership(hid!, m.id), 'Ownership handed over.'); }}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20"><Crown className="w-3.5 h-3.5" />Make owner</button>
                        )}
                        <button onClick={() => { if (confirm(`Remove ${m.name} from the household?`)) run(api.removeMember(hid!, m.id), 'Member removed.'); }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"><Trash2 className="w-3.5 h-3.5" />Remove</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showInvite && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel w-full max-w-md rounded-2xl p-6 border border-slate-700 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <h3 className="font-bold text-white text-base">{created ? 'Invitation ready' : 'Invite family member'}</h3>
              <button onClick={() => setShowInvite(false)} className="p-1 rounded-lg text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            {created ? (
              <div className="mt-4 space-y-3 text-xs text-slate-300">
                <p>Send this to <b className="text-white">{created.email}</b>. It works for 7 days and only for that email.</p>
                <div className="rounded-lg bg-slate-900 border border-slate-700 p-3 break-all font-mono text-[11px] text-white select-all">{joinText(created)}</div>
                <div className="flex justify-end gap-2">
                  <button onClick={() => copy(joinText(created))} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5"><Copy className="w-4 h-4" />Copy</button>
                  <button onClick={() => setShowInvite(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold">Done</button>
                </div>
                {!created.invite_url && <p className="text-[11px] text-slate-500">They can paste this code in the mobile app (Sign in → Have an invite code?) or on the Join page. Set WEB_APP_URL on the server to get a ready-made link.</p>}
              </div>
            ) : (
              <form onSubmit={createInvite} className="mt-4 space-y-3.5 text-xs">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Email *</label>
                  <div className="relative"><Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                    <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="spouse@gmail.com"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-white" /></div>
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Name</label>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white" />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Role</label>
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white">
                    {isOwner && <option value="ADMIN">ADMIN (manages accounts and people)</option>}
                    <option value="MEMBER">MEMBER (records transactions)</option>
                    <option value="VIEWER">VIEWER (read-only)</option>
                  </select>
                </div>
                {form.role !== 'ADMIN' && (
                  <div className="space-y-2">
                    <div className="text-slate-300 font-medium">What they can do</div>
                    {SWITCHES.map((sw) => {
                      const locked = form.role === 'VIEWER' && sw.key === 'add_transactions';
                      return (
                        <div key={sw.key} className="flex items-center justify-between">
                          <span className="text-slate-300">{sw.label}</span>
                          <Toggle on={locked ? false : form.permissions[sw.key] ?? true} disabled={locked} onChange={(v) => setForm({ ...form, permissions: { ...form.permissions, [sw.key]: v } })} />
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="pt-3 flex justify-end gap-2 border-t border-slate-800">
                  <button type="button" onClick={() => setShowInvite(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold">Cancel</button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">Create invitation</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
