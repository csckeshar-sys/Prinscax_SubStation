import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { calculateQuote, defaultPricing, PricingError, readStoredPricing, validatePricing } from './pricing.mjs';

const file = { id: 'file-1', mimeType: 'application/pdf', pages: 5, pagesChecked: true };
const settings = { fileId: file.id, colorMode: 'bw', orientation: 'portrait', copies: 1, pageRange: '', duplex: false };

function pngChunk(name, data) {
  const type = Buffer.from(name);
  const payload = Buffer.concat([type, data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, payload, checksum]);
}

function makePng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((2 * 3 + 1) * 2, 200);
  pixels[0] = 0;
  pixels[7] = 0;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('quotes use verified page counts, unique selected pages, and integer paise', () => {
  const quote = calculateQuote({ files: [file] }, defaultPricing, [{ ...settings, colorMode: 'color', copies: 2, duplex: true, pageRange: '1-3, 3, 5' }], 'print', true);
  assert.equal(quote.amountPaise, 800);
  assert.equal(quote.files[0].pageRange, '1-3,3,5');
  assert.throws(() => calculateQuote({ files: [{ ...file, pages: null }] }, defaultPricing, [settings], 'print', false), (error) => error instanceof PricingError && error.code === 'page-count-unavailable');
  assert.throws(() => calculateQuote({ files: [{ ...file, pagesChecked: false }] }, defaultPricing, [settings], 'print', false), (error) => error.code === 'page-count-pending');
  assert.throws(() => calculateQuote({ files: [file] }, defaultPricing, [{ ...settings, pageRange: '1-6' }], 'print', false), (error) => error.code === 'page-range-invalid');
  assert.equal(calculateQuote({ files: [file] }, { ...defaultPricing, scanPaise: 450 }, [settings], 'phone-transfer', false).amountPaise, 2250);
  assert.throws(() => calculateQuote({ files: [file] }, defaultPricing, [{ ...settings, copies: 2 }], 'phone-transfer', false), (error) => error.code === 'invalid-quote');
  assert.throws(() => validatePricing({ bwPaise: -1, colorPaise: 800, duplexPaise: 100, scanPaise: 200 }), (error) => error.code === 'invalid-pricing');
  assert.throws(() => validatePricing({ bwPaise: 200, colorPaise: 800, duplexPaise: 100 }), (error) => error.code === 'invalid-pricing');
});

test('two-sided pricing uses the configured page rate directly', () => {
  const quote = calculateQuote(
    { files: [file] },
    { ...defaultPricing, duplexPaise: 300 },
    [{ ...settings, duplex: true }],
    'print',
    true,
  );

  assert.equal(quote.amountPaise, 1500);
  assert.deepEqual(readStoredPricing({ bwPaise: 200, colorPaise: 800, duplexDiscountPaise: 250, scanPaise: 200 }), {
    bwPaise: 200,
    colorPaise: 800,
    duplexPaise: 250,
    scanPaise: 200,
  });
});

