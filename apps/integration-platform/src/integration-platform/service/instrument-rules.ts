import {
  Engine,
  type NestedCondition,
  type RuleProperties,
} from 'json-rules-engine';
import type { InterfaceManagerRecord } from '../ui/interface-manager-selection';

export type InstrumentFacts = {
  companyCode?: string;
  environment?: string;
  lab?: string;
  department?: string;
  instrumentId?: string;
};

function text(value: unknown): string {
  return String(value || '').trim();
}

function selectionRule(facts: InstrumentFacts): RuleProperties {
  const conditions: NestedCondition[] = [];
  const companyCode = text(facts.companyCode);
  const environment = text(facts.environment);
  const lab = text(facts.lab);
  const department = text(facts.department);
  const instrumentId = text(facts.instrumentId);

  if (companyCode) {
    conditions.push({
      any: [
        { fact: 'companyCode', operator: 'equal', value: companyCode },
        { fact: 'companyCode', operator: 'equal', value: '' },
      ],
    });
  }
  if (environment) {
    conditions.push({
      fact: 'environment',
      operator: 'equal',
      value: environment,
    });
  }
  if (lab) {
    conditions.push({ fact: 'lab', operator: 'equal', value: lab });
  }
  if (department) {
    conditions.push({
      fact: 'department',
      operator: 'equal',
      value: department,
    });
  }
  if (instrumentId) {
    conditions.push({
      fact: 'instrumentId',
      operator: 'equal',
      value: instrumentId,
    });
  }

  return {
    conditions: {
      all:
        conditions.length > 0
          ? conditions
          : [{ fact: 'instrumentId', operator: 'notEqual', value: '__none__' }],
    },
    event: { type: 'instrument-master' },
  } as RuleProperties;
}

function recordFacts(record: InterfaceManagerRecord): Record<string, string> {
  return {
    companyCode: text(record.companyCode),
    environment: text(record.environment),
    lab: text(record.lab),
    department: text(record.department),
    instrumentId: text(record.instId),
  };
}

/** Keep instrument master rows that match the current workstation facts. */
export async function filterInstrumentMasters(
  records: InterfaceManagerRecord[],
  facts: InstrumentFacts = {},
): Promise<InterfaceManagerRecord[]> {
  if (!records.length) return [];
  const engine = new Engine([selectionRule(facts)], {
    allowUndefinedFacts: true,
  });
  const kept: InterfaceManagerRecord[] = [];
  for (const record of records) {
    const { events } = await engine.run(recordFacts(record));
    if (events.length) kept.push(record);
  }
  return kept;
}

export async function findInstrumentMaster(
  records: InterfaceManagerRecord[],
  facts: InstrumentFacts,
): Promise<InterfaceManagerRecord | undefined> {
  const matched = await filterInstrumentMasters(records, facts);
  return matched[0];
}
