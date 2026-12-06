import type { PlatformSettings } from '../integration-platform.types';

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

export function ConnectOverlay({ settings }: { settings: PlatformSettings }) {
  return (
    <div className='ip-connect-overlay' role='status' aria-live='polite'>
      <div className='ip-connect-card'>
        <Signal />
        <p className='ip-connect-kicker'>{LINK_LABEL[settings.linkType]}</p>
        <h2>Connecting</h2>
        <p className='ip-connect-target'>{targetOf(settings)}</p>
        <ol className='ip-connect-steps'>
          <li>Checking the server</li>
          <li>Opening the link</li>
          <li>Waiting for data</li>
        </ol>
        <div className='ip-connect-bar' aria-hidden>
          <span />
        </div>
      </div>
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
