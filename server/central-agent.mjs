import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { freemem, platform, release, totalmem, uptime } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyReleaseArchive } from './verify-release.mjs';

const serverDir = dirname(fileURLToPath(import.meta.url));
const projectDir = dirname(serverDir);
const packageInfo = JSON.parse(await readFile(join(projectDir, 'package.json'), 'utf8'));
const maxReleaseBytes = 128 * 1024 * 1024;
const releaseVersionPattern = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;
const printerStatuses = new Set(['ready', 'offline', 'error', 'paper-out', 'paper-jam', 'no-toner', 'door-open', 'unknown']);
const printerErrorCodes = new Set(['printer-error', 'offline', 'paper-out', 'paper-jam', 'no-toner', 'door-open', 'print-error']);

function isLoopbackHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function validateCentralUrl(value) {
  const url = new URL(value);
  const isLoopbackHttp = url.protocol === 'http:' && isLoopbackHostname(url.hostname);
  if (url.protocol !== 'https:' && !isLoopbackHttp) {
    throw new Error('Central URL must use HTTPS. HTTP is allowed only for a loopback test server.');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Central URL must contain only the server origin.');
  }
  return url.origin;
}

function safeQueueTelemetry(queue) {
  const available = Boolean(queue && queue.available === true);
  const name = typeof queue?.printerName === 'string'
    ? queue.printerName.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 128)
    : null;
  return {
    available,
    name: name || null,
    queueCount: available && Number.isSafeInteger(queue.count) && queue.count >= 0 ? queue.count : null,
    status: available && printerStatuses.has(queue.status) ? queue.status : 'unknown',
    errorCodes: available && Array.isArray(queue.errorCodes)
      ? [...new Set(queue.errorCodes.filter((code) => printerErrorCodes.has(code)))].slice(0, printerErrorCodes.size)
      : [],
  };
}

function safePrintMetrics(metrics) {
  const validCount = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000;
  return {
    pagesSent: validCount(metrics?.pagesSent) ? metrics.pagesSent : null,
    sheetsUsed: validCount(metrics?.sheetsUsed) ? metrics.sheetsUsed : null,
    unestimatedJobs: validCount(metrics?.unestimatedJobs) ? metrics.unestimatedJobs : null,
  };
}

export function createStationTelemetry(queue, metrics) {
  return {
    appVersion: packageInfo.version,
    platform: platform(),
    osVersion: release(),
    uptimeSeconds: Math.max(0, Math.floor(uptime())),
    memory: {
      totalBytes: totalmem(),
      freeBytes: freemem(),
    },
    printer: safeQueueTelemetry(queue),
    printMetrics: safePrintMetrics(metrics),
  };
}

