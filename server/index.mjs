import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, openSync, writeSync } from 'node:fs';
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PrintError, convertFileToPdf, countFilePages, createPrintPreview, duplexPrintingEnabled, getPrinterQueue, preparePrintFile, printPreparedFile, printTestPage, printerReady } from './printing.mjs';
import { calculateQuote, defaultPricing, PricingError, readStoredPricing, validatePricing } from './pricing.mjs';
import { SpeechError, synthesizeSpeech } from './speech.mjs';
import { startStationReporting } from './central-agent.mjs';
import { estimatePrintUsage } from './printer-metrics.mjs';
import { createScanLightingController } from './scan-lighting.mjs';

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.env.PORT || process.env.API_PORT || 3001);
const host = process.env.API_HOST || '0.0.0.0';
const priceControlPin = process.env.PRICE_CONTROL_PIN || '';
const configuredPublicUrl = (process.env.PRINTDESK_PUBLIC_URL || '').replace(/\/$/, '');
const appSecret = process.env.META_APP_SECRET || '';
const verifyToken = process.env.META_VERIFY_TOKEN || '';
const accessToken = process.env.META_ACCESS_TOKEN || '';
const phoneNumberId = process.env.META_PHONE_NUMBER_ID || '';
const graphVersion = process.env.META_GRAPH_API_VERSION || 'v25.0';
const razorpayKeyId = process.env.RAZORPAY_KEY_ID || '';
const razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET || '';
const walletApiUrl = (process.env.WALLET_API_URL || '').trim();
const walletStationToken = process.env.WALLET_STATION_TOKEN || '';
const cashPaymentsEnabled = process.env.ENABLE_CASH_PAYMENTS === 'true';
const scanLightingEnabled = process.env.SCAN_LIGHTING_ENABLED === 'true';
const scanLightControlScript = (process.env.SCAN_LIGHT_CONTROL_SCRIPT || '').trim();
const razorpayPollIntervalMs = Number(process.env.RAZORPAY_POLL_INTERVAL_MS || 2_000);
const maxMediaBytes = Number(process.env.MAX_MEDIA_BYTES || 25_000_000);
const maxFilesPerSession = Number(process.env.MAX_FILES_PER_SESSION || 10);
const institutionalDocumentExtensions = new Set(['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png']);
const sessionTtlMs = Number(process.env.SESSION_TTL_MINUTES || 45) * 60_000;
const scanPhoneTransferTtlMs = Math.min(sessionTtlMs, 15 * 60_000);
const dataDir = resolve(rootDir, process.env.PRINTDESK_DATA_DIR || '.data');
const configuredCustomerRecordsDir = (process.env.CUSTOMER_RECORDS_DIR || '').trim();
const customerRecordsDir = configuredCustomerRecordsDir ? resolve(rootDir, configuredCustomerRecordsDir) : dataDir;
const stationId = (process.env.STATION_ID || hostname()).trim().toLowerCase();
if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(stationId)) {
  throw new Error('STATION_ID must contain 1-48 letters, numbers, hyphens, or underscores and start with a letter or number.');
}
const filesDir = join(dataDir, 'files');
const storePath = join(dataDir, 'intake-state.json');
const printerMetricsPath = join(dataDir, 'printer-metrics.json');
const customerRecordsPath = configuredCustomerRecordsDir
  ? join(customerRecordsDir, `customer-records-${stationId}.json`)
  : join(dataDir, 'customer-records.json');
const operatorTotpPath = join(dataDir, 'operator-totp.json');
const wifiPath = join(dataDir, 'guest-wifi.json');
const voiceSettingsPath = join(dataDir, 'voice-settings.json');
const pricingPath = join(dataDir, 'pricing.json');
const staticDir = resolve(rootDir, 'dist');
const printTempDir = join(dataDir, 'tmp');
const pageRangePattern = /^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/;
const pricePinAttempts = new Map();
const speechAttempts = new Map();
const institutionalDocumentSessions = new Map();
const execFileAsync = promisify(execFile);
const usbAllowedExtensions = new Set(['.pdf', '.docx', '.jpg', '.jpeg', '.png', '.xls', '.xlsx']);
const scanLightingController = createScanLightingController({
  enabled: scanLightingEnabled,
  controlScript: scanLightControlScript,
});

function isPrivateIPv4(address) {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

function stationLanAddresses() {
  const interfaces = networkInterfaces();
  return Object.entries(interfaces)
    .flatMap(([name, addresses]) => (addresses || [])
      .filter((entry) => entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address))
      .map((entry) => ({ name, address: entry.address })))
    .sort((first, second) => {
      const score = (name) => /wi-?fi|wlan|wireless/i.test(name) ? 0 : /ethernet/i.test(name) ? 1 : 2;
      return score(first.name) - score(second.name);
    });
}

function walletCentralOrigin() {
  if (!walletApiUrl || !walletStationToken) throw new Error('wallet-central-not-configured');
  try {
    const parsed = new URL(walletApiUrl);
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))
      || parsed.username || parsed.password || parsed.search || parsed.hash
      || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new Error('wallet-central-url-invalid');
    }
    return parsed.origin;
  } catch {
    throw new Error('wallet-central-url-invalid');
  }
}

async function walletCentralFetch(path, options = {}, timeoutMs = 8_000) {
  const response = await fetch(`${walletCentralOrigin()}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${walletStationToken}`,
      'x-prinscax-station-id': stationId,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  return response;
}

async function walletCentralRequest(path, options = {}) {
  const response = await walletCentralFetch(path, options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof result.error === 'string' ? result.error : 'wallet-central-request-failed');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function walletCentralDocumentFetch(path, token) {
  const response = await walletCentralFetch(path, {
    headers: { 'x-prinscax-document-session': token },
  }, 60_000);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const error = new Error(typeof result.error === 'string' ? result.error : 'wallet-central-request-failed');
    error.status = response.status;
    throw error;
  }
  return response;
}

function institutionalDocumentContentMatches(extension, content) {
  if (extension === '.pdf') return content.subarray(0, 5).toString('ascii') === '%PDF-';
  if (extension === '.jpg' || extension === '.jpeg') return content.subarray(0, 2).toString('hex') === 'ffd8';
  if (extension === '.png') return content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (extension === '.doc') return content.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1';
  if (extension === '.docx') return content.subarray(0, 2).toString('ascii') === 'PK';
  return false;
}

function getPublicBaseUrl() {
  const lanAddresses = stationLanAddresses();
  if (configuredPublicUrl) {
    let configured;
    try {
      configured = new URL(configuredPublicUrl);
    } catch {
      throw new Error('PRINTDESK_PUBLIC_URL must be a valid absolute HTTP(S) URL.');
    }
    const isHomeAlias = /\.home(?:\.arpa)?$/i.test(configured.hostname);
    const configuredAddressIsLocal = isIP(configured.hostname) === 4
      && lanAddresses.some(({ address }) => address === configured.hostname);
    if (!isHomeAlias && (configuredAddressIsLocal || isIP(configured.hostname) !== 4)
      && !['localhost', '127.0.0.1', '::1'].includes(configured.hostname)) {
      return configuredPublicUrl;
    }
  }
  const stationAddress = lanAddresses[0]?.address;
  return stationAddress ? `http://${stationAddress}:${port}` : null;
}

function rangeFitsPages(range, pages) {
  return range.split(',').every((part) => {
    const [first, last] = part.split('-');
    const start = Number(first);
    const end = last === undefined ? start : Number(last);
    return start >= 1 && end >= start && end <= pages;
  });
}
const allowedMedia = new Map([
  ['application/pdf', '.pdf'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
]);
const staticMimeTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
]);

let store = { sessions: {}, senderSessions: {}, processedMessageIds: [], scanTransfers: {} };
let customerRecords = [];
let operatorTotp = { secret: '', configured: false, lastUsedStep: -1, failedAttempts: 0, blockedUntil: 0 };
let saveQueue = Promise.resolve();
let printBusy = false;
const printQueue = [];
const processingIds = new Set();
const paymentOperations = new Set();
const walletPrintResultOperations = new Set();
let pricing = defaultPricing;
let printerMetrics = { pagesSent: 0, sheetsUsed: 0, unestimatedJobs: 0 };

async function processQueuedPrintJobs() {
  if (printBusy) return;
  printBusy = true;
  try {
    while (printQueue.length > 0) {
      const next = printQueue.shift();
      if (!next) continue;
      await runPrintJob(next.session, next.optionsByFile);
    }
  } finally {
    printBusy = false;
  }
}

function queuePrintJob(session, optionsByFile) {
  printQueue.push({ session, optionsByFile });
  if (!printBusy) {
    void processQueuedPrintJobs();
  }
}

