import { spawn } from 'node:child_process';

const [pidText, argsText, workingDirectory] = process.argv.slice(2);
const targetPid = Number(pidText);
if (!Number.isSafeInteger(targetPid) || targetPid <= 0 || !workingDirectory) {
  throw new Error('Invalid station restart watcher arguments.');
}

let launchArgs;
try {
  launchArgs = JSON.parse(argsText);
} catch {
  throw new Error('Invalid station restart launch arguments.');
}
if (!Array.isArray(launchArgs) || launchArgs.some((value) => typeof value !== 'string')) {
  throw new Error('Invalid station restart launch arguments.');
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

while (true) {
  try {
    process.kill(targetPid, 0);
    await delay(500);
  } catch (error) {
    if (error.code === 'EPERM') {
      await delay(500);
      continue;
    }
    if (error.code !== 'ESRCH') throw error;
    break;
  }
}

const child = spawn(process.execPath, launchArgs, {
  cwd: workingDirectory,
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});
child.unref();
