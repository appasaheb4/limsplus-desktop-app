# Integration Platform offline flow

Open [offline-diagram.pdf](offline-diagram.pdf) to see the full diagram on one page.

```mermaid
flowchart TD
  env[".env MONGODB_URL_LOCAL"] --> dump["scripts/dump-instrument-masters.js"]
  mongo["Local MongoDB limsplus-prod.instrumentmasters"] --> dump
  dump --> json["apps/integration-platform/data/instrumentmasters.json"]

  json --> pack{"How is the app started?"}
  pack -->|"yarn dev:integration"| devPath["Dev JSON path beside the compiled Electron main"]
  pack -->|"production build"| extra["electron-builder extraResources copies data/ into the installer"]
  extra --> prodPath["Packaged path: resources/data/instrumentmasters.json"]

  devPath --> main["Electron main: load-instrument-masters"]
  prodPath --> main

  main --> access["integration-platform-access.tsx"]
  access -->|"JSON has records"| ready["App continues offline"]
  access -->|"JSON empty and offline"| blocked["Error: local instrument master data is missing"]

  ready --> dash["Dashboard"]
  dash --> window["Open Integration Platform window"]
  window --> service["IntegrationPlatformService.listInterfaceManagers"]
  service --> ipc["IPC load-instrument-masters"]
  ipc -->|"no records"| disk["Renderer disk fallback"]
  ipc --> records["interfaceRecords"]
  disk --> records

  records --> engine["json-rules-engine filterInstrumentMasters"]
  engine --> dropdowns["Instrument details: Environment, Lab, Department, Instrument type, Instrument ID"]
  dropdowns --> select["User selects an instrument"]
  select --> fill["applyInterfaceRecord fills protocol and connection settings"]
  fill --> connect["Connect"]
  connect --> python["Python server on port 6000"]
  connect --> probe["Probe TCP/IP, RS-232, API, or file target"]
  probe --> live["Live instrument session"]
```
