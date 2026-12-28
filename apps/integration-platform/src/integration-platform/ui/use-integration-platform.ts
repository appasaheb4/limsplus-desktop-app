import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IntegrationPlatformService } from '../service';
import { filterInstrumentMasters } from '../service/instrument-rules';
import {
  SERVER_WAIT_MS,
  probeLinkServer,
  tcpAddressError,
} from './check-link-server';
import { stamp, type LivePiece } from './format-live-message';
import { openLiveLink } from './live-link';
import { getReactAppLocalLoginCompany } from '../../../../limsplus-lite/core-utils';
import {
  copyText,
  downloadText,
  filterLogs,
  listeningLine,
  logsToCsv,
  paginate,
} from './integration-platform.helpers';
import {
  applyInterfaceRecord,
  clearSelection,
  findInterfaceRecord,
  instrumentsForSelection,
  protocolIdFromRecord,
  preferredEnvironment,
  uniqueText,
  type InterfaceManagerRecord,
} from './interface-manager-selection';
import {
  FLOW_MODES,
  INITIAL_SETTINGS,
  PROTOCOLS,
} from './integration-platform.mock';
import type {
  FrameModel,
  InstrumentSlot,
  LogQuery,
  LogRecord,
  PlatformSettings,
  RunMode,
  SessionStats,
  WorkspaceView,
} from './integration-platform.types';

function cloneSettings(settings: PlatformSettings): PlatformSettings {
  return {
    ...settings,
    tcp: { ...settings.tcp },
    serial: { ...settings.serial },
    timeout: { ...settings.timeout },
  };
}

function createSlot(index: number): InstrumentSlot {
  return {
    id: `slot-${index}`,
    index,
    title: `Instrument ${index}`,
    named: false,
    connected: false,
    saved: false,
    locked: false,
    settings: cloneSettings(INITIAL_SETTINGS),
  };
}

const SESSION_STORAGE_KEY = 'limsplus.integration-platform.sessions';

interface StoredSession {
  id: string;
  index: number;
  title: string;
  named: boolean;
  settings: PlatformSettings;
}

function formReady(settings: PlatformSettings) {
  return Boolean(
    settings.environment.trim() &&
      settings.lab.trim() &&
      settings.department.trim() &&
      settings.instrumentType.trim() &&
      settings.instrumentId.trim(),
  );
}

function readStoredSessions(): StoredSession[] {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as Partial<StoredSession>;
      if (
        typeof row.index !== 'number' ||
        !row.settings ||
        typeof row.settings !== 'object'
      ) {
        return [];
      }
      return [
        {
          id: row.id || `slot-${row.index}`,
          index: row.index,
          title: row.title || `Instrument ${row.index}`,
          named: Boolean(row.named),
          settings: cloneSettings({
            ...INITIAL_SETTINGS,
            ...row.settings,
            tcp: { ...INITIAL_SETTINGS.tcp, ...row.settings.tcp },
            serial: { ...INITIAL_SETTINGS.serial, ...row.settings.serial },
            timeout: { ...INITIAL_SETTINGS.timeout, ...row.settings.timeout },
          }),
        },
      ];
    });
  } catch {
    return [];
  }
}

function slotsFromStorage(): InstrumentSlot[] {
  const stored = readStoredSessions();
  const byIndex = new Map(stored.map((item) => [item.index, item]));
  const highest = stored.reduce((max, item) => Math.max(max, item.index), 3);
  const next: InstrumentSlot[] = [];
  for (let index = 1; index <= highest; index += 1) {
    const saved = byIndex.get(index);
    if (!saved) {
      next.push(createSlot(index));
      continue;
    }
    next.push({
      id: saved.id,
      index,
      title: saved.settings.instrumentId || saved.title,
      named: Boolean(saved.settings.instrumentId),
      connected: false,
      saved: true,
      locked: true,
      settings: cloneSettings(saved.settings),
    });
  }
  return next;
}

