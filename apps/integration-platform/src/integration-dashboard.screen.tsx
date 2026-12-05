import { useEffect, useState } from 'react';
import './integration-dashboard.css';

const { ipcRenderer } = window.require('electron');

type SystemDetails = {
  username: string;
  hostname: string;
  osLabel: string;
  arch: string;
};

function readSystem(): SystemDetails {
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
      hostname: os.hostname(),
      osLabel: `${osName} ${os.release()}`,
      arch: os.arch(),
    };
  } catch {
    return {
      username: 'User',
      hostname: 'This workstation',
      osLabel: 'Unknown OS',
      arch: '',
    };
  }
}

type Section =
  | 'dashboard'
  | 'notifications'
  | 'hl7'
  | 'instrument-logs'
  | 'hl7-files'
  | 'pending-hl7';

const COMING_SOON: Record<
  Exclude<Section, 'dashboard'>,
  { title: string; detail: string }
> = {
  notifications: {
    title: 'Notification',
    detail: 'Alerts from instruments, HL7 messages, and this workstation.',
  },
  hl7: {
    title: 'HL7 Message',
    detail: 'Send and review HL7 messages from connected instruments.',
  },
  'instrument-logs': {
    title: 'Instrument Logs',
    detail: 'Open and follow the instrument communication log.',
  },
  'hl7-files': {
    title: 'HL7 Files',
    detail: 'Browse HL7 files stored for this workstation.',
  },
  'pending-hl7': {
    title: 'Pending HL7 Message',
    detail: 'Messages waiting to be sent or acknowledged.',
  },
};

export default function IntegrationDashboard() {
  const [active, setActive] = useState<Section>('dashboard');
  const [reportsOpen, setReportsOpen] = useState(true);

  const openIntegration = () => {
    ipcRenderer.send('navigate-to-integration-platform', '/integration-platform');
  };

  return (
    <div className='ip-dash'>
      <aside className='ip-dash-side' aria-label='Integration Platform'>
        <div className='ip-dash-brand'>
          <span>LIMSPLUS</span>
          <strong>Integration Platform</strong>
        </div>
        <nav className='ip-dash-menu'>
          <button
            type='button'
            className={`ip-dash-nav ${active === 'dashboard' ? 'is-on' : ''}`}
            onClick={() => setActive('dashboard')}
          >
            Dashboard
          </button>
          <button
            type='button'
            className={`ip-dash-nav ip-dash-parent ${reportsOpen ? 'is-open' : ''}`}
            aria-expanded={reportsOpen}
            onClick={() => setReportsOpen((open) => !open)}
          >
            <span>Reports</span>
            <i aria-hidden='true' />
          </button>
          <div className={`ip-dash-sub ${reportsOpen ? 'is-open' : ''}`}>
            <div className='ip-dash-sub-inner'>
              <button
                type='button'
                className={`ip-dash-sub-item ${active === 'pending-hl7' ? 'is-on' : ''}`}
                onClick={() => setActive('pending-hl7')}
              >
                Pending HL7 Message
              </button>
            </div>
          </div>
          <button
            type='button'
            className={`ip-dash-nav ${active === 'hl7' ? 'is-on' : ''}`}
            onClick={() => setActive('hl7')}
          >
            HL7 Message
          </button>
          <button
            type='button'
            className={`ip-dash-nav ${active === 'instrument-logs' ? 'is-on' : ''}`}
            onClick={() => setActive('instrument-logs')}
          >
            Instrument Logs
          </button>
          <button
            type='button'
            className={`ip-dash-nav ${active === 'hl7-files' ? 'is-on' : ''}`}
            onClick={() => setActive('hl7-files')}
          >
            HL7 Files
          </button>
          <button
            type='button'
            className={`ip-dash-nav ${active === 'notifications' ? 'is-on' : ''}`}
            onClick={() => setActive('notifications')}
          >
            Notification
          </button>
        </nav>
        <SystemCard />
      </aside>

      <main className='ip-dash-main'>
        {active === 'dashboard' ? (
          <DashboardHome onOpen={openIntegration} onReport={() => setActive('pending-hl7')} />
        ) : (
          <ComingSoon {...COMING_SOON[active]} />
        )}
      </main>
    </div>
  );
}

function DashboardHome({
  onOpen,
  onReport,
}: {
  onOpen: () => void;
  onReport: () => void;
}) {
  return (
    <div className='ip-dash-home'>
      <header className='ip-dash-hero'>
        <p>Workstation</p>
        <h1>Integration Platform</h1>
        <span>Connect an instrument, then review HL7 from the reports menu.</span>
        <button type='button' onClick={onOpen}>
          Open Integration Platform
        </button>
      </header>

      <section className='ip-dash-reports' aria-label='Reports'>
        <div className='ip-dash-reports-head'>
          <h2>Reports</h2>
          <span>Submenu</span>
        </div>
        <button type='button' className='ip-dash-report' onClick={onReport}>
          <strong>Pending HL7 Message</strong>
          <em>Messages waiting to leave this workstation</em>
          <span>Coming very soon</span>
        </button>
      </section>
    </div>
  );
}

function SystemCard() {
  const [system] = useState(readSystem);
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
    <footer className='ip-sys' aria-label='System details'>
      <div className={`ip-sys-status ${online ? 'is-online' : ''}`}>
        <i />
        <span>{online ? 'Online' : 'Offline'}</span>
      </div>
      <div className='ip-sys-user'>
        <b aria-hidden='true'>{initial}</b>
        <div>
          <strong>Welcome, {system.username}</strong>
          <em>System user</em>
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
        <div>
          <dt>Architecture</dt>
          <dd>{system.arch || '—'}</dd>
        </div>
        <div>
          <dt>Host</dt>
          <dd>{system.hostname}</dd>
        </div>
      </dl>
    </footer>
  );
}

function ComingSoon({ title, detail }: { title: string; detail: string }) {
  return (
    <section className='ip-soon' key={title}>
      <div className='ip-soon-orb' aria-hidden='true' />
      <div className='ip-soon-card'>
        <div className='ip-soon-ring' aria-hidden='true'>
          <i />
        </div>
        <p>Coming very soon</p>
        <h1>{title}</h1>
        <span>{detail}</span>
        <strong>This feature is coming very soon.</strong>
      </div>
    </section>
  );
}
