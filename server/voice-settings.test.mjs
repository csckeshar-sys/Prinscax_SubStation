import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

async function startServer(dataDir, port) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), API_HOST: '127.0.0.1', PRINTDESK_DATA_DIR: dataDir, CUSTOMER_RECORDS_DIR: '', PRINTDESK_PUBLIC_URL: '', STATION_ID: 'voice-test' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk.toString(); });
  try {
    await Promise.race([
      new Promise((resolve) => child.stdout.on('data', (chunk) => { if (chunk.toString().includes('intake API listening')) resolve(); })),
      once(child, 'exit').then(() => { throw new Error(`Test server exited: ${errors}`); }),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('Test server did not start.')), 10000).unref(); }),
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

test('voice setting defaults off, validates updates, and persists across restart', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-voice-test-'));
  const port = await unusedPort();
  const url = `http://127.0.0.1:${port}/api/station/voice`;
  let child;
  try {
    child = await startServer(dataDir, port);
    assert.deepEqual(await (await fetch(url)).json(), { enabled: false });
    const invalid = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: 'true' }) });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await (await fetch(url)).json(), { enabled: false });
    const enabled = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    assert.deepEqual(await enabled.json(), { enabled: true });
    await stopServer(child);
    child = await startServer(dataDir, port);
    assert.deepEqual(await (await fetch(url)).json(), { enabled: true });
    const disabled = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.deepEqual(await disabled.json(), { enabled: false });
    assert.deepEqual(await (await fetch(url)).json(), { enabled: false });
    await writeFile(join(dataDir, 'voice-settings.json'), '{"enabled":"yes"}');
    assert.equal((await fetch(url)).status, 500);
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});
