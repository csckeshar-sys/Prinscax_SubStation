export type StationVoiceLanguage = 'en' | 'ta';

export type StationSpeechErrorKind = 'blocked' | 'failed' | 'unavailable';

type SpeakOptions = {
  interrupt?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (kind: StationSpeechErrorKind) => void;
};

let playbackGeneration = 0;
let currentAudio: HTMLAudioElement | null = null;

export function stopStationSpeech() {
  playbackGeneration += 1;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.removeAttribute('src');
    currentAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function waitForVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return Promise.resolve([]);
  const existing = window.speechSynthesis.getVoices();
  if (existing.length) return Promise.resolve(existing);
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', finish);
      window.clearTimeout(timer);
      resolve(window.speechSynthesis.getVoices());
    };
    const timer = window.setTimeout(finish, timeoutMs);
    window.speechSynthesis.addEventListener('voiceschanged', finish);
  });
}

export function matchingVoice(voices: SpeechSynthesisVoice[], language: StationVoiceLanguage) {
  const locale = language === 'ta' ? 'ta-in' : 'en-in';
  const prefix = language === 'ta' ? 'ta' : 'en';
  const feminineVoicePattern = /female|zira|hazel|shruti|kalpana|heera|raveena|priya|veena|swara|lekha|susan/i;
  const matchingVoices = voices.filter((voice) => {
    const lang = voice.lang.toLowerCase();
    const name = voice.name.toLowerCase();
    return lang.startsWith(prefix) || (language === 'ta' && (name.includes('tamil') || name.includes('tamizh')));
  });
  if (language === 'ta') {
    const indianTamilVoices = matchingVoices.filter((voice) => voice.lang.toLowerCase().startsWith(locale));
    return indianTamilVoices.find((voice) => feminineVoicePattern.test(voice.name)) || null;
  }
  return matchingVoices.find((voice) => voice.lang.toLowerCase() === locale && feminineVoicePattern.test(voice.name))
    || matchingVoices.find((voice) => feminineVoicePattern.test(voice.name))
    || matchingVoices.find((voice) => voice.lang.toLowerCase() === locale)
    || matchingVoices[0]
    || null;
}

function speakWithBrowserVoice(text: string, language: StationVoiceLanguage, voice: SpeechSynthesisVoice | null, options: SpeakOptions, token: number) {
  return new Promise<void>((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('unavailable'));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === 'ta' ? 'ta-IN' : 'en-IN';
    utterance.rate = 0.88;
    utterance.pitch = 1.05;
    if (voice) utterance.voice = voice;
    utterance.onstart = () => {
      if (token !== playbackGeneration) return;
      options.onStart?.();
    };
    utterance.onend = () => {
      if (token !== playbackGeneration) {
        resolve();
        return;
      }
      options.onEnd?.();
      resolve();
    };
    utterance.onerror = (event) => {
      if (event.error === 'interrupted' || event.error === 'canceled' || token !== playbackGeneration) {
        resolve();
        return;
      }
      reject(new Error(event.error === 'not-allowed' ? 'blocked' : 'failed'));
    };
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  });
}

async function speakTamilFromStation(text: string, options: SpeakOptions, token: number) {
  const response = await fetch('/api/station/speech', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, language: 'ta' }),
  });
  if (token !== playbackGeneration) return;
  if (response.status === 403 || response.status === 404) throw new Error('unavailable');
  if (!response.ok) throw new Error('failed');
  const blob = await response.blob();
  if (token !== playbackGeneration) return;
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  currentAudio = audio;
  await new Promise<void>((resolve, reject) => {
    audio.onplay = () => {
      if (token !== playbackGeneration) return;
      options.onStart?.();
    };
    audio.onended = () => {
      URL.revokeObjectURL(objectUrl);
      if (currentAudio === audio) currentAudio = null;
      if (token === playbackGeneration) options.onEnd?.();
      resolve();
    };
    audio.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      if (currentAudio === audio) currentAudio = null;
      reject(new Error('failed'));
    };
    audio.play().catch((error: unknown) => {
      URL.revokeObjectURL(objectUrl);
      if (currentAudio === audio) currentAudio = null;
      const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
      reject(new Error(name === 'NotAllowedError' ? 'blocked' : 'failed'));
    });
  });
}

export async function speakStationText(text: string, language: StationVoiceLanguage, options: SpeakOptions = {}) {
  const spoken = text.replace(/\s+/g, ' ').trim();
  if (!spoken) return;
  if (options.interrupt !== false) stopStationSpeech();
  const token = playbackGeneration;

  try {
    const voices = await waitForVoices();
    if (token !== playbackGeneration) return;
    const voice = matchingVoice(voices, language);
    if (language === 'ta' && !voice) {
      await speakTamilFromStation(spoken, options, token);
      return;
    }
    if (!('speechSynthesis' in window)) throw new Error('unavailable');
    await wait(80);
    if (token !== playbackGeneration) return;
    await speakWithBrowserVoice(spoken, language, voice, options, token);
  } catch (error) {
    if (token !== playbackGeneration) return;
    const kind = error instanceof Error && (error.message === 'blocked' || error.message === 'unavailable')
      ? error.message
      : 'failed';
    options.onError?.(kind);
  }
}
