#!/usr/bin/env node
/**
 * Dump instrumentmasters from the local Mongo URL into a JSON file.
 * yarn dev:integration and production builds run this, then the app loads the file offline.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const outDir = path.join(root, 'apps', 'integration-platform', 'data');
const outFile = path.join(outDir, 'instrumentmasters.json');
const COLLECTION = 'instrumentmasters';

function die(msg) {
  console.error(`dump-instrument-masters: ${msg}`);
  process.exit(1);
}

function readMongoUrl() {
  if (!fs.existsSync(envPath)) {
    die(`missing ${envPath}`);
  }
  const envText = fs.readFileSync(envPath, 'utf8');
  const match = envText.match(/^MONGODB_URL_LOCAL\s*=\s*(.+)$/m);
  if (!match) {
    die(`MONGODB_URL_LOCAL is not set in ${envPath}`);
  }
  const uri = match[1].trim().replace(/^['"]|['"]$/g, '');
  if (!uri) {
    die(`MONGODB_URL_LOCAL is empty in ${envPath}`);
  }
  return uri;
}

function serialize(value) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(serialize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString();
    if (value._bsontype === 'ObjectID' || value._bsontype === 'ObjectId') {
      return String(value);
    }
    const next = {};
    for (const [key, item] of Object.entries(value)) {
      next[key] = serialize(item);
    }
    return next;
  }
  return value;
}

function existingRecords() {
  if (!fs.existsSync(outFile)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    const records = Array.isArray(parsed) ? parsed : parsed.records;
    return Array.isArray(records) ? records : null;
  } catch {
    return null;
  }
}

async function main() {
  const uri = readMongoUrl();
  let dbName = 'limsplus-prod';
  try {
    dbName = new URL(uri).pathname.replace(/^\//, '').split('/')[0] || dbName;
  } catch {
    die('MONGODB_URL_LOCAL is not a valid mongodb URL');
  }

  const { MongoClient } = require(path.join(
    root,
    'apps',
    'limsplus-lite',
    'node_modules',
    'mongodb',
  ));

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const docs = await client.db(dbName).collection(COLLECTION).find({}).toArray();
    const records = docs.map((doc) => serialize(doc));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      outFile,
      `${JSON.stringify(
        {
          source: uri,
          collection: COLLECTION,
          dumpedAt: new Date().toISOString(),
          count: records.length,
          records,
        },
        null,
        2,
      )}\n`,
    );
    console.log(
      `dump-instrument-masters: wrote ${records.length} ${COLLECTION} records from ${uri} to ${outFile}`,
    );
  } catch (error) {
    const previous = existingRecords();
    if (previous) {
      console.warn(
        `dump-instrument-masters: ${error instanceof Error ? error.message : error}`,
      );
      console.warn(
        `dump-instrument-masters: keeping existing ${outFile} (${previous.length} records)`,
      );
      return;
    }
    die(error instanceof Error ? error.message : String(error));
  } finally {
    await client.close().catch(() => undefined);
  }
}

main();
