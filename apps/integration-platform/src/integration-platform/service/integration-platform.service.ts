import { service } from '../../../core-service';
import { stores } from '../../../core-store';
import type { InterfaceManagerRecord } from '../ui/interface-manager-selection';
import { filterInstrumentMasters } from './instrument-rules';

type InstrumentMasterDump = {
  records?: InterfaceManagerRecord[];
};

function recordsFromDump(
  payload: InstrumentMasterDump | InterfaceManagerRecord[] | null,
): InterfaceManagerRecord[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload.records) ? payload.records : [];
}

function readInstrumentMastersFromDisk(): InterfaceManagerRecord[] {
  try {
    const fs = window.require('fs') as typeof import('fs');
    const path = window.require('path') as typeof import('path');
    const candidates = [
      path.join(process.resourcesPath || '', 'data', 'instrumentmasters.json'),
      path.join(
        process.cwd(),
        '..',
        'integration-platform',
        'data',
        'instrumentmasters.json',
      ),
      path.join(
        process.cwd(),
        'apps',
        'integration-platform',
        'data',
        'instrumentmasters.json',
      ),
    ];
    for (const filePath of candidates) {
      if (!filePath || !fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as
        | InstrumentMasterDump
        | InterfaceManagerRecord[];
      const records = recordsFromDump(parsed);
      if (records.length) return records;
    }
  } catch {
    /* Renderer disk read is a fallback when IPC is unavailable. */
  }
  return [];
}

async function readLocalInstrumentMasters(): Promise<InterfaceManagerRecord[]> {
  try {
    const { ipcRenderer } = window.require('electron') as {
      ipcRenderer: { invoke: (channel: string) => Promise<unknown> };
    };
    const payload = (await ipcRenderer.invoke(
      'load-instrument-masters',
    )) as InstrumentMasterDump | InterfaceManagerRecord[] | null;
    const records = recordsFromDump(payload);
    if (records.length) return records;
  } catch {
    /* Fall through to the dumped JSON file. */
  }
  return readInstrumentMastersFromDisk();
}

export class IntegrationPlatformService {
  async fetchEnvironment(payload: any) {
    try {
      const result = await service
        .post('/company/companyFindByFields', { ...payload })
        .then((response) => response.data);
      if (result?.success) {
        stores.integrationPlatformStore.updateIntegrationPlatform({
          ...stores.integrationPlatformStore.integrationPlatform,
          companyDetails: result?.companyList[0],
          environment: result?.companyList[0]?.environment,
        });
      }
    } catch (error) {
      const message =
        error &&
        typeof error === 'object' &&
        'message' in error &&
        typeof (error as { message: unknown }).message === 'string'
          ? (error as { message: string }).message
          : error instanceof Error
            ? error.message
            : String(error);
      throw new Error(
        `[IntegrationPlatform] fetchEnvironment failed: ${message}`,
      );
    }
  }

  async fetchInstrumentDetails(payload: any) {
    try {
      const result = await service
        .post('/communication/instrumentTypeList', { ...payload })
        .then((response) => response.data);
      if (result?.success) {
        stores.integrationPlatformStore.updateIntegrationPlatform({
          ...stores.integrationPlatformStore.integrationPlatform,
          instrumentTypeList: result?.instrumentTypeList,
        });
      } else {
        alert(result?.message);
      }
    } catch (error) {
      throw error;
    }
  }

  listInterfaceManagers = async (variables?: {
    input?: { companyCode?: string };
  }) => {
    const records = await readLocalInstrumentMasters();
    const companyCode = String(variables?.input?.companyCode || '').trim();
    const scoped = await filterInstrumentMasters(records, { companyCode });
    const data = scoped.length || !companyCode ? scoped : records;
    return {
      interfaceManagers: {
        success: 1,
        data,
        paginatorInfo: { count: data.length },
      },
    };
  };

  findByFieldsInstrumentMaster = async (variables?: {
    input?: {
      companyCode?: string;
      environment?: string;
      lab?: string;
      department?: string;
      instId?: string;
    };
  }) => {
    const records = await readLocalInstrumentMasters();
    const input = variables?.input || {};
    const data = await filterInstrumentMasters(records, {
      companyCode: input.companyCode,
      environment: input.environment,
      lab: input.lab,
      department: input.department,
      instrumentId: input.instId,
    });
    return {
      findByFieldsInstrumentMaster: {
        success: 1,
        data,
      },
    };
  };
}
