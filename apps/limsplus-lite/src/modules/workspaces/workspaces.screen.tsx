import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import { useStores } from '../../stores';
import { IpcRendererEvent } from 'electron';
import './style.css';
import AccountModal from './components/modal-account.component';
import BackupRestoreModal from './components/backup-restore-modal.component';
import type { DesktopActivationProfile } from '../license-activation/desktop-activation-profile.types';
import {
  activationProfileLabel,
  extractLocalLoginCompanyCode,
  hasActivationProfileContent,
} from '../license-activation/desktop-activation-profile.types';
import {
  getReactAppLocalLoginCompany,
  refreshLocalLoginCompanyFromStore,
  setLocalLoginCompanyCode,
} from '../../runtime/local-login-company';
import { service } from '../../core-services/rest-api';

const { ipcRenderer } = window.require('electron');

type User = {
  userId: string;
  companyCode: string;
};

type DashboardSection =
  | 'dashboard'
  | 'pending-processing'
  | 'pending-transmission'
  | 'image-files'
  | 'ftp'
  | 'clipboard'
  | 'notifications';

const WORK_IN_PROGRESS: Record<
  Exclude<DashboardSection, 'dashboard'>,
  { title: string; detail: string }
> = {
  'pending-processing': {
    title: 'Pending for Processing',
    detail: 'Samples waiting to be processed on this workstation.',
  },
  'pending-transmission': {
    title: 'Pending Result Transmission',
    detail: 'Results waiting to be sent from this workstation.',
  },
  'image-files': {
    title: 'Image Files',
    detail: 'Browse image files stored for this workstation.',
  },
  ftp: {
    title: 'FTP Locations',
    detail: 'Configure FTP locations used by this workstation.',
  },
  clipboard: {
    title: 'Clipboard Parser',
    detail: 'Read and parse values copied from instruments and spreadsheets.',
  },
  notifications: {
    title: 'Notification',
    detail: 'Alerts from LIMSPLUS Lite and this workstation.',
  },
};

type LimsLiteProgressFromMain =
  | { phase: 'step'; step: number; hint?: string }
  | { phase: 'error'; message: string };

const LIMS_LITE_SETUP_STEPS = [
  {
    title: 'Check frontend & Nest API builds',
    blurb:
      'Ensures React build (frontend) and compiled Nest backend (dist/main.js) exist before starting.',
  },
  {
    title: 'Start local MongoDB',
    blurb:
      'Runs only on 127.0.0.1 (this computer). Other machines on your network cannot connect. First launch may download server files.',
  },
  {
    title: 'Restore database backup',
    blurb:
      'First setup: drops any existing local MongoDB database and imports the bundled backup. Later opens use your live local data.',
  },
  {
    title: 'Start NestJS API locally',
    blurb:
      'Listens on loopback using PORT/HOST from the desktop shell (default port 8080). First startup can take a few minutes if optional integrations load.',
  },
  {
    title: 'Save offline connection file',
    blurb:
      'Writes lims-lite-offline.json (Mongo URI + Lite API URL) for tools and portal config.',
  },
  {
    title: 'Open LIMSPLUS Lite',
    blurb:
      'Serves the SPA with serve-handler and opens the Lite window fullscreen.',
  },
] as const;


type WorkspacesProps = {
  activationProfile?: DesktopActivationProfile | null;
};

