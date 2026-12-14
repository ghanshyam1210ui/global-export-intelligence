import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ExternalLink, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface MarketOpportunity {
  id: string;
  country: string;
  productName: string;
  productCategory: string;
  industry: string;
  opportunityScore: number;
  demandIndicator: string;
  importTrendPercent: number | null;
  marketSizeUsdM: number | null;
  tariffNotes: string | null;
  competitorInsights: string | null;
  dataSource: string;
  sourceUrl: string | null;
  dataDate: string;
}

interface MarketAIResult {
  modelUsed: string;
  isAiGeneratedEstimate: boolean;
  opportunityScore: number;
  demandIndicator: string;
  hsCodeAnalysis: string;
  targetBuyerSegments: string[];
  regulatoryAndTariffConsiderations: string[];
  competitorLandscape: string;
  aiGeneratedInsights: string[];
  recommendedEntryStrategy: string;
  verificationNote: string;
}

export function MarketIntelPage() {
  const { user } = useAuth();
  const canAnalyze = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [items, setItems] = useState<MarketOpportunity[]>([]);
  const [productName, setProductName] = useState('');
  const [hsCode, setHsCode] = useState('');
  const [targetCountry, setTargetCountry] = useState('');
  const [industry, setIndustry] = useState('');
  const [aiResult, setAiResult] = useState<MarketAIResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingItems, setLoadingItems] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<MarketOpportunity[]>('/market')
      .then((data) => { if (active) setItems(data); })
      .catch((err) => { if (active) setLoadError(err instanceof Error ? err.message : 'Market reference data could not be loaded.'); })
      .finally(() => { if (active) setLoadingItems(false); });
    return () => { active = false; };
  }, []);

  const handleAnalyzeMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnalyzing(true);
    setAiError(null);
    setAiResult(null);
    try {
      const res = await apiRequest<MarketAIResult>('/market/analyze', {
        method: 'POST',
        body: JSON.stringify({
          productName,
          hsCode: hsCode || undefined,
          targetCountry,
          industry: industry || undefined,
        }),
      });
      setAiResult(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Market AI analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Market Intelligence</h1>
        <p className="text-sm text-slate-500">Country-wise export opportunities, HS-code market research via Gemini AI, and sourced trade baselines.</p>
      </div>

      {items.some((m) => /reference|seed_baseline/i.test(m.dataSource) || /^\\d{4}-Q[1-4]$/.test(m.dataDate)) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Historical reference baselines only — these values are not live market data. Verify the latest figures directly with the linked statistical sources before making commercial decisions.
        </div>
      )}
      {loadingItems && <p className="text-sm text-slate-500">Loading market reference data…</p>}
      {loadError && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{loadError}</div>}
      {!loadingItems && !loadError && items.length === 0 && <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600">No market reference records are currently available.</p>}

      {canAnalyze && <form onSubmit={handleAnalyzeMarket} className="rounded-xl border border-violet-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-violet-900">
          <Sparkles className="h-4 w-4 text-violet-600" />
          Gemini AI Export Market & HS Code Research
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <input required placeholder="Product Name *" value={productName} onChange={(e) => setProductName(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <input placeholder="HS Code (e.g., 091030)" value={hsCode} onChange={(e) => setHsCode(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <input required placeholder="Target Country *" value={targetCountry} onChange={(e) => setTargetCountry(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
          <input placeholder="Industry (Optional)" value={industry} onChange={(e) => setIndustry(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
        </div>
        <button type="submit" disabled={analyzing} className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
          <Sparkles className="h-3.5 w-3.5" />
          {analyzing ? 'Analyzing with Gemini...' : 'Run Gemini Market Analysis'}
        </button>

        {aiError && <div className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{aiError}</div>}

        {aiResult && (
          <div className="rounded-lg bg-violet-50/50 border border-violet-200 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between font-bold text-violet-900">
              <span>AI Opportunity Score: {aiResult.opportunityScore}/100 ({aiResult.demandIndicator})</span>
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] text-amber-900">AI-Generated Estimate</span>
            </div>
            <p><strong>HS Code Analysis:</strong> {aiResult.hsCodeAnalysis}</p>
            <p><strong>Target Buyer Segments:</strong> {aiResult.targetBuyerSegments.join(', ')}</p>
            <p><strong>Regulatory & Tariff Considerations:</strong> {aiResult.regulatoryAndTariffConsiderations.join('; ')}</p>
            <p><strong>Competitor Landscape:</strong> {aiResult.competitorLandscape}</p>
            <p><strong>Recommended Entry Strategy:</strong> {aiResult.recommendedEntryStrategy}</p>
            <p className="text-[11px] text-slate-500 italic">{aiResult.verificationNote}</p>
          </div>
        )}
      </form>}

      {items.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Export Opportunity Score by Country</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={items}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="country" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="opportunityScore" fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {items.map((m) => (
          <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">{m.country} — {m.productName}</h3>
                <p className="text-xs text-slate-500">{m.productCategory} • {m.industry}</p>
              </div>
              <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700">
                Score {m.opportunityScore}/100
              </span>
            </div>
            {( /reference|seed_baseline/i.test(m.dataSource) || /^\\d{4}-Q[1-4]$/.test(m.dataDate)) && (
              <p className="text-[11px] font-medium text-amber-800">Historical reference data · {m.dataDate} · not a live market feed</p>
            )}
            <div className="text-sm text-slate-700">{m.demandIndicator}</div>
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
              <div>Import Trend: <strong>{m.importTrendPercent !== null ? `+${m.importTrendPercent}%` : 'N/A'}</strong></div>
              <div>Market Size: <strong>{m.marketSizeUsdM !== null ? `$${m.marketSizeUsdM}M` : 'N/A'}</strong></div>
            </div>
            {m.tariffNotes && <p className="text-xs text-slate-600"><strong>Tariff & Compliance:</strong> {m.tariffNotes}</p>}
            {m.competitorInsights && <p className="text-xs text-slate-600"><strong>Competitor Insights:</strong> {m.competitorInsights}</p>}
            <div className="flex items-center justify-between pt-2 text-[11px] text-slate-500 border-t border-slate-100">
              <span>Source: {m.dataSource} ({m.dataDate})</span>
              {m.sourceUrl && (
                <a href={m.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
                  Reference <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
