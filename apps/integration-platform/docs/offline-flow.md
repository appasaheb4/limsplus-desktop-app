# Integration Platform offline flow

The full end-to-end diagram is also saved as [offline-diagram.pdf](offline-diagram.pdf).

LIMSPLUS Integration Platform runs from a local instrument master dump. The app does not query MongoDB or GraphQL at runtime. `yarn dev:integration` and production builds dump `instrumentmasters` from `MONGODB_URL_LOCAL`, then the desktop app loads that JSON and filters it with `json-rules-engine`.

## End to end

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

## 1. Dump local master data

`yarn dev:integration` and `yarn build:*:integration` both run `yarn dump-instrument-masters` first.

```mermaid
sequenceDiagram
  participant Script as dump-instrument-masters.js
  participant Env as root .env
  participant Mongo as Local MongoDB
  participant File as instrumentmasters.json

  Script->>Env: Read MONGODB_URL_LOCAL
  alt URL missing or empty
    Script-->>Script: Exit with error
  else URL present
    Script->>Mongo: Connect and read collection instrumentmasters
    alt Mongo reachable
      Mongo-->>Script: Documents
      Script->>File: Write source, collection, dumpedAt, count, records
    else Mongo unreachable and old JSON exists
      Script-->>File: Keep the existing dump
    else Mongo unreachable and no JSON
      Script-->>Script: Exit with error
    end
  end
```

The dump serializes ObjectId and Date values. The JSON file is gitignored. Packaged builds copy `apps/integration-platform/data` to `resources/data`.

## 2. Start the app offline

```mermaid
flowchart TD
  start["Electron starts Integration Platform"] --> load["Main process reads instrumentmasters.json"]
  load --> access["Access gate invokes load-instrument-masters"]
  access --> hasData{"records.length > 0?"}
  hasData -->|Yes| ready["Set ready and open the dashboard"]
  hasData -->|No| online{"Workstation online?"}
  online -->|Yes| api["Try integrationPlatformAccess"]
  api -->|Success| ready
  api -->|Fail| error["Show access error"]
  online -->|No| saved{"Saved token or local records?"}
  saved -->|Yes| ready
  saved -->|No| missing["Show missing local data error"]
```

If the local JSON already has records, a failed online registration does not block the app.

## 3. Load records into Instrument details

The Integration Platform window loads the same JSON again through the service layer.

```mermaid
sequenceDiagram
  participant UI as useIntegrationPlatform
  participant Service as IntegrationPlatformService
  participant IPC as Electron IPC
  participant Disk as instrumentmasters.json
  participant Engine as json-rules-engine

  UI->>Service: listInterfaceManagers
  Service->>IPC: load-instrument-masters
  IPC->>Disk: Read dump
  Disk-->>IPC: records
  IPC-->>Service: records
  alt IPC returned no records
    Service->>Disk: Read JSON from resourcesPath or cwd
  end
  Service->>Engine: filterInstrumentMasters by companyCode
  Engine-->>Service: Matching rows
  Service-->>UI: interfaceManagers.data
  UI->>UI: Store interfaceRecords
  UI->>UI: Prefer Production when that environment exists
```

Company filtering keeps a row when `companyCode` matches the workstation, or when the row company is blank. If a company filter matches nothing, the service keeps the full dump so the dropdowns are not left empty.

## 4. Filter dropdowns with json-rules-engine

Instrument details reads `model.environments`, `model.labs`, `model.departments`, `model.instrumentTypes`, and `model.instrumentOptions`. Those lists are rebuilt whenever the current selection changes.

```mermaid
flowchart TD
  records["interfaceRecords from local JSON"] --> envList["Environment list: unique environment values"]
  envList --> envPick["User or app selects Environment"]
  envPick --> labQuery["Engine facts: companyCode + environment"]
  labQuery --> labs["Lab dropdown"]
  labs --> labPick["User selects Lab"]
  labPick --> deptQuery["Engine facts: companyCode + environment + lab"]
  deptQuery --> depts["Department dropdown"]
  depts --> deptPick["User selects Department"]
  deptPick --> instQuery["Engine facts: companyCode + environment + lab + department"]
  instQuery --> types["Instrument type dropdown"]
  types --> typePick["User selects Instrument type"]
  typePick --> ids["Instrument ID list for that type"]
  ids --> chosen["Selected instrument master row"]
  chosen --> settings["Fill protocol, link type, TCP/IP, serial, file, API, timeout, encoding"]
```

Each engine run uses these facts from a master row:

| Fact | Source field |
| --- | --- |
| `companyCode` | `companyCode` |
| `environment` | `environment` |
| `lab` | `lab` |
| `department` | `department` |
| `instrumentId` | `instId` |

Empty facts are ignored. A row is kept when every provided fact matches.

## 5. Connect after selection

```mermaid
sequenceDiagram
  participant User
  participant UI as Integration Platform UI
  participant Python as Python server :6000
  participant Target as Instrument endpoint

  User->>UI: Save settings and Connect
  UI->>Python: Open Integration Platform window starts the local server
  UI->>Target: Probe the selected TCP/IP, RS-232, API, or file path
  alt Target answers
    UI->>UI: Open live link and show the session
  else Target does not answer within 20 seconds
    UI->>UI: Show Cannot connect dialog
  end
```

Connect talks to the instrument on this workstation. Instrument master lookup stays on the local JSON dump.

## Runtime files

| Step | File |
| --- | --- |
| Dump Mongo to JSON | `scripts/dump-instrument-masters.js` |
| Dev and production dump hook | `package.json` `dev:integration`, `scripts/build-products.js` |
| Pack JSON into the installer | `scripts/sync-lite-product-name.js` |
| Read JSON in Electron | `apps/integration-platform/electron/main.ts` |
| Allow offline start | `apps/integration-platform/src/integration-platform-access.tsx` |
| Load and company-filter records | `apps/integration-platform/src/integration-platform/service/integration-platform.service.ts` |
| Match rows | `apps/integration-platform/src/integration-platform/service/instrument-rules.ts` |
| Build dropdown lists | `apps/integration-platform/src/integration-platform/ui/use-integration-platform.ts` |
| Show dropdowns | `apps/integration-platform/src/integration-platform/ui/components/instrument-details.component.tsx` |
