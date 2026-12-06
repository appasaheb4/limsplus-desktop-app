import type {
  FrameModel,
  FrameRecordLine,
  LogKind,
  LogRecord,
  LogStatus,
  ParsedRow,
  ResultFlag,
  ResultRow,
  SegmentTone,
} from './integration-platform.types';

export interface LivePiece {
  logs: Array<Omit<LogRecord, 'id' | 'index'>>;
  frame?: Omit<FrameModel, 'id' | 'number'>;
  /** Host should answer this piece on the TCP socket. */
  needsAck?: boolean;
  nak?: boolean;
}

const STX = 0x02;
const ETX = 0x03;
const EOT = 0x04;
const ENQ = 0x05;
const ACK = 0x06;
const LF = 0x0a;
const VT = 0x0b;
const CR = 0x0d;
const NAK = 0x15;
const ETB = 0x17;
const FS = 0x1c;

const FIELD_NAMES: Record<string, string> = {
  'H.1': 'Delimiters',
  'H.5': 'Instrument ID',
  'H.12': 'Processing ID',
  'H.13': 'ASTM version',
  'P.1': 'Sequence no',
  'P.2': 'Sequence no',
  'P.8': 'Sex',
  'P.9': 'Sex',
  'O.1': 'Sequence no',
  'O.2': 'Specimen ID',
  'O.3': 'Specimen ID',
  'O.4': 'Test code',
  'O.5': 'Test code',
  'O.11': 'Action code',
  'O.12': 'Action code',
  'O.25': 'Report type',
  'O.26': 'Report type',
  'R.1': 'Sequence no',
  'R.2': 'Test code',
  'R.3': 'Value',
  'R.4': 'Units',
  'R.5': 'Reference range',
  'R.6': 'Abnormal flag',
  'L.3': 'Termination code',
  'MSH.3': 'Sending application',
  'MSH.4': 'Sending facility',
  'MSH.9': 'Message type',
  'MSH.10': 'Message control ID',
  'PID.3': 'Patient ID',
  'PID.5': 'Patient name',
  'PID.8': 'Sex',
  'OBR.3': 'Specimen ID',
  'OBR.4': 'Test code',
  'OBR.25': 'Result status',
  'OBX.3': 'Test code',
  'OBX.5': 'Value',
  'OBX.6': 'Units',
  'OBX.7': 'Reference range',
  'OBX.8': 'Abnormal flag',
};

const TEST_NAMES: Record<string, string> = {
  WBC: 'White blood cells',
  RBC: 'Red blood cells',
  HGB: 'Haemoglobin',
  HCT: 'Haematocrit',
  PLT: 'Platelets',
  MCV: 'Mean corpuscular volume',
  MCH: 'Mean corpuscular haemoglobin',
  MCHC: 'Mean corpuscular haemoglobin concentration',
};

export function stamp(date = new Date()): { at: string; time: string } {
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const at = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
  return { at, time };
}

export function ackSentPiece(): LivePiece {
  return { logs: [controlLog('out', 'ACK', 'Success', 'ACK sent to the server.', 'ACK (06)')] };
}

export function nakSentPiece(): LivePiece {
  return {
    logs: [controlLog('out', 'Status', 'Warning', 'NAK sent to the server.', 'NAK (15)')],
  };
}

