import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { OverviewPage } from './pages/OverviewPage';
import { DiscoveryPage } from './pages/DiscoveryPage';
import { BuyersCrmPage } from './pages/BuyersCrmPage';
import { AutomationPage } from './pages/AutomationPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { MarketIntelPage } from './pages/MarketIntelPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage, IntegrationsPage, NotificationsPage, SettingsPage } from './pages/SystemPages';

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
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<OverviewPage />} />
            <Route path="discovery" element={<DiscoveryPage mode="discovery" />} />
            <Route path="extraction" element={<DiscoveryPage mode="extraction" />} />
            <Route path="buyers" element={<BuyersCrmPage mode="crm" />} />
            <Route path="verification" element={<BuyersCrmPage mode="verification" />} />
            <Route path="ai-intelligence" element={<BuyersCrmPage mode="ai" />} />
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
