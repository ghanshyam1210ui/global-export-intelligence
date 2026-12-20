import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((module) => ({ default: module.OverviewPage })));
const DiscoveryPage = lazy(() => import('./pages/DiscoveryPage').then((module) => ({ default: module.DiscoveryPage })));
const BuyersCrmPage = lazy(() => import('./pages/BuyersCrmPage').then((module) => ({ default: module.BuyersCrmPage })));
const AutomationPage = lazy(() => import('./pages/AutomationPage').then((module) => ({ default: module.AutomationPage })));
const CampaignsPage = lazy(() => import('./pages/CampaignsPage').then((module) => ({ default: module.CampaignsPage })));
const MarketIntelPage = lazy(() => import('./pages/MarketIntelPage').then((module) => ({ default: module.MarketIntelPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage })));
const AdminPage = lazy(() => import('./pages/SystemPages').then((module) => ({ default: module.AdminPage })));
const IntegrationsPage = lazy(() => import('./pages/SystemPages').then((module) => ({ default: module.IntegrationsPage })));
const NotificationsPage = lazy(() => import('./pages/SystemPages').then((module) => ({ default: module.NotificationsPage })));
const SettingsPage = lazy(() => import('./pages/SystemPages').then((module) => ({ default: module.SettingsPage })));

function ProtectedRoute({ children, adminOnly = false }: { children: React.ReactNode; adminOnly?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading GEI Platform...</div>;
  }
  if (!user) {
    return <AuthPage />;
  }
  if (adminOnly && user.role !== 'ADMIN') {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Suspense fallback={<div className="flex min-h-[60vh] items-center justify-center text-sm text-slate-500">Loading GEI workspace...</div>}>
                  <Layout />
                </Suspense>
              </ProtectedRoute>
            }
          >
            <Route index element={<OverviewPage />} />
            <Route path="discovery" element={<DiscoveryPage mode="discovery" />} />
            <Route path="extraction" element={<DiscoveryPage mode="extraction" />} />
            <Route path="buyers" element={<BuyersCrmPage key="crm" mode="crm" />} />
            <Route path="verification" element={<BuyersCrmPage key="verification" mode="verification" />} />
            <Route path="ai-intelligence" element={<BuyersCrmPage key="ai" mode="ai" />} />
            <Route path="search-history" element={<DiscoveryPage mode="history" />} />
            <Route path="automation" element={<AutomationPage />} />
            <Route path="campaigns" element={<CampaignsPage />} />
            <Route path="market-intelligence" element={<MarketIntelPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route
              path="admin"
              element={
                <ProtectedRoute adminOnly>
                  <AdminPage />
                </ProtectedRoute>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
