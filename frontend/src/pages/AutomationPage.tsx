import React, { useEffect, useState } from 'react';
import { Bot, Pause, Play, Plus, RotateCcw, Square, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface AutomationRun {
  id: string;
  status: string;
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
  discoveredCount: number;
  duplicatesSkipped: number;
  errorMessage: string | null;
  createdAt: string;
}

interface Automation {
  id: string;
  name: string;
  productName: string;
  targetCountry: string;
  schedule: string;
  status: string;
  totalRuns: number;
  totalBuyers: number;
  runs: AutomationRun[];
}

export function AutomationPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [productName, setProductName] = useState('');
  const [targetCountry, setTargetCountry] = useState('');
  const [schedule, setSchedule] = useState('MANUAL');
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await apiRequest<Automation[]>('/automations');
      setAutomations(data);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!automations.some(a => a.runs.some(r => ['QUEUED', 'RUNNING'].includes(r.status)))) return;
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [automations]);

  const handleCreate = async (e: React.FormEvent) => {
    try {
      e.preventDefault();
      await apiRequest('/automations', {
        method: 'POST',
        body: JSON.stringify({ name, productName, targetCountry, schedule }),
      });
      setName('');
      setProductName('');
      setTargetCountry('');
      setShowForm(false);
      setMsg('Automation workflow created.');
      void load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const triggerAction = async (id: string, action: string) => {
    try {
      await apiRequest(`/automations/${id}/${action}`, { method: 'POST' });
      setMsg(`Automation ${action} triggered.`);
      void load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (!window.confirm('Delete this workflow and its run history?')) return;
      await apiRequest(`/automations/${id}`, { method: 'DELETE' });
      void load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Automation Control Center</h1>
          <p className="text-sm text-slate-500">12-step automated discovery, verification, Gemini AI scoring, PostgreSQL persistence, and reporting via Redis/BullMQ.</p>
        </div>
        {canWrite && <button
          onClick={() => setShowForm(!showForm)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          New Automation
        </button>}
      </div>

      {msg && <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">{msg}</div>}

      {showForm && canWrite && (
        <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 md:grid-cols-4">
          <input required placeholder="Workflow Name" value={name} onChange={(e) => setName(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <input required placeholder="Product Name" value={productName} onChange={(e) => setProductName(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <input required placeholder="Target Country" value={targetCountry} onChange={(e) => setTargetCountry(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <select value={schedule} onChange={(e) => setSchedule(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">
            <option value="MANUAL">Manual</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </select>
          <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white md:col-span-4">
            Save Automation Workflow
          </button>
        </form>
      )}

      <div className="space-y-4">
        {automations.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
            <Bot className="mx-auto mb-2 h-7 w-7" />
            No automation workflows created yet.
          </div>
        ) : (
          automations.map((auto) => (
            <div key={auto.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">{auto.name}</h3>
                  <p className="text-xs text-slate-500">
                    {auto.productName} → {auto.targetCountry} • Schedule: {auto.schedule} • Runs: {auto.totalRuns} • Buyers: {auto.totalBuyers}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">{auto.status}</span>
                  {canWrite && auto.status === 'ACTIVE' && <button onClick={() => void triggerAction(auto.id, 'run')} title="Run Now" className="rounded bg-blue-600 p-1.5 text-white hover:bg-blue-700">
                    <Play className="h-3.5 w-3.5" />
                  </button>}
                  {canWrite && auto.status === 'ACTIVE' && <button onClick={() => void triggerAction(auto.id, 'pause')} title="Pause" className="rounded bg-amber-500 p-1.5 text-white hover:bg-amber-600">
                    <Pause className="h-3.5 w-3.5" />
                  </button>}
                  {canWrite && auto.status !== 'ACTIVE' && <button onClick={() => void triggerAction(auto.id, 'resume')} title="Resume" className="rounded bg-emerald-600 p-1.5 text-white hover:bg-emerald-700">
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>}
                  {canWrite && auto.status !== 'STOPPED' && <button onClick={() => void triggerAction(auto.id, 'stop')} title="Stop" className="rounded bg-slate-600 p-1.5 text-white hover:bg-slate-700">
                    <Square className="h-3.5 w-3.5" />
                  </button>}
                  {canWrite && <button onClick={() => void handleDelete(auto.id)} title="Delete" className="rounded bg-rose-600 p-1.5 text-white hover:bg-rose-700">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>}
                </div>
              </div>

              {auto.runs.length > 0 && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-700">Recent Runs:</div>
                  {auto.runs.map((r) => (
                    <div key={r.id} className="flex items-center justify-between">
                      <span>{r.stepLabel} ({r.currentStep}/{r.totalSteps}) — {r.discoveredCount} discovered</span>
                      <span className="font-semibold">{r.status}</span>
                      {r.errorMessage && <span role="alert" className="text-rose-700">{r.errorMessage}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
