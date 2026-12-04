import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AndroidOnboarding } from './components/AndroidOnboarding';
import { AppLayout } from './components/AppLayout';
import { LoadingScreen } from './components/LoadingScreen';
import { SuspendedAccount } from './components/SuspendedAccount';
import { Toasts } from './components/UI';
import { useApp } from './context/AppContext';
import { hasSeenOnboarding, markOnboardingSeen, shouldShowOnboarding } from './lib/onboarding';

const Auth = lazy(() => import('./pages/Auth'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Events = lazy(() => import('./pages/Events'));
const Guests = lazy(() => import('./pages/Guests'));
const Legal = lazy(() => import('./pages/Legal'));
const NotFound = lazy(() => import('./pages/NotFound'));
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
  return children ? <>{children}</> : <AppLayout />;
}

function Home() {
  const { user, loading } = useApp();
  if (loading) return <LoadingScreen />;
  return <Navigate to={user ? '/app' : '/login'} replace />;
}

export default function App() {
  const location = useLocation();
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const native = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const showOnboarding = !onboardingDismissed && shouldShowOnboarding({ native, pathname: location.pathname, seen: hasSeenOnboarding() });
  const finishOnboarding = () => {
    markOnboardingSeen();
    setOnboardingDismissed(true);
  };
  return <>
    <Suspense fallback={<LoadingScreen />}>
    {showOnboarding ? <AndroidOnboarding onFinish={finishOnboarding} /> : <Routes>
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
      <Route path="*" element={<NotFound />} />
    </Routes>}
    </Suspense>
    <Toasts />
  </>;
}