export function createReceiver() {
  let buffer: number[] = [];

  const drain = (flush: boolean): LivePiece[] => {
    const pieces: LivePiece[] = [];
    while (buffer.length) {
      const head = buffer[0];
      if (head === CR || head === LF) {
        buffer.shift();
        continue;
      }
      if (head === ENQ || head === ACK || head === EOT || head === NAK) {
        buffer.shift();
        pieces.push(controlPiece(head));
        continue;
      }
      if (head === STX) {
        const taken = takeFramed(ETX);
        if (taken) {
          pieces.push(taken);
          continue;
        }
        const block = takeFramed(ETB);
        if (block) {
          pieces.push(block);
          continue;
        }
        if (!flush) break;
        pieces.push(textPiece(buffer.splice(0), true));
        break;
      }
      if (head === VT) {
        const end = buffer.indexOf(FS, 1);
        if (end < 0) {
          if (!flush) break;
          pieces.push(textPiece(buffer.splice(0), true));
          break;
        }
        const payload = buffer.splice(0, end + 1);
        if (buffer[0] === CR) buffer.shift();
        pieces.push(messagePiece(payload, ascii(payload.slice(1, -1)), true));
        continue;
      }
      if (!flush) break;
      pieces.push(textPiece(buffer.splice(0), false));
      break;
    }
    return pieces;
  };

  const takeFramed = (ender: number): LivePiece | null => {
    const end = buffer.indexOf(ender, 1);
    if (end < 0 || buffer.length < end + 3) return null;
    let close = end + 3;
    if (buffer[close] === CR) close += 1;
    if (buffer[close] === LF) close += 1;
    const payload = buffer.splice(0, close);
    const body = payload.slice(1, end);
    const received = ascii(payload.slice(end + 1, end + 3)).toUpperCase();
    const calculated = checksumHex(payload.slice(1, end + 1));
    return messagePiece(payload, ascii(body), received === calculated, received, calculated);
  };

  return {
    push(bytes: number[]): LivePiece[] {
      if (!bytes.length) return [];
      buffer.push(...bytes);
      return drain(false);
    },
    pushText(text: string): LivePiece[] {
      const trimmed = text.trim();
      if (!trimmed) return [];
      if (isHexPayload(trimmed)) return this.push(hexToBytes(trimmed));
      return [textPiece(Array.from(trimmed, (char) => char.charCodeAt(0)), false)];
    },
    flush(): LivePiece[] {
      return drain(true);
    },
  };
}

function controlPiece(byte: number): LivePiece {
  if (byte === ENQ) {
    return {
      needsAck: true,
      logs: [controlLog('in', 'Handshake', 'Success', 'ENQ received from the server.', 'ENQ (05)')],
    };
  }
  if (byte === ACK) {
    return {
      logs: [controlLog('in', 'ACK', 'Success', 'ACK received from the server.', 'ACK (06)')],
    };
  }
  if (byte === EOT) {
    return {
      logs: [controlLog('in', 'Handshake', 'Success', 'EOT received from the server.', 'EOT (04)')],
    };
  }
  return {
    logs: [controlLog('in', 'Status', 'Warning', 'NAK received from the server.', 'NAK (15)')],
  };
}

function controlLog(
  direction: 'in' | 'out',
  kind: LogKind,
  status: LogStatus,
  message: string,
  details: string,
): Omit<LogRecord, 'id' | 'index'> {
  return { ...stamp(), direction, kind, length: null, status, message, details };
}

function textPiece(bytes: number[], partial: boolean): LivePiece {
  return messagePiece(bytes, ascii(bytes), !partial);
}

function messagePiece(
  bytes: number[],
  text: string,
  valid: boolean,
  checksumReceived?: string,
  checksumCalculated?: string,
): LivePiece {
  const cleaned = text.replace(/^\d(?=[A-Z|])/, '').replace(/\0/g, '').trim();
  const lines = cleaned
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const records = lines.filter((line) => /^[A-Z]{1,3}\|/.test(line.replace(/^\d+/, '')));
  const when = stamp();
  if (!records.length) {
    const preview = cleaned.replace(/\s+/g, ' ').slice(0, 180) || 'Empty message received.';
    const binary = bytes.some((byte) => byte < 32 && byte !== CR && byte !== LF && byte !== 9);
    const piece: LivePiece = {
      logs: [
        {
          ...when,
          direction: 'in',
          kind: binary ? 'Data transfer' : 'Status',
          length: bytes.length,
          status: valid ? 'Success' : 'Warning',
          message: binary ? 'Message received from the server.' : preview,
          details: valid ? 'Text' : 'Partial',
        },
      ],
    };
    if (binary) {
      piece.frame = {
        at: when.at,
        time: when.time,
        bytes,
        direction: 'Received (Instrument → LIMS)',
        frameType: 'Data transfer',
        status: valid ? 'Valid frame' : 'Partial frame',
        checksumReceived: '—',
        checksumCalculated: '—',
        records: cleaned ? [{ tone: 'h', label: 'RAW', raw: cleaned.slice(0, 500) }] : [],
        parsed: [],
        results: [],
        order: {
          specimenId: '—',
          panel: '—',
          reportType: '—',
          instrument: '—',
          receivedAt: when.at,
          sex: '—',
          destination: 'LIMSPLUS result table',
        },
        note: 'Raw message received from the server.',
      };
    }
    return piece;
  }

  const built = buildFrame(records, bytes, when, valid, checksumReceived, checksumCalculated);
  const codes = built.results.map((row) => row.code).filter(Boolean);
  const sample = built.order.specimenId;
  const message = sample && codes.length
    ? `Sample ${sample} results received (${codes.join(', ')}).`
    : sample
      ? `Sample ${sample} message received.`
      : codes.length
        ? `Results received (${codes.join(', ')}).`
        : 'Message received from the server.';
  return {
    needsAck: true,
    nak: !valid && Boolean(checksumReceived),
    frame: built,
    logs: [
      {
        ...when,
        direction: 'in',
        kind: 'Data transfer',
        length: bytes.length,
        status: valid ? 'Success' : 'Warning',
        message,
        details: valid ? 'Frame' : 'Partial frame',
      },
    ],
  };
}

