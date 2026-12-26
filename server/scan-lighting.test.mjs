import assert from 'node:assert/strict';
import test from 'node:test';
import { createScanLightingController } from './scan-lighting.mjs';

test('scan lighting controller runs configured on/off commands', async () => {
  const commands = [];
  const controller = createScanLightingController({
    enabled: true,
    controlScript: 'relay-control.ps1',
    runControl: async (script, state) => commands.push([script, state]),
  });

  assert.deepEqual(await controller.setActive(true), { enabled: true, active: true });
  assert.deepEqual(await controller.setActive(false), { enabled: true, active: false });
  assert.deepEqual(commands, [
    ['relay-control.ps1', 'on'],
    ['relay-control.ps1', 'off'],
  ]);
});

test('scan lighting controller remains disabled without a control script', async () => {
  const controller = createScanLightingController({
    enabled: false,
    controlScript: '',
    runControl: async () => assert.fail('disabled lighting should not run a command'),
  });

  assert.deepEqual(await controller.setActive(true), { enabled: false, active: false });
  assert.deepEqual(controller.status(), { enabled: false, active: false });
});

test('scan lighting controller preserves the last state after command failure', async () => {
  const controller = createScanLightingController({
    enabled: true,
    controlScript: 'relay-control.ps1',
    runControl: async (_script, state) => {
      if (state === 'off') throw new Error('relay unavailable');
    },
  });

  await controller.setActive(true);
  await assert.rejects(controller.setActive(false), /relay unavailable/);
  assert.deepEqual(controller.status(), { enabled: true, active: true });
});