function persistSessions(slots: InstrumentSlot[]) {
  const payload: StoredSession[] = slots
    .filter((slot) => slot.saved)
    .map((slot) => ({
      id: slot.id,
      index: slot.index,
      title: slot.title,
      named: slot.named,
      settings: cloneSettings(slot.settings),
    }));
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
}

const START_SLOTS = slotsFromStorage();

const EMPTY_STATS: SessionStats = {
  received: 0,
  sent: 0,
  ack: 0,
  warnings: 0,
  errors: 0,
  lastActivity: '—',
};

function foldStats(current: SessionStats, rows: LogRecord[]): SessionStats {
  const next = { ...current };
  rows.forEach((row) => {
    if (row.direction === 'in' && row.kind !== 'ACK') next.received += 1;
    if (row.kind === 'ACK' && row.direction === 'out') next.ack += 1;
    if (row.status === 'Warning') next.warnings += 1;
    if (row.status === 'Error') next.errors += 1;
    next.lastActivity = row.time;
  });
  return next;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function paintLoader(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function connectionPiece(settings: PlatformSettings): LivePiece {
  const where =
    settings.linkType === 'rs232'
      ? settings.serial.port
      : settings.linkType === 'file'
        ? settings.filePath
        : settings.linkType === 'api'
          ? settings.apiEndpoint
          : `${settings.tcp.ip}:${settings.tcp.port}`;
  const details =
    settings.linkType === 'rs232'
      ? 'RS-232 connected'
      : settings.linkType === 'file'
        ? 'File'
        : settings.linkType === 'api'
          ? 'API'
          : 'TCP connected';
  return {
    logs: [
      {
        ...stamp(),
        direction: 'out',
        kind: 'Connection',
        length: null,
        status: 'Success',
        message: `Connection established with ${where}.`,
        details,
      },
    ],
  };
}

export function useIntegrationPlatform() {
  const [slots, setSlots] = useState<InstrumentSlot[]>(START_SLOTS);
  const [activeSlotId, setActiveSlotId] = useState(START_SLOTS[0].id);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [connectSecondsLeft, setConnectSecondsLeft] = useState(SERVER_WAIT_MS / 1000);
  const [connectPhase, setConnectPhase] = useState<'waiting' | 'opening'>('waiting');
  const [view, setView] = useState<WorkspaceView>('all');
  const [sendMode, setSendMode] = useState<RunMode>('auto');
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [frames, setFrames] = useState<FrameModel[]>([]);
  const [selectedLogId, setSelectedLogId] = useState('');
  const [selectedFrameId, setSelectedFrameId] = useState('');
  const [query, setQuery] = useState<LogQuery>({
    text: '',
    direction: 'all',
    kind: 'all',
    status: 'all',
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [menu, setMenu] = useState<'export' | 'settings' | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [connectError, setConnectError] = useState('');
  const [stats, setStats] = useState<SessionStats>(EMPTY_STATS);
  const [interfaceRecords, setInterfaceRecords] = useState<
    InterfaceManagerRecord[]
  >([]);
  const [labs, setLabs] = useState<string[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [instrumentTypes, setInstrumentTypes] = useState<string[]>([]);
  const [instrumentOptions, setInstrumentOptions] = useState<
    ReturnType<typeof instrumentsForSelection>
  >([]);
  const interfaceService = useRef(new IntegrationPlatformService());
  const toastTimer = useRef<number | null>(null);
  const connectTimer = useRef<number | null>(null);
  const connectTick = useRef<number | null>(null);
  const connectAttempt = useRef(0);
  const stopLive = useRef<(() => void) | null>(null);
  const logCount = useRef(0);
  const frameCount = useRef(0);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (connectTimer.current) window.clearTimeout(connectTimer.current);
      if (connectTick.current) window.clearInterval(connectTick.current);
      connectAttempt.current += 1;
      stopLive.current?.();
    },
    [],
  );

  useEffect(() => {
    setPage(1);
  }, [query]);

  useEffect(() => {
    let active = true;
    const ipcRenderer = window.require('electron').ipcRenderer as {
      invoke: (channel: string) => Promise<unknown>;
      on: (
        channel: string,
        listener: (
          _event: unknown,
          user: { companyCode?: string; environment?: string },
        ) => void,
      ) => void;
      removeListener: (
        channel: string,
        listener: (
          _event: unknown,
          user: { companyCode?: string; environment?: string },
        ) => void,
      ) => void;
    };
    const loadRecords = (companyCode: string) => {
      if (companyCode) {
        setSlots((current) =>
          current.map((slot) => ({
            ...slot,
            settings: {
              ...slot.settings,
              companyCode,
            },
          })),
        );
      }
      interfaceService.current
        .listInterfaceManagers()
        .then((response) => {
          if (!active) return;
          const rows = (response?.interfaceManagers?.data ||
            []) as InterfaceManagerRecord[];
          setInterfaceRecords(rows);
          if (!rows.length) {
            notify('No local instrument master records were found');
          }
        })
        .catch(() => {
          if (active) notify('Unable to load local instrument master records');
        });
    };
    const onUser = (
      _event: unknown,
      user: { companyCode?: string; environment?: string },
    ) => {
      if (!active) return;
      const companyCode = String(
        user?.companyCode || getReactAppLocalLoginCompany() || '',
      ).trim();
      loadRecords(companyCode);
    };
    ipcRenderer.on('send-user', onUser);
    void (async () => {
      const storedCompany = String(
        (await ipcRenderer.invoke('get-local-login-company')) ||
          getReactAppLocalLoginCompany() ||
          '',
      ).trim();
      if (!active) return;
      loadRecords(storedCompany);
      await ipcRenderer.invoke('read-user');
    })();
    return () => {
      active = false;
      ipcRenderer.removeListener('send-user', onUser);
    };
  }, [notify]);

  useEffect(() => {
    if (!interfaceRecords.length) return;
    const environments = uniqueText(
      interfaceRecords.map((record) => record.environment),
    );
    const preferred = preferredEnvironment(environments);
    setSlots((current) =>
      current.map((slot) => {
        const currentEnv = slot.settings.environment;
        const known = Boolean(currentEnv) && environments.includes(currentEnv);
        const untouched =
          !slot.settings.lab &&
          !slot.settings.department &&
          !slot.settings.instrumentId;
        if (known && (!untouched || currentEnv === preferred)) return slot;
        if (untouched) {
          if (!preferred || currentEnv === preferred) return slot;
          return {
            ...slot,
            settings: { ...slot.settings, environment: preferred },
          };
        }
        if (known) return slot;
        if (slot.saved) return slot;
        return {
          ...slot,
          named: false,
          title: `Instrument ${slot.index}`,
          settings: clearSelection(slot.settings, {
            environment: preferred,
            lab: '',
            department: '',
          }),
        };
      }),
    );
  }, [interfaceRecords]);

  const activeSlot = slots.find((slot) => slot.id === activeSlotId) ?? slots[0];
  const settings = activeSlot.settings;
  const connected = activeSlot.connected;

  const updateActive = useCallback(
    (recipe: (slot: InstrumentSlot) => InstrumentSlot) => {
      setSlots((current) =>
        current.map((slot) => {
          if (slot.id !== activeSlotId || slot.locked) return slot;
          return recipe(slot);
        }),
      );
    },
    [activeSlotId],
  );

  const nameWithInstrument = (
    slot: InstrumentSlot,
    next: PlatformSettings,
  ): InstrumentSlot => ({
    ...slot,
    settings: next,
    named: Boolean(next.instrumentId),
    title: next.instrumentId || `Instrument ${slot.index}`,
  });

  const patch = useCallback(
    (partial: Partial<PlatformSettings>) => {
      updateActive((slot) => ({
        ...slot,
        settings: { ...slot.settings, ...partial },
      }));
    },
    [updateActive],
  );

  const setEnvironment = (environment: string) => {
    updateActive((slot) =>
      nameWithInstrument(
        slot,
        clearSelection(slot.settings, {
          environment,
          lab: '',
          department: '',
        }),
      ),
    );
  };

  const setLab = (lab: string) => {
    updateActive((slot) =>
      nameWithInstrument(
        slot,
        clearSelection(slot.settings, {
          environment: slot.settings.environment,
          lab,
          department: '',
        }),
      ),
    );
  };

  const setDepartment = (department: string) => {
    updateActive((slot) =>
      nameWithInstrument(
        slot,
        clearSelection(slot.settings, {
          environment: slot.settings.environment,
          lab: slot.settings.lab,
          department,
        }),
      ),
    );
  };

  const setInstrument = (instrumentId: string) => {
    updateActive((slot) => {
      const match = findInterfaceRecord(interfaceRecords, {
        environment: slot.settings.environment,
        lab: slot.settings.lab,
        department: slot.settings.department,
        instrumentId,
      });
      const next = match
        ? applyInterfaceRecord(slot.settings, match)
        : clearSelection(slot.settings, {
            environment: slot.settings.environment,
            lab: slot.settings.lab,
            department: slot.settings.department,
          });
      return nameWithInstrument(slot, { ...next, instrumentId });
    });
  };

  const setInstrumentType = (instrumentType: string) => {
    updateActive((slot) => {
      const cleared = clearSelection(slot.settings, {
        environment: slot.settings.environment,
        lab: slot.settings.lab,
        department: slot.settings.department,
      });
      if (!instrumentType) return nameWithInstrument(slot, cleared);
      const matches = instrumentsForSelection(
        interfaceRecords,
        slot.settings.environment,
        slot.settings.lab,
        slot.settings.department,
      ).filter((item) => item.type === instrumentType);
      if (matches.length !== 1) {
        return nameWithInstrument(slot, { ...cleared, instrumentType });
      }
      const match = findInterfaceRecord(interfaceRecords, {
        environment: slot.settings.environment,
        lab: slot.settings.lab,
        department: slot.settings.department,
        instrumentId: matches[0].id,
      });
      const next = match
        ? applyInterfaceRecord(slot.settings, match)
        : { ...cleared, instrumentId: matches[0].id };
      return nameWithInstrument(slot, { ...next, instrumentType, instrumentId: matches[0].id });
    });
  };

  const environments = uniqueText(
    interfaceRecords.map((record) => record.environment),
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const companyCode = settings.companyCode;
      const environment = settings.environment;
      const lab = settings.lab;
      const department = settings.department;
      const query = async (facts: {
        environment?: string;
        lab?: string;
        department?: string;
      }) => {
        const scoped = await filterInstrumentMasters(interfaceRecords, {
          companyCode,
          ...facts,
        });
        if (scoped.length || !companyCode) return scoped;
        return filterInstrumentMasters(interfaceRecords, facts);
      };
      const labRows = environment ? await query({ environment }) : [];
      const departmentRows =
        environment && lab ? await query({ environment, lab }) : [];
      const instrumentRows =
        environment && lab && department
          ? await query({ environment, lab, department })
          : [];
      if (!active) return;
      setLabs(uniqueText(labRows.map((record) => record.lab)));
      setDepartments(uniqueText(departmentRows.map((record) => record.department)));
      setInstrumentTypes(uniqueText(instrumentRows.map((record) => record.instType)));
      const options = instrumentsForSelection(
        instrumentRows,
        environment,
        lab,
        department,
      ).filter(
        (item) => !settings.instrumentType || item.type === settings.instrumentType,
      );
      setInstrumentOptions(options);
    })();
    return () => {
      active = false;
    };
  }, [
    interfaceRecords,
    settings.companyCode,
    settings.environment,
    settings.lab,
    settings.department,
    settings.instrumentType,
  ]);
  const lockedProtocol = protocolIdFromRecord(
    settings.instrumentId
      ? findInterfaceRecord(interfaceRecords, settings)
      : undefined,
  );
  const protocol =
    PROTOCOLS.find((item) => item.id === settings.protocol)?.title ?? 'ASTM';
  const flow =
    FLOW_MODES.find((item) => item.id === settings.flow)?.title ??
    'Bi-directional';

  const filtered = useMemo(() => filterLogs(logs, query), [logs, query]);
  const pageData = paginate(filtered, page, pageSize);
  const selectedLog =
    logs.find((row) => row.id === selectedLogId) ?? filtered[0];
  const activeFrameId = selectedLog?.frameId ?? selectedFrameId;
  const preferredFrameId = view === 'frame' ? selectedFrameId : activeFrameId;
  const frame =
    frames.find((item) => item.id === preferredFrameId) ??
    frames[frames.length - 1] ??
    null;

  const openView = (next: WorkspaceView) => {
    setView(next);
    setPageSize(next === 'log' ? 15 : 10);
    setPage(9999);
    setWorkspaceOpen(true);
  };

  const selectLog = (row: LogRecord) => {
    setSelectedLogId(row.id);
    if (row.frameId) setSelectedFrameId(row.frameId);
  };

  const resetSession = () => {
    logCount.current = 0;
    frameCount.current = 0;
    setLogs([]);
    setFrames([]);
    setStats(EMPTY_STATS);
    setSelectedLogId('');
    setSelectedFrameId('');
    setPage(1);
  };

  const applyPieces = (pieces: LivePiece[]) => {
    const newLogs: LogRecord[] = [];
    const newFrames: FrameModel[] = [];
    pieces.forEach((piece) => {
      let frameId: string | undefined;
      if (piece.frame) {
        frameCount.current += 1;
        const nextFrame: FrameModel = {
          ...piece.frame,
          id: `frame-${frameCount.current}`,
          number: frameCount.current,
        };
        newFrames.push(nextFrame);
        frameId = nextFrame.id;
      }
      piece.logs.forEach((row) => {
        logCount.current += 1;
        newLogs.push({
          ...row,
          id: `log-${logCount.current}`,
          index: logCount.current,
          frameId: row.frameId ?? frameId,
        });
      });
    });
    if (newFrames.length) {
      setFrames((current) => [...current, ...newFrames]);
      setSelectedFrameId(newFrames[newFrames.length - 1].id);
    }
    if (newLogs.length) {
      setLogs((current) => [...current, ...newLogs]);
      setSelectedLogId(newLogs[newLogs.length - 1].id);
      setPage(9999);
      setStats((current) => foldStats(current, newLogs));
    }
  };

  const connect = () => {
    if (connecting || connected) return;
    const slotId = activeSlotId;
    const instrumentType = settings.instrumentType;
    const currentSettings = settings;
    updateActive((slot) => nameWithInstrument(slot, slot.settings));
    setConnecting(true);
    setConnectPhase('waiting');
    setConnectSecondsLeft(SERVER_WAIT_MS / 1000);
    setConnectError('');
    stopLive.current?.();
    stopLive.current = null;
    const attempt = connectAttempt.current + 1;
    connectAttempt.current = attempt;
    const alive = () => connectAttempt.current === attempt;
    void (async () => {
      const started = Date.now();
      const deadline = started + SERVER_WAIT_MS;
      if (connectTick.current) window.clearInterval(connectTick.current);
      connectTick.current = window.setInterval(() => {
        if (!alive()) return;
        const left = Math.max(
          0,
          Math.ceil((deadline - Date.now()) / 1000),
        );
        setConnectSecondsLeft(left);
      }, 200);
      let failure = 'The server is not running.';
      const stopTick = () => {
        if (connectTick.current) {
          window.clearInterval(connectTick.current);
          connectTick.current = null;
        }
      };
      const finishWithError = async () => {
        const remain = deadline - Date.now();
        if (remain > 0) await wait(remain);
        if (!alive()) return;
        stopTick();
        stopLive.current?.();
        stopLive.current = null;
        setConnecting(false);
        setConnectError(failure);
      };
      try {
        await paintLoader();
        while (alive() && Date.now() < deadline) {
          let blocked: { message: string; retry: boolean } | null = null;
          try {
            if (currentSettings.linkType === 'tcpip') {
              const problem = tcpAddressError(currentSettings);
              blocked = problem ? { message: problem, retry: false } : null;
            } else {
              blocked = await probeLinkServer(currentSettings);
            }
          } catch (error) {
            blocked = {
              message: error instanceof Error ? error.message : failure,
              retry: true,
            };
          }
          if (!alive()) return;
          if (blocked && !blocked.retry) {
            failure = blocked.message;
            stopTick();
            setConnecting(false);
            setConnectError(failure);
            return;
          }
          if (blocked) {
            failure = blocked.message;
          } else {
            setConnectPhase('opening');
            resetSession();
            applyPieces([connectionPiece(currentSettings)]);
            let liveReady = false;
            const link = openLiveLink(
              currentSettings,
              (piece) => {
                if (alive()) applyPieces([piece]);
              },
              (message) => {
                if (liveReady && alive()) setConnectError(message);
              },
            );
            stopLive.current = link.stop;
            try {
              await link.ready;
              if (!alive()) {
                link.stop();
                return;
              }
              liveReady = true;
              stopTick();
              setConnectError('');
              setConnecting(false);
              setSlots((current) =>
                current.map((slot) =>
                  slot.id === slotId ? { ...slot, connected: true } : slot,
                ),
              );
              setView('all');
              notify(`Connected to ${instrumentType || 'instrument'}`);
              return;
            } catch (error) {
              link.stop();
              if (stopLive.current === link.stop) stopLive.current = null;
              if (!alive()) return;
              resetSession();
              setConnectPhase('waiting');
              failure = error instanceof Error ? error.message : failure;
            }
          }
          const remain = deadline - Date.now();
          if (remain <= 0) break;
          await wait(Math.min(500, remain));
        }
        if (alive()) await finishWithError();
      } catch (error) {
        if (!alive()) return;
        failure = error instanceof Error ? error.message : failure;
        await finishWithError();
      }
    })();
  };

  const cancelConnect = () => {
    connectAttempt.current += 1;
    if (connectTick.current) {
      window.clearInterval(connectTick.current);
      connectTick.current = null;
    }
    stopLive.current?.();
    stopLive.current = null;
    setConnecting(false);
    setConnectError('');
  };

  const dismissConnectError = () => setConnectError('');

  const disconnect = () => {
    if (connectTimer.current) window.clearTimeout(connectTimer.current);
    stopLive.current?.();
    stopLive.current = null;
    setConnecting(false);
    setSlots((current) =>
      current.map((slot) =>
        slot.id === activeSlotId ? { ...slot, connected: false } : slot,
      ),
    );
    notify('Instrument disconnected');
  };

  const reset = () => {
    if (activeSlot.saved || activeSlot.locked) return;
    const environment = preferredEnvironment(
      uniqueText(interfaceRecords.map((record) => record.environment)),
    );
    updateActive((slot) => ({
      ...slot,
      settings: {
        ...cloneSettings(INITIAL_SETTINGS),
        companyCode: slot.settings.companyCode,
        environment,
      },
      title: slot.named
        ? INITIAL_SETTINGS.instrumentId
        : `Instrument ${slot.index}`,
    }));
    setSendMode('auto');
    notify('Settings reset');
  };

  const selectSlot = (id: string) => {
    if (id === activeSlotId) return;
    if (connectTimer.current) window.clearTimeout(connectTimer.current);
    setConnecting(false);
    setActiveSlotId(id);
  };

  const addSlot = () => {
    const index = slots.reduce((max, slot) => Math.max(max, slot.index), 0) + 1;
    const environment = preferredEnvironment(
      uniqueText(interfaceRecords.map((record) => record.environment)),
    );
    const slot = createSlot(index);
    if (environment) slot.settings.environment = environment;
    setSlots((current) => [...current, slot]);
    setActiveSlotId(slot.id);
    notify(`Instrument ${index} added`);
  };

  const save = () => {
    if (activeSlot.locked || !formReady(settings)) return;
    setSlots((current) => {
      const next = current.map((slot) =>
        slot.id === activeSlotId
          ? {
              ...nameWithInstrument(slot, slot.settings),
              saved: true,
              locked: true,
            }
          : slot,
      );
      persistSessions(next);
      return next;
    });
    notify('Settings saved');
  };

  const unlock = (id: string) => {
    setActiveSlotId(id);
    setSlots((current) =>
      current.map((slot) =>
        slot.id === id && slot.saved ? { ...slot, locked: false } : slot,
      ),
    );
    notify('Session unlocked');
  };

  const clearLog = () => {
    resetSession();
    notify('Communication log cleared');
  };

  const sendToLims = (target?: FrameModel) => {
    const chosen = target ?? frame;
    if (!chosen) {
      notify('No message to send');
      return;
    }
    const when = stamp();
    logCount.current += 1;
    const row: LogRecord = {
      id: `log-${logCount.current}`,
      index: logCount.current,
      ...when,
      direction: 'out',
      kind: 'Send to LIMS',
      length: null,
      status: 'Success',
      message: `${chosen.results.length} results for sample ${chosen.order.specimenId} sent to LIMSPLUS.`,
      details: sendMode === 'auto' ? 'Auto' : 'Manual',
      frameId: chosen.id,
    };
    setLogs((current) => [...current, row]);
    setStats((current) => ({
      ...current,
      sent: current.sent + chosen.results.length,
      lastActivity: when.time,
    }));
    setSelectedLogId(row.id);
    setPage(9999);
    notify(row.message);
  };

  const exportLogs = (format: 'csv' | 'json') => {
    const body =
      format === 'csv'
        ? logsToCsv(filtered)
        : JSON.stringify(filtered, null, 2);
    downloadText(
      `limsplus-connect-log.${format}`,
      body,
      format === 'csv' ? 'text/csv' : 'application/json',
    );
    setMenu(null);
    notify(`Exported ${filtered.length} records`);
  };

  const copyFrame = async () => {
    if (!frame) {
      notify('No message frame yet');
      return;
    }
    const ok = await copyText(frame.records.map((record) => record.raw).join('\n'));
    notify(ok ? 'Frame copied' : 'Could not copy the frame');
  };

  const copyParsed = async () => {
    if (!frame) {
      notify('No parsed message yet');
      return;
    }
    const text = frame.parsed
      .map((row) => `${row.segment}\t${row.field}\t${row.name}\t${row.value}`)
      .join('\n');
    const ok = await copyText(text);
    notify(ok ? 'Parsed message copied' : 'Could not copy the message');
  };

  const downloadFrame = () => {
    if (!frame) {
      notify('No message frame yet');
      return;
    }
    downloadText(
      `frame-${frame.number}.txt`,
      frame.records.map((record) => record.raw).join('\r\n'),
    );
    notify('Frame downloaded');
  };

  const onLogFile = (file: File | undefined) => {
    patch({ logFileName: file?.name ?? '' });
    if (file) notify(`${file.name} ready to review`);
  };

  return {
    settings,
    slots,
    activeSlotId,
    selectSlot,
    addSlot,
    sidebarOpen,
    setSidebarOpen,
    labs,
    departments,
    environments,
    instrumentOptions,
    instrumentTypes,
    lockedProtocol,
    formReady: formReady(settings),
    sessionSaved: activeSlot.saved,
    sessionLocked: activeSlot.locked,
    patch,
    setEnvironment,
    setLab,
    setDepartment,
    setInstrument,
    setInstrumentType,
    connected,
    connecting,
    connectSecondsLeft,
    connectPhase,
    connectError,
    cancelConnect,
    dismissConnectError,
    connect,
    disconnect,
    reset,
    save,
    unlock,
    view,
    openView,
    sendMode,
    setSendMode,
    listening: listeningLine(settings, protocol, flow),
    stats,
    logs: pageData,
    query,
    setQuery,
    pageSize,
    setPageSize,
    setPage,
    selectedLogId,
    selectLog,
    frames,
    frame,
    setSelectedFrameId,
    workspaceOpen,
    setWorkspaceOpen,
    menu,
    setMenu,
    soundOn,
    setSoundOn,
    toast,
    clearLog,
    sendToLims,
    exportLogs,
    copyFrame,
    copyParsed,
    downloadFrame,
    onLogFile,
  };
}

export type IntegrationPlatformModel = ReturnType<
  typeof useIntegrationPlatform
>;