async function unusedPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer(dataDir, port) {
  const mockGateway = `
    let amount = 0;
    let uncertainWalletJobReference = '';
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url === 'http://127.0.0.1:8780/api/station/wallet/status') {
        return new Response(JSON.stringify({ enabled: true }), { status: 200 });
      }
      if (url === 'http://127.0.0.1:8780/api/station/wallet/debit') {
        const request = JSON.parse(options.body);
        if (request.institutionCode === 'COLLEGE-A'
          && request.departmentCode === 'CSE' && request.studentId === 'STU-001'
          && request.pin === '123456') {
          return new Response(JSON.stringify({
            status: 'paid',
            transactionId: 'student-transaction-123456789012',
            amountPaise: request.amountPaise,
            balancePaise: 50000 - request.amountPaise,
            jobReference: request.jobReference,
          }), { status: 200 });
        }
        if (request.walletId === 'PSX-000000000000') {
          return new Response(JSON.stringify({ error: 'wallet-disabled' }), { status: 503 });
        }
        if (request.walletId === 'PSX-FFFFFFFFFFFF' && !uncertainWalletJobReference) {
          uncertainWalletJobReference = request.jobReference;
          return new Response(JSON.stringify({ error: 'wallet-central-unavailable' }), { status: 503 });
        }
        if (request.pin === '000000') {
          return new Response(JSON.stringify({ error: 'wallet-id-or-pin-invalid' }), { status: 401 });
        }
        if (request.walletId === 'PSX-FFFFFFFFFFFF' && request.jobReference !== uncertainWalletJobReference) {
          return new Response(JSON.stringify({ error: 'wallet-payment-already-created' }), { status: 409 });
        }
        return new Response(JSON.stringify({
          status: 'paid',
          transactionId: 'c38a14a9-e8d6-4d7f-9ada-daa39b5d1145',
          amountPaise: request.amountPaise,
          balancePaise: 50000 - request.amountPaise,
          jobReference: request.jobReference,
        }), { status: 200 });
      }
      if (url === 'https://api.razorpay.com/v1/payments/qr_codes' && options?.method === 'POST') {
        amount = JSON.parse(options.body).payment_amount;
        return new Response(JSON.stringify({ id: 'test-qr', image_url: 'https://rzp.io/test' }), { status: 200 });
      }
      if (url.startsWith('https://api.razorpay.com/v1/payments/qr_codes/')) {
        return new Response(JSON.stringify({ items: [{ id: 'test-payment', status: 'captured', captured: true, currency: 'INR', amount, amount_refunded: 0 }] }), { status: 200 });
      }
      throw new Error('Unexpected external request in test');
    };
  `;
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mockGateway)}`, 'server/index.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), API_HOST: '127.0.0.1', PRINTDESK_DATA_DIR: dataDir, CUSTOMER_RECORDS_DIR: '', PRINTDESK_PUBLIC_URL: '', STATION_ID: 'pricing-test', PRICE_CONTROL_PIN: '76543210', ENABLE_CASH_PAYMENTS: 'true', RAZORPAY_KEY_ID: 'test', RAZORPAY_KEY_SECRET: 'test', WALLET_API_URL: 'http://127.0.0.1:8780', WALLET_STATION_TOKEN: 'station-test-token-123456789012345678901234' },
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

function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of secret) bits += alphabet.indexOf(character).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('station image adjustments replace and persist the stored image', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-image-adjustment-test-'));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  let child;
  try {
    child = await startServer(dataDir, port);
    const session = await (await fetch(`${base}/api/intake/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerPhone: '9876543210' }),
    })).json();
    const imagePath = `/api/intake/sessions/${session.sessionId}/files`;
    const original = Buffer.from('89504e470d0a1a0a01020304', 'hex');
    const upload = await fetch(`${base}${imagePath}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'id-card.png' },
      body: original,
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();

    const adjusted = Buffer.from('89504e470d0a1a0a05060708', 'hex');
    const replace = await fetch(`${base}${imagePath}/${uploaded.file.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: adjusted,
    });
    assert.equal(replace.status, 200);
    assert.deepEqual((await replace.json()).file, {
      id: uploaded.file.id,
      name: 'id-card.png',
      size: adjusted.length,
      mimeType: 'image/png',
    });

    await stopServer(child);
    child = await startServer(dataDir, port);
    const saved = await fetch(`${base}${imagePath}/${uploaded.file.id}`);
    assert.equal(saved.status, 200);
    assert.deepEqual(Buffer.from(await saved.arrayBuffer()), adjusted);
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('prepares image uploads as PDFs before payment and preserves uploaded PDFs', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-prepare-pdfs-test-'));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  let child;
  try {
    child = await startServer(dataDir, port);
    const sessionResponse = await fetch(`${base}/api/intake/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerPhone: '9876543210' }),
    });
    const session = await sessionResponse.json();
    const filesPath = `/api/intake/sessions/${session.sessionId}/files`;
    const imageBytes = makePng();
    const imageUpload = await fetch(`${base}${filesPath}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'Ayudha Pooja Festive Greetings Banner.png' },
      body: imageBytes,
    });
    const uploadedImage = await imageUpload.json();
    assert.equal(imageUpload.status, 201);

    const pdfDocument = await PDFDocument.create();
    pdfDocument.addPage([300, 450]).drawRectangle({ x: 10, y: 10, width: 20, height: 30 });
    const originalPdf = Buffer.from(await pdfDocument.save());
    const pdfUpload = await fetch(`${base}${filesPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-file-name': 'already.pdf.pdf' },
      body: originalPdf,
    });
    const uploadedPdf = await pdfUpload.json();
    assert.equal(pdfUpload.status, 201);

    const conversion = await fetch(`${base}/api/intake/sessions/${session.sessionId}/prepare-pdfs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        files: [
          { fileId: uploadedImage.file.id, orientation: 'portrait' },
          { fileId: uploadedPdf.file.id, orientation: 'portrait' },
        ],
      }),
    });
    assert.equal(conversion.status, 200);
    const preparedSession = await conversion.json();
    assert.equal(preparedSession.files[0].name, 'Ayudha Pooja Festive Greetings Banner.pdf');
    assert.equal(preparedSession.files[0].mimeType, 'application/pdf');
    assert.equal(preparedSession.files[0].pages, 1);
    assert.equal(preparedSession.files[1].name, 'already.pdf');
    assert.equal(preparedSession.files[1].mimeType, 'application/pdf');

    const storedPdf = await fetch(`${base}${preparedSession.files[1].url}`);
    assert.deepEqual(Buffer.from(await storedPdf.arrayBuffer()), originalPdf);
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('pricing is PIN-protected, persists, and locks server-calculated payment settings', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-pricing-test-'));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const put = (path, body) => fetch(`${base}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let child;
  try {
    child = await startServer(dataDir, port);
    assert.deepEqual(await (await fetch(`${base}/api/station/pricing`)).json(), defaultPricing);
    const changed = { bwPaise: 350, colorPaise: 925, duplexPaise: 250, scanPaise: 400 };
    assert.equal((await put('/api/station/pricing', { pin: '0000', pricing: changed })).status, 401);
    assert.deepEqual(await (await fetch(`${base}/api/station/pricing`)).json(), defaultPricing);
    assert.equal((await put('/api/station/pricing', { pin: '76543210', pricing: { ...changed, bwPaise: -1 } })).status, 400);
    assert.deepEqual(await (await put('/api/station/pricing', { pin: '76543210', pricing: changed })).json(), changed);
    await stopServer(child);
    child = await startServer(dataDir, port);
    assert.deepEqual(await (await fetch(`${base}/api/station/pricing`)).json(), changed);

    const setup = await (await fetch(`${base}/api/operator/totp/setup`)).json();
    const secret = new URL(setup.setupUri).searchParams.get('secret');
    assert.equal((await post('/api/operator/totp/confirm', { code: totp(secret) })).status, 200);

    const makeSession = async () => {
      const session = await (await post('/api/intake/sessions', { customerPhone: '9876543210' })).json();
      const pdf = await PDFDocument.create();
      pdf.addPage();
      pdf.addPage();
      const upload = await fetch(`${base}/api/intake/sessions/${session.sessionId}/files`, {
        method: 'POST', headers: { 'content-type': 'application/pdf', 'x-file-name': 'test.pdf' }, body: await pdf.save(),
      });

      assert.equal(upload.status, 201);
      const uploaded = await upload.json();
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const status = await (await fetch(`${base}/api/intake/sessions/${session.sessionId}`)).json();
        if (status.files[0]?.pagesChecked) {
          assert.equal(status.files[0].pages, 2);
          return { sessionId: session.sessionId, files: [{ ...settings, fileId: uploaded.file.id }] };
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Page counting did not finish.');
    };

    const job = await makeSession();
    const request = { ...job, purpose: 'print', amountPaise: 200 };
    const mismatch = await post('/api/payments/qr', request);
    assert.equal(mismatch.status, 409);
    assert.equal((await mismatch.json()).error, 'pricing-changed');
    const payment = await post('/api/payments/qr', { ...request, amountPaise: 700 });
    assert.equal(payment.status, 201);
    assert.equal((await payment.json()).amountPaise, 700);
    assert.equal((await put('/api/station/pricing', { pin: '76543210', pricing: { ...changed, bwPaise: 500 } })).status, 200);
    assert.equal((await post('/api/payments/qr', { ...request, amountPaise: 700 })).status, 200);
    assert.equal((await post('/api/payments/qr', { ...request, amountPaise: 1000 })).status, 409);
    const reopen = await post(`/api/intake/sessions/${job.sessionId}/reopen`, {});
    assert.equal(reopen.status, 409);
    const confirmedUpi = await (await fetch(`${base}/api/intake/sessions/${job.sessionId}/payment`)).json();
    assert.equal(confirmedUpi.status, 'paid');
    const alteredUpiPrint = await post('/api/print/jobs', { sessionId: job.sessionId, files: [{ ...job.files[0], copies: 2 }] });
    assert.equal((await alteredUpiPrint.json()).error, 'paid-options-changed');

    const phoneJob = await makeSession();
    const phoneMismatch = await post('/api/payments/qr', { ...phoneJob, purpose: 'phone-transfer', amountPaise: 1000 });
    assert.equal(phoneMismatch.status, 409);
    assert.equal((await phoneMismatch.json()).error, 'pricing-changed');
    const phonePayment = await post('/api/payments/qr', { ...phoneJob, purpose: 'phone-transfer', amountPaise: 800 });
    assert.equal(phonePayment.status, 201);
    assert.equal((await phonePayment.json()).amountPaise, 800);
    assert.equal((await (await fetch(`${base}/api/intake/sessions/${phoneJob.sessionId}/payment`)).json()).status, 'paid');
    const phonePrint = await post('/api/print/jobs', phoneJob);
    assert.equal((await phonePrint.json()).error, 'pricing-quote-unavailable');

    const cashJob = await makeSession();
    const cashRequest = { ...cashJob, purpose: 'print', amountPaise: 1000 };
    const cashInvalid = await post('/api/payments/cash/confirm', { ...cashRequest, amountPaise: 200 }, { 'x-printdesk-operator-code': totp(secret) });
    assert.equal((await cashInvalid.json()).error, 'pricing-changed');
    // Setup consumed this 30-second TOTP; use the next step so the single-use check remains active.
    const wait = 30_000 - (Date.now() % 30_000) + 100;
    await new Promise((resolve) => setTimeout(resolve, wait));
    const cash = await post('/api/payments/cash/confirm', cashRequest, { 'x-printdesk-operator-code': totp(secret) });
    assert.equal(cash.status, 201);
    assert.equal((await cash.json()).amountPaise, 1000);
    const changedPrint = await post('/api/print/jobs', { sessionId: cashJob.sessionId, files: [{ ...cashJob.files[0], copies: 2 }] });
    assert.equal(changedPrint.status, 409);
    assert.equal((await changedPrint.json()).error, 'paid-options-changed');
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('station wallet payments require central availability, print-only quotes, and a valid PIN', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-wallet-station-test-'));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const post = (path, body) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let child;
  try {
    child = await startServer(dataDir, port);
    const status = await fetch(`${base}/api/wallet/status`);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).available, true);

    const session = await (await post('/api/intake/sessions', { customerPhone: '9876543210' })).json();
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    const upload = await fetch(`${base}/api/intake/sessions/${session.sessionId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-file-name': 'wallet-test.pdf' },
      body: await pdf.save(),
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const current = await (await fetch(`${base}/api/intake/sessions/${session.sessionId}`)).json();
      if (current.files[0]?.pagesChecked) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const quote = {
      sessionId: session.sessionId,
      purpose: 'print',
      amountPaise: 400,
      files: [{ ...settings, fileId: uploaded.file.id }],
    };
    const badPin = await post(`/api/intake/sessions/${session.sessionId}/wallet-payment`, {
      ...quote,
      walletId: 'PSX-0123456789AB',
      pin: '000000',
    });
    assert.equal(badPin.status, 401);

    const uncertain = await post(`/api/intake/sessions/${session.sessionId}/wallet-payment`, {
      ...quote,
      walletId: 'PSX-FFFFFFFFFFFF',
      pin: '123456',
    });
    assert.equal(uncertain.status, 503);

    const failedRetry = await post(`/api/intake/sessions/${session.sessionId}/wallet-payment`, {
      ...quote,
      walletId: 'PSX-FFFFFFFFFFFF',
      pin: '000000',
    });
    assert.equal(failedRetry.status, 409);
    assert.equal((await failedRetry.json()).error, 'wallet-payment-pending-reconciliation');

    const paid = await post(`/api/intake/sessions/${session.sessionId}/wallet-payment`, {
      ...quote,
      walletId: 'PSX-FFFFFFFFFFFF',
      pin: '123456',
    });
    assert.equal(paid.status, 200);
    const paidResult = await paid.json();
    assert.equal(paidResult.method, 'wallet');
    assert.equal(paidResult.status, 'paid');
    assert.equal(paidResult.amountPaise, 400);
    assert.equal(paidResult.walletBalancePaise, 49_600);
    const savedPayment = await fetch(`${base}/api/intake/sessions/${session.sessionId}/payment`);
    assert.equal(savedPayment.status, 200);
    assert.equal((await savedPayment.json()).method, 'wallet');

    const phoneSession = await (await post('/api/intake/sessions', { customerPhone: '9876543210' })).json();
    const phonePdf = await PDFDocument.create();
    phonePdf.addPage();
    const phoneUpload = await fetch(`${base}/api/intake/sessions/${phoneSession.sessionId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-file-name': 'phone-wallet-test.pdf' },
      body: await phonePdf.save(),
    });
    const phoneFile = await phoneUpload.json();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const current = await (await fetch(`${base}/api/intake/sessions/${phoneSession.sessionId}`)).json();
      if (current.files[0]?.pagesChecked) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const phonePayment = await post(`/api/intake/sessions/${phoneSession.sessionId}/wallet-payment`, {
      sessionId: phoneSession.sessionId,
      purpose: 'phone-transfer',
      amountPaise: 200,
      files: [{ ...settings, fileId: phoneFile.file.id }],
      walletId: 'PSX-0123456789AB',
      pin: '123456',
    });
    assert.equal(phonePayment.status, 400);
    assert.equal((await phonePayment.json()).error, 'wallet-print-only');

    const studentSession = await (await post('/api/intake/sessions', { customerPhone: '9876543210' })).json();
    const studentPdf = await PDFDocument.create();
    studentPdf.addPage();
    const studentUpload = await fetch(`${base}/api/intake/sessions/${studentSession.sessionId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-file-name': 'student-wallet-test.pdf' },
      body: await studentPdf.save(),
    });
    const studentFile = await studentUpload.json();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const current = await (await fetch(`${base}/api/intake/sessions/${studentSession.sessionId}`)).json();
      if (current.files[0]?.pagesChecked) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const studentPayment = await post(`/api/intake/sessions/${studentSession.sessionId}/wallet-payment`, {
      sessionId: studentSession.sessionId,
      purpose: 'print',
      amountPaise: 200,
      files: [{ ...settings, fileId: studentFile.file.id }],
      institutionCode: 'COLLEGE-A',
      departmentCode: 'CSE',
      studentId: 'STU-001',
      pin: '123456',
    });
    assert.equal(studentPayment.status, 200);
    assert.equal((await studentPayment.json()).walletBalancePaise, 49_800);
  } finally {
    if (child) await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});
