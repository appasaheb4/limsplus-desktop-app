import {
  HashRouter as Router,
  Routes,
  Route,
  Navigate,
} from 'react-router-dom';
import Workspaces from './modules/workspaces/workspaces.screen';
import IntegrationPlatform from '../../integration-platform/src/integration-platform/integrationPlatform.screen';
import IntegrationDashboard from '../../integration-platform/src/integration-dashboard.screen';
import IntegrationPlatformAccess from '../../integration-platform/src/integration-platform-access';
import ActivationKeyGate from './modules/license-activation/activation-key-gate.component';
import { service } from '../core-service/rest-api';

import { stores } from '../core-store';
import { useCallback, useEffect, useState } from 'react';
import type { DesktopActivationProfile } from './modules/license-activation/desktop-activation-profile.types';
import {
  // activationProfileLabel,
  extractLocalLoginCompanyCode,
  hasActivationProfileContent,
} from './modules/license-activation/desktop-activation-profile.types';
import {
  refreshLocalLoginCompanyFromStore,
  setLocalLoginCompanyCode,
} from '../core-utils';

const { ipcRenderer } = window.require('electron');
const isIntegrationProduct =
  process.env.REACT_APP_PRODUCT === 'integration-platform';

type DashboardWithWelcomeProps = {
  activationProfile: DesktopActivationProfile | null;
};

function DashboardWithWelcome({ activationProfile }: DashboardWithWelcomeProps) {
  //const companyName = activationProfileLabel(activationProfile);
  return (
    <div className='flex min-h-screen w-full flex-col'>
      {/* <header className='w-full border-b border-neutral-200 bg-neutral-100 px-4 py-3 text-base font-semibold text-neutral-900'>
        {companyName ? `Welcome ${companyName}` : 'Welcome'}
      </header> */}
      <Workspaces activationProfile={activationProfile} />
    </div>
  );
}

async function renewDesktopSession(
  systemConfig: Record<string, unknown>,
): Promise<string> {
  const activationKey = String(
    (await ipcRenderer.invoke('get-activation-key')) || '',
  ).trim();
  if (!activationKey) return '';
  const profile = (await ipcRenderer.invoke(
    'get-activation-profile',
  )) as DesktopActivationProfile | null;
  const clientName =
    profile?.desktopAppConfiguration?.sessionDetails?.systemConfig?.clientName;
  const result = (await service
    .post('/company/activationDesktopApp', {
      filter: {
        activeKey: activationKey,
        systemConfig: {
          ...(typeof clientName === 'string' && clientName.trim()
            ? { clientName: clientName.trim() }
            : {}),
          ...systemConfig,
        },
      },
    })
    .then((response) => response.data)) as {
    success?: boolean | number;
    accessToken?: string;
    refreshToken?: string;
  };
  if (!result?.success || !result.accessToken) return '';
  await ipcRenderer.invoke('accessToken', result.accessToken);
  if (result.refreshToken) {
    await ipcRenderer.invoke('refreshToken', result.refreshToken);
  }
  return result.accessToken.trim();
}

