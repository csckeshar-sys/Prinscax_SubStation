import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';

async function unusedPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer(dataDir, port, publicUrl) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      API_HOST: '127.0.0.1',
      PRINTDESK_DATA_DIR: dataDir,
      CUSTOMER_RECORDS_DIR: '',
      PRINTDESK_PUBLIC_URL: publicUrl,
      STATION_ID: 'public-url-test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk.toString(); });
  try {
    await Promise.race([
      new Promise((resolve) => child.stdout.on('data', (chunk) => {
        if (chunk.toString().includes('intake API listening')) resolve();
      })),
      once(child, 'exit').then(() => { throw new Error(`Test server exited: ${errors}`); }),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`Test server did not start: ${errors}`)), 30000).unref();
      }),
    ]);
  } catch (error) {
    child.kill();
    throw error;
  }
  return child;
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

async function advertisedBaseUrl(publicUrl) {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-public-url-test-'));
  const port = await unusedPort();
  let child;
  try {
    child = await startServer(dataDir, port, publicUrl);
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const health = await response.json();
    assert.equal(response.status, 200);
    return health.publicBaseUrl;
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
}

test('health advertises a phone-reachable IPv4 instead of a local .home alias', async () => {
  const url = await advertisedBaseUrl('http://prinscax.home:3001');
  assert.ok(!url || !url.includes('prinscax.home'));
  if (url) assert.match(url, /^http:\/\/(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}:\d+$/);
});

test('health keeps a configured public hostname', async () => {
  assert.equal(await advertisedBaseUrl('https://station.example.com'), 'https://station.example.com');
});
