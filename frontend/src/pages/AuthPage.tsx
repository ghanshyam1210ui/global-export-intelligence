import React, { useState } from 'react';
import { Globe2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

import { apiRequest } from '../lib/api';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [emailEnabled, setEmailEnabled] = useState(false);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [visible, setVisible] = useState(false);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setNotice('');
    setPassword('');
    setConfirm('');
    setCode('');
    setVisible(false);
  }

  async function openRecovery() {
    setSubmitting(true);
    try {
      const options = await apiRequest<{ emailEnabled: boolean }>('/auth/recovery-options');
      setEmailEnabled(Boolean(options?.emailEnabled));
      switchMode('forgot');
    } catch {
      switchMode('forgot');
      setEmailEnabled(false);
    } finally { setSubmitting(false); }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    setNotice('');
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else if (mode === 'register') {
        await register({ email: email.trim(), password, fullName, companyName: companyName || undefined });
      } else if (mode === 'forgot') {
        await apiRequest('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
        switchMode('reset');
        setNotice('If your account is active, check your work inbox and spam folder. Email codes expire after 15 minutes.');
      } else {
        if (password !== confirm) throw new Error('The passwords do not match.');
        await apiRequest('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: code.trim(), newPassword: password }) });
        switchMode('login');
        setNotice('Password updated. Sign in with your new password. Previous sessions have been signed out.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
            <Globe2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Global Export Intelligence</h1>
            <p className="text-xs text-slate-500">AI-Powered International Buyer Discovery Platform</p>
          </div>
        </div>

        {(mode === 'login' || mode === 'register') && <div className="mb-6 flex gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
          <button
            type="button"
            disabled={submitting} onClick={() => switchMode('login')}
            className={`flex-1 rounded-md py-1.5 ${mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
          >
            Sign In
          </button>
          <button
            type="button"
            disabled={submitting} onClick={() => switchMode('register')}
            className={`flex-1 rounded-md py-1.5 ${mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
          >
            Register
          </button>
        </div>}
        {mode === 'forgot' && <h2 className="mb-3 text-base font-semibold">Recover your account</h2>}
        {mode === 'reset' && <h2 className="mb-3 text-base font-semibold">Set a new password</h2>}
        {notice && <p role="status" className="mb-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{notice}</p>}
        {error && <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
        {mode === 'forgot' && !emailEnabled && (
          <p className="mb-3 text-sm text-slate-600">Use the private code you saved in Settings. Email recovery is not enabled. If you have no code, contact your administrator.</p>
        )}
        {(mode !== 'forgot' || emailEnabled) && <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  placeholder="Rajesh Sharma"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Company Name (Optional)</label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  placeholder="Bharat Agro Exports Pvt Ltd"
                />
              </div>
            </>
          )}

          {mode !== 'reset' && (
            <label className="block text-xs font-semibold text-slate-700">Work Email
              <input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" placeholder="exporter@company.in" />
            </label>
          )}
          {mode === 'reset' && (
            <label className="block text-xs font-semibold text-slate-700">Recovery code
              <input type="password" autoComplete="one-time-code" required value={code} onChange={e => setCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" placeholder="Email or saved recovery code" />
            </label>
          )}
          {mode !== 'forgot' && (
            <div>
              <div className="flex justify-between">
                <label htmlFor="gei-password" className="text-xs font-semibold text-slate-700">{mode === 'reset' ? 'New password' : 'Password'}</label>
                <button type="button" onClick={() => setVisible(!visible)} className="text-xs font-medium text-blue-700">{visible ? 'Hide password' : 'Show password'}</button>
              </div>
              <input id="gei-password" type={visible ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required minLength={mode === 'login' ? 1 : 8} maxLength={mode === 'login' ? undefined : 128} value={password}
                onChange={e => setPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder={mode === 'login' ? 'Your GEI password' : 'Minimum 8 characters'} />
            </div>
          )}
          {mode === 'reset' && (
            <label className="block text-xs font-semibold text-slate-700">Confirm new password
              <input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting
              ? 'Processing...'
              : mode === 'login' ? 'Sign In' : mode === 'forgot' ? 'Request email code' : mode === 'reset' ? 'Reset password' : 'Create Account'}
          </button>
        </form>}
        <div className="mt-4 flex flex-wrap justify-between gap-3 text-xs font-medium text-blue-700">
          {mode === 'login' && <button disabled={submitting} onClick={() => void openRecovery()}>Forgot password?</button>}
          {mode === 'forgot' && <button disabled={submitting} onClick={() => switchMode('reset')}>Use a saved recovery code</button>}
          {mode === 'reset' && emailEnabled && <button disabled={submitting} onClick={() => switchMode('forgot')}>Request a code</button>}
          {(mode === 'forgot' || mode === 'reset') && <button disabled={submitting} onClick={() => switchMode('login')}>Back to sign in</button>}
        </div>
      </div>
    </div>
  );
}
