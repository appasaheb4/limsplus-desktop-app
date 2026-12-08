import './integration-platform.css';
import { ConnectionSetup } from './components/connection-setup.component';
import { ConnectOverlay } from './components/connect-overlay.component';
import { Icon } from './components/icon.component';
import { InstrumentSidebar } from './components/instrument-sidebar.component';
import { InstrumentDetails } from './components/instrument-details.component';
import { PlatformFooter } from './components/platform-footer.component';
import { PlatformHeader } from './components/platform-header.component';
import { SessionWorkspace } from './components/session-workspace.component';
import { useIntegrationPlatform } from './use-integration-platform';

export function IntegrationPlatformView() {
  const model = useIntegrationPlatform();
  return (
    <div className='ip-app'>
      <div className='ip-shell'>
        <InstrumentSidebar model={model} />
        <div className='ip-main'>
          <div className='ip-scroll' key={model.activeSlotId}>
            <PlatformHeader model={model} />
            <fieldset className='ip-session' disabled={model.sessionLocked}>
              <InstrumentDetails model={model} />
            </fieldset>
            <div key={model.connected ? 'live' : 'setup'} className='ip-stage'>
              {model.connected ? (
                <SessionWorkspace model={model} />
              ) : (
                <fieldset className='ip-session' disabled={model.sessionLocked}>
                  <ConnectionSetup model={model} />
                </fieldset>
              )}
            </div>
          </div>
          <PlatformFooter model={model} />
        </div>
      </div>
      {model.toast ? (
        <div className='ip-toast' role='status'>
          {model.toast}
        </div>
      ) : null}
      {model.connecting ? (
        <ConnectOverlay
          settings={model.settings}
          secondsLeft={model.connectSecondsLeft}
          phase={model.connectPhase}
          onClose={model.cancelConnect}
        />
      ) : null}
      {!model.connecting && model.connectError ? (
        <div className='ip-dialog-backdrop'>
          <div
            className='ip-dialog ip-dialog-alert'
            role='alertdialog'
            aria-modal='true'
            aria-labelledby='ip-connect-error-title'
          >
            <div className='ip-dialog-icon' aria-hidden>
              <Icon name='alert' size={22} />
            </div>
            <h2 id='ip-connect-error-title'>Cannot connect</h2>
            <p>{model.connectError}</p>
            <button
              type='button'
              className='ip-btn ip-btn-primary'
              onClick={model.dismissConnectError}
            >
              OK
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
