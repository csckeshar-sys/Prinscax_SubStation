import assert from 'node:assert/strict';
import test from 'node:test';
import { apiUrl, makePairing, parsePairing } from './pairing.ts';

const session = 'a'.repeat(32);
const token = 'b'.repeat(43);

test('pairs upload and download sessions on a private IPv4 station', () => {
  for (const [kind, path] of [['upload', `/upload/${session}`], ['download', `/scan-transfer/${token}`]]) {
    const url = `http://192.168.1.20:3001${path}?lang=en`;
    assert.deepEqual(parsePairing(makePairing('Guest', 'test-password', url, kind)), {
      version: 1, ssid: 'Guest', password: 'test-password', url, kind,
    });
    assert.equal(apiUrl(parsePairing(makePairing('Guest', 'test-password', url, kind))),
      `http://192.168.1.20:3001/api/${kind === 'upload' ? 'intake/sessions' : 'scan-transfers'}/${kind === 'upload' ? session : token}`);
  }
});

test('rejects external, mismatched and malformed station links', () => {
  for (const url of [
    `http://example.com/upload/${session}`,
    `http://127.0.0.1/upload/${session}`,
    `http://192.168.1.20/api/station/wifi`,
    `http://192.168.1.20/scan-transfer/${token}`,
    `http://user:password@192.168.1.20/upload/${session}`,
    `http://192.168.1.20/upload/${session}?next=external`,
    `http://192.168.1.20:99999/upload/${session}`,
    `http://192.168.001.20/upload/${session}`,
  ]) {
    assert.throws(() => makePairing('Guest', 'test-password', url, 'upload'));
  }
  assert.throws(() => parsePairing('prinscax-demo:{'));
  assert.throws(() => makePairing('Guest', 'short', `http://192.168.1.20/upload/${session}`, 'upload'));
});