function buildFrame(
  lines: string[],
  bytes: number[],
  when: { at: string; time: string },
  valid: boolean,
  checksumReceived?: string,
  checksumCalculated?: string,
): Omit<FrameModel, 'id' | 'number'> {
  const records: FrameRecordLine[] = lines.map((raw) => {
    const segment = segmentOf(raw);
    return { tone: toneOf(segment), label: segment, raw };
  });
  const parsed = records.flatMap((record) => parsedRows(record));
  const results = resultRows(lines, when.at);
  const order = orderOf(lines, when.at);
  const outside = results.filter((row) => row.flag !== 'Normal').length;
  const received = checksumReceived
    ? `${checksumReceived} (${Number.parseInt(checksumReceived, 16) || 0})`
    : '—';
  const calculated = checksumCalculated
    ? `${checksumCalculated} (${Number.parseInt(checksumCalculated, 16) || 0})`
    : received;
  let note = 'Message received. No result records were found in this frame.';
  if (!valid) {
    note = 'Checksum does not match. Review the frame before sending to the LIMSPLUS result table.';
  } else if (outside) {
    note = `${outside} result${outside === 1 ? ' is' : 's are'} outside the reference range. Review them before sending to the LIMSPLUS result table.`;
  } else if (results.length) {
    note = `All ${results.length} result${results.length === 1 ? ' is' : 's are'} within the reference range. They will be held here for review before going to the LIMSPLUS result table.`;
  }
  return {
    at: when.at,
    time: when.time,
    bytes,
    direction: 'Received (Instrument → LIMS)',
    frameType: 'Data transfer',
    status: valid ? 'Valid frame' : 'Partial frame',
    checksumReceived: received,
    checksumCalculated: calculated,
    records,
    parsed,
    results,
    order,
    note,
  };
}

function parsedRows(record: FrameRecordLine): ParsedRow[] {
  const parts = record.raw.replace(/^\d+(?=[A-Z])/, '').split('|');
  const segment = segmentOf(record.raw);
  const rows: ParsedRow[] = [];
  parts.slice(1).forEach((value, index) => {
    if (!value) return;
    const field = `${segment}.${index + 1}`;
    const name =
      segment === 'H' && isInstrument(value)
        ? 'Instrument ID'
        : FIELD_NAMES[field] || `Field ${index + 1}`;
    rows.push({
      tone: record.tone,
      segment: `${segment} · ${segmentTitle(segment)}`,
      segmentLabel: segmentTitle(segment),
      field,
      name,
      value: name === 'Instrument ID' ? value.split('^')[0] : displayValue(field, value),
    });
    if (name === 'Instrument ID' || name === 'Test code' || name === 'Specimen ID') {
      value.split('^').slice(1).forEach((component, componentIndex) => {
        if (!component) return;
        rows.push({
          tone: record.tone,
          segment: `${segment} · ${segmentTitle(segment)}`,
          segmentLabel: segmentTitle(segment),
          field: `${field}.${componentIndex + 2}`,
          name: name === 'Instrument ID' && componentIndex === 0 ? 'Model' : `Component ${componentIndex + 2}`,
          value: component,
        });
      });
    }
  });
  return rows;
}

