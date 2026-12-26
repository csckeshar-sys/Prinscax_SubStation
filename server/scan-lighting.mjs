import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runControlScript(controlScript, state) {
  const args = extname(controlScript).toLowerCase() === '.ps1'
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', controlScript, state]
    : [state];
  const command = extname(controlScript).toLowerCase() === '.ps1'
    ? 'powershell.exe'
    : controlScript;
  await execFileAsync(command, args, {
    timeout: 5_000,
    windowsHide: true,
  });
}

export function createScanLightingController({
  enabled,
  controlScript,
  runControl = runControlScript,
}) {
  let active = false;
  let operation = Promise.resolve();

  const setActive = (nextActive) => {
    operation = operation.catch(() => {}).then(async () => {
      if (!enabled) return { enabled: false, active: false };
      if (!controlScript) throw new Error('SCAN_LIGHT_CONTROL_SCRIPT is not configured.');
      await runControl(controlScript, nextActive ? 'on' : 'off');
      active = nextActive;
      return { enabled: true, active };
    });
    return operation;
  };

  return {
    setActive,
    status: () => ({ enabled, active }),
  };
}
