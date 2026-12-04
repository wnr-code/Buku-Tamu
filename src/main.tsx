import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/dm-serif-display/400.css';
import { StrictMode } from 'react';
import { Capacitor } from '@capacitor/core';
import { IconContext } from '@phosphor-icons/react/dist/lib/context';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { initializeErrorReporting, reportError } from './lib/reporting';
import { registerAppServiceWorker } from './lib/service-worker';
import { initializeAndroidGoogleOAuth } from './lib/google-oauth';
import { AppProvider } from './context/AppContext';
import './styles/base.css';
import './styles/dashboard.css';
import './styles/pages.css';
import './styles/public.css';
import './styles/notices.css';
import './styles/local-backup.css';
import './styles/themes.css';
import './styles/reporting.css';
import './styles/payments.css';
import './styles/accessibility.css';
import './styles/native.css';
import './styles/redesign.css';
import './styles/android-modern.css';
import './styles/android-visual.css';
import './styles/onboarding.css';

document.documentElement.dataset.appPlatform = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
initializeErrorReporting();
if (import.meta.env.VITE_GOOGLE_ANDROID_LOGIN_ENABLED === 'true') {
  void initializeAndroidGoogleOAuth().catch(() => undefined);
}
if (import.meta.env.PROD) {
  void registerAppServiceWorker({ onError(error) { void reportError(error, 'service-worker'); } });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: Capacitor.isNativePlatform() ? 'duotone' : 'regular' }}>
      <AppErrorBoundary>
        <BrowserRouter>
          <AppProvider>
            <App />
          </AppProvider>
        </BrowserRouter>
      </AppErrorBoundary>
    </IconContext.Provider>
  </StrictMode>,
);