function resultRows(lines: string[], receivedAt: string): ResultRow[] {
  return lines.flatMap((line) => {
    const segment = segmentOf(line);
    const values = line.replace(/^\d+(?=[A-Z])/, '').split('|').slice(1);
    if (segment === 'R') {
      const code = codeOf(values[1] || values[2] || '');
      if (!code && !values[2]) return [];
      return [resultOf(`R.${values[0] || ''}`, code, values[2] || '', values[3] || '', values[4] || '', values[5] || '', values, receivedAt)];
    }
    if (segment === 'OBX') {
      const identity = values[2] || '';
      const code = codeOf(identity);
      return [resultOf(`OBX.${values[0] || ''}`, code, values[4] || '', values[5] || '', values[6] || '', values[7] || '', values, receivedAt, nameOf(identity))];
    }
    return [];
  });
}

function resultOf(
  record: string,
  code: string,
  value: string,
  unit: string,
  range: string,
  flag: string,
  values: string[],
  receivedAt: string,
  name = '',
): ResultRow {
  const measured = values.map(formatClock).find(Boolean) || receivedAt;
  return {
    record,
    code,
    name: name || TEST_NAMES[code] || code,
    result: value,
    unit,
    range: range.replace(/(\d)\s*-\s*(\d)/g, '$1 - $2'),
    flag: flagOf(flag),
    measuredAt: measured,
  };
}

function orderOf(lines: string[], receivedAt: string): FrameModel['order'] {
  let specimenId = '';
  let panel = '';
  let reportType = '';
  let instrument = '';
  let sex = '';
  for (const line of lines) {
    const segment = segmentOf(line);
    const values = line.replace(/^\d+(?=[A-Z])/, '').split('|').slice(1);
    if (segment === 'H') {
      const sender = values.find((value) => isInstrument(value));
      instrument = instrument || prettyComponents(sender || '');
    }
    if (segment === 'P') sex = sex || sexLabel(values[7] || values[8] || '');
    if (segment === 'O') {
      specimenId = specimenId || specimenOf(values);
      panel = panel || codeOf(values[3] || values[4] || '');
      reportType = reportType || letterLabel(values[24] || lastLetter(values), {
        F: 'Final',
        P: 'Preliminary',
        I: 'Intermediate',
        C: 'Corrected',
        X: 'Cancelled',
      });
    }
    if (segment === 'MSH') instrument = instrument || prettyComponents(values[2] || values[1] || '');
    if (segment === 'PID') sex = sex || sexLabel(values[7] || '');
    if (segment === 'OBR') {
      specimenId = specimenId || specimenOf(values);
      panel = panel || codeOf(values[3] || '');
    }
  }
  return {
    specimenId: specimenId || '—',
    panel: panel || '—',
    reportType: reportType || '—',
    instrument: instrument || '—',
    receivedAt,
    sex: sex || '—',
    destination: 'LIMSPLUS result table',
  };
}

function specimenOf(values: string[]): string {
  for (const index of [2, 1, 3, 0]) {
    const id = idOf(values[index] || '');
    if (id) return id;
  }
  return '';
}

function idOf(value: string): string {
  const parts = value.split('^').filter(Boolean);
  const numeric = parts.find((part) => /^\d{3,}$/.test(part));
  if (numeric) return numeric;
  const text = parts.find((part) => part.length > 1 && !/^[A-Z]$/.test(part));
  return text || '';
}

function codeOf(value: string): string {
  const parts = value.split('^').map((part) => part.trim()).filter(Boolean);
  const named = parts.find((part) => /[A-Za-z]/.test(part) && !/^\d+$/.test(part));
  return named || parts[0] || '';
}

function nameOf(value: string): string {
  const parts = value.split('^').map((part) => part.trim()).filter(Boolean);
  return parts.find((part) => part !== codeOf(value) && /[A-Za-z]/.test(part)) || '';
}

