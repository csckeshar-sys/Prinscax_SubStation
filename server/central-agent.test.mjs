import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCentralServer } from '../central/index.mjs';
import { createStationTelemetry, startStationReporting } from './central-agent.mjs';

const adminToken = 'central-agent-test-admin-token-0123456789';

test('station telemetry allowlists printer errors and aggregate print metrics', () => {
  const telemetry = createStationTelemetry({
    available: true,
    printerName: 'Demo Printer\nprivate detail',
    count: 1,
    status: 'paper-out',
    errorCodes: ['paper-out', 'private-driver-message'],
    jobs: [{ document: 'private.pdf' }],
  }, { pagesSent: 12, sheetsUsed: 7, unestimatedJobs: 1 });
  assert.equal(telemetry.printer.name, 'Demo Printerprivate detail');
  assert.equal(telemetry.printer.status, 'paper-out');
  assert.deepEqual(telemetry.printer.errorCodes, ['paper-out']);
  assert.deepEqual(telemetry.printMetrics, { pagesSent: 12, sheetsUsed: 7, unestimatedJobs: 1 });
  assert.equal(JSON.stringify(telemetry).includes('private.pdf'), false);
  assert.equal(JSON.stringify(telemetry).includes('private-driver-message'), false);
});

async function waitFor(check, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for station report.');
}

test('station reporter sends telemetry and handles only the status refresh command', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-agent-test-'));
  const server = createCentralServer({ adminToken, dataDir });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminHeaders = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
  let reporter;

  t.after(async () => {
    reporter?.stop();
    server.close();
    await once(server, 'close');
    await rm(dataDir, { recursive: true, force: true });
  });

  const enrollmentResponse = await fetch(`${baseUrl}/api/admin/enroll`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ stationId: 'test-counter', displayName: 'Test Counter' }),
  });
  const enrollment = await enrollmentResponse.json();
  const telemetry = {
    appVersion: '0.1.0',
    platform: 'win32',
    osVersion: '10.0',
    uptimeSeconds: 1,
    memory: { totalBytes: 1000, freeBytes: 400 },
    printer: { available: true, name: 'Demo Printer', queueCount: 2 },
  };
  reporter = startStationReporting({
    stationId: 'test-counter',
    centralUrl: baseUrl,
    stationToken: enrollment.token,
    getPrinterQueue: async () => ({ available: true, printerName: 'Demo Printer', count: 2, jobs: [{ document: 'private.pdf' }] }),
    heartbeatIntervalMs: 100,
    commandIntervalMs: 30,
    telemetryProvider: () => telemetry,
  });

  const firstReport = await waitFor(async () => {
    const response = await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders });
    const data = await response.json();
    return data.stations.find((station) => station.stationId === 'test-counter')?.telemetry ? data.stations[0] : null;
  });
  assert.equal(firstReport.telemetry.printer.queueCount, 2);
  assert.equal(firstReport.telemetry.idle, false);
  assert.equal(firstReport.status, 'busy');

  const commandResponse = await fetch(`${baseUrl}/api/admin/stations/test-counter/commands`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: 'refresh-status' }),
  });
  assert.equal(commandResponse.status, 202);

  const completedStation = await waitFor(async () => {
    const response = await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders });
    const data = await response.json();
    const station = data.stations.find((item) => item.stationId === 'test-counter');
    return station?.commands.some((command) => command.status === 'completed') ? station : null;
  });
  assert.equal(completedStation.commands[0].result, 'status-refreshed');
  assert.equal(JSON.stringify(completedStation).includes('private.pdf'), false);
});