const Workspaces = observer(({ activationProfile: activationProfileProp = null }: WorkspacesProps) => {
  const { integrationPlatformStore } = useStores();
  const [isOpen, setIsOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [activeSection, setActiveSection] =
    useState<DashboardSection>('dashboard');
  const [reportsOpen, setReportsOpen] = useState(true);
  const [signedInUserId, setSignedInUserId] = useState<string | null>(null);
  const [activationProfile, setActivationProfile] =
    useState<DesktopActivationProfile | null>(
      hasActivationProfileContent(activationProfileProp)
        ? activationProfileProp
        : null,
    );
  const [backupRestoreOpen, setBackupRestoreOpen] = useState(false);
  const [limsLiteSetup, setLimsLiteSetup] = useState<{
    modalOpen: boolean;
    loading: boolean;
    currentStep: number;
    stepHint: string;
    bannerError: string | null;
  }>({
    modalOpen: false,
    loading: false,
    currentStep: 1,
    stepHint: '',
    bannerError: null,
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const limsLiteInFlight = useRef(false);
  const [liteFirstSetupComplete, setLiteFirstSetupComplete] = useState(false);
  const [limsLiteOpening, setLimsLiteOpening] = useState<{
    active: boolean;
    error: string | null;
  }>({ active: false, error: null });

  const companyLabel = activationProfileLabel(activationProfile);
  const displayName = companyLabel || signedInUserId || null;

  const userInitial =
    displayName && displayName.length > 0
      ? displayName.slice(0, 2).toUpperCase()
      : '—';

  const syncLocalLoginCompany = (profile: DesktopActivationProfile | null) => {
    const code = extractLocalLoginCompanyCode(profile);
    if (code) setLocalLoginCompanyCode(code);
  };

  useEffect(() => {
    if (hasActivationProfileContent(activationProfileProp)) {
      setActivationProfile(activationProfileProp);
      syncLocalLoginCompany(activationProfileProp);
    }
  }, [activationProfileProp]);

  useEffect(() => {
    const loadActivationProfile = async () => {
      if (hasActivationProfileContent(activationProfileProp)) return;
      try {
        const stored = (await ipcRenderer.invoke(
          'get-activation-profile',
        )) as DesktopActivationProfile | null;
        const next = hasActivationProfileContent(stored) ? stored : null;
        setActivationProfile(next);
        syncLocalLoginCompany(next);
      } catch (err: unknown) {
        console.warn('[Workspaces] get-activation-profile failed:', err);
      }
    };
    void loadActivationProfile();

    const onProfileUpdated = (
      _event: IpcRendererEvent,
      next: DesktopActivationProfile | null,
    ) => {
      const profile = hasActivationProfileContent(next) ? next : null;
      setActivationProfile(profile);
      syncLocalLoginCompany(profile);
    };
    ipcRenderer.on('activation-profile-updated', onProfileUpdated);

    const onSendUser = (_event: IpcRendererEvent, user: User) => {
      setSignedInUserId(user.userId);
      void integrationPlatformStore.integrationPlatformService
        .fetchEnvironment({ code: user.companyCode })
        .catch((err: unknown) => {
          console.warn(
            '[Workspaces] fetchEnvironment failed (offline or REST unavailable)',
            err,
          );
        });
    };

    ipcRenderer.invoke('read-user');
    ipcRenderer.on('send-user', onSendUser);
    return () => {
      ipcRenderer.removeListener('activation-profile-updated', onProfileUpdated);
      ipcRenderer.removeListener('send-user', onSendUser);
    };
  }, [integrationPlatformStore, activationProfileProp]);

  useEffect(() => {
    let cancelled = false;
    const loadFirstSetupFlag = async () => {
      try {
        const done = (await ipcRenderer.invoke(
          'get-lims-lite-first-setup-complete',
        )) as boolean;
        if (!cancelled && done) setLiteFirstSetupComplete(true);
      } catch {
        /* ignore */
      }
    };
    void loadFirstSetupFlag();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const toggleMenu = () => {
    setIsOpen((open) => !open);
  };

  const handleSignOut = async () => {
    try {
      setLocalLoginCompanyCode(null);
     
      const userDataPath = await ipcRenderer.invoke('get-user-data-path');
      const filePath = `${userDataPath}/user-preferences.json`;
      const fileExists = await ipcRenderer.invoke('check-file-exists', filePath);
      if (fileExists) {
        await ipcRenderer.invoke('remove-file', filePath);
      }
      // cloud side remove the activation profile
      const storedProfile = (await ipcRenderer.invoke(
        'get-activation-profile',
      )) as DesktopActivationProfile | null;
      const accessToken = await ipcRenderer.invoke('read-access-token');

      const profile = hasActivationProfileContent(storedProfile)
        ? storedProfile
        : hasActivationProfileContent(activationProfile)
          ? activationProfile
          : null;
      if (profile) {
        const result = (await service
          .post('/company/logoutDesktopApp', {
            filter: {
              code: profile.code,
              accessToken,
            },
          })
          .then((response) => response.data)) as {
          success?: boolean;
          message?: string;
          company?: Record<string, unknown>;
        };
        if (result.success) {
          await ipcRenderer.invoke('clear-license-activation');
        }
        else {
          alert(result.message);
        }
      }
    } catch {
      alert('Something went wrong while signing out. Please try again.');
    }
  };

  const openOfflineLimsPlusLite = async () => {
    if (limsLiteInFlight.current) {
      return;
    }

    const companyCode =
      extractLocalLoginCompanyCode(activationProfile) ||
      getReactAppLocalLoginCompany() ||
      (await refreshLocalLoginCompanyFromStore());
    if (companyCode) {
      setLocalLoginCompanyCode(companyCode);
    }

    const ipcPayload = companyCode
      ? { localLoginCompany: companyCode }
      : undefined;

    const formatLiteOpenError = (
      result: { error?: string; portalIndexPath?: string; backendEntryPath?: string },
      fallback: string,
    ) => {
      let msg = result.error ?? fallback;
      if (result.portalIndexPath) {
        msg += `\n\nPortal path:\n${result.portalIndexPath}\n(from repo root: npm run copy-frontend)`;
      }
      if (result.backendEntryPath) {
        msg += `\n\nNest API bundle:\n${result.backendEntryPath}\n(cd client/app/backend && npm install && npm run build)`;
      }
      return msg;
    };

    let wizardComplete = liteFirstSetupComplete;
    try {
      wizardComplete = Boolean(
        await ipcRenderer.invoke('get-lims-lite-first-setup-complete'),
      );
      setLiteFirstSetupComplete(wizardComplete);
    } catch {
      /* use cached state */
    }

    if (wizardComplete) {
      limsLiteInFlight.current = true;
      setLimsLiteOpening({ active: true, error: null });
      try {
        const result = (await ipcRenderer.invoke(
          'open-limsplus-lite',
          ipcPayload,
        )) as {
          ok: boolean;
          error?: string;
          portalIndexPath?: string;
          backendEntryPath?: string;
        };
        if (result.ok) {
          return;
        }
        setLimsLiteOpening({
          active: true,
          error: formatLiteOpenError(
            result,
            'Could not open LIMSPLUS Lite. Check Electron logs.',
          ),
        });
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Could not open LIMSPLUS Lite.';
        setLimsLiteOpening({ active: true, error: msg });
      } finally {
        limsLiteInFlight.current = false;
        setLimsLiteOpening((s) => (s.error ? s : { active: false, error: null }));
      }
      return;
    }

    limsLiteInFlight.current = true;
    setLimsLiteOpening({ active: false, error: null });
    setLimsLiteSetup({
      modalOpen: true,
      loading: true,
      currentStep: 1,
      stepHint: '',
      bannerError: null,
    });

    const onProg = (_e: IpcRendererEvent, payload: unknown) => {
      if (!payload || typeof payload !== 'object' || !('phase' in payload)) {
        return;
      }
      const data = payload as LimsLiteProgressFromMain;
      if (data.phase === 'step') {
        setLimsLiteSetup((s) => ({
          ...s,
          currentStep: data.step,
          stepHint: data.hint ?? '',
          bannerError: null,
        }));
      } else if (data.phase === 'error') {
        setLimsLiteSetup((s) => ({
          ...s,
          bannerError: data.message,
        }));
      }
    };

    ipcRenderer.on('lims-lite-setup-progress', onProg);

    try {
      const result = (await ipcRenderer.invoke(
        'prepare-and-open-limsplus-lite',
        { ...ipcPayload, firstTimeSetup: true },
      )) as
        | { ok: true; firstRunRestore?: boolean }
        | { ok: false; error?: string; portalIndexPath?: string; backendEntryPath?: string };

      if (result.ok) {
        setLiteFirstSetupComplete(true);
        setLimsLiteSetup({
          modalOpen: false,
          loading: false,
          currentStep: 1,
          stepHint: '',
          bannerError: null,
        });
        return;
      }

      setLimsLiteSetup((s) => ({
        ...s,
        loading: false,
        bannerError: s.bannerError ?? formatLiteOpenError(
          result,
          'Could not prepare LIMSPLUS Lite. Check Electron logs.',
        ),
      }));
    } finally {
      ipcRenderer.removeListener('lims-lite-setup-progress', onProg);
      setLimsLiteSetup((s) => ({ ...s, loading: false }));
      limsLiteInFlight.current = false;
    }
  };

  const liteBusy = limsLiteSetup.loading || limsLiteOpening.active;

  return (
    <div className='ll-shell'>
      <header className='header justify-between w-full'>
        <div className='flex items-center gap-3'>
          <span className='text-lg font-semibold tracking-tight text-white'>
            LIMS<span className='text-[#00bcd4]'>PLUS</span> Connect
          </span>
          <span className='hidden sm:inline text-xs font-normal text-gray-500 border-l border-gray-600 pl-3'>
            Connector dashboard
          </span>
        </div>
        <div
          ref={menuRef}
          className='relative flex items-center text-sm'
        >
          <button
            type='button'
            id='user-menu-trigger'
            aria-haspopup='menu'
            aria-expanded={isOpen}
            aria-label='User menu'
            onClick={toggleMenu}
            className='flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 pl-2 pr-2 text-left text-gray-200 shadow-inner transition hover:border-[#00bcd4]/40 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00bcd4]'
          >
            <span
              className='flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#006064] to-[#00838f] text-xs font-bold text-white shadow'
              aria-hidden
            >
              {userInitial}
            </span>
            <span className='hidden min-w-0 flex-col sm:flex'>
              <span className='text-[11px] font-medium uppercase tracking-wide text-gray-500'>
                Signed in
              </span>
              <span id='userId' className='truncate text-sm font-medium text-white'>
                {companyLabel
                  ? `Welcome ${companyLabel}`
                  : displayName
                    ? `Welcome ${displayName}`
                    : 'Welcome'}
              </span>
            </span>
            <svg
              className={`ms-1 h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 sm:ms-0 ${isOpen ? 'rotate-180' : ''}`}
              fill='none'
              viewBox='0 0 24 24'
              stroke='currentColor'
              strokeWidth={2}
              aria-hidden
            >
              <path
                strokeLinecap='round'
                strokeLinejoin='round'
                d='M19 9l-7 7-7-7'
              />
            </svg>
          </button>

          {isOpen && (
            <div
              className='absolute right-0 top-[calc(100%+8px)] z-50 w-64 origin-top-right overflow-hidden rounded-xl border border-white/10 bg-[#1e1e1e] text-white shadow-2xl ring-1 ring-black/40'
              role='menu'
              aria-orientation='vertical'
              aria-labelledby='user-menu-trigger'
            >
              <div className='border-b border-white/10 bg-gradient-to-r from-[#0d3d42]/80 to-[#1a1a24] px-4 py-3'>
                <p className='text-xs font-medium uppercase tracking-wide text-gray-500'>
                  Account
                </p>
                <p className='mt-0.5 truncate text-sm font-semibold text-white'>
                  {displayName ?? 'Loading…'}
                </p>
                <p className='mt-1 text-xs text-gray-400'>
                  {companyLabel
                    ? `Company: ${companyLabel}`
                    : 'LIMSPlus desktop session'}
                </p>
              </div>
              <div className='p-1.5'>
                <button
                  type='button'
                  role='menuitem'
                  className='flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-gray-200 transition hover:bg-white/10 hover:text-[#00bcd4] focus:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00bcd4]'
                  onClick={() => {
                    setIsSidebarOpen(true);
                    setIsOpen(false);
                  }}
                >
                  <span className='flex h-8 w-8 items-center justify-center rounded-md bg-white/5 text-[#00bcd4]'>
                    <svg
                      className='h-4 w-4'
                      fill='none'
                      viewBox='0 0 24 24'
                      stroke='currentColor'
                      strokeWidth={2}
                      aria-hidden
                    >
                      <path
                        strokeLinecap='round'
                        strokeLinejoin='round'
                        d='M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z'
                      />
                    </svg>
                  </span>
                  <span>
                    <span className='block font-medium'>Account settings</span>
                    <span className='block text-xs font-normal text-gray-500'>
                      Paths and preferences
                    </span>
                  </span>
                </button>
                {process.env.NODE_ENV === 'development' &&(
                <button
                  type='button'
                  role='menuitem'
                  className='mt-0.5 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-gray-200 transition hover:bg-rose-950/40 hover:text-rose-300 focus:bg-rose-950/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-500'
                  onClick={() => void handleSignOut()}
                >
                  <span className='flex h-8 w-8 items-center justify-center rounded-md bg-white/5 text-rose-400'>
                    <svg
                      className='h-4 w-4'
                      fill='none'
                      viewBox='0 0 24 24'
                      stroke='currentColor'
                      strokeWidth={2}
                      aria-hidden
                    >
                      <path
                        strokeLinecap='round'
                        strokeLinejoin='round'
                        d='M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1'
                      />
                    </svg>
                  </span>
                  <span>
                    <span className='block font-medium'>Sign out</span>
                    <span className='block text-xs font-normal text-gray-500'>
                      Clear local session
                    </span>
                  </span>
                </button>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <div className='ll-body'>
        <aside className='ll-side' aria-label='LIMSPLUS Lite'>
          <div className='ll-brand'>
            <span>LIMSPLUS</span>
            <strong>Lite</strong>
          </div>
          <nav className='ll-menu'>
            <button
              type='button'
              className={`ll-nav ${activeSection === 'dashboard' ? 'is-on' : ''}`}
              onClick={() => setActiveSection('dashboard')}
            >
              Dashboard
            </button>
            <button
              type='button'
              className={`ll-nav ll-parent ${reportsOpen ? 'is-open' : ''}`}
              aria-expanded={reportsOpen}
              onClick={() => setReportsOpen((open) => !open)}
            >
              <span>Reports</span>
              <i aria-hidden='true' />
            </button>
            <div className={`ll-sub ${reportsOpen ? 'is-open' : ''}`}>
              <div className='ll-sub-inner'>
                <button
                  type='button'
                  className={`ll-sub-item ${activeSection === 'pending-processing' ? 'is-on' : ''}`}
                  onClick={() => setActiveSection('pending-processing')}
                >
                  Pending for Processing
                </button>
                <button
                  type='button'
                  className={`ll-sub-item ${activeSection === 'pending-transmission' ? 'is-on' : ''}`}
                  onClick={() => setActiveSection('pending-transmission')}
                >
                  Result Transmission
                </button>
              </div>
            </div>
            <button
              type='button'
              className={`ll-nav ${activeSection === 'image-files' ? 'is-on' : ''}`}
              onClick={() => setActiveSection('image-files')}
            >
              Image Files
            </button>
            <button
              type='button'
              className='ll-nav'
              onClick={() => setBackupRestoreOpen(true)}
            >
              Backup/Restore
            </button>
            <button
              type='button'
              className={`ll-nav ${activeSection === 'ftp' ? 'is-on' : ''}`}
              onClick={() => setActiveSection('ftp')}
            >
              FTP Locations
            </button>
            <button
              type='button'
              className={`ll-nav ${activeSection === 'clipboard' ? 'is-on' : ''}`}
              onClick={() => setActiveSection('clipboard')}
            >
              Clipboard Parser
            </button>
            <button
              type='button'
              className={`ll-nav ${activeSection === 'notifications' ? 'is-on' : ''}`}
              onClick={() => setActiveSection('notifications')}
            >
              Notification
            </button>
          </nav>
          <LiteSystem
            company={companyLabel}
            code={
              activationProfile?.code || activationProfile?.companyCode
                ? String(activationProfile.code ?? activationProfile.companyCode)
                : ''
            }
            environment={
              activationProfile?.environment
                ? String(activationProfile.environment)
                : ''
            }
          />
        </aside>
        <main className='ll-main'>
          {activeSection === 'dashboard' ? (
            <LiteHome
              company={companyLabel}
              busy={liteBusy}
              preparing={limsLiteSetup.loading}
              opening={limsLiteOpening.active}
              onOpen={() => void openOfflineLimsPlusLite()}
              onBackup={() => setBackupRestoreOpen(true)}
              onOpenPage={setActiveSection}
            />
          ) : (
            <WorkInProgress {...WORK_IN_PROGRESS[activeSection]} />
          )}
        </main>
      </div>

      {limsLiteOpening.active && !limsLiteSetup.modalOpen && (
        <div
          className='fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm'
          role='status'
          aria-live='polite'
          aria-busy={!limsLiteOpening.error}
        >
          <div className='w-full max-w-sm rounded-xl border border-white/10 bg-[#1e1e1e] px-8 py-10 text-center shadow-2xl'>
            {limsLiteOpening.error ? (
              <>
                <p className='text-sm text-rose-200 whitespace-pre-wrap'>
                  {limsLiteOpening.error}
                </p>
                <button
                  type='button'
                  className='mt-6 w-full rounded-lg border border-white/15 bg-white/10 py-2.5 text-sm font-medium text-white transition hover:bg-white/15'
                  onClick={() =>
                    setLimsLiteOpening({ active: false, error: null })
                  }
                >
                  Close
                </button>
              </>
            ) : (
              <>
                <div className='relative mx-auto mb-6 h-16 w-16' aria-hidden>
                  <span className='absolute inset-0 rounded-full border-2 border-[#00bcd4]/25' />
                  <span className='absolute inset-0 rounded-full border-2 border-transparent border-t-[#00bcd4] animate-spin' />
                  <span className='absolute inset-2 rounded-full border-2 border-transparent border-b-[#00bcd4]/60 animate-spin [animation-duration:1.4s] [animation-direction:reverse]' />
                </div>
                <p className='text-base font-semibold text-white'>
                  Opening LIMSPLUS Lite
                </p>
                <p className='mt-2 text-sm text-gray-400'>
                  Starting services and loading the portal…
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {limsLiteSetup.modalOpen && (
        <div
          className='fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm'
          role='dialog'
          aria-modal='true'
          aria-labelledby='lims-lite-setup-title'
        >
          <div className='w-full max-h-[85vh] max-w-full overflow-hidden rounded-xl border border-white/10 bg-[#1e1e1e] shadow-2xl sm:max-h-[min(90vh,640px)] sm:max-w-xl lg:max-w-2xl'>
            <div className='max-h-[85vh] overflow-y-auto overscroll-contain p-5 text-left text-gray-100 sm:p-6'>
              <div className='flex items-start gap-4'>
              {limsLiteSetup.loading && !limsLiteSetup.bannerError ? (
                <div
                  className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#00bcd4]/40 bg-[#00bcd4]/10'
                  aria-hidden
                >
                  <svg
                    className='h-6 w-6 animate-spin text-[#00bcd4]'
                    viewBox='0 0 24 24'
                    fill='none'
                    xmlns='http://www.w3.org/2000/svg'
                  >
                    <circle
                      className='opacity-25'
                      cx='12'
                      cy='12'
                      r='10'
                      stroke='currentColor'
                      strokeWidth='4'
                    />
                    <path
                      className='opacity-75'
                      fill='currentColor'
                      d='M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z'
                    />
                  </svg>
                </div>
              ) : (
                <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-700/60 bg-rose-950/50 text-xl text-rose-400'>
                  !
                </div>
              )}
              <div className='min-w-0 flex-1'>
                <h2
                  id='lims-lite-setup-title'
                  className='text-lg font-semibold text-white'
                >
                  LIMSPLUS Lite setup
                </h2>
                <p className='mt-1 text-sm text-gray-400'>
                  Follow these steps. The first launch is slower while MongoDB
                  starts and imports your backup once.
                </p>
              </div>
            </div>

            <ol className='mt-5 space-y-3'>
              {LIMS_LITE_SETUP_STEPS.map((step, idx) => {
                const stepNo = idx + 1;
                const isDone = limsLiteSetup.currentStep > stepNo;
                const isRunning =
                  limsLiteSetup.loading &&
                  !limsLiteSetup.bannerError &&
                  limsLiteSetup.currentStep === stepNo;
                const isPending = limsLiteSetup.currentStep < stepNo;
                return (
                  <li
                    key={step.title}
                    className={`flex gap-3 rounded-lg border px-3 py-2.5 text-sm ${
                      isRunning
                        ? 'border-[#00bcd4]/50 bg-[#00bcd4]/10'
                        : isDone
                          ? 'border-emerald-800/40 bg-emerald-950/20'
                          : 'border-white/10 bg-white/5 opacity-80'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        isDone
                          ? 'bg-emerald-600 text-white'
                          : isRunning
                            ? 'bg-[#00bcd4] text-[#1a1a1a]'
                            : 'bg-gray-600 text-gray-200'
                      }`}
                    >
                      {isDone ? '✓' : stepNo}
                    </span>
                    <div className='min-w-0'>
                      <p className='font-medium text-white'>{step.title}</p>
                      <p className='text-xs text-gray-400'>{step.blurb}</p>
                      {isPending && (
                        <p className='mt-0.5 text-[11px] uppercase tracking-wide text-gray-500'>
                          Waiting
                        </p>
                      )}
                      {isRunning && (
                        <p className='mt-0.5 text-[11px] font-medium uppercase tracking-wide text-[#00bcd4]'>
                          In progress
                        </p>
                      )}
                      {isRunning &&
                        limsLiteSetup.stepHint &&
                        !limsLiteSetup.bannerError && (
                          <p className='mt-2 whitespace-pre-wrap rounded-md border border-[#00bcd4]/25 bg-black/35 px-2.5 py-2 text-xs leading-relaxed text-[#80deea]'>
                            {limsLiteSetup.stepHint}
                          </p>
                        )}
                    </div>
                  </li>
                );
              })}
            </ol>

            {limsLiteSetup.bannerError && (
              <div className='mt-4 rounded-lg border border-rose-800/60 bg-rose-950/30 p-3 text-sm text-rose-100 whitespace-pre-wrap'>
                {limsLiteSetup.bannerError}
                <p className='mt-2 text-xs text-rose-200/90'>
                  Failed steps retry automatically (up to 3 times).
                </p>
              </div>
            )}

            {!limsLiteSetup.loading && limsLiteSetup.modalOpen && (
              <button
                type='button'
                className='mt-5 w-full rounded-lg border border-white/15 bg-white/10 py-2.5 text-sm font-medium text-white transition hover:bg-white/15'
                onClick={() =>
                  setLimsLiteSetup({
                    modalOpen: false,
                    loading: false,
                    currentStep: 1,
                    stepHint: '',
                    bannerError: null,
                  })
                }
              >
                Close
              </button>
            )}
            </div>
          </div>
        </div>
      )}

      <BackupRestoreModal
        isOpen={backupRestoreOpen}
        onClose={() => setBackupRestoreOpen(false)}
      />

      <AccountModal
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        activationProfile={activationProfile}
      />
    </div>
  );
});

function LiteHome({
  company,
  busy,
  preparing,
  opening,
  onOpen,
  onBackup,
  onOpenPage,
}: {
  company: string | null;
  busy: boolean;
  preparing: boolean;
  opening: boolean;
  onOpen: () => void;
  onBackup: () => void;
  onOpenPage: (page: DashboardSection) => void;
}) {
  const liteLabel = preparing
    ? 'Preparing LIMSPLUS Lite…'
    : opening
      ? 'Opening LIMSPLUS Lite…'
      : 'Open LIMSPLUS Lite';

  return (
    <div className='ll-home'>
      <header className='ll-hero'>
        <p>Workstation</p>
        <h1>{company ? `Welcome, ${company}` : 'LIMSPLUS Lite'}</h1>
        <span>
          {company
            ? `Open the lab workspace for ${company}, then review reports from this dashboard.`
            : 'Open the lab workspace, then review reports from this dashboard.'}
        </span>
        <button type='button' disabled={busy} onClick={onOpen}>
          {liteLabel}
        </button>
      </header>

      <section className='ll-panel' aria-label='Reports'>
        <div className='ll-panel-head'>
          <h2>Reports</h2>
          <span>Submenu</span>
        </div>
        <div className='ll-report-row'>
          <button type='button' className='ll-card' onClick={() => onOpenPage('pending-processing')}>
            <strong>Pending for Processing</strong>
            <em>Samples waiting on this workstation</em>
            <span>Work in progress</span>
          </button>
          <button type='button' className='ll-card' onClick={() => onOpenPage('pending-transmission')}>
            <strong>Pending Result Transmission</strong>
            <em>Results waiting to be sent</em>
            <span>Work in progress</span>
          </button>
        </div>
      </section>

      <section className='ll-panel' aria-label='Configurations'>
        <div className='ll-panel-head'>
          <h2>Configurations</h2>
          <span>Workstation</span>
        </div>
        <div className='ll-report-row'>
          <button type='button' className='ll-card is-live' onClick={onBackup}>
            <strong>Backup/Restore</strong>
            <em>Save or restore this workstation database</em>
            <span>Ready</span>
          </button>
          <button type='button' className='ll-card' onClick={() => onOpenPage('image-files')}>
            <strong>Image Files</strong>
            <em>Images stored for this workstation</em>
            <span>Work in progress</span>
          </button>
          <button type='button' className='ll-card' onClick={() => onOpenPage('ftp')}>
            <strong>FTP Locations</strong>
            <em>File transfer locations for this workstation</em>
            <span>Work in progress</span>
          </button>
        </div>
      </section>
    </div>
  );
}

function WorkInProgress({ title, detail }: { title: string; detail: string }) {
  return (
    <section className='ll-wip' key={title}>
      <div className='ll-wip-orb' aria-hidden='true' />
      <div className='ll-wip-card'>
        <div className='ll-wip-ring' aria-hidden='true'>
          <i />
        </div>
        <p>Work in progress</p>
        <h1>{title}</h1>
        <span>{detail}</span>
        <strong>This feature is a work in progress.</strong>
      </div>
    </section>
  );
}

function LiteSystem({
  company,
  code,
  environment,
}: {
  company: string | null;
  code: string;
  environment: string;
}) {
  const [system] = useState(readLiteSystem);
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener('online', markOnline);
    window.addEventListener('offline', markOffline);
    return () => {
      window.removeEventListener('online', markOnline);
      window.removeEventListener('offline', markOffline);
    };
  }, []);

  const initial = system.username.slice(0, 2).toUpperCase();

  return (
    <footer className='ll-sys' aria-label='System details'>
      <div className={`ll-sys-status ${online ? 'is-online' : ''}`}>
        <i />
        <span>{online ? 'Online' : 'Offline'}</span>
      </div>
      <div className='ll-sys-user'>
        <b aria-hidden='true'>{initial}</b>
        <div>
          <strong>Welcome, {system.username}</strong>
          <em>{company || 'System user'}</em>
        </div>
      </div>
      <dl>
        <div>
          <dt>Username</dt>
          <dd>{system.username}</dd>
        </div>
        <div>
          <dt>Operating system</dt>
          <dd>{system.osLabel}</dd>
        </div>
        {code ? (
          <div>
            <dt>Company</dt>
            <dd>{code}</dd>
          </div>
        ) : null}
        {environment ? (
          <div>
            <dt>Environment</dt>
            <dd>{environment}</dd>
          </div>
        ) : null}
      </dl>
    </footer>
  );
}

function readLiteSystem(): { username: string; osLabel: string } {
  try {
    const os = window.require('os') as typeof import('os');
    const platform = os.platform();
    const osName =
      platform === 'darwin'
        ? 'macOS'
        : platform === 'win32'
          ? 'Windows'
          : platform === 'linux'
            ? 'Linux'
            : platform;
    return {
      username: os.userInfo().username || 'User',
      osLabel: `${osName} ${os.release()}`,
    };
  } catch {
    return { username: 'User', osLabel: 'Unknown OS' };
  }
}

export default Workspaces;
