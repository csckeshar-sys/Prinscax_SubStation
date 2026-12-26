import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWalletServer } from '../wallet/index.mjs';

async function availablePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForStation(baseUrl, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Station API exited with code ${child.exitCode}.`);
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error('Station API did not become available.');
}

test('institutional documents attach to the active station print session', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'prinscax-institution-station-test-'));
  const libraryRoot = join(dataDir, 'institutional-documents');
  const stationPort = await availablePort();
  const stationToken = 'institution-station-test-token-123456789';
  const adminToken = 'institution-admin-test-token-123456789';
  await mkdir(join(libraryRoot, 'COLLEGE-A', 'CSE'), { recursive: true });
  await writeFile(join(libraryRoot, 'COLLEGE-A', 'CSE', 'syllabus.pdf'), '%PDF-1.7\nstation-test');

  const central = await createWalletServer({
    dbPath: join(dataDir, 'wallet.sqlite'),
    walletEnabled: true,
    otpEnabled: false,
    adminToken,
    stationTokens: { 'institution-test-station': stationToken },
    institutionalDocumentsEnabled: true,
    institutionalDocumentsRoot: libraryRoot,
  });
  central.listen(0, '127.0.0.1');
  await once(central, 'listening');
  const centralUrl = `http://127.0.0.1:${central.address().port}`;
  const stationUrl = `http://127.0.0.1:${stationPort}`;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      API_HOST: '127.0.0.1',
      PORT: String(stationPort),
      STATION_ID: 'institution-test-station',
      PRINTDESK_DATA_DIR: join(dataDir, 'station-data'),
      PRINTDESK_PUBLIC_URL: stationUrl,
      WALLET_API_URL: centralUrl,
      WALLET_STATION_TOKEN: stationToken,
      CENTRAL_URL: '',
      CENTRAL_STATION_TOKEN: '',
    },
    stdio: 'ignore',
  });

  try {
    const roster = await fetch(`${centralUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ students: [{
        institutionCode: 'COLLEGE-A',
        institutionName: 'College A',
        departmentCode: 'CSE',
        departmentName: 'Computer Science',
        studentId: 'STU-001',
        studentName: 'Test Student',
        status: 'active',
      }] }),
    });
    assert.equal(roster.status, 200);
    const registration = await fetch(`${centralUrl}/api/wallet/student/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        institutionCode: 'COLLEGE-A',
        departmentCode: 'CSE',
        studentId: 'STU-001',
        password: 'student-password',
        confirmPassword: 'student-password',
        pin: '123456',
      }),
    });
    assert.equal(registration.status, 201);
    await waitForStation(stationUrl, child);

    const createSession = await fetch(`${stationUrl}/api/intake/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerPhone: '9876543210' }),
    });
    assert.equal(createSession.status, 201);
    const { sessionId } = await createSession.json();

    const login = await fetch(`${stationUrl}/api/station/institutional-documents/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, studentId: 'STU-001', password: 'student-password' }),
    });
    assert.equal(login.status, 200);
    const catalogResponse = await fetch(`${stationUrl}/api/station/institutional-documents/catalog?sessionId=${sessionId}`);
    assert.equal(catalogResponse.status, 200);
    const catalog = await catalogResponse.json();
    assert.equal(catalog.documents.length, 1);
    assert.equal(catalog.documents[0].name, 'syllabus.pdf');

    const traversalAttempt = await fetch(`${stationUrl}/api/intake/sessions/${sessionId}/institutional-documents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fileIds: ['..\\COLLEGE-B\\private.pdf'] }),
    });
    assert.equal(traversalAttempt.status, 400);

    const attached = await fetch(`${stationUrl}/api/intake/sessions/${sessionId}/institutional-documents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fileIds: [catalog.documents[0].id] }),
    });
    assert.equal(attached.status, 201, JSON.stringify(await attached.clone().json()));
    const attachedResult = await attached.json();
    assert.equal(attachedResult.files.length, 1);
    assert.equal(attachedResult.files[0].source, 'institutional');

    const sessionResponse = await fetch(`${stationUrl}/api/intake/sessions/${sessionId}`);
    assert.equal(sessionResponse.status, 200);
    const session = await sessionResponse.json();
    assert.equal(session.files.length, 1);
    assert.equal(session.files[0].source, 'institutional');
    const fileResponse = await fetch(`${stationUrl}${session.files[0].url}`);
    assert.equal(fileResponse.status, 200);
    assert.match(await fileResponse.text(), /^%PDF-1\.7/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
    await new Promise((resolve, reject) => central.close((error) => error ? reject(error) : resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
});
