import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { LoadingScreen } from './components/LoadingScreen';
import { SuspendedAccount } from './components/SuspendedAccount';
import { Toasts } from './components/UI';
import { useApp } from './context/AppContext';

const Auth = lazy(() => import('./pages/Auth'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Events = lazy(() => import('./pages/Events'));
const Guests = lazy(() => import('./pages/Guests'));
const Legal = lazy(() => import('./pages/Legal'));
const NotFound = lazy(() => import('./pages/NotFound'));
const PlatformAdmin = lazy(() => import('./pages/PlatformAdmin'));
const PublicEvent = lazy(() => import('./pages/PublicEvent'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));
const Team = lazy(() => import('./pages/Team'));
const ThemeGallery = lazy(() => import('./pages/ThemeGallery'));

function RequireAuth({ children }: { children?: ReactNode }) {
  const { user, loading, isDemo } = useApp();
  const location = useLocation();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!isDemo && user.accountStatus === 'suspended') return <SuspendedAccount />;
  if (!isDemo && user.role === 'platform_admin') return <Navigate to="/platform" replace />;
  return children ? <>{children}</> : <AppLayout />;
}

function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { user, loading, isDemo } = useApp();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: '/platform' }} />;
  if (!isDemo && user.accountStatus === 'suspended') return <SuspendedAccount />;
  if (!isDemo && user.role !== 'platform_admin') return <Navigate to="/app" replace />;
  return children;
}

function Home() {
  const { user, loading, isDemo } = useApp();
  if (loading) return <LoadingScreen />;
  return <Navigate to={user ? (!isDemo && user.role === 'platform_admin' ? '/platform' : '/app') : '/login'} replace />;
}

export default function App() {
  return <>
    <Suspense fallback={<LoadingScreen />}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<Auth mode="login" />} />
      <Route path="/register" element={<Auth mode="register" />} />
      <Route path="/forgot-password" element={<Auth mode="forgot" />} />
      <Route path="/e/:slug" element={<PublicEvent />} />
      <Route path="/legal/privacy" element={<Legal type="privacy" />} />
      <Route path="/legal/terms" element={<Legal type="terms" />} />
      <Route path="/legal/data-deletion" element={<Legal type="data-deletion" />} />
      <Route path="/app" element={<RequireAuth />}>
        <Route index element={<Dashboard />} />
        <Route path="events" element={<Events />} />
        <Route path="guests" element={<Guests />} />
        <Route path="reports" element={<Reports />} />
        <Route path="team" element={<Team />} />
        <Route path="themes" element={<ThemeGallery />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="/platform" element={<RequirePlatformAdmin><PlatformAdmin /></RequirePlatformAdmin>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
    <Toasts />
  </>;
}