export function startStationReporting({
  stationId,
  centralUrl = process.env.CENTRAL_URL || '',
  stationToken = process.env.CENTRAL_STATION_TOKEN || '',
  getPrinterQueue,
  getPrintMetrics = async () => null,
  isIdle = async () => false,
  scheduleRestart = async () => false,
  scheduleUpdate = async () => false,
  updatePublicKey = process.env.CENTRAL_UPDATE_PUBLIC_KEY || '',
  dataDir = process.env.PRINTDESK_DATA_DIR || '.data',
  heartbeatIntervalMs = 60_000,
  commandIntervalMs = 15_000,
  fetchImpl = fetch,
  telemetryProvider = createStationTelemetry,
} = {}) {
  if (!centralUrl && !stationToken) return null;
  if (!centralUrl || !stationToken) {
    console.error('Central reporting is disabled: set both CENTRAL_URL and CENTRAL_STATION_TOKEN.');
    return null;
  }
  if (typeof stationId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(stationId)) {
    console.error('Central reporting is disabled: configure a valid STATION_ID.');
    return null;
  }
  if (typeof getPrinterQueue !== 'function') {
    console.error('Central reporting is disabled: printer status provider is unavailable.');
    return null;
  }

  let baseUrl;
  try {
    baseUrl = validateCentralUrl(centralUrl);
  } catch (error) {
    console.error(`Central reporting is disabled: ${error.message}`);
    return null;
  }

  const stationBase = `/api/station/${encodeURIComponent(stationId)}`;
  const updatesDir = join(resolve(projectDir, dataDir), 'updates');
  const pendingUpdateResultPath = join(updatesDir, 'pending-result.json');
  let stopped = false;
  let heartbeatPromise = null;
  let heartbeatTimer;
  let commandTimer;
  let lastConnectionState = 'unknown';
  let pendingResultPromise = null;

  async function request(path, options = {}) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...options,
      signal: AbortSignal.timeout(12_000),
      headers: {
        authorization: `Bearer ${stationToken}`,
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`central-http-${response.status}`);
    return response.json();
  }

  async function sendHeartbeat() {
    if (stopped) return false;
    if (heartbeatPromise) return heartbeatPromise;
    heartbeatPromise = (async () => {
      try {
        const [queue, metrics] = await Promise.all([getPrinterQueue(), getPrintMetrics()]);
        const telemetry = { ...telemetryProvider(queue, metrics), idle: await isIdle(queue) };
        await request(`${stationBase}/heartbeat`, { method: 'POST', body: JSON.stringify(telemetry) });
        if (!stopped && lastConnectionState !== 'connected') console.log('Central reporting connected.');
        lastConnectionState = 'connected';
        return true;
      } catch (error) {
        if (!stopped && lastConnectionState !== 'disconnected') {
          console.error(`Central reporting unavailable (${error.message.startsWith('central-http-') ? error.message : 'network-error'}).`);
        }
        lastConnectionState = 'disconnected';
        return false;
      } finally {
        heartbeatPromise = null;
      }
    })();
    return heartbeatPromise;
  }

  async function reportPendingUpdateResult() {
    if (pendingResultPromise || stopped) return;
    pendingResultPromise = (async () => {
      try {
        const pending = JSON.parse(await readFile(pendingUpdateResultPath, 'utf8'));
        if (typeof pending.commandId !== 'string' || !/^[a-f0-9-]{36}$/i.test(pending.commandId)
          || !['completed', 'failed'].includes(pending.status)
          || !['update-installed', 'update-install-failed'].includes(pending.result)) {
          throw new Error('pending-update-result-invalid');
        }
        await request(`${stationBase}/commands/${encodeURIComponent(pending.commandId)}/result`, {
          method: 'POST',
          body: JSON.stringify({ status: pending.status, result: pending.result }),
        });
        await rm(pendingUpdateResultPath, { force: true });
        console.log(`Central update result reported (${pending.result}).`);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error(`Could not report the station update result (${error.message.startsWith('central-http-') ? error.message : 'local-or-network-error'}).`);
        }
      } finally {
        pendingResultPromise = null;
      }
    })();
    return pendingResultPromise;
  }

  async function downloadRelease(command) {
    if (typeof updatePublicKey !== 'string' || !updatePublicKey) {
      throw new Error('central-update-public-key-not-configured');
    }
    if (typeof command.version !== 'string' || !releaseVersionPattern.test(command.version)) {
      throw new Error('invalid-release-version');
    }
    const response = await fetchImpl(`${baseUrl}${stationBase}/releases/${encodeURIComponent(command.version)}`, {
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${stationToken}` },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`central-http-${response.status}`);
    const version = response.headers.get('x-release-version');
    const sha256 = response.headers.get('x-release-sha256');
    const signature = response.headers.get('x-release-signature');
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxReleaseBytes) throw new Error('release-archive-too-large');
    const archive = Buffer.from(await response.arrayBuffer());
    if (archive.length > maxReleaseBytes) throw new Error('release-archive-too-large');
    verifyReleaseArchive(archive, {
      version,
      expectedVersion: command.version,
      sha256,
      signature,
      publicKey: updatePublicKey,
    });
    await mkdir(updatesDir, { recursive: true });
    const archivePath = join(updatesDir, `${command.version}.zip`);
    const metadataPath = join(updatesDir, `${command.version}.json`);
    const tempArchivePath = `${archivePath}.${randomUUID()}.tmp`;
    const tempMetadataPath = `${metadataPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempArchivePath, archive, { mode: 0o600, flag: 'wx' });
      await writeFile(tempMetadataPath, JSON.stringify({ version, sha256, signature }), { mode: 0o600, flag: 'wx' });
      await rename(tempArchivePath, archivePath);
      await rename(tempMetadataPath, metadataPath);
    } finally {
      await rm(tempArchivePath, { force: true });
      await rm(tempMetadataPath, { force: true });
    }
    return { archivePath, version, sha256, signature, publicKey: updatePublicKey };
  }

  async function readStagedRelease(version) {
    if (typeof version !== 'string' || !releaseVersionPattern.test(version)) return null;
    try {
      const metadata = JSON.parse(await readFile(join(updatesDir, `${version}.json`), 'utf8'));
      const archivePath = join(updatesDir, `${version}.zip`);
      const archive = await readFile(archivePath);
      verifyReleaseArchive(archive, {
        version: metadata.version,
        expectedVersion: version,
        sha256: metadata.sha256,
        signature: metadata.signature,
        publicKey: updatePublicKey,
      });
      return {
        archivePath,
        version,
        sha256: metadata.sha256,
        signature: metadata.signature,
        publicKey: updatePublicKey,
      };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async function pollCommands() {
    if (stopped) return;
    try {
      await reportPendingUpdateResult();
      const response = await request(`${stationBase}/commands`);
      for (const command of response.commands || []) {
        if (stopped) return;
        if (typeof command.id !== 'string') continue;
        if (command.type === 'refresh-status') {
          const reported = await sendHeartbeat();
          await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
            method: 'POST',
            body: JSON.stringify({
              status: reported ? 'completed' : 'failed',
              result: reported ? 'status-refreshed' : 'status-refresh-failed',
            }),
          });
          continue;
        }
        if (command.type === 'restart-if-idle') {
          if (!await isIdle()) {
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'deferred', result: 'station-busy' }),
            });
            continue;
          }
          let restartPlan;
          try {
            restartPlan = await scheduleRestart();
            if (!restartPlan || typeof restartPlan.start !== 'function' || typeof restartPlan.cancel !== 'function') {
              throw new Error('station-restart-not-available');
            }
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'completed', result: 'restart-scheduled' }),
            });
            if (!await restartPlan.start()) throw new Error('station-restart-start-failed');
            stopped = true;
            return;
          } catch (error) {
            restartPlan?.cancel();
            console.error(`Could not schedule station restart (${error.message}).`);
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'failed', result: 'restart-not-available' }),
            });
            continue;
          }
        }
        if (command.type === 'stage-update') {
          try {
            await downloadRelease(command);
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'completed', result: 'update-staged' }),
            });
          } catch (error) {
            console.error(`Could not stage station update (${error.message}).`);
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'failed', result: 'update-stage-failed' }),
            });
          }
          continue;
        }
        if (command.type === 'install-update') {
          if (!await isIdle()) {
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'deferred', result: 'station-busy' }),
            });
            continue;
          }
          try {
            const staged = await readStagedRelease(command.version);
            if (!staged) throw new Error('approved-release-is-not-staged');
            const updatePlan = await scheduleUpdate({ ...staged, commandId: command.id });
            if (!updatePlan || typeof updatePlan.start !== 'function' || typeof updatePlan.cancel !== 'function') {
              throw new Error('station-update-installer-unavailable');
            }
            if (!await updatePlan.start()) throw new Error('station-update-installer-could-not-start');
            stopped = true;
            return;
          } catch (error) {
            console.error(`Could not start station update (${error.message}).`);
            await request(`${stationBase}/commands/${encodeURIComponent(command.id)}/result`, {
              method: 'POST',
              body: JSON.stringify({ status: 'failed', result: 'update-install-failed' }),
            });
          }
        }
      }
    } catch (error) {
      if (!stopped && lastConnectionState !== 'disconnected') {
        console.error(`Central command check unavailable (${error.message.startsWith('central-http-') ? error.message : 'network-error'}).`);
      }
      lastConnectionState = 'disconnected';
    }
  }

  const schedule = (callback, intervalMs) => {
    const timer = setInterval(() => { void callback(); }, intervalMs);
    timer.unref();
    return timer;
  };

  void sendHeartbeat();
  void pollCommands();
  heartbeatTimer = schedule(sendHeartbeat, heartbeatIntervalMs);
  commandTimer = schedule(pollCommands, commandIntervalMs);

  return {
    stop() {
      stopped = true;
      clearInterval(heartbeatTimer);
      clearInterval(commandTimer);
    },
  };
}