test('idle-only restart is deferred until station becomes idle', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-restart-test-'));
  const server = createCentralServer({ adminToken, dataDir });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminHeaders = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
  let reporter;
  let idle = false;
  let restartStarted = 0;

  t.after(async () => {
    reporter?.stop();
    server.close();
    await once(server, 'close');
    await rm(dataDir, { recursive: true, force: true });
  });

  const enrollment = await (await fetch(`${baseUrl}/api/admin/enroll`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ stationId: 'busy-counter', displayName: 'Busy Counter' }),
  })).json();
  reporter = startStationReporting({
    stationId: 'busy-counter',
    centralUrl: baseUrl,
    stationToken: enrollment.token,
    getPrinterQueue: async () => ({ available: true, printerName: 'Demo Printer', count: 0 }),
    isIdle: async () => idle,
    scheduleRestart: async () => {
      restartStarted += 1;
      return { start: async () => true, cancel: () => {} };
    },
    commandIntervalMs: 20,
    heartbeatIntervalMs: 30,
  });

  const requested = await fetch(`${baseUrl}/api/admin/stations/busy-counter/commands`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: 'restart-if-idle' }),
  });
  assert.equal(requested.status, 202);
  const station = await waitFor(async () => {
    const data = await (await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders })).json();
    const found = data.stations.find((item) => item.stationId === 'busy-counter');
    return found?.commands.some((command) => command.result === 'station-busy') ? found : null;
  });
  const restart = station.commands.find((command) => command.type === 'restart-if-idle');
  assert.ok(['queued', 'delivered'].includes(restart.status));
  assert.equal(restart.result, 'station-busy');

  idle = true;
  await waitFor(async () => {
    const data = await (await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders })).json();
    return data.stations.find((item) => item.stationId === 'busy-counter')?.status === 'idle';
  });
  const restartedStation = await waitFor(async () => {
    const data = await (await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders })).json();
    const found = data.stations.find((item) => item.stationId === 'busy-counter');
    return found?.commands.some((command) => command.type === 'restart-if-idle' && command.status === 'completed')
      ? found : null;
  });
  assert.equal(restartedStation.commands.find((command) => command.type === 'restart-if-idle').result, 'restart-scheduled');
  assert.equal(restartStarted, 1);
});

test('station stages a signed release and defers installation until idle', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-update-test-'));
  const server = createCentralServer({ adminToken, dataDir: join(dataDir, 'central') });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminHeaders = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
  let reporter;

  t.after(async () => {
    reporter?.stop();
    server.close();
    await once(server, 'close');
    await rm(dataDir, { recursive: true, force: true });
  });

  const enrollment = await (await fetch(`${baseUrl}/api/admin/enroll`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ stationId: 'update-counter', displayName: 'Update Counter' }),
  })).json();
  const key = await (await fetch(`${baseUrl}/api/admin/update-key`, { headers: adminHeaders })).json();
  const release = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x11, 0x22, 0x33]);
  const uploaded = await fetch(`${baseUrl}/api/admin/releases/0.1.2`, {
    method: 'PUT',
    headers: { ...adminHeaders, 'content-type': 'application/zip' },
    body: release,
  });
  assert.equal(uploaded.status, 201);

  reporter = startStationReporting({
    stationId: 'update-counter',
    centralUrl: baseUrl,
    stationToken: enrollment.token,
    getPrinterQueue: async () => ({ available: true, printerName: 'Demo Printer', count: 0 }),
    updatePublicKey: key.publicKey,
    dataDir,
    isIdle: async () => false,
    commandIntervalMs: 20,
    heartbeatIntervalMs: 100,
  });

  const stage = await fetch(`${baseUrl}/api/admin/stations/update-counter/commands`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: 'stage-update', version: '0.1.2' }),
  });
  assert.equal(stage.status, 202);
  await waitFor(async () => {
    const data = await (await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders })).json();
    return data.stations[0].commands.some((command) => command.type === 'stage-update'
      && command.status === 'completed' && command.result === 'update-staged');
  });
  assert.deepEqual(await readFile(join(dataDir, 'updates', '0.1.2.zip')), release);

  const install = await fetch(`${baseUrl}/api/admin/stations/update-counter/commands`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: 'install-update', version: '0.1.2' }),
  });
  assert.equal(install.status, 202);
  const station = await waitFor(async () => {
    const data = await (await fetch(`${baseUrl}/api/admin/stations`, { headers: adminHeaders })).json();
    const found = data.stations.find((item) => item.stationId === 'update-counter');
    return found?.commands.some((command) => command.type === 'install-update' && command.result === 'station-busy')
      ? found : null;
  });
  const installCommand = station.commands.find((command) => command.type === 'install-update');
  assert.ok(['queued', 'delivered'].includes(installCommand.status));
  assert.equal(installCommand.result, 'station-busy');
});