await mkdir(filesDir, { recursive: true });
if (configuredCustomerRecordsDir) await mkdir(customerRecordsDir, { recursive: true });
try {
  const saved = JSON.parse(await readFile(storePath, 'utf8'));
  store = {
    sessions: saved.sessions || {},
    senderSessions: saved.senderSessions || {},
    processedMessageIds: Array.isArray(saved.processedMessageIds) ? saved.processedMessageIds : [],
    scanTransfers: saved.scanTransfers || {},
  };
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  const savedMetrics = JSON.parse(await readFile(printerMetricsPath, 'utf8'));
  if (!savedMetrics || typeof savedMetrics !== 'object'
    || !['pagesSent', 'sheetsUsed', 'unestimatedJobs'].every((key) =>
      Number.isSafeInteger(savedMetrics[key]) && savedMetrics[key] >= 0)) {
    throw new Error('Stored printer metrics file has an invalid format.');
  }
  printerMetrics = {
    pagesSent: savedMetrics.pagesSent,
    sheetsUsed: savedMetrics.sheetsUsed,
    unestimatedJobs: savedMetrics.unestimatedJobs,
  };
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  const savedRecords = JSON.parse(await readFile(customerRecordsPath, 'utf8'));
  customerRecords = Array.isArray(savedRecords)
    ? savedRecords.filter((record) => record && typeof record.id === 'string' && typeof record.phone === 'string' && typeof record.createdAt === 'string')
    : [];
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  const savedTotp = JSON.parse(await readFile(operatorTotpPath, 'utf8'));
  operatorTotp = {
    secret: typeof savedTotp.secret === 'string' ? savedTotp.secret : '',
    configured: Boolean(savedTotp.configured),
    lastUsedStep: Number.isInteger(savedTotp.lastUsedStep) ? savedTotp.lastUsedStep : -1,
    failedAttempts: Number.isInteger(savedTotp.failedAttempts) ? savedTotp.failedAttempts : 0,
    blockedUntil: Number.isFinite(savedTotp.blockedUntil) ? savedTotp.blockedUntil : 0,
  };
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  pricing = readStoredPricing(JSON.parse(await readFile(pricingPath, 'utf8')));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
await expireOldScanTransfers();
const scanTransferCleanupTimer = setInterval(() => {
  void expireOldScanTransfers().catch((error) => console.error('Could not expire scanned-phone transfers:', error));
}, 60_000);
scanTransferCleanupTimer.unref();

function persistStore() {
  const snapshot = JSON.stringify(store);
  saveQueue = saveQueue.then(async () => {
    const tempPath = `${storePath}.tmp`;
    await writeFile(tempPath, snapshot, 'utf8');
    await rename(tempPath, storePath);
  });
  return saveQueue;
}

function persistPrinterMetrics() {
  const snapshot = JSON.stringify(printerMetrics);
  saveQueue = saveQueue.then(async () => {
    const tempPath = `${printerMetricsPath}.tmp`;
    await writeFile(tempPath, snapshot, { encoding: 'utf8', mode: 0o600 });
    await rename(tempPath, printerMetricsPath);
  });
  return saveQueue;
}

async function addPrintedUsage(file, options) {
  const usage = estimatePrintUsage({
    pageCount: file.pages,
    pageRange: options.pageRange,
    copies: options.copies,
    duplex: options.duplex && duplexPrintingEnabled,
  });
  if (!usage) {
    printerMetrics.unestimatedJobs += 1;
  } else {
    printerMetrics.pagesSent += usage.pagesSent;
    printerMetrics.sheetsUsed += usage.sheetsUsed;
  }
  try {
    await persistPrinterMetrics();
  } catch (error) {
    console.error('Could not persist printer usage metrics:', error.message);
  }
}

function persistCustomerRecords() {
  const snapshot = JSON.stringify(customerRecords);
  saveQueue = saveQueue.then(async () => {
    const tempPath = `${customerRecordsPath}.tmp`;
    await writeFile(tempPath, snapshot, { encoding: 'utf8', mode: 0o600 });
    await rename(tempPath, customerRecordsPath);
  });
  return saveQueue;
}

async function pruneCustomerRecords() {
  const retentionMs = 90 * 24 * 60 * 60_000;
  const cutoff = Date.now() - retentionMs;
  const retained = customerRecords.filter((record) => Date.parse(record.createdAt) >= cutoff);
  if (retained.length !== customerRecords.length) {
    customerRecords = retained;
    await persistCustomerRecords();
  }
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

async function readBody(request, limit = 3_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('request-too-large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sessionIsExpired(session) {
  return Date.parse(session.expiresAt) <= Date.now();
}

async function expireOldSessions() {
  const now = Date.now();
  for (const [id, auth] of institutionalDocumentSessions) {
    const session = store.sessions[id];
    if (!session || sessionIsExpired(session) || auth.expiresAt <= now) {
      institutionalDocumentSessions.delete(id);
    }
  }
  const expiredIds = Object.entries(store.sessions)
    .filter(([, session]) => sessionIsExpired(session))
    .map(([id]) => id);
  if (!expiredIds.length) return;

  for (const id of expiredIds) {
    const session = store.sessions[id];
    for (const file of session.files || []) await rm(join(filesDir, file.storageName), { force: true });
    delete store.sessions[id];
    for (const [sender, sessionId] of Object.entries(store.senderSessions)) {
      if (sessionId === id) delete store.senderSessions[sender];
    }
  }
  await persistStore();
}

async function expireOldScanTransfers() {
  const expired = Object.entries(store.scanTransfers || {}).filter(([, transfer]) => Date.parse(transfer.expiresAt) <= Date.now());
  if (!expired.length) return;
  for (const [, transfer] of expired) {
    for (const file of transfer.files || []) await rm(join(filesDir, file.storageName), { force: true });
  }
  for (const [hash] of expired) delete store.scanTransfers[hash];
  await persistStore();
}

function findScanTransferById(id) {
  return Object.values(store.scanTransfers || {}).find((transfer) => transfer.id === id);
}

function scanTransferConsentCookieName(tokenHash) {
  return `printdesk_scan_${tokenHash.slice(0, 16)}`;
}

function getScanTransferConsentSession(request, tokenHash) {
  const cookieName = scanTransferConsentCookieName(tokenHash);
  const cookie = String(request.headers.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const sessionToken = cookie?.slice(cookieName.length + 1) || '';
  return /^[a-zA-Z0-9_-]{43}$/.test(sessionToken)
    ? createHash('sha256').update(sessionToken).digest('hex')
    : '';
}

function publicSession(session) {
  return {
    sessionId: session.id,
    status: session.status,
    expiresAt: session.expiresAt,
    uploadClosed: Boolean(session.uploadClosed),
    uploadVersion: Number.isSafeInteger(session.uploadVersion) ? session.uploadVersion : 0,
    senderNumber: session.senderNumber || null,
    error: session.error || null,
    files: (session.files || []).map((file) => ({
      id: file.id,
      name: file.name,
      size: file.size,
      mimeType: file.mimeType,
      stationReceived: Boolean(file.stationAckedAt),
      pages: file.pages ?? null,
      pagesChecked: Boolean(file.pagesChecked),
      url: `/api/intake/sessions/${session.id}/files/${file.id}`,
      source: file.source || 'whatsapp',
    })),
  };
}

function verifyMetaSignature(rawBody, signature) {
  if (!appSecret || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function encodeBase32(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      encoded += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
      value &= (1 << bits) - 1;
    }
  }
  if (bits > 0) encoded += alphabet[(value << (5 - bits)) & 31];
  return encoded;
}

function decodeBase32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let accumulator = 0;
  const bytes = [];
  for (const character of value.replace(/=+$/g, '').toUpperCase()) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error('Invalid authenticator secret.');
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
      accumulator &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

function totpForStep(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) |
    ((digest[offset + 1] & 255) << 16) |
    ((digest[offset + 2] & 255) << 8) |
    (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, '0');
}

function matchingTotpStep(secret, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return null;
  const currentStep = Math.floor(Date.now() / 30_000);
  const received = Buffer.from(String(code));
  for (const step of [currentStep - 1, currentStep, currentStep + 1]) {
    const expected = Buffer.from(totpForStep(secret, step));
    if (timingSafeEqual(expected, received)) return step;
  }
  return null;
}

async function verifyOperatorTotp(code, allowUnconfigured = false) {
  if (!operatorTotp.secret || (!operatorTotp.configured && !allowUnconfigured)) return false;
  if (Date.now() < operatorTotp.blockedUntil) return false;
  const step = matchingTotpStep(operatorTotp.secret, code);
  if (step === null || step <= operatorTotp.lastUsedStep) {
    operatorTotp.failedAttempts += 1;
    if (operatorTotp.failedAttempts >= 5) {
      operatorTotp.failedAttempts = 0;
      operatorTotp.blockedUntil = Date.now() + 5 * 60_000;
    }
    await writeFile(operatorTotpPath, JSON.stringify(operatorTotp), { mode: 0o600 });
    return false;
  }
  operatorTotp.lastUsedStep = step;
  operatorTotp.failedAttempts = 0;
  operatorTotp.blockedUntil = 0;
  await writeFile(operatorTotpPath, JSON.stringify(operatorTotp), { mode: 0o600 });
  return true;
}

function operatorTotpSetupUri() {
  const parameters = new URLSearchParams({
    secret: operatorTotp.secret,
    issuer: 'PrinScaX',
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/PrinScaX:Station%20Operator?${parameters.toString()}`;
}

function isLoopbackAddress(address = '') {
  return address === '::1' || address === '127.0.0.1' || address.startsWith('::ffff:127.');
}

function isStationAddress(address = '') {
  const normalizedAddress = address.startsWith('::ffff:') ? address.slice(7) : address;
  return stationLanAddresses().some(({ address: stationAddress }) => stationAddress === normalizedAddress);
}

function isStationOperatorAddress(address = '') {
  return isLoopbackAddress(address) || isStationAddress(address);
}

function verifyPricingPin(request, submittedPin) {
  const address = request.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const attempt = pricePinAttempts.get(address);
  if (attempt && attempt.resetAt > now && attempt.count >= 5) return 'too-many-attempts';
  const expectedHash = createHash('sha256').update(priceControlPin).digest();
  const submittedHash = createHash('sha256').update(submittedPin).digest();
  if (!priceControlPin || !/^\d{4,8}$/.test(submittedPin) || !timingSafeEqual(expectedHash, submittedHash)) {
    const nextAttempt = attempt && attempt.resetAt > now ? attempt : { count: 0, resetAt: now + 15 * 60_000 };
    nextAttempt.count += 1;
    pricePinAttempts.set(address, nextAttempt);
    return 'invalid-pin';
  }
  pricePinAttempts.delete(address);
  return '';
}

function quoteForRequest(session, payload) {
  const rates = session.payment ? session.priceQuote?.rates : pricing;
  if (!rates) throw new PricingError('pricing-quote-unavailable');
  const storedRates = readStoredPricing(rates);
  const quote = calculateQuote(session, storedRates, payload.files, payload.purpose, duplexPrintingEnabled);
  if (!Number.isSafeInteger(payload.amountPaise) || payload.amountPaise !== quote.amountPaise) {
    throw new PricingError('pricing-changed');
  }
  if (session.payment && (!session.priceQuote
    || session.priceQuote.purpose !== quote.purpose
    || session.priceQuote.amountPaise !== quote.amountPaise
    || JSON.stringify(session.priceQuote.files) !== JSON.stringify(quote.files))) {
    throw new PricingError('pricing-quote-locked');
  }
  return { ...quote, rates: storedRates };
}

async function removableDrives() {
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object -ExpandProperty DeviceID'], { windowsHide: true, timeout: 10_000 });
  return stdout.split(/\r?\n/).map((value) => value.trim().toUpperCase()).filter((value) => /^[A-Z]:$/.test(value));
}

function assertUsbDrive(drive) {
  const normalized = String(drive || '').trim().toUpperCase().replace(/\\+$/, '');
  if (!/^[A-Z]:$/.test(normalized)) throw new Error('invalid-usb-drive');
  return normalized;
}

async function detectUsbDrives() {
  const drives = await removableDrives();
  return drives.length ? { drives } : { drives: [], error: 'no-usb-device' };
}

async function ejectUsbDrive(drive) {
  const normalizedDrive = assertUsbDrive(drive);
  if (!(await removableDrives()).includes(normalizedDrive)) {
    const error = new Error('usb-device-removed');
    error.code = 'usb-device-removed';
    throw error;
  }
  const letter = normalizedDrive[0];
  const script = `
$ErrorActionPreference = 'Stop'
$partition = Get-Partition -DriveLetter '${letter}' -ErrorAction Stop
$disk = Get-Disk -Number $partition.DiskNumber -ErrorAction Stop
$diskDevice = Get-CimInstance Win32_DiskDrive | Where-Object { $_.Index -eq $disk.Number } | Select-Object -First 1
if (-not $diskDevice -or -not $diskDevice.PNPDeviceID) { throw 'Could not identify the removable USB device.' }
$ejectDeviceId = (Get-PnpDeviceProperty -InstanceId $diskDevice.PNPDeviceID -KeyName DEVPKEY_Device_Parent -ErrorAction Stop).Data
if (-not $ejectDeviceId) { throw 'Could not identify the USB device parent for safe removal.' }
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
using System.Text;
public static class PrintdeskUsbEject {
  [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
  public static extern int CM_Locate_DevNodeW(out uint deviceNode, string deviceId, uint flags);
  [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
  public static extern int CM_Request_Device_EjectW(uint deviceNode, out int vetoType, StringBuilder vetoName, int vetoNameLength, uint flags);
}
"@
$deviceNode = [uint32]0
$result = [PrintdeskUsbEject]::CM_Locate_DevNodeW([ref]$deviceNode, [string]$ejectDeviceId, 0)
if ($result -ne 0) {
  [pscustomobject]@{ success = $false; code = $result; vetoType = 0; vetoName = '' } | ConvertTo-Json -Compress
  exit 0
}
$vetoType = [int]0
$vetoName = New-Object System.Text.StringBuilder 260
$result = [PrintdeskUsbEject]::CM_Request_Device_EjectW($deviceNode, [ref]$vetoType, $vetoName, $vetoName.Capacity, 0)
if ($result -ne 0) {
  [pscustomobject]@{ success = $false; code = $result; vetoType = $vetoType; vetoName = $vetoName.ToString() } | ConvertTo-Json -Compress
  exit 0
}
[pscustomobject]@{ success = $true } | ConvertTo-Json -Compress
`;
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000 });
  let result;
  try {
    result = JSON.parse(stdout.trim());
  } catch {
    throw new Error('Windows did not return a safe-eject status.');
  }
  if (!result.success) {
    const error = new Error(`Windows rejected safe eject (code ${result.code}, veto ${result.vetoType}: ${result.vetoName}).`);
    error.code = [2, 3, 4, 5].includes(result.vetoType) ? 'usb-eject-in-use' : 'usb-eject-blocked';
    throw error;
  }
}

async function scanSelectedUsbFiles(files) {
  const scanDirectory = await mkdtemp(join(tmpdir(), 'printdesk-usb-scan-'));
  try {
    for (const [index, file] of files.entries()) {
      await copyFile(file.sourcePath, join(scanDirectory, `${index}${file.extension}`));
    }
    const scanPath = scanDirectory.replace(/'/g, "''");
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-MpScan -ScanPath '${scanPath}'`], { windowsHide: true, timeout: 300_000 });
    return await Promise.all(files.map((file, index) => readFile(join(scanDirectory, `${index}${file.extension}`))));
  } finally {
    await rm(scanDirectory, { recursive: true, force: true });
  }
}

async function listUsbFiles(drive) {
  const root = `${assertUsbDrive(drive)}\\`;
  const files = [];
  const pendingDirectories = [root];
  while (pendingDirectories.length) {
    const directory = pendingDirectories.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name.startsWith('$') || entry.name === 'System Volume Information' || entry.name === 'RECYCLER')) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pendingDirectories.push(path);
      else if (entry.isFile() && usbAllowedExtensions.has(extname(entry.name).toLowerCase())) files.push({ path: path.slice(root.length), name: entry.name, type: extname(entry.name).toLowerCase() });
    }
  }
  const withSizes = [];
  for (let index = 0; index < files.length; index += 32) {
    const batch = await Promise.all(files.slice(index, index + 32).map(async (file) => {
      const info = await stat(join(root, file.path));
      return { ...file, size: info.size };
    }));
    withSizes.push(...batch);
  }
  return withSizes.sort((first, second) => first.path.localeCompare(second.path, undefined, { sensitivity: 'base' }));
}

async function razorpayRequest(path, options = {}) {
  const credentials = Buffer.from(`${razorpayKeyId}:${razorpayKeySecret}`).toString('base64');
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...options,
    headers: {
      authorization: `Basic ${credentials}`,
      'content-type': 'application/json',
      ...options.headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.description || 'Razorpay request failed.');
  return result;
}

async function detectPages(file) {
  try {
    file.pages = await countFilePages({ filePath: join(filesDir, file.storageName), extension: extname(file.storageName).toLowerCase() });
  } catch (error) {
    console.error('Page count failed:', error.message);
    file.pages = null;
  }
  file.pagesChecked = true;
  await persistStore().catch((error) => console.error('Could not save page count:', error.message));
}

async function runPrintJob(session, optionsByFile) {
  let outcome = 'failed';
  let failureCode = 'print-failed';
  const preparedFiles = [];
  try {
    const pendingFiles = session.files.filter((file) => !session.print.printed.includes(file.id));
    if (pendingFiles.length && !await printerReady()) throw new PrintError('print-service-not-installed');

    for (const file of pendingFiles) {
      const pdfPath = await preparePrintFile({
        filePath: join(filesDir, file.storageName),
        extension: extname(file.storageName).toLowerCase(),
        tempDir: printTempDir,
        options: optionsByFile[file.id],
      });
      preparedFiles.push({ file, pdfPath });
    }

    for (const { file, pdfPath } of preparedFiles) {
      await printPreparedFile({ pdfPath, options: optionsByFile[file.id] });
      session.print.printed.push(file.id);
      await persistStore().catch((error) => console.error('Could not save print progress:', error.message));
      await addPrintedUsage(file, optionsByFile[file.id]);
    }

    for (const file of session.files) await rm(join(filesDir, file.storageName), { force: true });
    session.files = [];
    session.print = { ...session.print, status: 'sent', finishedAt: new Date().toISOString(), error: null };
    outcome = 'completed';
  } catch (error) {
    failureCode = error instanceof PrintError ? error.code : 'print-failed';
    session.print = { ...session.print, status: 'failed', error: failureCode };
  } finally {
    for (const { pdfPath } of preparedFiles) {
      await rm(pdfPath, { force: true }).catch((error) => console.error('Could not remove prepared print PDF:', error.message));
    }
  }
  if (session.payment?.method === 'wallet' && session.payment.walletTransactionId) {
    session.payment.walletPrintResult = {
      outcome,
      failureCode: outcome === 'failed' ? failureCode : '',
      printedFileIds: [...session.print.printed],
      status: 'pending',
      updatedAt: new Date().toISOString(),
    };
    if (outcome === 'failed' && !session.print.printed.length
      && ['file-content-mismatch', 'page-range-invalid', 'print-preparation-failed',
        'print-service-not-installed', 'unsupported-file-type', 'word-conversion-failed'].includes(failureCode)) {
      session.payment.refundStatus = 'pending';
    }
  }
  await persistStore().catch((error) => console.error('Could not save print state:', error.message));
  if (session.payment?.method === 'wallet') await reportWalletPrintResult(session);
}

function publicPayment(session) {
  if (!session.payment) return null;
  return {
    method: session.payment.method || 'razorpay',
    status: session.payment.status,
    amountPaise: session.payment.amountPaise,
    imageUrl: session.payment.imageUrl,
    walletBalancePaise: session.payment.walletBalancePaise,
    refundStatus: session.payment.refundStatus || null,
    error: session.payment.error || null,
  };
}

async function reportWalletPrintResult(session) {
  const payment = session.payment;
  const result = payment?.walletPrintResult;
  if (payment?.method !== 'wallet' || !result || result.status !== 'pending'
    || !payment.walletTransactionId || !payment.jobReference
    || walletPrintResultOperations.has(payment.walletTransactionId)) return;
  walletPrintResultOperations.add(payment.walletTransactionId);
  try {
    const response = await walletCentralRequest('/api/station/wallet/print-result', {
      method: 'POST',
      body: JSON.stringify({
        jobReference: payment.jobReference,
        transactionId: payment.walletTransactionId,
        outcome: result.outcome,
        failureCode: result.failureCode,
        printedFileIds: result.printedFileIds,
      }),
    });
    result.status = 'reported';
    payment.refundStatus = response.refundStatus || 'not-eligible';
    if (response.refunded === true) {
      payment.status = 'refunded';
      payment.walletBalancePaise = response.balancePaise;
    }
    payment.error = null;
    await persistStore();
  } catch (error) {
    result.lastAttemptAt = new Date().toISOString();
    console.error(`Could not sync wallet print result (${error.message}).`);
    await persistStore().catch((persistError) => console.error('Could not save pending wallet print result:', persistError.message));
  } finally {
    walletPrintResultOperations.delete(payment.walletTransactionId);
  }
}

const walletPrintResultRetryTimer = setInterval(() => {
  for (const session of Object.values(store.sessions)) {
    if (session.payment?.walletPrintResult?.status === 'pending') {
      void reportWalletPrintResult(session);
    }
  }
}, 15_000);
walletPrintResultRetryTimer.unref();

async function refreshPaymentStatus(session) {
  if (!session.payment || session.payment.method !== 'razorpay' || session.payment.status !== 'waiting') return;
  const lastCheckedAt = Date.parse(session.payment.lastCheckedAt || '1970-01-01T00:00:00.000Z');
  if (Date.now() - lastCheckedAt < razorpayPollIntervalMs) return;
  session.payment.lastCheckedAt = new Date().toISOString();

  try {
    const result = await razorpayRequest(`/payments/qr_codes/${encodeURIComponent(session.payment.qrCodeId)}/payments?count=100`);
    const capturedPayment = (result.items || []).find((payment) =>
      payment.status === 'captured' &&
      payment.captured === true &&
      payment.currency === 'INR' &&
      payment.amount === session.payment.amountPaise &&
      Number(payment.amount_refunded || 0) === 0,
    );
    if (capturedPayment) {
      session.payment.status = 'paid';
      session.payment.paymentId = capturedPayment.id;
      session.payment.paidAt = new Date().toISOString();
      session.payment.error = null;
      await persistStore();
      return;
    }
    await persistStore();
  } catch {
    session.payment.error = 'Payment status check is temporarily unavailable.';
    await persistStore();
  }
}

function extractSessionReference(text = '') {
  const match = text.match(/\breference\s+([a-z0-9_-]{24,64})\b/i);
  return match?.[1] || null;
}

function getMediaFromMessage(message) {
  if (message.type === 'image' && message.image?.id) {
    return { id: message.image.id, mimeType: message.image.mime_type, name: 'WhatsApp image' };
  }
  if (message.type === 'document' && message.document?.id) {
    return { id: message.document.id, mimeType: message.document.mime_type, name: message.document.filename || 'WhatsApp document' };
  }
  return null;
}

function safeOriginalName(name, extension) {
  let basename = String(name || 'document').split(/[\\/]/).pop() || 'document';
  while (basename.toLowerCase().endsWith(extension.toLowerCase())) {
    basename = basename.slice(0, -extension.length);
  }
  const stem = basename.slice(0, Math.max(1, 100 - extension.length));
  return `${stem.replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/[. ]+$/, '') || 'document'}${extension}`;
}

async function downloadWhatsAppMedia(media, session) {
  if (!accessToken || !phoneNumberId) throw new Error('WhatsApp media download is not configured on the server.');
  if (paymentOperations.has(session.id) || session.payment || session.uploadClosed) throw new Error('This upload session is closed.');
  if (session.files.length >= maxFilesPerSession) throw new Error('This upload session has reached its file limit.');
  const extension = allowedMedia.get(media.mimeType);
  if (!extension) throw new Error(`Unsupported WhatsApp file type: ${media.mimeType || 'unknown'}.`);

  const metadataUrl = new URL(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(media.id)}`);
  metadataUrl.searchParams.set('phone_number_id', phoneNumberId);
  const metadataResponse = await fetch(metadataUrl, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!metadataResponse.ok) throw new Error(`Meta media lookup failed (${metadataResponse.status}).`);
  const metadata = await metadataResponse.json();
  const mediaUrl = new URL(metadata.url);
  if (mediaUrl.protocol !== 'https:' || mediaUrl.hostname !== 'lookaside.fbsbx.com') {
    throw new Error('Meta returned an unexpected media host.');
  }
  if (metadata.file_size && Number(metadata.file_size) > maxMediaBytes) {
    throw new Error(`File exceeds the configured ${Math.round(maxMediaBytes / 1_000_000)} MB limit.`);
  }

  const mediaResponse = await fetch(mediaUrl, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(60_000),
    redirect: 'error',
  });
  if (!mediaResponse.ok || !mediaResponse.body) throw new Error(`Meta media download failed (${mediaResponse.status}).`);
  const contentType = (mediaResponse.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (contentType && contentType !== media.mimeType) throw new Error('Downloaded file type did not match the WhatsApp message.');
  const declaredLength = Number(mediaResponse.headers.get('content-length') || metadata.file_size || 0);
  if (declaredLength > maxMediaBytes) throw new Error(`File exceeds the configured ${Math.round(maxMediaBytes / 1_000_000)} MB limit.`);

  const storageName = `${randomUUID()}${extension}`;
  const filePath = join(filesDir, storageName);
  const hash = createHash('sha256');
  let actualSize = 0;
  const sizeGuard = new Transform({
    transform(chunk, encoding, callback) {
      actualSize += chunk.length;
      if (actualSize > maxMediaBytes) return callback(new Error('Downloaded file exceeded the configured size limit.'));
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(mediaResponse.body), sizeGuard, createWriteStream(filePath, { flags: 'wx' }));
  } catch (error) {
    await rm(filePath, { force: true });
    throw error;
  }
  const sha256 = hash.digest('hex');
  if (metadata.sha256 && metadata.sha256.toLowerCase() !== sha256) {
    await rm(filePath, { force: true });
    throw new Error('Downloaded file checksum did not match Meta metadata.');
  }
  if (paymentOperations.has(session.id) || session.payment || session.uploadClosed || session.files.length >= maxFilesPerSession) {
    await rm(filePath, { force: true });
    throw new Error('This upload session is closed or full.');
  }

  const file = {
    id: randomUUID(),
    storageName,
    name: safeOriginalName(media.name, extension),
    size: actualSize,
    mimeType: media.mimeType,
    receivedAt: new Date().toISOString(),
    sha256,
  };
  session.files.push(file);
  session.status = 'received';
  session.error = null;
  void detectPages(file);
}

async function processMessage(message, value) {
  if (!message.id || store.processedMessageIds.includes(message.id) || processingIds.has(message.id)) return;
  processingIds.add(message.id);
  try {
    const sender = String(message.from || '');
    const caption = message.text?.body || message.document?.caption || message.image?.caption || '';
    const reference = extractSessionReference(caption);
    let session = reference ? store.sessions[reference] : null;
    if (session && sessionIsExpired(session)) session = null;
    if (session && value.metadata?.phone_number_id && phoneNumberId && value.metadata.phone_number_id !== phoneNumberId) return;

    if (session && sender) {
      session.senderNumber = sender;
      store.senderSessions[sender] = session.id;
    } else if (sender) {
      const senderSessionId = store.senderSessions[sender];
      session = senderSessionId ? store.sessions[senderSessionId] : null;
      if (session && sessionIsExpired(session)) session = null;
    }

    const media = getMediaFromMessage(message);
    if (media) {
      if (!session) return;
      try {
        await downloadWhatsAppMedia(media, session);
      } catch (error) {
        session.status = 'failed';
        session.error = error.message;
      }
    }

    store.processedMessageIds.push(message.id);
    if (store.processedMessageIds.length > 2_000) store.processedMessageIds.splice(0, store.processedMessageIds.length - 2_000);
    await persistStore();
  } finally {
    processingIds.delete(message.id);
  }
}

async function processWebhook(payload) {
  await expireOldSessions();
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      for (const message of value.messages || []) await processMessage(message, value);
    }
  }
}

async function serveFile(response, pathname) {
  const match = pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/files\/([a-f0-9-]{36})$/i);
  if (!match) return false;
  const session = store.sessions[match[1]];
  if (!session || sessionIsExpired(session)) {
    sendJson(response, 404, { error: 'session-not-found' });
    return true;
  }
  const file = session.files.find((item) => item.id === match[2]);
  if (!file) {
    sendJson(response, 404, { error: 'file-not-found' });
    return true;
  }
  try {
    const filePath = join(filesDir, file.storageName);
    const fileStat = await stat(filePath);
    const disposition = file.mimeType.startsWith('image/') ? 'inline' : 'attachment';
    response.writeHead(200, {
      'content-type': file.mimeType,
      'content-length': fileStat.size,
      'content-disposition': `${disposition}; filename="${file.name.replace(/["\\\r\n]/g, '_')}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    });
    createReadStream(filePath).pipe(response);
  } catch {
    sendJson(response, 404, { error: 'file-not-found' });
  }
  return true;
}