function isInstrument(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]*\^[A-Za-z0-9]/.test(value);
}

function prettyComponents(value: string): string {
  return value.split('^').map((part) => part.trim()).filter(Boolean).join(' ');
}

function lastLetter(values: string[]): string {
  const found = [...values].reverse().find((value) => /^[A-Z]$/.test(value));
  return found || '';
}

function displayValue(field: string, value: string): string {
  if (field === 'H.5') return value.split('^')[0] || value;
  if (field === 'O.2' || field === 'O.3' || field === 'OBR.3') return idOf(value) || value;
  if (field === 'O.4' || field === 'O.5' || field === 'R.2' || field === 'OBX.3') {
    return codeOf(value) || value;
  }
  if (field === 'H.12') return letterLabel(value, { P: 'Production', T: 'Training', D: 'Debugging' });
  if (field === 'O.12') return letterLabel(value, { N: 'New', A: 'Add', Q: 'Query', C: 'Cancel' });
  if (field === 'O.25' || field === 'O.26') {
    return letterLabel(value, { F: 'Final', P: 'Preliminary', I: 'Intermediate', X: 'Cancelled' });
  }
  if (field === 'L.3') return letterLabel(value, { N: 'Normal', T: 'Cancelled', Q: 'Query', E: 'Error' });
  if (field === 'P.8' || field === 'P.9' || field === 'PID.8') return sexLabel(value);
  if (field === 'R.6' || field === 'OBX.8') return flagOf(value);
  return value;
}

function letterLabel(value: string, meanings: Record<string, string>): string {
  const letter = value.trim().toUpperCase();
  const meaning = meanings[letter];
  return meaning ? `${letter} (${meaning})` : value;
}

function sexLabel(value: string): string {
  return letterLabel(value, { M: 'Male', F: 'Female', U: 'Unknown', O: 'Other' });
}

function flagOf(value: string): ResultFlag {
  const flag = value.trim().toUpperCase();
  if (flag.startsWith('L') || flag === 'LL' || flag === '<') return 'Low';
  if (flag.startsWith('H') || flag === '>' || flag === 'A') return 'High';
  return 'Normal';
}

function formatClock(value: string): string {
  const digits = value.trim();
  if (!/^\d{14}$/.test(digits)) return '';
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}`;
}

function segmentOf(raw: string): string {
  const head = raw.trim().replace(/^\d+/, '').split('|')[0] || '?';
  return head.toUpperCase();
}

function toneOf(segment: string): SegmentTone {
  const letter = segment.charAt(0).toLowerCase();
  if (letter === 'h' || letter === 'p' || letter === 'o' || letter === 'r' || letter === 'l') {
    return letter;
  }
  if (segment === 'PID') return 'p';
  if (segment === 'OBR') return 'o';
  if (segment === 'OBX') return 'r';
  return 'h';
}

function segmentTitle(segment: string): string {
  const titles: Record<string, string> = {
    H: 'Header',
    P: 'Patient',
    O: 'Order',
    R: 'Result',
    L: 'Terminator',
    C: 'Comment',
    Q: 'Query',
    MSH: 'Header',
    PID: 'Patient',
    OBR: 'Order',
    OBX: 'Result',
  };
  return titles[segment] || segment;
}

function checksumHex(bytes: number[]): string {
  const sum = bytes.reduce((total, byte) => total + byte, 0) & 0xff;
  return sum.toString(16).toUpperCase().padStart(2, '0');
}

function ascii(bytes: number[]): string {
  return String.fromCharCode(...bytes);
}

function hexToBytes(hex: string): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < hex.length; index += 2) {
    bytes.push(Number.parseInt(hex.slice(index, index + 2), 16));
  }
  return bytes;
}

function isHexPayload(text: string): boolean {
  if (!/^[0-9a-fA-F]+$/.test(text) || text.length < 2 || text.length % 2 !== 0) return false;
  const head = Number.parseInt(text.slice(0, 2), 16);
  return head === STX || head === ENQ || head === ACK || head === EOT || head === NAK || head === VT || text.length >= 16;
}
