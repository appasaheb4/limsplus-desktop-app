import { SERVER_WAIT_MS } from '../check-link-server';
import type { PlatformSettings } from '../integration-platform.types';
import { Icon } from './icon.component';

const WAIT_SECONDS = SERVER_WAIT_MS / 1000;
const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const LINK_LABEL: Record<PlatformSettings['linkType'], string> = {
  tcpip: 'TCP/IP',
  rs232: 'RS-232',
  api: 'API',
  file: 'File',
};

function targetOf(settings: PlatformSettings): string {
  if (settings.linkType === 'tcpip') return `${settings.tcp.ip}:${settings.tcp.port}`;
  if (settings.linkType === 'rs232') {
    return [settings.serial.port, settings.serial.baud].filter(Boolean).join(' · ');
  }
  if (settings.linkType === 'api') return settings.apiEndpoint;
  return settings.filePath;
}

export function ConnectOverlay({
  settings,
  secondsLeft,
  phase,
  onClose,
}: {
  settings: PlatformSettings;
  secondsLeft: number;
  phase: 'waiting' | 'opening';
  onClose: () => void;
}) {
  const waiting = phase === 'waiting';
  const progress = Math.min(1, Math.max(0, secondsLeft / WAIT_SECONDS));
  return (
    <div className='ip-connect-overlay' role='status' aria-live='polite'>
      <div className='ip-connect-card'>
        <button
          type='button'
          className='ip-connect-close'
          aria-label='Close'
          onClick={onClose}
        >
          <Icon name='close' size={16} />
        </button>
        {waiting ? <Countdown secondsLeft={secondsLeft} progress={progress} /> : <Signal />}
        <p className='ip-connect-kicker'>{LINK_LABEL[settings.linkType]}</p>
        <h2>{waiting ? 'Looking for the server' : 'Server found'}</h2>
        <p className='ip-connect-target'>{targetOf(settings)}</p>
        <p className='ip-connect-note'>
          {waiting
            ? 'Checking until the timer reaches 0. The error is shown only after 20 seconds.'
            : 'The server answered. Opening the link now.'}
        </p>
        <div className='ip-connect-bar' aria-hidden>
          <span />
        </div>
      </div>
    </div>
  );
}

function Countdown({
  secondsLeft,
  progress,
}: {
  secondsLeft: number;
  progress: number;
}) {
  return (
    <div className='ip-count' aria-label={`${secondsLeft} seconds remaining`}>
      <svg viewBox='0 0 120 120'>
        <circle className='ip-count-track' cx='60' cy='60' r={RING_RADIUS} />
        <circle
          className='ip-count-value'
          cx='60'
          cy='60'
          r={RING_RADIUS}
          style={{
            strokeDasharray: RING_LENGTH,
            strokeDashoffset: RING_LENGTH * (1 - progress),
          }}
        />
      </svg>
      <strong key={secondsLeft}>{String(secondsLeft).padStart(2, '0')}</strong>
    </div>
  );
}

export function LiveWait({ title, detail }: { title: string; detail: string }) {
  return (
    <div className='ip-wait'>
      <Signal small />
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

function Signal({ small }: { small?: boolean }) {
  return (
    <div className={small ? 'ip-signal is-small' : 'ip-signal'} aria-hidden>
      <i />
      <i />
      <i />
      <b />
    </div>
  );
}