function App() {
  const [licenseReady, setLicenseReady] = useState<
    'checking' | 'required' | 'activated'
  >('checking');
  const [activationProfile, setActivationProfile] =
    useState<DesktopActivationProfile | null>(null);
  const [desktopSession, setDesktopSession] = useState<
    'checking' | 'active' | 'revoked' | 'unreachable'
  >('checking');
  const [sessionCheck, setSessionCheck] = useState(0);

  const loadActivationProfile = useCallback(async () => {
    try {
      const stored = (await ipcRenderer.invoke(
        'get-activation-profile',
      )) as DesktopActivationProfile | null;
      const profile = hasActivationProfileContent(stored) ? stored : null;
      setActivationProfile(profile);
      const code = extractLocalLoginCompanyCode(profile);
      if (code) {
        setLocalLoginCompanyCode(code);
      } else {
        await refreshLocalLoginCompanyFromStore();
      }
    } catch {
      setActivationProfile(null);
    }
  }, []);

  useEffect(() => {
    stores.setLoading(false);
  }, []);

  useEffect(() => {
    if (isIntegrationProduct) return;
    let cancelled = false;
    void ipcRenderer
      .invoke('get-license-activation-status')
      .then((res: { activated?: boolean; activationProfile?: unknown }) => {
        if (cancelled) return;
        if (!isIntegrationProduct) {
          setLicenseReady(res?.activated ? 'activated' : 'required');
        }
        const profile = res?.activationProfile as DesktopActivationProfile | null;
        const next = hasActivationProfileContent(profile) ? profile : null;
        setActivationProfile(next);
        const code = extractLocalLoginCompanyCode(next);
        if (code) setLocalLoginCompanyCode(code);
        else void refreshLocalLoginCompanyFromStore();
      })
      .catch(() => {
        if (!cancelled && !isIntegrationProduct) setLicenseReady('required');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onLicenseCleared = () => {
      if (isIntegrationProduct) return;
      setLicenseReady('required');
      setActivationProfile(null);
    };
    const onProfileUpdated = (
      _event: unknown,
      next: DesktopActivationProfile | null,
    ) => {
      const profile = hasActivationProfileContent(next) ? next : null;
      setActivationProfile(profile);
      const code = extractLocalLoginCompanyCode(profile);
      if (code) setLocalLoginCompanyCode(code);
      else setLocalLoginCompanyCode(null);
    };
    ipcRenderer.on('license-activation-cleared', onLicenseCleared);
    ipcRenderer.on('activation-profile-updated', onProfileUpdated);
    return () => {
      ipcRenderer.removeListener('license-activation-cleared', onLicenseCleared);
      ipcRenderer.removeListener('activation-profile-updated', onProfileUpdated);
    };
  }, []);

  useEffect(() => {
    if (isIntegrationProduct || licenseReady !== 'activated') return;
    let cancelled = false;
    void (async () => {
      let accessToken = String(
        (await ipcRenderer.invoke('read-access-token')) || '',
      ).trim();
      let refreshToken = String(
        (await ipcRenderer.invoke('read-refresh-token')) || '',
      ).trim();
      if (cancelled) return;
      if (accessToken || refreshToken) setDesktopSession('active');
      else setDesktopSession('checking');
      if (!navigator.onLine) {
        if (!accessToken && !refreshToken) setDesktopSession('unreachable');
        return;
      }
      try {
        const systemConfig = (await ipcRenderer.invoke(
          'get-desktop-activation-system-info',
        )) as Record<string, unknown>;
        if (!accessToken) {
          const renewed = await renewDesktopSession(systemConfig);
          if (cancelled) return;
          if (renewed) {
            accessToken = renewed;
            setDesktopSession('active');
          }
        }
        if (!accessToken) {
          setDesktopSession('unreachable');
          return;
        }
        const result = (await service
          .post('/company/desktopSessionStatus', {
            filter: {
              accessToken,
              refreshToken,
              app: 'limsplus-lite',
              systemConfig,
            },
          })
          .then((response) => response.data)) as {
          active?: boolean;
          accessToken?: string;
          refreshToken?: string;
        };
        if (cancelled) return;
        if (result?.accessToken) {
          await ipcRenderer.invoke('accessToken', result.accessToken);
        }
        if (result?.refreshToken) {
          await ipcRenderer.invoke('refreshToken', result.refreshToken);
        }
        setDesktopSession(result?.active ? 'active' : 'revoked');
      } catch {
        if (!cancelled && !accessToken && !refreshToken) {
          setDesktopSession('unreachable');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [licenseReady, sessionCheck]);

  useEffect(() => {
    if (isIntegrationProduct) return;
    const onOnline = () => setSessionCheck((value) => value + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  if (!isIntegrationProduct && licenseReady === 'checking') {
    return (
      <div className='flex min-h-screen w-full items-center justify-center bg-[#1a1a1a] text-sm text-gray-400'>
        Loading…
      </div>
    );
  }

  if (isIntegrationProduct) {
    return (
      <IntegrationPlatformAccess>
        <div className='flex'>
          <Router>
            <Routes>
              <Route path='/' element={<Navigate to='/dashboard' replace />} />
              <Route path='/login' element={<Navigate to='/dashboard' replace />} />
              <Route path='/dashboard' element={<IntegrationDashboard />} />
              <Route
                path='/integration-platform'
                element={<IntegrationPlatform />}
              />
              <Route path='*' element={<Navigate to='/dashboard' replace />} />
            </Routes>
          </Router>
        </div>
      </IntegrationPlatformAccess>
    );
  }

  return (
    <div className='flex'>
      {licenseReady === 'required' && (
        <ActivationKeyGate
          onActivated={() => {
            setLicenseReady('activated');
            void loadActivationProfile();
          }}
        />
      )}
      {licenseReady === 'activated' && desktopSession === 'checking' && (
        <div className='flex min-h-screen w-full items-center justify-center bg-[#1a1a1a] text-sm text-gray-400'>
          Checking access…
        </div>
      )}
      {licenseReady === 'activated' && desktopSession === 'unreachable' && (
        <div className='flex min-h-screen w-full items-center justify-center bg-[#1a1a1a] px-6 text-sm text-gray-300'>
          <div className='w-full max-w-md rounded-xl border border-white/10 bg-[#2a2a2a] p-6'>
            <p>
              Connect to the internet so this workstation can restore its
              access token. After that, Lite keeps working offline.
            </p>
            <button
              type='button'
              className='mt-4 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black'
              onClick={() => setSessionCheck((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        </div>
      )}
      {licenseReady === 'activated' && desktopSession === 'revoked' && (
        <div className='flex min-h-screen w-full items-center justify-center bg-[#1a1a1a] px-6 text-sm text-gray-300'>
          <div className='w-full max-w-md rounded-xl border border-white/10 bg-[#2a2a2a] p-6'>
            <h1 className='text-lg font-semibold text-white'>Access removed</h1>
            <p className='mt-3 text-gray-400'>
              This workstation’s token was removed, so LIMSPlus Lite cannot
              continue.
            </p>
            <button
              type='button'
              className='mt-4 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black'
              onClick={() => {
                void ipcRenderer.invoke('clear-license-activation');
                setLicenseReady('required');
              }}
            >
              Enter activation key
            </button>
          </div>
        </div>
      )}
      {licenseReady === 'activated' && desktopSession === 'active' && (
        <Router>
          <Routes>
            <Route path='/' element={<Navigate to='/dashboard' replace />} />
            <Route path='/login' element={<Navigate to='/dashboard' replace />} />
            <Route
              path='/dashboard'
              element={
                <DashboardWithWelcome activationProfile={activationProfile} />
              }
            />
            <Route path='*' element={<Navigate to='/dashboard' replace />} />
          </Routes>
        </Router>
      )}
    </div>
  );
}

export default App;