async function serveStatic(request, response, pathname) {
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: 'invalid-path' });
    return true;
  }
  if (decodedPath.startsWith('/api/')) return false;

  const candidate = resolve(staticDir, `.${decodedPath}`);
  if (candidate !== staticDir && !candidate.startsWith(`${staticDir}${sep}`)) {
    sendJson(response, 403, { error: 'forbidden' });
    return true;
  }

  let filePath = candidate;
  try {
    if (!(await stat(filePath)).isFile()) filePath = join(staticDir, 'index.html');
  } catch {
    filePath = join(staticDir, 'index.html');
  }
  try {
    const fileStat = await stat(filePath);
    response.writeHead(200, {
      'content-type': staticMimeTypes.get(extname(filePath)) || 'application/octet-stream',
      'content-length': fileStat.size,
      'cache-control': filePath.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    });
    if (request.method === 'HEAD') return response.end();
    createReadStream(filePath).pipe(response);
  } catch {
    return false;
  }
  return true;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  try {
    if (request.method === 'POST' && url.pathname === '/api/scan-transfers') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'scan-transfer-create-local-only' });
      }
      await expireOldScanTransfers();
      if (Object.keys(store.scanTransfers).length >= 100) {
        return sendJson(response, 429, { error: 'too-many-active-scan-transfers' });
      }
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const transfer = {
        id: randomBytes(24).toString('base64url'),
        status: 'uploading',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + scanPhoneTransferTtlMs).toISOString(),
        consentedSessions: [],
        files: [],
      };
      store.scanTransfers[tokenHash] = transfer;
      await persistStore();
      return sendJson(response, 201, { transferId: transfer.id, token, expiresAt: transfer.expiresAt });
    }

    const scanTransferUploadMatch = url.pathname.match(/^\/api\/scan-transfers\/([a-zA-Z0-9_-]{32})\/files$/);
    if (request.method === 'POST' && scanTransferUploadMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'scan-transfer-upload-local-only' });
      }
      await expireOldScanTransfers();
      const transfer = findScanTransferById(scanTransferUploadMatch[1]);
      if (!transfer || transfer.status !== 'uploading') return sendJson(response, 410, { error: 'scan-transfer-not-found' });
      if (transfer.files.length >= maxFilesPerSession) return sendJson(response, 409, { error: 'scan-transfer-file-limit-reached' });
      const mimeType = String(request.headers['content-type'] || '').split(';')[0].toLowerCase();
      if (mimeType !== 'application/pdf') return sendJson(response, 415, { error: 'unsupported-file-type' });
      const declaredSize = Number(request.headers['content-length'] || 0);
      if (declaredSize > maxMediaBytes) return sendJson(response, 413, { error: 'file-too-large' });

      let originalName;
      try {
        originalName = decodeURIComponent(String(request.headers['x-file-name'] || 'scanned-document.pdf'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-file-name' });
      }
      const storageName = `${randomUUID()}.pdf`;
      const filePath = join(filesDir, storageName);
      let actualSize = 0;
      let prefix = Buffer.alloc(0);
      const sizeGuard = new Transform({
        transform(chunk, encoding, callback) {
          actualSize += chunk.length;
          if (actualSize > maxMediaBytes) return callback(new Error('request-too-large'));
          if (prefix.length < 5) prefix = Buffer.concat([prefix, chunk.subarray(0, 5 - prefix.length)]);
          callback(null, chunk);
        },
      });
      try {
        await pipeline(request, sizeGuard, createWriteStream(filePath, { flags: 'wx' }));
      } catch (error) {
        await rm(filePath, { force: true });
        if (error.message === 'request-too-large') return sendJson(response, 413, { error: 'file-too-large' });
        throw error;
      }
      if (!actualSize) {
        await rm(filePath, { force: true });
        return sendJson(response, 400, { error: 'empty-file' });
      }
      if (prefix.toString('ascii') !== '%PDF-') {
        await rm(filePath, { force: true });
        return sendJson(response, 415, { error: 'invalid-pdf' });
      }
      const file = {
        id: randomUUID(),
        storageName,
        name: safeOriginalName(originalName, '.pdf'),
        size: actualSize,
        mimeType: 'application/pdf',
      };
      transfer.files.push(file);
      await persistStore();
      return sendJson(response, 201, { file: { id: file.id, name: file.name, size: file.size } });
    }

    const scanTransferCompleteMatch = url.pathname.match(/^\/api\/scan-transfers\/([a-zA-Z0-9_-]{32})\/complete$/);
    if (request.method === 'POST' && scanTransferCompleteMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'scan-transfer-complete-local-only' });
      }
      await expireOldScanTransfers();
      const transfer = findScanTransferById(scanTransferCompleteMatch[1]);
      if (!transfer) return sendJson(response, 410, { error: 'scan-transfer-not-found' });
      if (!transfer.files.length) return sendJson(response, 409, { error: 'scan-transfer-empty' });
      transfer.status = 'ready';
      await persistStore();
      return sendJson(response, 200, { ready: true, fileCount: transfer.files.length });
    }

    const scanTransferMatch = url.pathname.match(/^\/api\/scan-transfers\/([a-zA-Z0-9_-]{43})$/);
    if (request.method === 'GET' && scanTransferMatch) {
      await expireOldScanTransfers();
      const tokenHash = createHash('sha256').update(scanTransferMatch[1]).digest('hex');
      const transfer = store.scanTransfers[tokenHash];
      if (!transfer || transfer.status !== 'ready') return sendJson(response, 410, { error: 'scan-transfer-expired-or-unavailable' });
      const consented = (transfer.consentedSessions || []).includes(getScanTransferConsentSession(request, tokenHash));
      return sendJson(response, 200, {
        consentRequired: !consented,
        expiresAt: transfer.expiresAt,
        fileCount: transfer.files.length,
        files: consented ? transfer.files.map(({ id, name, size }) => ({ id, name, size })) : [],
      });
    }

    const scanTransferConsentMatch = url.pathname.match(/^\/api\/scan-transfers\/([a-zA-Z0-9_-]{43})\/consent$/);
    if (request.method === 'POST' && scanTransferConsentMatch) {
      const tokenHash = createHash('sha256').update(scanTransferConsentMatch[1]).digest('hex');
      const transfer = store.scanTransfers[tokenHash];
      if (!transfer || transfer.status !== 'ready' || Date.parse(transfer.expiresAt) <= Date.now()) {
        return sendJson(response, 410, { error: 'scan-transfer-expired-or-unavailable' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 1_024)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-request' });
      }
      if (payload.consent !== true) return sendJson(response, 400, { error: 'consent-required' });
      const consentedSessions = Array.isArray(transfer.consentedSessions) ? transfer.consentedSessions : [];
      let sessionHash = getScanTransferConsentSession(request, tokenHash);
      if (!sessionHash || !consentedSessions.includes(sessionHash)) {
        if (consentedSessions.length >= 10) return sendJson(response, 429, { error: 'scan-transfer-device-limit-reached' });
        const sessionToken = randomBytes(32).toString('base64url');
        sessionHash = createHash('sha256').update(sessionToken).digest('hex');
        transfer.consentedSessions = [...consentedSessions, sessionHash];
        const maxAge = Math.max(0, Math.floor((Date.parse(transfer.expiresAt) - Date.now()) / 1_000));
        const cookieName = scanTransferConsentCookieName(tokenHash);
        const secureAttribute = request.socket.encrypted ? '; Secure' : '';
        response.setHeader('set-cookie', `${cookieName}=${sessionToken}; Max-Age=${maxAge}; Path=/api/scan-transfers/${scanTransferConsentMatch[1]}; HttpOnly; SameSite=Lax${secureAttribute}`);
        await persistStore();
      }
      return sendJson(response, 200, {
        expiresAt: transfer.expiresAt,
        files: transfer.files.map(({ id, name, size }) => ({ id, name, size })),
      });
    }

    const scanTransferFileMatch = url.pathname.match(/^\/api\/scan-transfers\/([a-zA-Z0-9_-]{43})\/files\/([a-f0-9-]{36})$/i);
    if (request.method === 'GET' && scanTransferFileMatch) {
      await expireOldScanTransfers();
      const tokenHash = createHash('sha256').update(scanTransferFileMatch[1]).digest('hex');
      const transfer = store.scanTransfers[tokenHash];
      const consented = transfer && (transfer.consentedSessions || []).includes(getScanTransferConsentSession(request, tokenHash));
      if (!transfer || transfer.status !== 'ready' || !consented) {
        return sendJson(response, transfer ? 403 : 410, { error: transfer ? 'scan-transfer-consent-required' : 'scan-transfer-expired-or-unavailable' });
      }
      const file = transfer.files.find((item) => item.id === scanTransferFileMatch[2]);
      if (!file) return sendJson(response, 404, { error: 'file-not-found' });
      try {
        const filePath = join(filesDir, file.storageName);
        const fileStat = await stat(filePath);
        response.writeHead(200, {
          'content-type': 'application/pdf',
          'content-length': fileStat.size,
          'content-disposition': `attachment; filename="${file.name.replace(/["\\\r\n]/g, '_')}"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        });
        createReadStream(filePath).pipe(response);
      } catch {
        return sendJson(response, 404, { error: 'file-not-found' });
      }
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(response, 200, {
        status: 'ok',
        whatsappConfigured: Boolean(appSecret && verifyToken && accessToken && phoneNumberId),
        paymentConfigured: Boolean(razorpayKeyId && razorpayKeySecret),
        cashPaymentsEnabled,
        operatorAuthenticatorConfigured: operatorTotp.configured,
        duplexPrintingEnabled,
        printServiceReady: await printerReady(),
        publicBaseUrl: getPublicBaseUrl(),
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/operator/pricing/unlock') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'station-settings-local-only' });
      let submittedPin = '';
      try {
        const body = JSON.parse((await readBody(request, 1024)).toString('utf8'));
        submittedPin = typeof body.pin === 'string' ? body.pin : '';
      } catch {
        return sendJson(response, 400, { error: 'invalid-request' });
      }
      const error = verifyPricingPin(request, submittedPin);
      if (error) return sendJson(response, error === 'too-many-attempts' ? 429 : 401, { error });
      return sendJson(response, 200, { unlocked: true });
    }

    if (url.pathname === '/api/station/pricing') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'station-settings-local-only' });
      if (request.method === 'GET') return sendJson(response, 200, pricing);
      if (request.method === 'PUT') {
        if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          return sendJson(response, 415, { error: 'invalid-content-type' });
        }
        if (request.headers.origin) {
          let origin;
          try { origin = new URL(request.headers.origin); } catch { return sendJson(response, 403, { error: 'invalid-origin' }); }
          if (!['http:', 'https:'].includes(origin.protocol) || (origin.hostname !== 'localhost' && !isLoopbackAddress(origin.hostname) && !isStationAddress(origin.hostname))) {
            return sendJson(response, 403, { error: 'invalid-origin' });
          }
        }
        let payload;
        try { payload = JSON.parse((await readBody(request, 2_000)).toString('utf8')); } catch { return sendJson(response, 400, { error: 'invalid-json' }); }
        const pin = typeof payload?.pin === 'string' ? payload.pin : '';
        const error = verifyPricingPin(request, pin);
        if (error) return sendJson(response, error === 'too-many-attempts' ? 429 : 401, { error });
        let updated;
        try { updated = validatePricing(payload?.pricing); } catch (caught) {
          if (caught instanceof PricingError) return sendJson(response, 400, { error: caught.code });
          throw caught;
        }
        const tempPath = `${pricingPath}.${randomUUID()}.tmp`;
        try {
          await writeFile(tempPath, JSON.stringify(updated), { mode: 0o600 });
          await rename(tempPath, pricingPath);
          pricing = updated;
        } finally {
          await rm(tempPath, { force: true });
        }
        return sendJson(response, 200, pricing);
      }
    }

    if (url.pathname === '/api/station/institutional-documents/status' && request.method === 'GET') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'institutional-documents-local-only' });
      }
      try {
        return sendJson(response, 200, await walletCentralRequest('/api/station/institutional-documents/status'));
      } catch {
        return sendJson(response, 503, { enabled: false, error: 'institutional-documents-unavailable' });
      }
    }

    if (url.pathname === '/api/station/institutional-documents/login' && request.method === 'POST') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'institutional-documents-local-only' });
      }
      let payload;
      try { payload = JSON.parse((await readBody(request, 8_000)).toString('utf8')); } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = String(payload.sessionId || '');
      const studentId = typeof payload.studentId === 'string' ? payload.studentId.trim() : '';
      const password = typeof payload.password === 'string' ? payload.password : '';
      const session = store.sessions[sessionId];
      if (!/^[a-zA-Z0-9_-]{24,64}$/.test(sessionId) || !session || sessionIsExpired(session)) {
        return sendJson(response, 410, { error: 'session-expired' });
      }
      if (paymentOperations.has(sessionId) || session.payment || session.uploadClosed || ['printing', 'sent'].includes(session.print?.status)) {
        return sendJson(response, 409, { error: 'session-locked' });
      }
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(studentId) || !password || password.length > 64) {
        return sendJson(response, 400, { error: 'invalid-student-login' });
      }
      try {
        const result = await walletCentralRequest('/api/station/institutional-documents/auth', {
          method: 'POST',
          body: JSON.stringify({ studentId, password }),
        });
        if (typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(result.token)
          || !Number.isFinite(result.expiresAt)) {
          throw new Error('institutional-document-auth-response-invalid');
        }
        institutionalDocumentSessions.set(sessionId, {
          token: result.token,
          expiresAt: result.expiresAt,
        });
        return sendJson(response, 200, {
          studentName: result.studentName,
          institutionCode: result.institutionCode,
          institutionName: result.institutionName,
        });
      } catch (error) {
        const status = error.status === 401 || error.status === 429 || error.status === 409
          ? error.status : 503;
        const code = error.message === 'student-account-locked' ? error.message
          : error.status === 401 ? 'student-password-invalid'
            : error.status === 409 ? 'student-id-not-unique'
              : error.status === 429 ? 'student-account-locked'
                : 'institutional-documents-unavailable';
        return sendJson(response, status, { error: code });
      }
    }

    if (url.pathname === '/api/station/institutional-documents/catalog' && request.method === 'GET') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'institutional-documents-local-only' });
      }
      const sessionId = url.searchParams.get('sessionId') || '';
      const auth = institutionalDocumentSessions.get(sessionId);
      if (!auth || auth.expiresAt <= Date.now()) {
        institutionalDocumentSessions.delete(sessionId);
        return sendJson(response, 401, { error: 'institutional-document-login-required' });
      }
      try {
        return sendJson(response, 200, await walletCentralRequest('/api/station/institutional-documents/catalog', {
          headers: { 'x-prinscax-document-session': auth.token },
        }));
      } catch (error) {
        if (error.status === 401) institutionalDocumentSessions.delete(sessionId);
        return sendJson(response, error.status === 401 ? 401 : 503, {
          error: error.status === 401 ? 'institutional-document-login-required' : 'institutional-documents-unavailable',
        });
      }
    }

    if (url.pathname === '/api/station/institutional-documents/logout' && request.method === 'POST') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'institutional-documents-local-only' });
      }
      let payload;
      try { payload = JSON.parse((await readBody(request, 2_000)).toString('utf8')); } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = String(payload.sessionId || '');
      const auth = institutionalDocumentSessions.get(sessionId);
      institutionalDocumentSessions.delete(sessionId);
      if (!auth) return sendJson(response, 200, { revoked: false });
      try {
        return sendJson(response, 200, await walletCentralRequest('/api/station/institutional-documents/logout', {
          method: 'POST',
          headers: { 'x-prinscax-document-session': auth.token },
        }));
      } catch {
        return sendJson(response, 503, { error: 'institutional-document-logout-failed' });
      }
    }

    const institutionalDocumentAttachMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/institutional-documents$/);
    if (request.method === 'POST' && institutionalDocumentAttachMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'institutional-documents-local-only' });
      }
      const sessionId = institutionalDocumentAttachMatch[1];
      const session = store.sessions[sessionId];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (paymentOperations.has(sessionId) || session.payment || session.uploadClosed || ['printing', 'sent'].includes(session.print?.status)) {
        return sendJson(response, 409, { error: 'session-locked' });
      }
      const auth = institutionalDocumentSessions.get(sessionId);
      if (!auth || auth.expiresAt <= Date.now()) {
        institutionalDocumentSessions.delete(sessionId);
        return sendJson(response, 401, { error: 'institutional-document-login-required' });
      }
      let payload;
      try { payload = JSON.parse((await readBody(request, 50_000)).toString('utf8')); } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const fileIds = Array.isArray(payload.fileIds) ? payload.fileIds : [];
      if (!fileIds.length || fileIds.length > maxFilesPerSession - session.files.length
        || fileIds.some((id) => typeof id !== 'string' || !/^[a-f0-9]{64}$/i.test(id))
        || new Set(fileIds).size !== fileIds.length) {
        return sendJson(response, 400, { error: 'invalid-institutional-document-selection' });
      }

      paymentOperations.add(sessionId);
      const createdFiles = [];
      const committedFileIds = [];
      try {
        const staged = [];
        for (const fileId of fileIds) {
          const fileResponse = await walletCentralDocumentFetch(
            `/api/station/institutional-documents/files/${fileId}`,
            auth.token,
          );
          const encodedName = fileResponse.headers.get('x-prinscax-document-name');
          let originalName;
          try { originalName = decodeURIComponent(encodedName || ''); } catch {
            throw new Error('institutional-document-name-invalid');
          }
          const extension = extname(originalName).toLowerCase();
          const mimeType = (fileResponse.headers.get('content-type') || '').split(';')[0].trim();
          const expectedMimeType = extension === '.pdf' ? 'application/pdf'
            : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg'
              : extension === '.png' ? 'image/png'
                : extension === '.doc' ? 'application/msword'
                  : extension === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                    : '';
          const declaredSize = Number(fileResponse.headers.get('content-length'));
          if (!institutionalDocumentExtensions.has(extension) || mimeType !== expectedMimeType
            || (Number.isFinite(declaredSize) && declaredSize > maxMediaBytes)) {
            throw new Error('institutional-document-content-invalid');
          }
          const content = Buffer.from(await fileResponse.arrayBuffer());
          if (!content.length || content.length > maxMediaBytes
            || !institutionalDocumentContentMatches(extension, content)) {
            throw new Error('institutional-document-content-invalid');
          }
          const storageName = `${randomUUID()}${extension}`;
          const file = {
            id: randomUUID(),
            storageName,
            name: safeOriginalName(originalName, extension),
            size: content.length,
            mimeType,
            source: 'institutional',
            pages: null,
            pagesChecked: false,
          };
          await writeFile(join(filesDir, storageName), content, { flag: 'wx' });
          createdFiles.push(join(filesDir, storageName));
          staged.push(file);
        }
        if (paymentOperations.has(sessionId) && (session.payment || sessionIsExpired(session))) {
          throw new Error('session-locked');
        }
        session.files.push(...staged);
        committedFileIds.push(...staged.map((file) => file.id));
        session.uploadVersion = (session.uploadVersion || 0) + 1;
        await persistStore();
        for (const file of staged) void detectPages(file);
        institutionalDocumentSessions.delete(sessionId);
        try {
          await walletCentralRequest('/api/station/institutional-documents/logout', {
            method: 'POST',
            headers: { 'x-prinscax-document-session': auth.token },
          });
        } catch (error) {
          console.error('Could not revoke institutional document access:', error.message);
        }
        return sendJson(response, 201, {
          files: staged.map((file) => ({
            id: file.id,
            name: file.name,
            size: file.size,
            mimeType: file.mimeType,
            source: file.source,
          })),
        });
      } catch (error) {
        if (committedFileIds.length) {
          session.files = session.files.filter((file) => !committedFileIds.includes(file.id));
          session.uploadVersion = (session.uploadVersion || 1) - 1;
          await persistStore().catch((persistError) => console.error('Could not roll back institutional document attachments:', persistError.message));
        }
        for (const filePath of createdFiles) await rm(filePath, { force: true });
        if (error.message === 'institutional-document-not-found') {
          return sendJson(response, 404, { error: 'institutional-document-not-found' });
        }
        if (error.status === 401) {
          institutionalDocumentSessions.delete(sessionId);
          return sendJson(response, 401, { error: 'institutional-document-login-required' });
        }
        if (error.message === 'session-locked') return sendJson(response, 409, { error: error.message });
        if (error.message === 'institutional-document-content-invalid' || error.message === 'institutional-document-name-invalid') {
          return sendJson(response, 415, { error: error.message });
        }
        if (error.status) return sendJson(response, 503, { error: 'institutional-documents-unavailable' });
        throw error;
      } finally {
        paymentOperations.delete(sessionId);
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/intake/sessions') {
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-request' });
      }
      const customerPhone = typeof payload.customerPhone === 'string' ? payload.customerPhone.replace(/\D/g, '') : '';
      if (!/^[6-9]\d{9}$/.test(customerPhone)) return sendJson(response, 400, { error: 'invalid-customer-phone' });
      await expireOldSessions();
      const id = randomBytes(24).toString('base64url');
      const createdAt = new Date().toISOString();
      const session = {
        id,
        status: 'waiting',
        createdAt,
        expiresAt: new Date(Date.now() + sessionTtlMs).toISOString(),
        senderNumber: null,
        customerPhone,
        error: null,
        uploadVersion: 0,
        files: [],
        payment: null,
      };
      await pruneCustomerRecords();
      customerRecords.push({ id, phone: customerPhone, createdAt, photo: null });
      store.sessions[id] = session;
      await persistCustomerRecords();
      await persistStore();
      return sendJson(response, 201, { sessionId: id, expiresAt: session.expiresAt });
    }

    if (url.pathname === '/api/usb/scan' && request.method === 'POST') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'usb-control-local-only' });
      try {
        return sendJson(response, 200, await detectUsbDrives());
      } catch {
        return sendJson(response, 503, { error: 'usb-detection-failed' });
      }
    }

    if (url.pathname === '/api/usb/eject' && request.method === 'POST') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'usb-control-local-only' });
      let payload;
      try { payload = JSON.parse((await readBody(request, 50_000)).toString('utf8')); } catch { return sendJson(response, 400, { error: 'invalid-json' }); }
      let drive;
      try { drive = assertUsbDrive(payload.drive); } catch { return sendJson(response, 400, { error: 'invalid-usb-drive' }); }
      try {
        await ejectUsbDrive(drive);
        return sendJson(response, 200, { drive, ejected: true });
      } catch (error) {
        console.error(`USB safe eject failed for ${drive}:`, error.message);
        const deviceRemoved = error.code === 'usb-device-removed';
        const ejectBlocked = ['usb-eject-in-use', 'usb-eject-blocked'].includes(error.code);
        const errorCode = deviceRemoved ? 'usb-device-removed' : ejectBlocked ? error.code : 'usb-eject-failed';
        return sendJson(response, deviceRemoved ? 410 : ejectBlocked ? 409 : 503, { error: errorCode });
      }
    }

    if (url.pathname === '/api/usb/files' && request.method === 'GET') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'usb-control-local-only' });
      try {
        const drive = url.searchParams.get('drive');
        return sendJson(response, 200, { drive: assertUsbDrive(drive), files: await listUsbFiles(drive) });
      } catch (error) {
        return sendJson(response, 400, { error: error.message === 'invalid-usb-drive' ? error.message : 'usb-file-list-failed' });
      }
    }

    const usbFilesMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/usb-files$/);
    if (request.method === 'POST' && usbFilesMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'usb-control-local-only' });
      const session = store.sessions[usbFilesMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (paymentOperations.has(session.id) || session.payment || ['printing', 'sent'].includes(session.print?.status)) return sendJson(response, 409, { error: 'session-locked' });
      let payload;
      try { payload = JSON.parse((await readBody(request, 50_000)).toString('utf8')); } catch { return sendJson(response, 400, { error: 'invalid-json' }); }
      let drive;
      try { drive = assertUsbDrive(payload.drive); } catch { return sendJson(response, 400, { error: 'invalid-usb-drive' }); }
      const availableDrives = await removableDrives();
      if (!availableDrives.includes(drive)) return sendJson(response, 410, { error: 'usb-device-removed' });
      const selectedFiles = Array.isArray(payload.files) ? payload.files : [];
      if (!selectedFiles.length || selectedFiles.length > maxFilesPerSession - session.files.length) return sendJson(response, 400, { error: 'invalid-usb-file-selection' });
      const root = `${drive}\\`;
      const filesToScan = [];
      for (const relativePath of selectedFiles) {
        if (typeof relativePath !== 'string' || relativePath.length > 260 || relativePath.includes('\0')) return sendJson(response, 400, { error: 'invalid-usb-file-path' });
        const sourcePath = resolve(root, relativePath);
        if (sourcePath !== root.slice(0, -1) && !sourcePath.startsWith(root)) return sendJson(response, 400, { error: 'invalid-usb-file-path' });
        const extension = extname(sourcePath).toLowerCase();
        if (!usbAllowedExtensions.has(extension)) return sendJson(response, 415, { error: 'unsupported-usb-file-type' });
        const info = await stat(sourcePath);
        if (!info.isFile() || !info.size || info.size > maxMediaBytes) return sendJson(response, 413, { error: 'usb-file-size-invalid' });
        filesToScan.push({ relativePath, sourcePath, extension });
      }
      let contents;
      try {
        contents = await scanSelectedUsbFiles(filesToScan);
      } catch (error) {
        console.error('Selected USB file scan failed:', error.message);
        return sendJson(response, 503, { error: error.code === 'ETIMEDOUT' ? 'usb-scan-timeout' : 'usb-scan-failed' });
      }
      const added = [];
      for (const [index, usbFile] of filesToScan.entries()) {
        const { relativePath, extension } = usbFile;
        const content = contents[index];
        if (!content.length || content.length > maxMediaBytes) return sendJson(response, 413, { error: 'usb-file-size-invalid' });
        const validSignature = extension === '.pdf' ? content.subarray(0, 5).toString('ascii') === '%PDF-'
          : ['.jpg', '.jpeg'].includes(extension) ? content.subarray(0, 2).toString('hex') === 'ffd8'
            : extension === '.png' ? content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
              : extension === '.xls' ? content.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1'
                : content.subarray(0, 2).toString('ascii') === 'PK';
        if (!validSignature) return sendJson(response, 415, { error: 'usb-file-content-mismatch' });
        const storageName = `${randomUUID()}${extension}`;
        await writeFile(join(filesDir, storageName), content, { flag: 'wx' });
        if (paymentOperations.has(session.id) || session.payment) {
          await rm(join(filesDir, storageName), { force: true });
          return sendJson(response, 409, { error: 'session-locked' });
        }
        const file = { id: randomUUID(), storageName, name: safeOriginalName(relativePath.split(/[\\/]/).pop() || 'USB document', extension), size: content.length, mimeType: extension === '.pdf' ? 'application/pdf' : ['.jpg', '.jpeg'].includes(extension) ? 'image/jpeg' : extension === '.png' ? 'image/png' : extension === '.xls' ? 'application/vnd.ms-excel' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', source: 'usb' };
        session.files.push(file);
        added.push(file);
      }
      await persistStore();
      for (const file of added) void detectPages(file);
      return sendJson(response, 201, { files: added.map((file) => ({ id: file.id, name: file.name, size: file.size, mimeType: file.mimeType, source: file.source })) });
    }

    if (request.method === 'GET' && url.pathname === '/api/operator/customer-records') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'operator-records-local-only' });
      await pruneCustomerRecords();
      return sendJson(response, 200, { records: customerRecords.slice(-500).reverse() });
    }

    const customerRecordMatch = url.pathname.match(/^\/api\/operator\/customer-records\/([a-zA-Z0-9_-]{24,64})$/);
    if (request.method === 'DELETE' && customerRecordMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'operator-records-local-only' });
      const previousLength = customerRecords.length;
      customerRecords = customerRecords.filter((record) => record.id !== customerRecordMatch[1]);
      if (customerRecords.length === previousLength) return sendJson(response, 404, { error: 'customer-record-not-found' });
      await persistCustomerRecords();
      return sendJson(response, 200, { deleted: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/operator/totp/setup') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'operator-setup-local-only' });
      }
      if (operatorTotp.configured) return sendJson(response, 200, { configured: true });
      if (!operatorTotp.secret) {
        operatorTotp.secret = encodeBase32(randomBytes(20));
        await writeFile(operatorTotpPath, JSON.stringify(operatorTotp), { mode: 0o600 });
      }
      return sendJson(response, 200, { configured: false, setupUri: operatorTotpSetupUri() });
    }

    if (request.method === 'POST' && url.pathname === '/api/operator/totp/confirm') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'operator-setup-local-only' });
      }
      if (operatorTotp.configured) return sendJson(response, 409, { error: 'authenticator-already-configured' });
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      if (!await verifyOperatorTotp(payload.code, true)) return sendJson(response, 401, { error: 'authenticator-code-invalid' });
      operatorTotp.configured = true;
      await writeFile(operatorTotpPath, JSON.stringify(operatorTotp), { mode: 0o600 });
      return sendJson(response, 200, { configured: true });
    }

    if (request.method === 'POST' && url.pathname === '/api/payments/cash/confirm') {
      if (!cashPaymentsEnabled) return sendJson(response, 403, { error: 'cash-payments-disabled' });
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'payment-control-local-only' });
      }
      if (!operatorTotp.configured) return sendJson(response, 503, { error: 'operator-authenticator-not-configured' });
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 8_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = String(payload.sessionId || '');
      if (!/^[a-zA-Z0-9_-]{24,64}$/.test(sessionId)) {
        return sendJson(response, 400, { error: 'invalid-payment-request' });
      }
      if (paymentOperations.has(sessionId)) return sendJson(response, 409, { error: 'payment-in-progress' });
      paymentOperations.add(sessionId);
      try {
        await expireOldSessions();
        const session = store.sessions[sessionId];
        if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
        if (!session.files.length) return sendJson(response, 409, { error: 'no-files-in-session' });
        let quote;
        try { quote = quoteForRequest(session, payload); } catch (error) {
          if (error instanceof PricingError) return sendJson(response, 409, { error: error.code, pricing });
          throw error;
        }
        if (!await verifyOperatorTotp(request.headers['x-printdesk-operator-code'])) {
          return sendJson(response, 401, { error: 'authenticator-code-invalid-or-used' });
        }
        if (session.payment) {
          if (session.payment.method === 'cash' && session.payment.status === 'paid') return sendJson(response, 200, publicPayment(session));
          if (session.payment.status === 'refunded') session.payment = null;
          else return sendJson(response, 409, { error: 'payment-already-created' });
        }
        const now = new Date().toISOString();
        session.priceQuote = quote;
        session.uploadClosed = true;
        session.payment = {
          method: 'cash',
          amountPaise: quote.amountPaise,
          status: 'paid',
          createdAt: now,
          paidAt: now,
          error: null,
        };
        await persistStore();
        return sendJson(response, 201, publicPayment(session));
      } finally {
        paymentOperations.delete(sessionId);
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/wallet/status') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'wallet-control-local-only' });
      }
      try {
        const status = await walletCentralRequest('/api/station/wallet/status');
        return sendJson(response, 200, { available: status.enabled === true });
      } catch {
        return sendJson(response, 503, { available: false, error: 'wallet-central-unavailable' });
      }
    }

    const walletPaymentMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/wallet-payment$/);
    if (request.method === 'POST' && walletPaymentMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'payment-control-local-only' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 8_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = walletPaymentMatch[1];
      const walletIdValue = String(payload.walletId || '').trim().toUpperCase();
      const institutionCode = String(payload.institutionCode || '').trim().toUpperCase();
      const departmentCode = String(payload.departmentCode || '').trim().toUpperCase();
      const studentId = String(payload.studentId || '').trim().toUpperCase();
      const pin = String(payload.pin || '');
      const usesStudentIdentity = Boolean(institutionCode || departmentCode || studentId);
      const walletIdentityHash = createHash('sha256').update(
        usesStudentIdentity ? `${institutionCode}:${departmentCode}:${studentId}` : walletIdValue,
      ).digest('hex');
      if ((!usesStudentIdentity && !/^PSX-[A-F0-9]{12}$/.test(walletIdValue))
        || (usesStudentIdentity && (!/^[A-Z0-9_-]{1,32}$/.test(institutionCode)
          || !/^[A-Z0-9_-]{1,32}$/.test(departmentCode)
          || !/^[A-Z0-9_-]{1,64}$/.test(studentId)))
        || !/^\d{6}$/.test(pin)) {
        return sendJson(response, 400, { error: 'invalid-wallet-payment' });
      }
      if (paymentOperations.has(sessionId)) return sendJson(response, 409, { error: 'payment-in-progress' });
      paymentOperations.add(sessionId);
      try {
        await expireOldSessions();
        const session = store.sessions[sessionId];
        if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
        if (!session.files.length) return sendJson(response, 409, { error: 'no-files-in-session' });
        if (session.payment?.method === 'wallet' && session.payment.status === 'paid') {
          return sendJson(response, 200, publicPayment(session));
        }
        if (session.payment && !(session.payment.method === 'wallet'
          && ['waiting', 'refunded'].includes(session.payment.status))) {
          return sendJson(response, 409, { error: 'payment-already-created' });
        }
        if (session.payment?.status === 'waiting'
          && (session.payment.walletIdentityHash || session.payment.walletIdHash) !== walletIdentityHash) {
          return sendJson(response, 409, { error: 'wallet-payment-pending-reconciliation' });
        }

        let quote;
        try {
          quote = quoteForRequest(session, payload);
        } catch (error) {
          if (error instanceof PricingError) return sendJson(response, 409, { error: error.code, pricing });
          throw error;
        }
        if (quote.purpose !== 'print') return sendJson(response, 400, { error: 'wallet-print-only' });

        const previousPayment = session.payment;
        const jobReference = previousPayment?.status === 'waiting'
          ? previousPayment.jobReference
          : randomUUID().replace(/-/g, '');
        session.priceQuote = quote;
        session.uploadClosed = true;
        session.payment = {
          method: 'wallet',
          status: 'waiting',
          amountPaise: quote.amountPaise,
          walletIdentityHash,
          jobReference,
          createdAt: previousPayment?.status === 'waiting' ? previousPayment.createdAt : new Date().toISOString(),
          error: null,
        };
        await persistStore();

        try {
          const result = await walletCentralRequest('/api/station/wallet/debit', {
            method: 'POST',
            body: JSON.stringify({
              ...(usesStudentIdentity ? {
                institutionCode,
                departmentCode,
                studentId,
              } : { walletId: walletIdValue }),
              pin,
              amountPaise: quote.amountPaise,
              jobReference,
            }),
          });
          session.payment = {
            ...session.payment,
            status: 'paid',
            walletTransactionId: result.transactionId,
            walletBalancePaise: result.balancePaise,
            paidAt: new Date().toISOString(),
          };
          await persistStore();
          return sendJson(response, 200, publicPayment(session));
        } catch (error) {
          if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
            if ([400, 401, 402, 429].includes(error.status)) {
              if (previousPayment?.status === 'waiting') {
                session.payment = previousPayment;
                await persistStore();
                return sendJson(response, 409, { error: 'wallet-payment-pending-reconciliation' });
              }
              session.payment = previousPayment?.status === 'refunded' ? previousPayment : null;
              if (!session.payment) {
                session.priceQuote = null;
                session.uploadClosed = false;
              }
              await persistStore();
            }
            return sendJson(response, error.status, { error: error.message });
          }
          return sendJson(response, 503, { error: 'wallet-central-unavailable' });
        }
      } finally {
        paymentOperations.delete(sessionId);
      }
    }

    if (url.pathname === '/api/station/voice') {
      if (request.method === 'GET') {
        try {
          const settings = JSON.parse(await readFile(voiceSettingsPath, 'utf8'));
          if (typeof settings.enabled !== 'boolean') throw new Error('Invalid saved voice setting.');
          return sendJson(response, 200, { enabled: settings.enabled });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          return sendJson(response, 200, { enabled: false });
        }
      }

      if (request.method === 'PUT') {
        if (!isStationOperatorAddress(request.socket.remoteAddress)) {
          return sendJson(response, 403, { error: 'station-settings-local-only' });
        }
        let payload;
        try {
          payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
        } catch {
          return sendJson(response, 400, { error: 'invalid-json' });
        }
        if (!payload || typeof payload.enabled !== 'boolean') return sendJson(response, 400, { error: 'invalid-voice-setting' });
        const tempPath = `${voiceSettingsPath}.${randomUUID()}.tmp`;
        try {
          await writeFile(tempPath, JSON.stringify({ enabled: payload.enabled }), { mode: 0o600 });
          await rename(tempPath, voiceSettingsPath);
        } finally {
          await rm(tempPath, { force: true });
        }
        return sendJson(response, 200, { enabled: payload.enabled });
      }
    }

    if (url.pathname === '/api/station/scan-light') {
      if (request.method === 'GET') {
        return sendJson(response, 200, scanLightingController.status());
      }
      if (request.method === 'POST') {
        if (!isStationOperatorAddress(request.socket.remoteAddress)) {
          return sendJson(response, 403, { error: 'station-settings-local-only' });
        }
        let payload;
        try {
          payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
        } catch {
          return sendJson(response, 400, { error: 'invalid-json' });
        }
        if (!payload || typeof payload.active !== 'boolean') {
          return sendJson(response, 400, { error: 'invalid-scan-light-setting' });
        }
        try {
          return sendJson(response, 200, await scanLightingController.setActive(payload.active));
        } catch (error) {
          console.error('Could not control scan lighting:', error.message);
          return sendJson(response, 503, { error: 'scan-light-control-failed' });
        }
      }
      return sendJson(response, 405, { error: 'method-not-allowed' });
    }

    if (url.pathname === '/api/station/speech') {
      if (request.method !== 'POST') return sendJson(response, 405, { error: 'method-not-allowed' });
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'station-settings-local-only' });
      }
      const address = request.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const attempt = speechAttempts.get(address);
      if (attempt && attempt.resetAt > now && attempt.count >= 12) {
        return sendJson(response, 429, { error: 'speech-rate-limited' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const nextAttempt = attempt && attempt.resetAt > now ? attempt : { count: 0, resetAt: now + 60_000 };
      nextAttempt.count += 1;
      speechAttempts.set(address, nextAttempt);
      try {
        const audio = await synthesizeSpeech(payload);
        response.writeHead(200, {
          'content-type': audio.mimeType,
          'cache-control': 'no-store',
          'content-length': audio.buffer.length,
        });
        response.end(audio.buffer);
        return;
      } catch (error) {
        if (error instanceof SpeechError) return sendJson(response, error.status || 400, { error: error.code });
        throw error;
      }
    }

    if (url.pathname === '/api/station/wifi') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'station-settings-local-only' });
      }
      if (request.method === 'GET') {
        try {
          const saved = JSON.parse(await readFile(wifiPath, 'utf8'));
          return sendJson(response, 200, { name: String(saved.name || ''), password: String(saved.password || '') });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          return sendJson(response, 200, { name: '', password: '' });
        }
      }
      if (request.method === 'PUT') {
        let payload;
        try {
          payload = JSON.parse((await readBody(request, 2_000)).toString('utf8'));
        } catch {
          return sendJson(response, 400, { error: 'invalid-json' });
        }
        const name = String(payload.name || '').trim();
        const password = String(payload.password || '');
        // eslint-disable-next-line no-control-regex
        const hasControlCharacters = /[\u0000-\u001f\u007f]/.test(name + password);
        if (!name || name.length > 32 || password.length < 8 || password.length > 64 || hasControlCharacters) {
          return sendJson(response, 400, { error: 'invalid-wifi-details' });
        }
        await writeFile(wifiPath, JSON.stringify({ name, password }), { mode: 0o600 });
        return sendJson(response, 200, { saved: true });
      }
      if (request.method === 'DELETE') {
        await rm(wifiPath, { force: true });
        return sendJson(response, 200, { saved: false });
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/print/test') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'print-control-local-only' });
      }
      if (printBusy) return sendJson(response, 409, { error: 'printer-busy' });
      printBusy = true;
      try {
        await printTestPage(printTempDir);
        printerMetrics.pagesSent += 1;
        printerMetrics.sheetsUsed += 1;
        await persistPrinterMetrics().catch((error) => console.error('Could not persist printer test-page usage:', error.message));
        return sendJson(response, 200, { status: 'sent' });
      } catch (error) {
        const code = error instanceof PrintError ? error.code : 'print-failed';
        return sendJson(response, code === 'print-service-not-installed' ? 503 : 502, { error: code });
      } finally {
        printBusy = false;
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/print/jobs') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'print-control-local-only' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 16_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = String(payload.sessionId || '');
      const requested = Array.isArray(payload.files) ? payload.files : [];
      if (!/^[a-zA-Z0-9_-]{24,64}$/.test(sessionId) || !requested.length || requested.length > maxFilesPerSession) {
        return sendJson(response, 400, { error: 'invalid-print-request' });
      }
      const optionsByFile = Object.create(null);
      for (const entry of requested) {
        const copies = Number(entry?.copies);
        const pageRange = String(entry?.pageRange || '').replace(/\s+/g, '');
        const fileId = String(entry?.fileId || '');
        const orientation = entry?.orientation || 'portrait';
        if (!fileId || optionsByFile[fileId]
          || !['bw', 'color'].includes(entry?.colorMode)
          || !['portrait', 'landscape'].includes(orientation)
          || !Number.isInteger(copies) || copies < 1 || copies > 99
          || (entry?.duplex !== undefined && typeof entry.duplex !== 'boolean')
          || (entry?.duplex === true && !duplexPrintingEnabled)
          || (pageRange && (pageRange.length > 100 || !pageRangePattern.test(pageRange)))) {
          return sendJson(response, 400, { error: 'invalid-print-request' });
        }
        optionsByFile[fileId] = { colorMode: entry.colorMode, orientation, copies, pageRange, duplex: entry.duplex === true };
      }

      await expireOldSessions();
      const session = store.sessions[sessionId];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (session.payment?.status !== 'paid') return sendJson(response, 402, { error: 'payment-required' });
      if (session.payment.method === 'wallet' && session.payment.refundStatus === 'pending') {
        return sendJson(response, 409, { error: 'wallet-refund-pending' });
      }
      if (session.priceQuote?.purpose !== 'print' || !Array.isArray(session.priceQuote.files)
        || session.payment.amountPaise !== session.priceQuote.amountPaise) {
        return sendJson(response, 409, { error: 'pricing-quote-unavailable' });
      }
      if (['printing', 'sent'].includes(session.print?.status)) return sendJson(response, 409, { error: 'print-already-started' });
      if (!session.files.length) return sendJson(response, 409, { error: 'no-files-in-session' });
      if (session.files.some((file) => !optionsByFile[file.id]) || Object.keys(optionsByFile).length !== session.files.length) {
        return sendJson(response, 400, { error: 'invalid-print-request' });
      }
      if (session.priceQuote.files.length !== session.files.length || session.priceQuote.files.some((quoted) => {
        const selected = optionsByFile[quoted.fileId];
        return !selected || selected.colorMode !== quoted.colorMode || selected.orientation !== quoted.orientation
          || selected.copies !== quoted.copies || selected.pageRange !== quoted.pageRange || selected.duplex !== quoted.duplex;
      })) return sendJson(response, 409, { error: 'paid-options-changed' });
      const badRange = session.files.some((file) => {
        const range = optionsByFile[file.id].pageRange;
        return range && !rangeFitsPages(range, file.pages || Number.POSITIVE_INFINITY);
      });
      if (badRange) return sendJson(response, 400, { error: 'page-range-invalid' });

      const printed = session.print?.printed || [];
      session.print = { status: 'printing', startedAt: new Date().toISOString(), printed, error: null };
      await persistStore();
      queuePrintJob(session, optionsByFile);
      return sendJson(response, 202, { status: 'printing', error: null });
    }

    if (request.method === 'POST' && url.pathname === '/api/print/preview') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'print-control-local-only' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 4_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return sendJson(response, 400, { error: 'invalid-preview-request' });
      }
      const sessionId = String(payload.sessionId || '');
      const fileId = String(payload.fileId || '');
      const orientation = payload.orientation || 'portrait';
      const pageRange = String(payload.pageRange || '').replace(/\s+/g, '');
      if (!/^[a-zA-Z0-9_-]{24,64}$/.test(sessionId)
        || !/^[a-f0-9-]{36}$/i.test(fileId)
        || !['portrait', 'landscape'].includes(orientation)
        || (pageRange && (pageRange.length > 100 || !pageRangePattern.test(pageRange)))) {
        return sendJson(response, 400, { error: 'invalid-preview-request' });
      }
      const session = store.sessions[sessionId];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      const file = session.files.find((item) => item.id === fileId);
      if (!file) return sendJson(response, 404, { error: 'session-file-not-found' });
      if (pageRange && !rangeFitsPages(pageRange, file.pages || Number.POSITIVE_INFINITY)) {
        return sendJson(response, 400, { error: 'page-range-invalid' });
      }
      try {
        const preview = await createPrintPreview({
          filePath: join(filesDir, file.storageName),
          extension: extname(file.storageName).toLowerCase(),
          tempDir: printTempDir,
          options: { orientation, pageRange: file.mimeType.startsWith('image/') ? '' : pageRange },
        });
        response.writeHead(200, {
          'content-type': 'application/pdf',
          'content-length': preview.byteLength,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        return response.end(Buffer.from(preview));
      } catch (error) {
        if (error instanceof PrintError) return sendJson(response, 422, { error: error.code });
        console.error('Could not generate print preview:', error.message);
        return sendJson(response, 500, { error: 'preview-generation-failed' });
      }
    }

    const printStatusMatch = url.pathname.match(/^\/api\/print\/jobs\/([a-zA-Z0-9_-]{24,64})$/);
    if (request.method === 'GET' && printStatusMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'print-control-local-only' });
      }
      const session = store.sessions[printStatusMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      const status = session.print?.status || 'idle';
      const queue = status === 'sent' ? await getPrinterQueue() : null;
      return sendJson(response, 200, { status, error: session.print?.error || null, queue });
    }

    if (request.method === 'POST' && url.pathname === '/api/payments/qr') {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'payment-control-local-only' });
      }
      if (!razorpayKeyId || !razorpayKeySecret) {
        return sendJson(response, 503, { error: 'payment-gateway-not-configured' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 8_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const sessionId = String(payload.sessionId || '');
      if (!/^[a-zA-Z0-9_-]{24,64}$/.test(sessionId)) {
        return sendJson(response, 400, { error: 'invalid-payment-request' });
      }
      if (paymentOperations.has(sessionId)) return sendJson(response, 409, { error: 'payment-in-progress' });
      paymentOperations.add(sessionId);
      try {
        await expireOldSessions();
        const session = store.sessions[sessionId];
        if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
        if (!session.files.length) return sendJson(response, 409, { error: 'no-files-in-session' });
        let quote;
        try { quote = quoteForRequest(session, payload); } catch (error) {
          if (error instanceof PricingError) return sendJson(response, 409, { error: error.code, pricing });
          throw error;
        }
        if (session.payment) {
          if (session.payment.method === 'razorpay' && session.payment.status === 'waiting') return sendJson(response, 200, publicPayment(session));
          if (session.payment.method === 'wallet' && session.payment.status === 'waiting') {
            return sendJson(response, 409, { error: 'wallet-payment-pending-reconciliation' });
          }
          if (session.payment.status === 'refunded') session.payment = null;
          else return sendJson(response, 409, { error: 'payment-already-created' });
        }

        const nowSeconds = Math.floor(Date.now() / 1_000);
        const closeBy = Math.min(nowSeconds + 7_200, Math.floor(Date.parse(session.expiresAt) / 1_000));
        if (closeBy < nowSeconds + 120) return sendJson(response, 410, { error: 'session-expires-too-soon' });
        session.priceQuote = quote;
        session.uploadClosed = true;
        await persistStore();

        let qrCode;
        try {
          qrCode = await razorpayRequest('/payments/qr_codes', {
            method: 'POST',
            body: JSON.stringify({
              type: 'upi_qr',
              name: 'PrinScaX payment',
              usage: 'single_use',
              fixed_amount: true,
              payment_amount: quote.amountPaise,
              description: `PrinScaX job ${session.id.slice(-8)}`,
              close_by: closeBy,
              notes: { printdesk_session_id: session.id },
            }),
          });
        } catch (error) {
          console.error('Razorpay QR creation failed:', error.message);
          if (/UPI transactions are not enabled for the merchant/i.test(error.message)) {
            return sendJson(response, 503, { error: 'payment-upi-not-enabled' });
          }
          return sendJson(response, 502, { error: 'payment-qr-creation-failed' });
        }

        let imageUrl;
        try {
          const parsedImageUrl = new URL(qrCode.image_url);
          if (parsedImageUrl.protocol !== 'https:' || parsedImageUrl.hostname !== 'rzp.io') throw new Error('unexpected-image-host');
          imageUrl = parsedImageUrl.toString();
        } catch {
          return sendJson(response, 502, { error: 'payment-qr-image-invalid' });
        }

        session.payment = {
          method: 'razorpay',
          qrCodeId: qrCode.id,
          imageUrl,
          amountPaise: quote.amountPaise,
          status: 'waiting',
          createdAt: new Date().toISOString(),
          lastCheckedAt: null,
          paymentId: null,
          paidAt: null,
          error: null,
        };
        await persistStore();
        return sendJson(response, 201, publicPayment(session));
      } finally {
        paymentOperations.delete(sessionId);
      }
    }

    const sessionMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})$/);
    if (request.method === 'GET' && sessionMatch) {
      const session = store.sessions[sessionMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      return sendJson(response, 200, publicSession(session));
    }

    const paymentMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/payment$/);
    if (request.method === 'GET' && paymentMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'payment-control-local-only' });
      }
      const session = store.sessions[paymentMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (!session.payment) return sendJson(response, 404, { error: 'payment-not-created' });
      if (session.payment.method === 'wallet') await reportWalletPrintResult(session);
      if (session.payment.method === 'razorpay' && (!razorpayKeyId || !razorpayKeySecret)) return sendJson(response, 503, { error: 'payment-gateway-not-configured' });
      await refreshPaymentStatus(session);
      return sendJson(response, 200, publicPayment(session));
    }

    const preparePdfsMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/prepare-pdfs$/);
    if (request.method === 'POST' && preparePdfsMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'file-conversion-local-only' });
      }
      const sessionId = preparePdfsMatch[1];
      if (paymentOperations.has(sessionId)) return sendJson(response, 409, { error: 'file-conversion-in-progress' });
      paymentOperations.add(sessionId);
      const createdFiles = [];
      let committed = false;
      try {
        await expireOldSessions();
        const session = store.sessions[sessionId];
        if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
        if (session.payment || ['printing', 'sent'].includes(session.print?.status)) {
          return sendJson(response, 409, { error: 'file-conversion-locked' });
        }

        let payload;
        try {
          payload = JSON.parse((await readBody(request, 16_000)).toString('utf8'));
        } catch {
          return sendJson(response, 400, { error: 'invalid-json' });
        }
        const requested = Array.isArray(payload?.files) ? payload.files : [];
        if (!session.files.length || requested.length !== session.files.length || requested.length > maxFilesPerSession) {
          return sendJson(response, 400, { error: 'invalid-file-conversion-request' });
        }
        const orientationByFile = new Map();
        for (const entry of requested) {
          const fileId = String(entry?.fileId || '');
          if (!/^[a-f0-9-]{36}$/i.test(fileId) || orientationByFile.has(fileId)
            || !['portrait', 'landscape'].includes(entry?.orientation)) {
            return sendJson(response, 400, { error: 'invalid-file-conversion-request' });
          }
          orientationByFile.set(fileId, entry.orientation);
        }
        if (session.files.some((file) => !orientationByFile.has(file.id))) {
          return sendJson(response, 400, { error: 'invalid-file-conversion-request' });
        }

        const updates = [];
        for (const file of session.files) {
          const extension = extname(file.storageName).toLowerCase();
          if (extension === '.pdf') {
            const name = safeOriginalName(file.name, '.pdf');
            if (name !== file.name) {
              updates.push({ file, previous: { ...file }, next: { ...file, name }, replaceStorage: false });
            }
            continue;
          }
          const pdfBytes = await convertFileToPdf({
            filePath: join(filesDir, file.storageName),
            extension,
            tempDir: printTempDir,
            orientation: orientationByFile.get(file.id),
          });
          if (pdfBytes.length > maxMediaBytes) throw new PrintError('file-too-large');

          const storageName = `${randomUUID()}.pdf`;
          const storagePath = join(filesDir, storageName);
          createdFiles.push(storagePath);
          await writeFile(storagePath, pdfBytes, { flag: 'wx' });
          const pages = await countFilePages({ filePath: storagePath, extension: '.pdf' });
          if (!pages) throw new PrintError('page-count-unavailable');
          const stem = file.name.replace(/\.[^.]+$/, '');
          updates.push({
            file,
            previous: { ...file },
            next: {
              ...file,
              storageName,
              name: safeOriginalName(stem, '.pdf'),
              size: pdfBytes.length,
              mimeType: 'application/pdf',
              pages,
              pagesChecked: true,
              sha256: createHash('sha256').update(pdfBytes).digest('hex'),
            },
            replaceStorage: true,
          });
        }

        const previousQuote = session.priceQuote;
        const previousUploadClosed = session.uploadClosed;
        for (const update of updates) Object.assign(update.file, update.next);
        session.uploadClosed = true;
        session.priceQuote = null;
        try {
          await persistStore();
        } catch (error) {
          for (const update of updates) Object.assign(update.file, update.previous);
          session.priceQuote = previousQuote;
          session.uploadClosed = previousUploadClosed;
          throw error;
        }
        committed = true;
        for (const update of updates) {
          if (!update.replaceStorage) continue;
          await rm(join(filesDir, update.previous.storageName), { force: true })
            .catch((error) => console.error('Could not remove source file after PDF conversion:', error.message));
        }
        return sendJson(response, 200, publicSession(session));
      } catch (error) {
        if (error instanceof PrintError) {
          const status = error.code === 'file-too-large' ? 413 : 422;
          return sendJson(response, status, { error: error.code });
        }
        console.error('Could not convert print files to PDF:', error.message);
        return sendJson(response, 500, { error: 'file-conversion-failed' });
      } finally {
        if (!committed) {
          for (const filePath of createdFiles) {
            await rm(filePath, { force: true }).catch((error) => console.error('Could not remove incomplete converted PDF:', error.message));
          }
        }
        paymentOperations.delete(sessionId);
      }
    }

    const ackMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/ack$/);
    if (request.method === 'POST' && ackMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'station-control-local-only' });
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(request, 4_000)).toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      const session = store.sessions[ackMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      const ids = new Set(Array.isArray(payload.fileIds) ? payload.fileIds.map(String) : []);
      const now = new Date().toISOString();
      let acknowledged = 0;
      for (const file of session.files) {
        if (ids.has(file.id) && !file.stationAckedAt) {
          file.stationAckedAt = now;
          acknowledged += 1;
        }
      }
      if (acknowledged) await persistStore();
      return sendJson(response, 200, { acknowledged });
    }

    const finishMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/finish$/);
    if (request.method === 'POST' && finishMatch) {
      const session = store.sessions[finishMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      let payload;
      try {
        const body = (await readBody(request, 2_000)).toString('utf8');
        payload = body ? JSON.parse(body) : {};
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      if (payload && Number.isSafeInteger(payload.uploadVersion) && payload.uploadVersion !== (session.uploadVersion || 0)) {
        return sendJson(response, 409, { error: 'upload-session-reopened' });
      }
      if (session.files.some((file) => !file.stationAckedAt)) return sendJson(response, 409, { error: 'station-not-received' });
      if (!session.uploadClosed) {
        session.uploadClosed = true;
        await persistStore();
      }
      return sendJson(response, 200, { uploadClosed: true });
    }

    const replaceImageMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/files\/([a-f0-9-]{36})$/i);
    if (request.method === 'PUT' && replaceImageMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'file-adjust-local-only' });
      }
      const session = store.sessions[replaceImageMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (paymentOperations.has(session.id) || session.payment || ['printing', 'sent'].includes(session.print?.status)) {
        return sendJson(response, 409, { error: 'file-adjust-locked' });
      }
      const fileIndex = session.files.findIndex((file) => file.id === replaceImageMatch[2]);
      if (fileIndex < 0) return sendJson(response, 404, { error: 'file-not-found' });
      const file = session.files[fileIndex];
      if (!file.mimeType.startsWith('image/')) return sendJson(response, 415, { error: 'image-adjustment-only' });
      const mimeType = String(request.headers['content-type'] || '').split(';')[0].toLowerCase();
      if (mimeType !== 'image/png') return sendJson(response, 415, { error: 'unsupported-image-type' });
      if (Number(request.headers['content-length'] || 0) > maxMediaBytes) {
        return sendJson(response, 413, { error: 'file-too-large' });
      }

      let image;
      try {
        image = await readBody(request, maxMediaBytes);
      } catch (error) {
        if (error.message === 'request-too-large') return sendJson(response, 413, { error: 'file-too-large' });
        throw error;
      }
      if (image.length < 8 || !image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
        return sendJson(response, 400, { error: 'invalid-image' });
      }

      const storageName = `${randomUUID()}.png`;
      const storagePath = join(filesDir, storageName);
      await writeFile(storagePath, image, { flag: 'wx' });
      const previousFile = { ...file };
      const previousQuote = session.priceQuote;
      file.storageName = storageName;
      const imageName = file.name.replace(/\.(?:jpe?g|png)(?:\.(?:jpe?g|png))*$/i, '');
      file.name = safeOriginalName(imageName, '.png');
      file.size = image.length;
      file.mimeType = mimeType;
      file.pages = 1;
      file.pagesChecked = true;
      session.priceQuote = null;
      try {
        await persistStore();
      } catch (error) {
        session.files[fileIndex] = previousFile;
        session.priceQuote = previousQuote;
        await rm(storagePath, { force: true });
        throw error;
      }
      await rm(join(filesDir, previousFile.storageName), { force: true });
      return sendJson(response, 200, {
        file: { id: file.id, name: file.name, size: file.size, mimeType: file.mimeType },
      });
    }

    const deleteFileMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/files\/([a-f0-9-]{36})$/i);
    if (request.method === 'DELETE' && deleteFileMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) {
        return sendJson(response, 403, { error: 'file-delete-local-only' });
      }
      const session = store.sessions[deleteFileMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (paymentOperations.has(session.id) || session.payment || ['printing', 'sent'].includes(session.print?.status)) {
        return sendJson(response, 409, { error: 'file-delete-locked' });
      }
      const fileIndex = session.files.findIndex((file) => file.id === deleteFileMatch[2]);
      if (fileIndex < 0) return sendJson(response, 404, { error: 'file-not-found' });
      const [file] = session.files.splice(fileIndex, 1);
      await rm(join(filesDir, file.storageName), { force: true });
      await persistStore();
      return sendJson(response, 200, { deleted: true, fileId: file.id });
    }

    const reopenMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/reopen$/);
    if (request.method === 'POST' && reopenMatch) {
      if (!isStationOperatorAddress(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'upload-control-local-only' });
      const session = store.sessions[reopenMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (!session.files.length) return sendJson(response, 409, { error: 'no-files-in-session' });
      if (paymentOperations.has(session.id) || session.payment || ['printing', 'sent'].includes(session.print?.status)) {
        return sendJson(response, 409, { error: 'upload-session-locked' });
      }
      session.uploadClosed = false;
      session.priceQuote = null;
      session.uploadVersion = (session.uploadVersion || 0) + 1;
      await persistStore();
      return sendJson(response, 200, { uploadClosed: false, uploadVersion: session.uploadVersion });
    }

    const uploadMatch = url.pathname.match(/^\/api\/intake\/sessions\/([a-zA-Z0-9_-]{24,64})\/files$/);
    if (request.method === 'POST' && uploadMatch) {
      await expireOldSessions();
      const session = store.sessions[uploadMatch[1]];
      if (!session || sessionIsExpired(session)) return sendJson(response, 410, { error: 'session-expired' });
      if (paymentOperations.has(session.id) || session.payment || session.uploadClosed) return sendJson(response, 403, { error: 'upload-closed' });
      if (session.files.length >= maxFilesPerSession) return sendJson(response, 409, { error: 'session-file-limit-reached' });

      const mimeType = String(request.headers['content-type'] || '').split(';')[0].toLowerCase();
      const extension = allowedMedia.get(mimeType);
      if (!extension) return sendJson(response, 415, { error: 'unsupported-file-type' });
      const declaredSize = Number(request.headers['content-length'] || 0);
      if (declaredSize > maxMediaBytes) return sendJson(response, 413, { error: 'file-too-large' });

      let originalName;
      try {
        originalName = decodeURIComponent(String(request.headers['x-file-name'] || 'document'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-file-name' });
      }

      const storageName = `${randomUUID()}${extension}`;
      const filePath = join(filesDir, storageName);
      let actualSize = 0;
      const sizeGuard = new Transform({
        transform(chunk, encoding, callback) {
          actualSize += chunk.length;
          if (actualSize > maxMediaBytes) return callback(new Error('request-too-large'));
          callback(null, chunk);
        },
      });
      try {
        await pipeline(request, sizeGuard, createWriteStream(filePath, { flags: 'wx' }));
      } catch (error) {
        await rm(filePath, { force: true });
        if (error.message === 'request-too-large') return sendJson(response, 413, { error: 'file-too-large' });
        throw error;
      }
      if (!actualSize) {
        await rm(filePath, { force: true });
        return sendJson(response, 400, { error: 'empty-file' });
      }
      if (paymentOperations.has(session.id) || session.payment || session.uploadClosed) {
        await rm(filePath, { force: true });
        return sendJson(response, 403, { error: 'upload-closed' });
      }

      const file = {
        id: randomUUID(),
        storageName,
        name: safeOriginalName(originalName, extension),
        size: actualSize,
        mimeType,
        receivedAt: new Date().toISOString(),
        source: 'local',
      };
      session.files.push(file);
      session.status = 'received';
      session.error = null;
      await persistStore();
      void detectPages(file);
      return sendJson(response, 201, { file: { id: file.id, name: file.name, size: file.size, mimeType: file.mimeType } });
    }

    if (await serveFile(response, url.pathname)) return;

    if (request.method === 'GET' && url.pathname === '/api/whatsapp/webhook') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (!verifyToken) return sendJson(response, 503, { error: 'webhook-not-configured' });
      if (mode === 'subscribe' && token === verifyToken && challenge) {
        response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return response.end(challenge);
      }
      return sendJson(response, 403, { error: 'webhook-verification-failed' });
    }

    if (request.method === 'POST' && url.pathname === '/api/whatsapp/webhook') {
      const rawBody = await readBody(request);
      if (!verifyMetaSignature(rawBody, request.headers['x-hub-signature-256'])) {
        return sendJson(response, 401, { error: 'invalid-webhook-signature' });
      }
      let payload;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return sendJson(response, 400, { error: 'invalid-json' });
      }
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('EVENT_RECEIVED');
      setImmediate(() => processWebhook(payload).catch((error) => console.error('Webhook processing failed:', error.message)));
      return;
    }

    if (await serveStatic(request, response, url.pathname)) return;
    return sendJson(response, 404, { error: 'not-found' });
  } catch (error) {
    if (error.message === 'request-too-large') return sendJson(response, 413, { error: 'request-too-large' });
    console.error('API request failed:', error.message);
    return sendJson(response, 500, { error: 'internal-server-error' });
  }
});

server.listen(port, host, () => {
  console.log(`PrinScaX intake API listening on http://${host}:${port}`);
  void scanLightingController.setActive(false).catch((error) => {
    console.error('Could not switch scan lighting off at startup:', error.message);
  });
  const stationReporter = startStationReporting({
    stationId,
    getPrinterQueue,
    isIdle: async (printerQueue) => {
      if (printBusy || printQueue.length > 0 || paymentOperations.size > 0 || processingIds.size > 0) return false;
      const now = Date.now();
      if (Object.values(store.sessions).some((session) => !sessionIsExpired(session))) return false;
      if (Object.values(store.scanTransfers || {}).some((transfer) => Date.parse(transfer.expiresAt) > now)) return false;
      const queue = printerQueue || await getPrinterQueue();
      return queue?.available === true && Number.isSafeInteger(queue.count) && queue.count === 0;
    },
    getPrintMetrics: async () => printerMetrics,
    scheduleRestart: async () => {
      let started = false;
      const watcherPath = fileURLToPath(new URL('./restart-watcher.mjs', import.meta.url));
      const launchArgs = [...process.execArgv, ...process.argv.slice(1)];
      const watcher = spawn(process.execPath, [
        watcherPath,
        String(process.pid),
        JSON.stringify(launchArgs),
        rootDir,
      ], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      await new Promise((resolveSpawn, rejectSpawn) => {
        watcher.once('spawn', resolveSpawn);
        watcher.once('error', rejectSpawn);
      });
      watcher.unref();
      return {
        start: async () => {
          if (started || !watcher.pid) return false;
          started = true;
          const shutdownTimer = setTimeout(() => {
            server.close(() => process.exit(0));
            const forceExitTimer = setTimeout(() => {
              server.closeAllConnections();
              process.exit(1);
            }, 15_000);
            forceExitTimer.unref();
          }, 1_000);
          shutdownTimer.unref();
          return true;
        },
        cancel: () => {
          if (!started && watcher.pid) watcher.kill();
        },
      };
    },
    scheduleUpdate: async ({ archivePath, version, sha256, signature, publicKey, commandId }) => {
      if (process.platform !== 'win32') return false;
      let started = false;
      const installerPath = fileURLToPath(new URL('./install-update.ps1', import.meta.url));
      const installerInfo = await stat(installerPath);
      if (!installerInfo.isFile()) throw new Error('Station update installer is not a file.');
      const updatesDir = join(dataDir, 'updates');
      await mkdir(updatesDir, { recursive: true });
      const updateResultPath = join(dataDir, 'updates', 'pending-result.json');
      const launchLogPath = join(updatesDir, `install-launch-${commandId}.log`);
      const logDescriptor = openSync(launchLogPath, 'a');
      writeSync(logDescriptor, `${new Date().toISOString()} Starting update installer for ${version}.\n`);
      let installer;
      try {
        installer = spawn('powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-WindowStyle', 'Hidden',
          '-File', installerPath,
          '-ProjectRoot', rootDir,
          '-ArchivePath', archivePath,
          '-ExpectedSha256', sha256,
          '-Signature', signature,
          '-PublicKey', publicKey,
          '-Version', version,
          '-CommandId', commandId,
          '-ParentProcessId', String(process.pid),
          '-UpdateResultPath', updateResultPath,
        ], {
          detached: true,
          stdio: ['ignore', logDescriptor, logDescriptor],
          windowsHide: true,
        });
        await new Promise((resolveSpawn, rejectSpawn) => {
          installer.once('spawn', resolveSpawn);
          installer.once('error', rejectSpawn);
        });
      } catch (error) {
        writeSync(logDescriptor, `${new Date().toISOString()} Could not start installer process: ${error.message}\n`);
        closeSync(logDescriptor);
        throw error;
      }
      closeSync(logDescriptor);
      let exitInfo = null;
      let resolveExit;
      const installerExited = new Promise((resolve) => { resolveExit = resolve; });
      installer.once('exit', (code, signal) => {
        exitInfo = { code, signal };
        void appendFile(launchLogPath, `${new Date().toISOString()} Installer process exited early (code=${code}, signal=${signal}).\n`)
          .catch((error) => console.error(`Could not record update installer exit (${error.message}).`));
        resolveExit(exitInfo);
      });
      installer.unref();
      return {
        start: async () => {
          if (started || !installer.pid) return false;
          const aliveAfterStartup = await Promise.race([
            installerExited.then(() => false),
            new Promise((resolve) => setTimeout(() => resolve(true), 1_000)),
          ]);
          if (!aliveAfterStartup || exitInfo) return false;
          started = true;
          const shutdownTimer = setTimeout(() => {
            server.close(() => process.exit(0));
            const forceExitTimer = setTimeout(() => {
              server.closeAllConnections();
              process.exit(1);
            }, 15_000);
            forceExitTimer.unref();
          }, 1_000);
          shutdownTimer.unref();
          return true;
        },
        cancel: () => {
          if (!started && installer.pid) installer.kill();
        },
      };
    },
    updatePublicKey: process.env.CENTRAL_UPDATE_PUBLIC_KEY || '',
    dataDir,
  });
  if (stationReporter) server.on('close', () => stationReporter.stop());
});
