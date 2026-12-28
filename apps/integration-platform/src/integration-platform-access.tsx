import { useCallback, useEffect, useState } from 'react';
import { service } from '../../limsplus-lite/core-service/rest-api/api.service';
import './integration-platform/ui/integration-platform.css';

const { ipcRenderer } = window.require('electron');

type AccessState = 'checking' | 'ready' | 'error';

type AccessResult = {
  success?: boolean | number;
  message?: string;
  accessToken?: string;
  refreshToken?: string;
};

type Props = {
  children: JSX.Element;
};

async function readSavedTokens(): Promise<{ access: string; refresh: string }> {
  const access = String(
    (await ipcRenderer.invoke('read-integration-platform-access-token')) || '',
  ).trim();
  const refresh = String(
    (await ipcRenderer.invoke('read-integration-platform-refresh-token')) || '',
  ).trim();
  return { access, refresh };
}

async function clearSavedTokens(): Promise<void> {
  await ipcRenderer.invoke('integration-platform-access-token', '');
  await ipcRenderer.invoke('integration-platform-refresh-token', '');
}

function isSessionRevoked(message: string): boolean {
  return /SESSION_REVOKED|was removed/i.test(message);
}

function accessSystemConfig(
  systemConfig: Record<string, unknown>,
  omitMachineId: boolean,
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...systemConfig,
    product: 'integration-platform',
  };
  if (omitMachineId) delete next.machineId;
  return next;
}

export default function IntegrationPlatformAccess({ children }: Props) {
  const [state, setState] = useState<AccessState>('checking');
  const [message, setMessage] = useState('');

  const ensureAccess = useCallback(async (background = false) => {
    if (!background) {
      setState('checking');
      setMessage('');
    }
    let localCount = 0;
    try {
      const localMasters = (await ipcRenderer.invoke(
        'load-instrument-masters',
      )) as { records?: unknown[] } | unknown[] | null;
      localCount = Array.isArray(localMasters)
        ? localMasters.length
        : Array.isArray(localMasters?.records)
          ? localMasters?.records.length || 0
          : 0;
      if (localCount > 0) {
        setState('ready');
        if (!navigator.onLine) return;
      }

      const saved = await readSavedTokens();
      const hasSaved = Boolean(saved.access || saved.refresh);

      if (!navigator.onLine) {
        if (hasSaved || localCount > 0) {
          setState('ready');
          return;
        }
        setMessage(
          'Local instrument master data is missing. Start the app once after the local database dump.',
        );
        setState('error');
        return;
      }

      const systemConfig = await ipcRenderer.invoke(
        'get-desktop-activation-system-info',
      );
      const requestAccess = (
        tokens: { access: string; refresh: string },
        omitMachineId = false,
      ) =>
        service
          .post('/company/integrationPlatformAccess', {
            filter: {
              accessToken: tokens.access || undefined,
              refreshToken: tokens.refresh || undefined,
              systemConfig: accessSystemConfig(systemConfig, omitMachineId),
            },
          })
          .then((response) => response.data as AccessResult);

      let result = await requestAccess(saved);
      if (!result?.success && isSessionRevoked(String(result?.message || ''))) {
        await clearSavedTokens();
        result = await requestAccess({ access: '', refresh: '' }, true);
      }

      if (!result?.success) {
        if (localCount > 0) {
          setState('ready');
          return;
        }
        setMessage(
          result?.message ||
            'This workstation’s token is no longer valid.',
        );
        setState('error');
        return;
      }

      if (result.accessToken) {
        await ipcRenderer.invoke(
          'integration-platform-access-token',
          result.accessToken,
        );
      }
      if (result.refreshToken) {
        await ipcRenderer.invoke(
          'integration-platform-refresh-token',
          result.refreshToken,
        );
      }
      if (!result.accessToken && !hasSaved && !result.refreshToken) {
        if (localCount > 0) {
          setState('ready');
          return;
        }
        setMessage(
          result.message ||
            'Could not register this workstation for Integration Platform.',
        );
        setState('error');
        return;
      }
      setState('ready');
    } catch (error: unknown) {
      const text = error instanceof Error ? error.message : '';
      if (isSessionRevoked(text)) {
        await clearSavedTokens();
        try {
          const systemConfig = await ipcRenderer.invoke(
            'get-desktop-activation-system-info',
          );
          const result = (await service
            .post('/company/integrationPlatformAccess', {
              filter: {
                systemConfig: accessSystemConfig(systemConfig, true),
              },
            })
            .then((response) => response.data)) as AccessResult;
          if (result?.success && (result.accessToken || result.refreshToken)) {
            if (result.accessToken) {
              await ipcRenderer.invoke(
                'integration-platform-access-token',
                result.accessToken,
              );
            }
            if (result.refreshToken) {
              await ipcRenderer.invoke(
                'integration-platform-refresh-token',
                result.refreshToken,
              );
            }
            setState('ready');
            return;
          }
          if (localCount > 0) {
            setState('ready');
            return;
          }
          setMessage(result?.message || text);
        } catch (retryError: unknown) {
          if (localCount > 0) {
            setState('ready');
            return;
          }
          setMessage(
            retryError instanceof Error ? retryError.message : text,
          );
        }
        setState('error');
        return;
      }
      const saved = await readSavedTokens();
      if (saved.access || saved.refresh) {
        setState('ready');
        return;
      }
      const localMasters = (await ipcRenderer.invoke(
        'load-instrument-masters',
      )) as { records?: unknown[] } | unknown[] | null;
      localCount = Array.isArray(localMasters)
        ? localMasters.length
        : Array.isArray(localMasters?.records)
          ? localMasters?.records.length || 0
          : 0;
      if (localCount > 0) {
        setState('ready');
        return;
      }
      setMessage(
        error instanceof Error
          ? error.message
          : 'Could not reach the server to register this workstation.',
      );
      setState('error');
    }
  }, []);

  useEffect(() => {
    void ensureAccess();
  }, [ensureAccess]);

  useEffect(() => {
    const onOnline = () => {
      void ensureAccess(true);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [ensureAccess]);

  if (state === 'ready') return children;

  if (state === 'checking') {
    return (
      <div className='ip-connect-overlay ip-splash' role='status' aria-live='polite'>
        <div className='ip-connect-card'>
          <div className='ip-signal' aria-hidden>
            <i />
            <i />
            <i />
            <b />
          </div>
          <p className='ip-connect-kicker'>LIMSPLUS</p>
          <h2>Integration Platform</h2>
          <p className='ip-connect-note'>
            Loading local instrument masters…
          </p>
          <div className='ip-connect-bar' aria-hidden>
            <span />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className='flex min-h-screen w-full items-center justify-center bg-[#1a1a1a] px-6 text-sm text-gray-300'>
      <div className='w-full max-w-md rounded-xl border border-white/10 bg-[#2a2a2a] p-6'>
        <h1 className='text-lg font-semibold text-white'>
          Integration Platform
        </h1>
        <p className='mt-3 text-red-300' role='alert'>
          {message}
        </p>
        <button
          type='button'
          className='mt-4 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black'
          onClick={() => void ensureAccess()}
        >
          Try again
        </button>
      </div>
    </div>
  );
}
