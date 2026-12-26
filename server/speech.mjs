import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const powershell = process.env.SystemRoot
  ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : 'powershell.exe';

export class SpeechError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function normalizeSpeechText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function chunkSpeechText(text, max = 160) {
  const normalized = normalizeSpeechText(text);
  if (!normalized) return [];
  if (normalized.length <= max) return [normalized];
  const chunks = [];
  let remaining = normalized;
  while (remaining.length) {
    if (remaining.length <= max) {
      chunks.push(remaining);
      break;
    }
    const window = remaining.slice(0, max);
    const breakAt = Math.max(
      window.lastIndexOf('।'),
      window.lastIndexOf('.'),
      window.lastIndexOf('!'),
      window.lastIndexOf('?'),
      window.lastIndexOf(','),
      window.lastIndexOf(' '),
    );
    const cut = breakAt >= Math.floor(max * 0.4) ? breakAt + 1 : max;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  return chunks.filter(Boolean);
}

export function validateSpeechRequest(payload) {
  if (!payload || typeof payload !== 'object') throw new SpeechError('invalid-speech');
  const language = payload.language;
  const text = normalizeSpeechText(payload.text);
  if (language !== 'ta') throw new SpeechError('invalid-speech-language');
  if (!text || text.length > 400) throw new SpeechError('invalid-speech-text');
  return { language, text };
}

let cachedTamilVoiceName;
const speechCache = new Map();

function powershellArgs(command) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command];
}

export function selectTamilIndiaVoice(voices) {
  const tamilIndiaVoices = voices.filter((voice) => voice.culture.toLowerCase() === 'ta-in');
  const feminineVoicePattern = /female|shruti|kalpana|heera|raveena|priya|veena|swara|lekha/i;
  return tamilIndiaVoices.find((voice) => feminineVoicePattern.test(voice.name))
    ?.name
    || tamilIndiaVoices[0]?.name
    || null;
}

async function tamilWindowsVoiceName() {
  if (cachedTamilVoiceName !== undefined) return cachedTamilVoiceName;
  try {
    const { stdout } = await execFileAsync(powershell, powershellArgs(`
Add-Type -AssemblyName System.Speech
$synthesizer = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synthesizer.GetInstalledVoices() | ForEach-Object {
  $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name
}
`), { windowsHide: true, timeout: 8000 });
    const voices = String(stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      .map((line) => {
        const separator = line.lastIndexOf('|');
        return separator === -1 ? null : { name: line.slice(0, separator), culture: line.slice(separator + 1).toLowerCase() };
      })
      .filter((voice) => voice && voice.name);
    cachedTamilVoiceName = selectTamilIndiaVoice(voices);
  } catch {
    cachedTamilVoiceName = null;
  }
  return cachedTamilVoiceName;
}

async function synthesizeWithWindows(text, voiceName) {
  const directory = await mkdtemp(join(tmpdir(), 'prinscax-speech-'));
  const scriptPath = join(directory, 'speak.ps1');
  const outputPath = join(directory, 'speech.wav');
  const script = `
Add-Type -AssemblyName System.Speech
$synthesizer = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synthesizer.SelectVoice(${JSON.stringify(voiceName)})
$synthesizer.SetOutputToWaveFile(${JSON.stringify(outputPath)})
$synthesizer.Speak([System.IO.File]::ReadAllText(${JSON.stringify(join(directory, 'text.txt'))}, [System.Text.Encoding]::UTF8))
$synthesizer.Dispose()
`;
  try {
    await writeFile(join(directory, 'text.txt'), text, 'utf8');
    await writeFile(scriptPath, script, 'utf8');
    await execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
      windowsHide: true,
      timeout: 20000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function synthesizeTamilOnline(text) {
  const chunks = chunkSpeechText(text);
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=ta&q=${encodeURIComponent(chunk)}`;
    const response = await fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrinScaX-Station',
        accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
      },
    });
    if (!response.ok) throw new SpeechError('tamil-voice-unavailable', 503);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 32) throw new SpeechError('tamil-voice-unavailable', 503);
    buffers.push(buffer);
  }
  return Buffer.concat(buffers);
}

export async function synthesizeSpeech(payload) {
  const { text } = validateSpeechRequest(payload);
  const cacheKey = createHash('sha256').update(`ta:${text}`).digest('hex');
  const cached = speechCache.get(cacheKey);
  if (cached) return cached;

  const voiceName = await tamilWindowsVoiceName();
  let result;
  if (voiceName) {
    result = { mimeType: 'audio/wav', buffer: await synthesizeWithWindows(text, voiceName) };
  } else {
    result = { mimeType: 'audio/mpeg', buffer: await synthesizeTamilOnline(text) };
  }
  speechCache.set(cacheKey, result);
  if (speechCache.size > 40) speechCache.delete(speechCache.keys().next().value);
  return result;
}
