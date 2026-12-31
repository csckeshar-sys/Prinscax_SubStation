import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Camera,
  Check,
  ChevronDown,
  CircleAlert,
  FileText,
  FolderOpen,
  HardDrive,
  IndianRupee,
  Keyboard,
  Layers2,
  LoaderCircle,
  Mic,
  MicOff,
  Minus,
  Plus,
  Printer,
  QrCode,
  RectangleHorizontal,
  RectangleVertical,
  Search,
  RotateCcw,
  RotateCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Volume2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { printConfig } from './print.config';
import type { InitialPrintFile } from './print-types';
import { speakStationText, stopStationSpeech } from '../home/station-speech';
import { ImageAdjustmentModal, type ImageAdjustmentFile } from './ImageAdjustment';
import { rotateImageUrl } from './image-rotation';

type Stage = 'welcome' | 'connect' | 'admin-login' | 'admin' | 'receive' | 'options' | 'payment' | 'phone-transfer' | 'print';
type AdminTab = 'pricing' | 'authenticator' | 'wifi' | 'customers' | 'voice';
type ReceiveStatus = 'waiting' | 'success' | 'failed';
type PaymentStatus = 'setup' | 'creating' | 'waiting' | 'failed' | 'paid';
type PaymentMethod = 'upi' | 'cash' | 'wallet';
type UsbFile = { path: string; name: string; size: number; type: string };
type UsbKeyboardLanguage = 'en' | 'ta';
type VoiceLanguage = 'en' | 'ta';
type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

const voiceStorageKey = 'printdesk-voice-language';
const usbEnglishKeyboardRows = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const usbTamilKeyboardRows = [
  ['அ', 'ஆ', 'இ', 'ஈ', 'உ', 'ஊ', 'எ', 'ஏ', 'ஐ'],
  ['ஒ', 'ஓ', 'ஔ', 'ஃ', 'க', 'ங', 'ச', 'ஞ', 'ட'],
  ['ண', 'த', 'ந', 'ப', 'ம', 'ய', 'ர', 'ல', 'வ'],
  ['ழ', 'ள', 'ற', 'ன', 'ஜ', 'ஷ', 'ஸ', 'ஹ', '்'],
  ['ா', 'ி', 'ீ', 'ு', 'ூ', 'ெ', 'ே', 'ை', 'ொ', 'ோ', 'ௌ'],
];
const validIndianMobileNumber = (value: string) => /^[6-9]\d{9}$/.test(value);
const readVoiceLanguage = (): VoiceLanguage => {
  try {
    const requestedLanguage = new URLSearchParams(window.location.search).get('lang');
    if (requestedLanguage === 'ta' || requestedLanguage === 'en') return requestedLanguage;
    return window.localStorage.getItem(voiceStorageKey) === 'ta' ? 'ta' : 'en';
  } catch {
    return 'en';
  }
};
const spokenText = (language: VoiceLanguage, english: string, tamil: string) => language === 'ta' ? tamil : english;

function GoogleLensIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M12 3a9 9 0 0 1 8.2 5.4H16.3A5.4 5.4 0 0 0 12 6.6 5.4 5.4 0 0 0 6.6 12H3.8A9 9 0 0 1 12 3Z" />
      <path fill="#34A853" d="M21 12a9 9 0 0 1-2.8 6.6l-2.5-2.5A5.4 5.4 0 0 0 17.4 12H21Z" />
      <path fill="#FBBC05" d="M12 21a9 9 0 0 1-8.2-5.4h3.8A5.4 5.4 0 0 0 12 17.4a5.4 5.4 0 0 0 3.7-1.5l2.5 2.5A9 9 0 0 1 12 21Z" />
      <path fill="#EA4335" d="M3.8 12A9 9 0 0 1 6.6 5.4l2.5 2.5A5.4 5.4 0 0 0 6.6 12H3.8Z" />
      <circle cx="12" cy="12" r="3.1" fill="#fff" stroke="#5F6368" strokeWidth="1.4" />
    </svg>
  );
}

function QrScanAppNote({ language, purpose }: { language: VoiceLanguage; purpose: 'print' | 'download' }) {
  const camera = (
    <span className="qr-scan-app">
      <Camera size={17} strokeWidth={2.4} aria-hidden="true" />
      {spokenText(language, 'Camera', 'கேமரா')}
    </span>
  );
  const lens = (
    <span className="qr-scan-app">
      <GoogleLensIcon size={17} />
      Lens
    </span>
  );
  const tamilLead = <>உங்கள் தொலைபேசியில் {camera} அல்லது {lens} செயலியில் இந்த QR குறியீடுகளை ஸ்கேன் செய்யுங்கள். </>;
  const englishLead = <>Scan the QR codes from your phone with the {camera} or {lens} app. </>;
  return (
    <p className="qr-scan-note" role="note">
      {language === 'ta' ? tamilLead : englishLead}
      {purpose === 'print'
        ? spokenText(language, 'It will navigate you to connect Wi-Fi and the upload page to print your document.', 'அது உங்களை Wi-Fi இணைப்புக்கும், ஆவணத்தை அச்சிட பதிவேற்றப் பக்கத்திற்கும் அழைத்துச் செல்லும்.')
        : spokenText(language, 'It will navigate you to connect Wi-Fi and the download page for your scanned documents.', 'அது உங்களை Wi-Fi இணைப்புக்கும், ஸ்கேன் ஆவணங்களைப் பதிவிறக்கும் பக்கத்திற்கும் அழைத்துச் செல்லும்.')}
    </p>
  );
}
const normalizedVoiceCommand = (text: string) => text.normalize('NFKC').toLocaleLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
const voiceCommandMatches = (text: string, phrases: string[]) => phrases.some((phrase) => text.includes(phrase));

export function VoiceControls({ language, onLanguageChange, guide, onCommand, enabled, showLanguageSelector = true, showVoiceCommands = true, showControls = true }: {
  language: VoiceLanguage;
  onLanguageChange: (language: VoiceLanguage) => void;
  guide: string;
  onCommand: (transcript: string) => string | null;
  enabled: boolean;
  showLanguageSelector?: boolean;
  showVoiceCommands?: boolean;
  showControls?: boolean;
}) {
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const narrationEnabledRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const retrySpeechRef = useRef(false);
  const speakRef = useRef<(text: string) => void>(() => undefined);
  const guideRef = useRef(guide);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState('');
  const [speechError, setSpeechError] = useState('');

  useEffect(() => () => {
    recognitionRef.current?.abort();
    stopStationSpeech();
  }, []);

  const speak = (text: string, interrupt = true) => {
    if (!enabledRef.current || !text) return;
    void speakStationText(text, language, {
      interrupt,
      onStart: () => {
        retrySpeechRef.current = false;
        setSpeechError('');
        setNotice(spokenText(language, 'Playing guidance. If you still cannot hear it, check the station volume and audio output.', 'வழிகாட்டுதல் ஒலிக்கிறது. இன்னும் கேட்கவில்லை என்றால் நிலையத்தின் ஒலி அளவு மற்றும் ஆடியோ வெளியீட்டைச் சரிபார்க்கவும்.'));
      },
      onEnd: () => setNotice(''),
      onError: (kind) => {
        retrySpeechRef.current = kind === 'blocked';
        if (kind === 'blocked') {
          setSpeechError(spokenText(language, 'The browser blocked automatic speech. Interact with the page and check its audio settings.', 'உலாவி தானியங்கி குரலைத் தடுத்தது. பக்கத்தைத் தொட்டு ஒலி அமைப்புகளைச் சரிபார்க்கவும்.'));
          return;
        }
        setSpeechError(language === 'ta'
          ? 'தமிழ் குரலுக்கு தமிழ் குரல் பொறி அல்லது நிலைய இணையம் தேவை. நிர்வாகத்தில் குரலை இயக்கி, மீண்டும் தமிழைத் தேர்ந்தெடுக்கவும்.'
          : 'Speech playback failed. Check that audio output is enabled.');
      },
    });
  };

  guideRef.current = guide;
  speakRef.current = (text) => speak(text);

  useEffect(() => {
    if (enabled) {
      narrationEnabledRef.current = true;
      speak(guide);
    } else {
      narrationEnabledRef.current = false;
      retrySpeechRef.current = false;
      recognitionRef.current?.abort();
      stopStationSpeech();
      setSpeechError('');
    }
  }, [guide, language, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const retrySpeech = () => {
      if (!retrySpeechRef.current) return;
      retrySpeechRef.current = false;
      speakRef.current(guideRef.current);
    };
    document.addEventListener('pointerdown', retrySpeech, true);
    document.addEventListener('keydown', retrySpeech, true);
    return () => {
      document.removeEventListener('pointerdown', retrySpeech, true);
      document.removeEventListener('keydown', retrySpeech, true);
    };
  }, [enabled]);

  const toggleListening = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setNotice(spokenText(language, 'Voice commands are not supported here. Try the latest Chrome browser.', 'குரல் கட்டளைகள் இந்த உலாவியில் ஆதரிக்கப்படவில்லை. புதிய Chrome உலாவியை முயற்சிக்கவும்.'));
      return;
    }
    const recognition = new Recognition();
    recognition.lang = language === 'ta' ? 'ta-IN' : 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || '';
      const response = onCommand(transcript);
      setNotice(transcript ? `${spokenText(language, 'Heard:', 'கேட்டது:')} ${transcript}` : '');
      if (response) {
        narrationEnabledRef.current = true;
        speak(response);
      }
    };
    recognition.onerror = (event) => {
      setNotice(event.error === 'not-allowed'
        ? spokenText(language, 'Microphone access is blocked. Allow it in your browser settings.', 'மைக்ரோஃபோன் அனுமதி தடுக்கப்பட்டுள்ளது. உலாவி அமைப்புகளில் அனுமதிக்கவும்.')
        : spokenText(language, 'I could not hear that. Please try again.', 'கேட்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setNotice(spokenText(language, 'Listening…', 'கேட்கிறேன்…'));
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setNotice(spokenText(language, 'Could not start the microphone. Try again.', 'மைக்ரோஃபோனைத் தொடங்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
    }
  };

  const changeLanguage = (next: VoiceLanguage) => {
    recognitionRef.current?.abort();
    setListening(false);
    onLanguageChange(next);
    setNotice('');
  };

  return <>
    {showControls && <div className="voice-controls" aria-label="Voice assistant controls">
    <strong className="voice-title">{spokenText(language, 'VOICE ASSISTANT', 'குரல் உதவியாளர்')}</strong>
    {showLanguageSelector && <label className="voice-language"><span>{spokenText(language, 'Language', 'மொழி')}</span><select value={language} onChange={(event) => changeLanguage(event.target.value as VoiceLanguage)}><option value="en">English</option><option value="ta">தமிழ்</option></select></label>}
    <button type="button" className="voice-action" onClick={() => { narrationEnabledRef.current = true; speak(guide); }} aria-label={spokenText(language, 'Listen to guidance. No microphone needed.', 'வழிகாட்டுதலைக் கேளுங்கள். மைக்ரோஃபோன் தேவையில்லை.')} title={spokenText(language, 'Listen to guidance. No microphone needed.', 'வழிகாட்டுதலைக் கேளுங்கள். மைக்ரோஃபோன் தேவையில்லை.')}><Volume2 size={17} /><span>{spokenText(language, 'Listen to guidance', 'வழிகாட்டுதலைக் கேளுங்கள்')}</span></button>
    {showVoiceCommands && <button type="button" className={`voice-action ${listening ? 'voice-listening' : ''}`} onClick={toggleListening} aria-pressed={listening} aria-label={listening ? spokenText(language, 'Stop listening', 'கேட்பதை நிறுத்து') : spokenText(language, 'Voice commands. Microphone permission may be requested.', 'குரல் கட்டளைகள். மைக்ரோஃபோன் அனுமதி கேட்கப்படலாம்.')} title={listening ? spokenText(language, 'Stop listening', 'கேட்பதை நிறுத்து') : spokenText(language, 'Voice commands. Microphone permission may be requested.', 'குரல் கட்டளைகளுக்கு மைக்ரோஃபோன் அனுமதி கேட்கப்படலாம்.')}>{listening ? <MicOff size={17} /> : <Mic size={17} />}<span>{listening ? spokenText(language, 'Listening…', 'கேட்கிறது…') : spokenText(language, 'Voice commands', 'குரல் கட்டளைகள்')}</span></button>}
    <span className="voice-permission-note">{spokenText(language, 'Listen plays audio only; microphone is used only for Voice commands.', 'வழிகாட்டுதலைக் கேட்பதற்கு மைக்ரோஃபோன் தேவையில்லை; குரல் கட்டளைகளுக்கு மட்டும் பயன்படுத்தப்படும்.')}</span>
    {notice && <span className="voice-notice" role="status">{notice}</span>}
    </div>}
    {!showControls && speechError && <p className="voice-notice" role="alert">{speechError}</p>}
  </>;
}

type PrintFile = {
  id: string;
  name: string;
  size: number;
  type: string;
  url: string;
  isImage: boolean;
  pages: number | null;
  pagesChecked: boolean;
  source: 'browser' | 'local';
};
type CustomerRecord = { id: string; phone: string; createdAt: string; photo: string | null };

const stageLabels = printConfig.stageLabels;
const escapeWifiValue = (value: string) => value.replace(/([\\;,:\"])/g, '\\$1');

const formatBytes = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const countPages = (value: string, pageCount: number) => {
  const picked = new Set<number>();
  for (const part of value.split(',')) {
    const [startText, endText] = part.trim().split('-');
    const start = Number(startText);
    const end = endText === undefined ? start : Number(endText);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    for (let page = start; page <= Math.min(end, pageCount); page += 1) picked.add(page);
  }
  return picked.size;
};

type FileSettings = {
  colorMode: 'bw' | 'color';
  orientation: 'portrait' | 'landscape';
  pageMode: 'all' | 'custom';
  pageRange: string;
  copies: number;
};
const defaultFileSettings: FileSettings = { colorMode: 'bw', orientation: 'portrait', pageMode: 'all', pageRange: '1', copies: 1 };
const pageRangePattern = /^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/;
const fileExtension = (name: string) => `.${name.split('.').pop()?.toLowerCase() || ''}`;

const pagesForFile = (settings: FileSettings, totalPages: number, problem: string) => {
  if (problem) return 0;
  return settings.pageMode === 'all' ? totalPages : countPages(settings.pageRange, totalPages);
};

const rangeProblem = (settings: FileSettings, file: PrintFile, totalPages: number) => {
  if (file.isImage || settings.pageMode !== 'custom') return '';
  const text = settings.pageRange.replace(/\s+/g, '');
  if (!pageRangePattern.test(text)) return 'Enter a valid range, such as 1-3, 6.';
  for (const part of text.split(',')) {
    const [first, last] = part.split('-');
    const start = Number(first);
    const end = last === undefined ? start : Number(last);
    if (start < 1 || end < start) return `"${part}" is not a valid page range.`;
    if (end > totalPages) return `Page ${end} doesn't exist. ${file.name} has ${totalPages} page${totalPages === 1 ? '' : 's'}. Select the correct pages to print.`;
  }
  return '';
};

type InstitutionalDocument = {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  departmentCode: string;
  departmentName: string;
  folderPath: string[];
};

type InstitutionalCatalog = {
  studentName: string;
  institutionName: string;
  departments: Array<{ code: string; name: string }>;
  documents: InstitutionalDocument[];
};

function InstitutionalDocumentsDialog({ sessionId, language, onClose, onFilesAdded }: {
  sessionId: string;
  language: VoiceLanguage;
  onClose: () => void;
  onFilesAdded: () => void;
}) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [catalog, setCatalog] = useState<InstitutionalCatalog | null>(null);
  const [departmentCode, setDepartmentCode] = useState('');
  const [folderPath, setFolderPath] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shouldLogoutOnUnmount = useRef(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/station/institutional-documents/status')
      .then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error('Institutional documents are not available on this station.');
        if (active) setAvailable(Boolean(result.enabled));
      })
      .catch(() => {
        if (active) {
          setAvailable(false);
          setError('Institutional documents are unavailable. Ask the attendant to check the central service.');
        }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
      if (!shouldLogoutOnUnmount.current) return;
      void fetch('/api/station/institutional-documents/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      }).catch((caught) => console.error('Could not close the institutional document session:', caught));
  }, [sessionId]);

  const close = () => {
      shouldLogoutOnUnmount.current = false;
    void fetch('/api/station/institutional-documents/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    }).then((response) => {
      if (!response.ok) console.error('Could not close the institutional document session.');
    }).catch((caught) => console.error('Could not close the institutional document session:', caught));
    setPassword('');
    onClose();
  };

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!sessionId || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/station/institutional-documents/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, studentId, password }),
      });
      const result = await response.json().catch(() => ({}));
      setPassword('');
      if (!response.ok) {
        throw new Error(result.error === 'student-account-locked'
          ? 'This student account is temporarily locked. Please try again later.'
          : result.error === 'student-id-not-unique'
            ? 'The Student ID is ambiguous. Ask the institution administrator to resolve it.'
            : result.error === 'session-expired'
              ? 'This print session expired. Start a new print job.'
              : result.error === 'institutional-documents-unavailable'
                ? 'The central document service is unavailable. Please try again later.'
                : 'Student ID or password is incorrect.');
      }
      shouldLogoutOnUnmount.current = true;
      const catalogResponse = await fetch(`/api/station/institutional-documents/catalog?sessionId=${encodeURIComponent(sessionId)}`);
      const nextCatalog = await catalogResponse.json().catch(() => ({}));
      if (!catalogResponse.ok) {
        throw new Error(catalogResponse.status === 401
          ? 'Your sign-in expired. Please sign in again.'
          : 'The central document service is unavailable. Please try again later.');
      }
      setCatalog(nextCatalog as InstitutionalCatalog);
      setDepartmentCode(nextCatalog.departments?.[0]?.code || '');
      setFolderPath([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not sign in to institutional documents.');
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const selectedDepartment = catalog?.departments.find((department) => department.code === departmentCode);
  const visibleDocuments = (catalog?.documents || []).filter((document) =>
    document.departmentCode === departmentCode
    && document.folderPath.length === folderPath.length
    && document.folderPath.every((part, index) => part === folderPath[index]));
  const childFolders = Array.from(new Set((catalog?.documents || [])
    .filter((document) => document.departmentCode === departmentCode
      && document.folderPath.length > folderPath.length
      && folderPath.every((part, index) => document.folderPath[index] === part))
    .map((document) => document.folderPath[folderPath.length]))).sort((a, b) => a.localeCompare(b));

  const addSelected = async () => {
    if (!selectedIds.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/institutional-documents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileIds: selectedIds }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.files) || !result.files.length) {
        throw new Error(result.error === 'institutional-document-login-required'
          ? 'Your sign-in expired. Sign in again to select documents.'
          : result.error === 'invalid-institutional-document-selection'
            ? 'The selection exceeds the remaining file limit for this print job.'
            : 'Could not add the selected documents. Please try again.');
      }
      shouldLogoutOnUnmount.current = false;
      setPassword('');
      onFilesAdded();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add the selected documents.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDocument = (id: string) => {
    setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  };
  const tx = (english: string, tamil: string) => spokenText(language, english, tamil);

  return <div className="institutional-docs-backdrop">
    <section className="institutional-docs-dialog" role="dialog" aria-modal="true" aria-labelledby="institutional-docs-title">
      <header className="institutional-docs-header">
        <div><span className="overline">{tx('STATION ONLY · CENTRAL LIBRARY', 'நிலையத்தில் மட்டும் · மைய ஆவணங்கள்')}</span><h2 id="institutional-docs-title">{tx('Institutional Documents', 'நிறுவன ஆவணங்கள்')}</h2></div>
        <button type="button" className="text-button institutional-docs-close" onClick={close} aria-label="Close institutional documents"><X size={19} /></button>
      </header>
      {available === null ? <p role="status">{tx('Checking the central document service…', 'மைய ஆவணச் சேவையைச் சரிபார்க்கிறது…')}</p>
        : !available ? <p className="institutional-docs-message" role="alert">{error || tx('The central document library is not enabled.', 'மைய ஆவண நூலகம் இயக்கப்படவில்லை.')}</p>
          : !catalog ? <form className="institutional-docs-login" onSubmit={(event) => void login(event)}>
            <p>{tx('Sign in with your existing student account. Your college is determined from your account.', 'உங்கள் மாணவர் கணக்கில் உள்நுழையவும். உங்கள் கல்லூரி கணக்கின் அடிப்படையில் தீர்மானிக்கப்படும்.')}</p>
            <label>{tx('Student ID', 'மாணவர் அடையாள எண்')}<input required autoComplete="off" maxLength={64} value={studentId} disabled={busy} onChange={(event) => { setStudentId(event.target.value); setError(''); }} /></label>
            <label>{tx('Password', 'கடவுச்சொல்')}<input required type="password" autoComplete="off" maxLength={64} value={password} disabled={busy} onChange={(event) => { setPassword(event.target.value); setError(''); }} /></label>
            {error && <p className="institutional-docs-message" role="alert">{error}</p>}
            <div className="institutional-docs-actions"><button type="submit" className="primary-button" disabled={busy || !studentId || !password}>{busy ? tx('Checking…', 'சரிபார்க்கிறது…') : tx('Sign in', 'உள்நுழை')}</button><button type="button" className="text-button" onClick={close}>{tx('Cancel', 'ரத்து')}</button></div>
          </form>
          : <>
            <div className="institutional-docs-student"><strong>{catalog.studentName}</strong><span>{catalog.institutionName}</span></div>
            <label className="institutional-docs-department">{tx('Department', 'துறை')}<select value={departmentCode} onChange={(event) => { setDepartmentCode(event.target.value); setFolderPath([]); }}>{catalog.departments.map((department) => <option key={department.code} value={department.code}>{department.name}</option>)}</select></label>
            <nav className="institutional-docs-breadcrumbs" aria-label="Document folders">
              <button type="button" onClick={() => setFolderPath([])}>{selectedDepartment?.name || tx('Department', 'துறை')}</button>
              {folderPath.map((part, index) => <span key={`${index}-${part}`}><span aria-hidden="true">/</span><button type="button" onClick={() => setFolderPath(folderPath.slice(0, index + 1))}>{part}</button></span>)}
            </nav>
            <div className="institutional-docs-list">
              {childFolders.map((folder) => <button type="button" className="institutional-docs-folder" key={folder} onClick={() => setFolderPath((current) => [...current, folder])}><FolderOpen size={17} /><strong>{folder}</strong><span aria-hidden="true">›</span></button>)}
              {visibleDocuments.map((document) => <label className="institutional-docs-file" key={document.id}>
                <input type="checkbox" checked={selectedIds.includes(document.id)} onChange={() => toggleDocument(document.id)} />
                <FileText size={17} />
                <span><strong>{document.name}</strong><small>{document.departmentName}{document.folderPath.length ? ` · ${document.folderPath.join(' / ')}` : ''} · {formatBytes(document.size)}</small></span>
              </label>)}
              {!childFolders.length && !visibleDocuments.length && <p className="institutional-docs-empty">{tx('No documents in this folder.', 'இந்தக் கோப்புறையில் ஆவணங்கள் இல்லை.')}</p>}
            </div>
            <p className="institutional-docs-note">{tx('After adding, review the document preview and print settings in Print options.', 'சேர்த்த பிறகு Print options-இல் ஆவண முன்னோட்டத்தையும் அச்சு அமைப்புகளையும் சரிபார்க்கவும்.')}</p>
            {error && <p className="institutional-docs-message" role="alert">{error}</p>}
            <div className="institutional-docs-actions"><button type="button" className="primary-button" disabled={busy || !selectedIds.length} onClick={() => void addSelected()}>{busy ? tx('Adding…', 'சேர்க்கிறது…') : `${tx('Add selected to print job', 'தேர்ந்தெடுத்தவற்றை அச்சு வேலையில் சேர்')} (${selectedIds.length})`}</button><button type="button" className="text-button" onClick={close}>{tx('Cancel', 'ரத்து')}</button></div>
          </>}
    </section>
  </div>;
}

type VoiceSettingProps = {
  voiceEnabled: boolean;
  voiceSettingAvailable: boolean;
  voiceSettingError: string;
  voiceSettingBusy: boolean;
  onSaveVoiceSetting: (enabled: boolean) => Promise<void>;
  onReloadVoiceSetting: () => Promise<void>;
};

function App({ onBackToServices, onStartNewJob, onBackToDocuments, onPaymentConfirmed, scanPhoneTransfer, onRetryScanPhoneTransfer, phoneTransferOnly = false, initialCustomerPhone, initialStage = 'welcome', initialSessionId, initialFiles, initialDuplexEnabled, initialVoiceLanguage, voiceEnabled, voiceSettingAvailable, voiceSettingError, voiceSettingBusy, onSaveVoiceSetting, onReloadVoiceSetting }: {
  onBackToServices?: () => void;
  onStartNewJob?: () => void;
  onBackToDocuments?: () => void;
  onPaymentConfirmed?: () => void;
  scanPhoneTransfer?: { status: 'idle' | 'preparing' | 'ready' | 'failed'; url: string; expiresAt: string; error: string };
  onRetryScanPhoneTransfer?: () => void;
  phoneTransferOnly?: boolean;
  initialCustomerPhone?: string;
  initialStage?: 'welcome' | 'admin' | 'options' | 'payment';
  initialSessionId?: string;
  initialFiles?: InitialPrintFile[];
  initialDuplexEnabled?: boolean;
  initialVoiceLanguage?: VoiceLanguage;
} & VoiceSettingProps) {
  const uploadMatch = window.location.pathname.match(/^\/(?:prinscax\/)?upload\/([a-zA-Z0-9_-]{24,64})\/?$/);
  return uploadMatch
    ? <CustomerUpload sessionId={uploadMatch[1]} voiceEnabled={voiceEnabled} />
    : <PrintStation onBackToServices={onBackToServices} onStartNewJob={onStartNewJob} onBackToDocuments={onBackToDocuments} onPaymentConfirmed={onPaymentConfirmed} scanPhoneTransfer={scanPhoneTransfer} onRetryScanPhoneTransfer={onRetryScanPhoneTransfer} phoneTransferOnly={phoneTransferOnly} initialCustomerPhone={initialCustomerPhone} initialStage={initialStage} initialSessionId={initialSessionId} initialFiles={initialFiles} initialDuplexEnabled={initialDuplexEnabled} initialVoiceLanguage={initialVoiceLanguage} voiceEnabled={voiceEnabled} voiceSettingAvailable={voiceSettingAvailable} voiceSettingError={voiceSettingError} voiceSettingBusy={voiceSettingBusy} onSaveVoiceSetting={onSaveVoiceSetting} onReloadVoiceSetting={onReloadVoiceSetting} />;
}

function PrintStation({ onBackToServices, onStartNewJob, onBackToDocuments, onPaymentConfirmed, scanPhoneTransfer, onRetryScanPhoneTransfer, phoneTransferOnly, initialCustomerPhone, initialStage, initialSessionId, initialFiles, initialDuplexEnabled, initialVoiceLanguage, voiceEnabled, voiceSettingAvailable, voiceSettingError, voiceSettingBusy, onSaveVoiceSetting, onReloadVoiceSetting }: {
  onBackToServices?: () => void;
  onStartNewJob?: () => void;
  onBackToDocuments?: () => void;
  onPaymentConfirmed?: () => void;
  scanPhoneTransfer?: { status: 'idle' | 'preparing' | 'ready' | 'failed'; url: string; expiresAt: string; error: string };
  onRetryScanPhoneTransfer?: () => void;
  phoneTransferOnly?: boolean;
  initialCustomerPhone?: string;
  initialStage?: 'welcome' | 'admin' | 'options' | 'payment';
  initialSessionId?: string;
  initialFiles?: InitialPrintFile[];
  initialDuplexEnabled?: boolean;
  initialVoiceLanguage?: VoiceLanguage;
} & VoiceSettingProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const flowMainRef = useRef<HTMLElement>(null);
  const initialSessionStarted = useRef(false);
  const paymentConfirmationNotified = useRef(false);
  const [stage, setStage] = useState<Stage>(() => {
    if (initialStage === 'admin') return 'admin-login';
    if (initialStage === 'welcome' && initialCustomerPhone && validIndianMobileNumber(initialCustomerPhone)) return 'connect';
    return initialStage || 'welcome';
  });
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>(initialVoiceLanguage || readVoiceLanguage);
  const [sessionId, setSessionId] = useState(initialSessionId || '');
  const [sessionError, setSessionError] = useState('');
  const [customerPhone, setCustomerPhone] = useState(initialCustomerPhone || '');
  const [startingSession, setStartingSession] = useState(false);
  const [pdfPreparationBusy, setPdfPreparationBusy] = useState(false);
  const [pdfPreparationError, setPdfPreparationError] = useState('');
  const [customerBaseUrl, setCustomerBaseUrl] = useState(window.location.origin);
  const [wifiName, setWifiName] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiSaved, setWifiSaved] = useState(false);
  const [wifiNote, setWifiNote] = useState('');
  const [wifiLoadedFor, setWifiLoadedFor] = useState<Stage | null>(null);
  const [files, setFiles] = useState<PrintFile[]>(() => (initialFiles || []).map((file) => ({
    id: file.id,
    name: file.name,
    size: file.size,
    type: file.mimeType,
    url: file.url,
    isImage: false,
    pages: null,
    pagesChecked: false,
    source: 'local',
  })));
  const [dragging, setDragging] = useState(false);
  const [receiveStatus, setReceiveStatus] = useState<ReceiveStatus>('waiting');
  const [receiveError, setReceiveError] = useState('');
  const [addMoreFilesReady, setAddMoreFilesReady] = useState(false);
  const [addMoreFilesBusy, setAddMoreFilesBusy] = useState(false);
  const [addMoreFilesError, setAddMoreFilesError] = useState('');
  const [usbBusy, setUsbBusy] = useState(false);
  const [usbActivity, setUsbActivity] = useState<'finding' | 'checking' | null>(null);
  const [usbError, setUsbError] = useState('');
  const [usbDrive, setUsbDrive] = useState('');
  const [usbFiles, setUsbFiles] = useState<UsbFile[]>([]);
  const [usbSearchQuery, setUsbSearchQuery] = useState('');
  const [usbKeyboardOpen, setUsbKeyboardOpen] = useState(false);
  const [usbKeyboardLanguage, setUsbKeyboardLanguage] = useState<UsbKeyboardLanguage>('en');
  const [selectedUsbPaths, setSelectedUsbPaths] = useState<string[]>([]);
  const [usbFilesImported, setUsbFilesImported] = useState(false);
  const [usbEjectBusy, setUsbEjectBusy] = useState(false);
  const [usbEjectComplete, setUsbEjectComplete] = useState(false);
  const [usbEjectError, setUsbEjectError] = useState('');
  const [usbImportedDrive, setUsbImportedDrive] = useState('');
  const usbSearchInput = useRef<HTMLInputElement>(null);
  const [showInstitutionalDocuments, setShowInstitutionalDocuments] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('setup');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [paymentMethodSelected, setPaymentMethodSelected] = useState(false);
  const [paymentMethodExpanded, setPaymentMethodExpanded] = useState<'upi' | 'wallet' | null>(null);
  const [walletAvailable, setWalletAvailable] = useState(false);
  const [studentInstitutionCode, setStudentInstitutionCode] = useState('');
  const [studentDepartmentCode, setStudentDepartmentCode] = useState('');
  const [studentId, setStudentId] = useState('');
  const [walletPin, setWalletPin] = useState('');
  const [walletBalancePaise, setWalletBalancePaise] = useState<number | null>(null);
  const [walletRefundStatus, setWalletRefundStatus] = useState<string | null>(null);
  const [paymentImageUrl, setPaymentImageUrl] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [operatorTotpConfigured, setOperatorTotpConfigured] = useState(false);
  const [operatorTotpSetupUri, setOperatorTotpSetupUri] = useState('');
  const [operatorTotpCode, setOperatorTotpCode] = useState('');
  const [cashOperatorCode, setCashOperatorCode] = useState('');
  const [operatorSetupNotice, setOperatorSetupNotice] = useState('');
  const [printState, setPrintState] = useState<'idle' | 'printing' | 'sent' | 'failed'>('idle');
  const [printJobSubmitted, setPrintJobSubmitted] = useState(false);
  const [printerQueueAvailable, setPrinterQueueAvailable] = useState<boolean | null>(null);
  const [printerQueueCount, setPrinterQueueCount] = useState<number | null>(null);
  const [collectionStatus, setCollectionStatus] = useState<'received' | 'not-received' | null>(null);
  const [printError, setPrintError] = useState('');
  const [testPrintNote, setTestPrintNote] = useState('');
  const [testPrintBusy, setTestPrintBusy] = useState(false);
  const [fileSettings, setFileSettings] = useState<Record<string, FileSettings>>({});
  const [previewFileId, setPreviewFileId] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRotationBusy, setPreviewRotationBusy] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [applyAll, setApplyAll] = useState(false);
  const [sharedSettings, setSharedSettings] = useState<FileSettings>(defaultFileSettings);
  const [sides, setSides] = useState<'single' | 'duplex'>('single');
  const [duplexAvailable, setDuplexAvailable] = useState(Boolean(initialDuplexEnabled));
  const [bwRate, setBwRate] = useState(2);
  const [colorRate, setColorRate] = useState(8);
  const [duplexRate, setDuplexRate] = useState(1);
  const [scanRate, setScanRate] = useState(2);
  const [pricingReady, setPricingReady] = useState(false);
  const [pricingError, setPricingError] = useState('');
  const [pricingSaving, setPricingSaving] = useState(false);
  const [priceControlUnlocked, setPriceControlUnlocked] = useState(false);
  const [priceControlPin, setPriceControlPin] = useState('');
  const [priceControlMessage, setPriceControlMessage] = useState('');
  const [priceControlChecking, setPriceControlChecking] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [adminPinMessage, setAdminPinMessage] = useState('');
  const [adminPinChecking, setAdminPinChecking] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('pricing');
  const [customerRecords, setCustomerRecords] = useState<CustomerRecord[]>([]);
  const [customerRecordsError, setCustomerRecordsError] = useState('');
  const [deletingCustomerRecord, setDeletingCustomerRecord] = useState('');
  const [showImageAdjustment, setShowImageAdjustment] = useState(false);
  const knownReceivedFileIds = useRef(new Set((initialFiles || []).map((file) => file.id)));

  const applyPricing = (data: unknown) => {
    if (!data || typeof data !== 'object' || !('bwPaise' in data) || !('colorPaise' in data) || !('duplexPaise' in data) || !('scanPaise' in data)) {
      throw new Error('Invalid pricing response.');
    }
    if (typeof data.bwPaise !== 'number' || typeof data.colorPaise !== 'number' || typeof data.duplexPaise !== 'number' || typeof data.scanPaise !== 'number') throw new Error('Invalid pricing response.');
    const values = [data.bwPaise, data.colorPaise, data.duplexPaise, data.scanPaise];
    if (!values.every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) throw new Error('Invalid pricing response.');
    setBwRate(data.bwPaise / 100);
    setColorRate(data.colorPaise / 100);
    setDuplexRate(data.duplexPaise / 100);
    setScanRate(data.scanPaise / 100);
    setPricingReady(true);
    setPricingError('');
  };

  const loadPricing = async () => {
    setPricingReady(false);
    try {
      const response = await fetch('/api/station/pricing', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Pricing request failed (${response.status}).`);
      applyPricing(await response.json());
    } catch (error) {
      console.error('Could not load station pricing:', error);
      setPricingError('Could not load station pricing. Retry before continuing.');
    }
  };

  useEffect(() => { void loadPricing(); }, []);

  useEffect(() => {
    if (stage !== 'payment' || phoneTransferOnly) return;
    let active = true;
    const checkWalletAvailability = async () => {
      try {
        const response = await fetch('/api/wallet/status', { cache: 'no-store' });
        const result: unknown = await response.json();
        if (active) {
          setWalletAvailable(response.ok && Boolean(result && typeof result === 'object'
            && 'available' in result && result.available === true));
        }
      } catch {
        if (active) setWalletAvailable(false);
      }
    };
    void checkWalletAvailability();
    const timer = window.setInterval(checkWalletAvailability, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [phoneTransferOnly, stage]);

  const notifyPaymentConfirmed = () => {
    if (paymentConfirmationNotified.current) return;
    paymentConfirmationNotified.current = true;
    onPaymentConfirmed?.();
  };

  const verifyManagerPin = async (pin: string) => {
    const response = await fetch('/api/operator/pricing/unlock', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    if (!response.ok) throw new Error(response.status === 429 ? 'Too many attempts. Wait 15 minutes before trying again.' : 'Incorrect PIN. Ask the manager for the PIN.');
  };

  const unlockAdmin = async () => {
    if (adminPinChecking || adminPin.length < 4) return;
    setAdminPinChecking(true);
    setAdminPinMessage('');
    try {
      await verifyManagerPin(adminPin);
      setAdminPin('');
      setPriceControlUnlocked(true);
      setStage('admin');
    } catch (error) {
      setAdminPinMessage(error instanceof Error ? error.message : 'Could not verify PIN. Check the station connection.');
    } finally {
      setAdminPinChecking(false);
    }
  };

  const unlockPriceControl = async () => {
    if (priceControlChecking || priceControlPin.length < 4) return;
    setPriceControlChecking(true);
    setPriceControlMessage('');
    try {
      await verifyManagerPin(priceControlPin);
      setPriceControlUnlocked(true);
      setPriceControlMessage('Price controls unlocked');
      setPriceControlPin('');
    } catch (error) {
      setPriceControlMessage(error instanceof Error ? error.message : 'Could not verify PIN. Check the station connection.');
    } finally {
      setPriceControlChecking(false);
    }
  };

  const lockPriceControl = () => {
    setPriceControlUnlocked(false);
    setPriceControlPin('');
    setPriceControlMessage('');
  };

  const savePricing = async () => {
    if (pricingSaving || priceControlPin.length < 4) return;
    const amounts = [bwRate, colorRate, duplexRate, scanRate].map((rate) => Math.round(rate * 100));
    if (amounts.some((amount, index) => !Number.isSafeInteger(amount) || amount < 0
      || Math.abs([bwRate, colorRate, duplexRate, scanRate][index] * 100 - amount) > 0.000001)) {
      setPriceControlMessage('Enter valid non-negative rates with at most two decimal places.');
      return;
    }
    setPricingSaving(true);
    setPriceControlMessage('');
    try {
      const response = await fetch('/api/station/pricing', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: priceControlPin, pricing: { bwPaise: amounts[0], colorPaise: amounts[1], duplexPaise: amounts[2], scanPaise: amounts[3] } }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(response.status === 429 ? 'Too many attempts. Wait 15 minutes before trying again.' : response.status === 401 ? 'Incorrect manager PIN.' : 'Could not save pricing. Check the station and retry.');
      applyPricing(result);
      setPriceControlPin('');
      setPriceControlMessage('Pricing saved on this station.');
    } catch (error) {
      setPriceControlMessage(error instanceof Error ? error.message : 'Could not save pricing.');
    } finally {
      setPricingSaving(false);
    }
  };

  const deleteCustomerRecord = async (recordId: string) => {
    setDeletingCustomerRecord(recordId);
    try {
      const response = await fetch(`/api/operator/customer-records/${encodeURIComponent(recordId)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error('Could not delete this customer record.');
      setCustomerRecords((records) => records.filter((record) => record.id !== recordId));
      setCustomerRecordsError('');
    } catch (error) {
      setCustomerRecordsError(error instanceof Error ? error.message : 'Could not delete this customer record.');
    } finally {
      setDeletingCustomerRecord('');
    }
  };

  const pricePerPage = (mode: 'bw' | 'color') => sides === 'duplex' ? duplexRate : (mode === 'color' ? colorRate : bwRate);
  const fileLines = files.map((file) => {
    const settings = applyAll ? sharedSettings : fileSettings[file.id] ?? defaultFileSettings;
    const totalPages = file.pages ?? 0;
    const problem = rangeProblem(settings, file, totalPages);
    const pages = file.isImage ? 1 : pagesForFile(settings, totalPages, problem);
    const unitPrice = phoneTransferOnly ? Math.max(0, scanRate) : pricePerPage(settings.colorMode);
    return { file, settings, totalPages, problem, pages, sheets: pages * settings.copies, cost: pages * settings.copies * unitPrice };
  });
  const total = fileLines.reduce((sum, line) => sum + line.cost, 0);
  const totalSheets = fileLines.reduce((sum, line) => sum + line.sheets, 0);
  const canContinue = pricingReady && fileLines.length > 0 && fileLines.every((line) => line.file.pagesChecked && line.totalPages > 0 && line.pages > 0 && !line.problem) && total >= 1;
  const previewLine = fileLines.find((line) => line.file.id === previewFileId) || fileLines[0];
  const previewSettings = previewLine
    ? applyAll ? sharedSettings : previewLine.settings
    : defaultFileSettings;
  const previewOrientation = previewSettings.orientation;
  const previewPageRange = previewSettings.pageMode === 'custom' ? previewSettings.pageRange.replace(/\s+/g, '') : '';
  const uploadUrl = sessionId ? `${customerBaseUrl}/prinscax/upload/${encodeURIComponent(sessionId)}?lang=${voiceLanguage}` : '';
  const wifiQrValue = wifiLoadedFor === stage && wifiName.trim() && wifiPassword
    ? `WIFI:T:WPA;S:${escapeWifiValue(wifiName.trim())};P:${escapeWifiValue(wifiPassword)};;`
    : '';
  const currentStage = stageLabels.indexOf(stage === 'print' || stage === 'phone-transfer' ? 'Print' : stage === 'options' ? 'Print options' : stage === 'receive' ? 'Documents' : stage === 'payment' ? 'Payment' : stage === 'connect' ? 'Connect' : 'Welcome');
  const localizedStageLabels = voiceLanguage === 'ta'
    ? ['வரவேற்பு', 'இணைப்பு', 'ஆவணங்கள்', 'அச்சு விருப்பங்கள்', 'கட்டணம்', phoneTransferOnly ? 'தொலைபேசிக்கு அனுப்பு' : 'அச்சிடுதல்']
    : phoneTransferOnly ? [...stageLabels.slice(0, -1), 'Send to phone'] : stageLabels;
  const tx = (english: string, tamil: string) => spokenText(voiceLanguage, english, tamil);
  const requestIntakeSession = async (phone: string) => {
    setSessionError('');
    setStartingSession(true);
    try {
      const healthResponse = await fetch('/api/health');
      const health = await healthResponse.json();
      if (!healthResponse.ok) throw new Error('Intake health check failed.');
      setDuplexAvailable(Boolean(health.duplexPrintingEnabled));
      const publicBaseUrl = health.publicBaseUrl || window.location.origin;
      const publicHostname = new URL(publicBaseUrl).hostname.toLowerCase();
      if (['localhost', '127.0.0.1', '::1'].includes(publicHostname)) {
        throw new Error('No phone-reachable station address was found. Set PRINTDESK_PUBLIC_URL to this PC’s Wi-Fi IPv4 address.');
      }
      setCustomerBaseUrl(publicBaseUrl);
      setPaymentMethod('upi');
      const response = await fetch('/api/intake/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerPhone: phone }),
      });
      const result = await response.json();
      if (!response.ok || !result.sessionId) throw new Error(result.error || 'Could not create an intake session.');
      setSessionId(result.sessionId);
      return result.sessionId as string;
    } catch (error) {
      setSessionId('');
      setSessionError(error instanceof Error
        ? error.message
        : tx('The intake service is unavailable. Start the API server, then try again.', 'Intake சேவை கிடைக்கவில்லை. API server-ஐத் தொடங்கி மீண்டும் முயற்சிக்கவும்.'));
      return '';
    } finally {
      setStartingSession(false);
    }
  };

  useEffect(() => {
    if (stage !== 'admin' && stage !== 'connect' && stage !== 'phone-transfer') return;
    let active = true;
    let requestId = 0;
    const loadWifi = (clearCurrent = false) => {
      const currentRequest = ++requestId;
      if (clearCurrent) {
        setWifiLoadedFor(null);
        setWifiName('');
        setWifiPassword('');
        setWifiSaved(false);
        setWifiNote('');
      }
      fetch('/api/station/wifi', { cache: 'no-store' })
        .then(async (response) => {
          if (!active || currentRequest !== requestId) return;
          if (response.status === 403) {
            setWifiNote('Open this page on the PrinScaX station computer to access saved Wi-Fi details.');
            return;
          }
          if (!response.ok) throw new Error('Could not load the saved Wi-Fi details.');
          const saved = await response.json();
          if (!active || currentRequest !== requestId) return;
          if (typeof saved.name === 'string' && saved.name && typeof saved.password === 'string' && saved.password) {
            setWifiName(saved.name);
            setWifiPassword(saved.password);
            setWifiSaved(true);
          } else {
            setWifiName('');
            setWifiPassword('');
            setWifiSaved(false);
          }
          setWifiNote('');
        })
        .catch(() => {
          if (active && currentRequest === requestId) setWifiNote('Could not load the saved Wi-Fi details from this station.');
        })
        .finally(() => {
          if (active && currentRequest === requestId) setWifiLoadedFor(stage);
        });
    };
    loadWifi(true);
    const handleFocus = () => loadWifi();
    if (stage !== 'admin') {
      window.addEventListener('focus', handleFocus);
    }
    const refreshTimer = stage !== 'admin' ? window.setInterval(loadWifi, 5_000) : null;
    return () => {
      active = false;
      if (stage !== 'admin') window.removeEventListener('focus', handleFocus);
      if (refreshTimer !== null) window.clearInterval(refreshTimer);
    };
  }, [stage]);

  const saveWifi = async () => {
    setWifiNote('');
    try {
      const response = await fetch('/api/station/wifi', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: wifiName, password: wifiPassword }),
      });
      if (response.status === 403) throw new Error('Open this page on the PrinScaX station computer to save Wi-Fi details.');
      if (!response.ok) throw new Error('Name must be 1-32 characters and the password 8-64 characters.');
      setWifiSaved(true);
      setWifiNote('Saved on this station. The Wi-Fi QR will show automatically.');
    } catch (error) {
      setWifiNote(error instanceof Error ? error.message : 'Could not save the Wi-Fi details.');
    }
  };

  const forgetWifi = async () => {
    setWifiNote('');
    try {
      const response = await fetch('/api/station/wifi', { method: 'DELETE' });
      if (!response.ok) throw new Error();
      setWifiPassword('');
      setWifiSaved(false);
      setWifiNote('Saved Wi-Fi details removed.');
    } catch {
      setWifiNote('Could not remove the saved Wi-Fi details.');
    }
  };

  useEffect(() => {
    if (stage !== 'payment' || paymentStatus !== 'waiting' || !sessionId) return;
    let active = true;
    const checkPayment = async () => {
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/payment`);
        const result = await response.json();
        if (!active) return;
        if (!response.ok) {
          setPaymentError(result.error === 'payment-gateway-not-configured'
            ? 'Payment gateway is not configured on the station.'
            : 'Unable to check payment yet. The station will retry.');
          return;
        }
        setPaymentError(result.error || '');
        if (result.status === 'paid') {
          setPaymentStatus('paid');
          notifyPaymentConfirmed();
        } else if (result.status === 'failed') {
          setPaymentStatus('failed');
        }
      } catch {
        if (active) setPaymentError('Unable to reach the payment gateway. The station will retry.');
      }
    };
    void checkPayment();
    const timer = window.setInterval(checkPayment, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [paymentStatus, sessionId, stage]);

  useEffect(() => {
    if (stage !== 'payment' && stage !== 'admin') return;
    let active = true;
    fetch('/api/operator/totp/setup')
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error('Open Admin on the PrinScaX station computer to manage the authenticator.');
        if (!active) return;
        setOperatorTotpConfigured(Boolean(result.configured));
        setOperatorTotpSetupUri(result.setupUri || '');
      })
      .catch((error) => {
        if (active) setOperatorSetupNotice(error instanceof Error ? error.message : 'Could not load authenticator setup.');
      });
    return () => { active = false; };
  }, [stage]);

  useEffect(() => {
    if (stage !== 'admin' || adminTab !== 'customers') return;
    let active = true;
    setCustomerRecordsError('');
    fetch('/api/operator/customer-records')
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error('Customer records can only be opened on the station computer.');
        if (active) setCustomerRecords(Array.isArray(result.records) ? result.records : []);
      })
      .catch((error) => {
        if (active) setCustomerRecordsError(error instanceof Error ? error.message : 'Could not load customer records.');
      });
    return () => { active = false; };
  }, [stage, adminTab]);

  useEffect(() => {
    if ((!['welcome', 'connect', 'receive', 'options'].includes(stage) && !(stage === 'payment' && phoneTransferOnly)) || !sessionId) return;
    if (stage === 'options' && files.every((file) => file.pagesChecked)) return;
    let active = true;

    const refreshSession = async () => {
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}`);
        if (!active) return;
        if (response.status === 410) {
          setReceiveError('This upload session expired. Generate a new QR to continue.');
          setReceiveStatus('failed');
          return;
        }
        if (!response.ok) return;
        const result = await response.json();
        const unacknowledged = (result.files || []).filter((file: { stationReceived?: boolean }) => !file.stationReceived).map((file: { id: string }) => file.id);
        if (unacknowledged.length) {
          const acknowledgement = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/ack`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ fileIds: unacknowledged }),
          });
          if (!acknowledgement.ok) throw new Error(`Station receipt acknowledgement failed (${acknowledgement.status}).`);
          if (!active) return;
        }
        const receivedFiles: PrintFile[] = (result.files || []).map((file: { id: string; name: string; size: number; mimeType: string; url: string; source?: string; pages?: number | null; pagesChecked?: boolean }) => ({
          id: file.id,
          name: file.name,
          size: file.size,
          type: file.mimeType,
          url: file.url,
          isImage: file.mimeType.startsWith('image/'),
          pages: typeof file.pages === 'number' ? file.pages : null,
          pagesChecked: Boolean(file.pagesChecked),
          source: ['local', 'usb', 'institutional'].includes(file.source || '') ? 'local' : 'browser',
        }));
        if (receivedFiles.length) {
          const receivedFileIds = new Set(receivedFiles.map((file) => file.id));
          const hasNewFiles = receivedFiles.some((file) => !knownReceivedFileIds.current.has(file.id));
          receivedFiles.forEach((file) => knownReceivedFileIds.current.add(file.id));
          if (hasNewFiles) setAddMoreFilesReady(false);
          setFiles((current) => {
            const existingFiles = new Map(current.map((file) => [file.id, file]));
            return [
              ...current.filter((file) => file.source === 'local' && !receivedFileIds.has(file.id)),
              ...receivedFiles.map((file) => {
                const existing = existingFiles.get(file.id);
                return existing
                  ? { ...existing, ...file, pages: file.pages ?? existing.pages, pagesChecked: file.pagesChecked || existing.pagesChecked }
                  : file;
              }),
            ];
          });
          setReceiveError('');
          setReceiveStatus('success');
          if (stage === 'welcome' || stage === 'connect') setStage('receive');
        } else if (result.status === 'failed') {
          setReceiveError(result.error || 'The uploaded file could not be received.');
          setReceiveStatus('failed');
        }
      } catch (error) {
        if (active && error instanceof Error) console.error('Could not refresh the station intake session:', error.message);
        return;
      }
    };

    void refreshSession();
    const timer = window.setInterval(refreshSession, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionId, stage]);

  useEffect(() => {
    if (stage === 'options') flowMainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [stage]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  useEffect(() => {
    if (stage !== 'options' || !sessionId || !previewLine) return;
    let active = true;
    let published = false;
    let nextPreviewUrl = '';
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError('');
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/print/preview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            fileId: previewLine.file.id,
            orientation: previewOrientation,
            pageRange: previewPageRange,
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(result.error === 'word-conversion-failed'
            ? tx('Install Microsoft Word on this station to preview DOC/DOCX files.', 'DOC/DOCX கோப்புகளை முன்னோட்டமிட இந்த நிலையத்தில் Microsoft Word நிறுவவும்.')
            : tx(`Preview request failed (${result.error || response.status}). Check the file and station connection.`, `முன்னோட்டக் கோரிக்கை தோல்வியடைந்தது (${result.error || response.status}). கோப்பையும் நிலைய இணைப்பையும் சரிபார்க்கவும்.`));
        }
        nextPreviewUrl = URL.createObjectURL(await response.blob());
        if (active) {
          published = true;
          setPreviewUrl(nextPreviewUrl);
        }
        else URL.revokeObjectURL(nextPreviewUrl);
      } catch (error) {
        if (!active || (error instanceof Error && error.name === 'AbortError')) return;
        setPreviewError(error instanceof Error ? error.message : tx('Could not generate this print preview.', 'இந்த அச்சு முன்னோட்டத்தை உருவாக்க முடியவில்லை.'));
        setPreviewUrl('');
      } finally {
        if (active) setPreviewLoading(false);
      }
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
      if (nextPreviewUrl && !published) URL.revokeObjectURL(nextPreviewUrl);
    };
  }, [sessionId, stage, previewLine?.file.id, previewOrientation, previewPageRange, previewAttempt]);

  const addFiles = async (incoming: FileList | File[]) => {
    const supported = Array.from(incoming).filter((file) => uploadMimeTypes[fileExtension(file.name)] && file.size > 0 && file.size <= 25_000_000);
    if (!supported.length) {
      setReceiveError('Choose a PDF, DOC/DOCX, JPG/JPEG, or PNG file under 25 MB.');
      setReceiveStatus('failed');
      return;
    }
    if (!sessionId) {
      setReceiveError('The job link is not ready yet. Wait a moment and try again.');
      setReceiveStatus('failed');
      return;
    }
    setReceiveError('');
    for (const file of supported) {
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/files`, {
          method: 'POST',
          headers: { 'content-type': uploadMimeTypes[fileExtension(file.name)], 'x-file-name': encodeURIComponent(file.name) },
          body: file,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error === 'session-file-limit-reached' ? 'This job already has the maximum of 10 files.' : `Could not receive ${file.name}.`);
        const uploaded = result.file as { id: string; name: string; size: number; mimeType: string };
        setFiles((current) => current.some((item) => item.id === uploaded.id) ? current : [...current, {
          id: uploaded.id,
          name: uploaded.name,
          size: uploaded.size,
          type: uploaded.mimeType,
          url: `/api/intake/sessions/${encodeURIComponent(sessionId)}/files/${uploaded.id}`,
          isImage: uploaded.mimeType.startsWith('image/'),
          pages: null,
          pagesChecked: false,
          source: 'local' as const,
        }]);
        setReceiveStatus('success');
        setPaymentStatus('setup');
      } catch (error) {
        setReceiveError(error instanceof Error ? error.message : `Could not receive ${file.name}.`);
        setReceiveStatus('failed');
        break;
      }
    }
  };

  const scanUsbFiles = async () => {
    setUsbBusy(true);
    setUsbActivity('finding');
    setUsbError('');
    setUsbFiles([]);
    setUsbSearchQuery('');
    setUsbKeyboardOpen(false);
    setUsbKeyboardLanguage('en');
    setSelectedUsbPaths([]);
    try {
      const scanResponse = await fetch('/api/usb/scan', { method: 'POST' });
      const scan = await scanResponse.json();
      if (!scanResponse.ok || scan.error) throw new Error(scan.error === 'no-usb-device' ? 'Insert a USB flash device and try again.' : 'Could not detect the USB device.');
      const drive = String(scan.drives?.[0] || '');
      const filesResponse = await fetch(`/api/usb/files?drive=${encodeURIComponent(drive)}`);
      const result = await filesResponse.json();
      if (!filesResponse.ok) throw new Error('Could not read the USB files.');
      setUsbDrive(drive);
      setUsbFiles(Array.isArray(result.files) ? result.files : []);
      if (!result.files?.length) setUsbError('No supported PDF, DOCX, Excel, JPG, JPEG, or PNG files were found.');
    } catch (error) {
      setUsbError(error instanceof Error ? error.message : 'Could not scan the USB device.');
    } finally {
      setUsbBusy(false);
      setUsbActivity(null);
    }
  };

  const addSelectedUsbFiles = async () => {
    if (!sessionId || !selectedUsbPaths.length || usbBusy) return;
    setUsbBusy(true);
    setUsbActivity('checking');
    setUsbError('');
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/usb-files`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ drive: usbDrive, files: selectedUsbPaths }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === 'usb-device-removed' ? 'USB device was removed. Insert it again and rescan.' : result.error === 'usb-scan-timeout' ? 'The selected files took too long to scan. Please try fewer files.' : result.error === 'usb-scan-failed' ? 'Windows Defender could not finish checking the selected files. They were not imported; try again or ask the attendant.' : 'Could not add the selected USB files.');
      const addedFiles: PrintFile[] = (result.files || []).map((file: InitialPrintFile) => ({
        id: file.id,
        name: file.name,
        size: file.size,
        type: file.mimeType,
        url: `/api/intake/sessions/${encodeURIComponent(sessionId)}/files/${file.id}`,
        isImage: file.mimeType.startsWith('image/'),
        pages: null,
        pagesChecked: false,
        source: 'local',
      }));
      setFiles((current) => [...current, ...addedFiles]);
      setReceiveStatus('success');
      setUsbFilesImported(true);
      setUsbImportedDrive(usbDrive);
      setUsbEjectComplete(false);
      setUsbEjectError('');
      setUsbFiles((current) => current.filter((file) => !selectedUsbPaths.includes(file.path)));
      setSelectedUsbPaths([]);
    } catch (error) {
      setUsbError(error instanceof Error ? error.message : 'Could not add the selected USB files.');
    } finally {
      setUsbBusy(false);
      setUsbActivity(null);
    }
  };

  const safelyRemoveUsbDrive = async () => {
    if (!usbImportedDrive || usbEjectBusy || usbEjectComplete) return;
    setUsbEjectBusy(true);
    setUsbEjectError('');
    try {
      const response = await fetch('/api/usb/eject', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ drive: usbImportedDrive }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === 'usb-device-removed'
        ? 'USB drive is no longer connected. It may already have been removed.'
        : result.error === 'usb-eject-in-use'
          ? 'Windows still reports a process or background service is using this USB drive. This can happen even when no documents are visibly open. Wait a few seconds and retry; your completed print job is not affected.'
          : result.error === 'usb-eject-blocked'
            ? 'Windows or the USB device declined safe removal. Wait a few seconds and retry, or use the Windows safely-remove control; your completed print job is not affected.'
        : 'Windows could not safely eject the USB drive. Close any open files and try again, or use Windows safely-remove controls.');
      setUsbEjectComplete(true);
    } catch (error) {
      setUsbEjectError(error instanceof Error ? error.message : 'Could not safely remove the USB drive. Printing is not affected.');
    } finally {
      setUsbEjectBusy(false);
    }
  };

  const enableMoreUploads = async () => {
    if (!sessionId || addMoreFilesBusy) return;
    setAddMoreFilesBusy(true);
    setAddMoreFilesError('');
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/reopen`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error === 'upload-session-locked'
          ? tx('Payment has started, so this upload session can no longer be changed.', 'கட்டணம் தொடங்கியதால் இந்த பதிவேற்ற அமர்வை மாற்ற முடியாது.')
          : result.error === 'session-expired'
            ? tx('This upload session expired. Start a new print job.', 'இந்த பதிவேற்ற அமர்வு காலாவதியானது. புதிய அச்சு வேலையைத் தொடங்கவும்.')
            : tx('Could not reopen this upload session. Please try again.', 'இந்த பதிவேற்ற அமர்வை மீண்டும் திறக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
      }
      setAddMoreFilesReady(true);
    } catch (error) {
      setAddMoreFilesError(error instanceof Error ? error.message : tx('Could not reopen this upload session. Please try again.', 'இந்த பதிவேற்ற அமர்வை மீண்டும் திறக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
    } finally {
      setAddMoreFilesBusy(false);
    }
  };

  const regenerateQr = () => {
    files.filter((file) => file.source === 'browser').forEach((file) => URL.revokeObjectURL(file.url));
    setFiles([]);
    setFileSettings({});
    setApplyAll(false);
    setSharedSettings(defaultFileSettings);
    setSessionId('');
    setCustomerPhone('');
    setReceiveStatus('waiting');
    setReceiveError('');
    setAddMoreFilesReady(false);
    setAddMoreFilesError('');
    setPaymentStatus('setup');
    setPaymentImageUrl('');
    setPaymentError('');
    setPaymentMethod('upi');
    setOperatorTotpCode('');
    setPrintState('idle');
    setCollectionStatus(null);
    setPrintError('');
    setStage('welcome');
    window.history.replaceState({}, '', window.location.pathname);
  };

  const continueFromWelcome = async () => {
    if (!validIndianMobileNumber(customerPhone)) {
      setSessionError(tx('Enter a valid 10-digit Indian mobile number to continue.', 'தொடர சரியான 10 இலக்க இந்திய கைபேசி எண்ணை உள்ளிடவும்.'));
      return false;
    }
    const nextSession = await requestIntakeSession(customerPhone);
    if (!nextSession) return false;
    setStage('connect');
    return true;
  };

  useEffect(() => {
    if (stage !== 'connect' || initialStage !== 'welcome' || !initialCustomerPhone || !validIndianMobileNumber(initialCustomerPhone) || initialSessionStarted.current) return;
    initialSessionStarted.current = true;
    void requestIntakeSession(initialCustomerPhone);
  }, [initialCustomerPhone, initialStage, stage]);

  const updateFileSettings = (fileId: string, patch: Partial<FileSettings>) => {
    setFileSettings((current) => ({ ...current, [fileId]: { ...(current[fileId] ?? defaultFileSettings), ...patch } }));
    setPaymentStatus('setup');
    setPdfPreparationError('');
  };

  const handleImageAdjustmentSave = async (adjustedFiles: ImageAdjustmentFile[]) => {
    const savedFiles = new Map<string, { name: string; size: number; mimeType: string; url: string }>();
    for (const adjusted of adjustedFiles) {
      if (!adjusted.adjustedUrl || adjusted.adjustedUrl === adjusted.url) continue;

      const imageResponse = await fetch(adjusted.adjustedUrl);
      if (!imageResponse.ok) throw new Error(`Could not prepare ${adjusted.name} for saving.`);
      const image = await imageResponse.blob();
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(adjusted.id)}`, {
        method: 'PUT',
        headers: { 'content-type': image.type || 'image/png' },
        body: image,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.file) {
        throw new Error(result.error === 'file-adjust-locked'
          ? 'Images cannot be adjusted after payment or printing has started.'
          : result.error === 'file-too-large'
            ? `${adjusted.name} exceeds the 25 MB file limit after adjustment.`
            : `Could not save the adjusted image ${adjusted.name}.`);
      }
      savedFiles.set(adjusted.id, {
        ...result.file,
        url: `/api/intake/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(adjusted.id)}?v=${Date.now()}`,
      });
    }

    if (savedFiles.size) {
      setFiles((current) => current.map((file) => {
        const saved = savedFiles.get(file.id);
        return saved
          ? { ...file, name: saved.name, size: saved.size, type: saved.mimeType, url: saved.url }
          : file;
      }));
      setPaymentStatus('setup');
      setPreviewAttempt((attempt) => attempt + 1);
    }
    setShowImageAdjustment(false);
  };

  const rotatePreviewImage = async () => {
    const file = previewLine?.file;
    if (!file?.isImage || previewRotationBusy) return;

    setPreviewRotationBusy(true);
    setPreviewError('');
    try {
      const sourceUrl = new URL(file.url, window.location.origin);
      sourceUrl.searchParams.set('v', String(Date.now()));
      const adjustedUrl = await rotateImageUrl(sourceUrl.toString());
      await handleImageAdjustmentSave([{
        id: file.id,
        name: file.name,
        mimeType: file.type,
        url: file.url,
        adjustedUrl,
      }]);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : tx('Could not rotate this image.', 'இந்தப் படத்தைச் சுழற்ற முடியவில்லை.'));
    } finally {
      setPreviewRotationBusy(false);
    }
  };

  const deleteReceivedFile = async (file: PrintFile) => {
    if (paymentStatus === 'paid' || printState !== 'idle') return;
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(file.id)}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error === 'file-delete-locked' ? 'Files cannot be deleted after payment or printing has started.' : 'Could not delete this file.');
      setFiles((current) => current.filter((item) => item.id !== file.id));
      setFileSettings((current) => {
        const next = { ...current };
        delete next[file.id];
        return next;
      });
      setAddMoreFilesError('');
      setAddMoreFilesReady(true);
      setReceiveStatus('success');
      setPaymentStatus('setup');
    } catch (error) {
      setAddMoreFilesError(error instanceof Error ? error.message : 'Could not delete this file.');
    }
  };


  const confirmPaymentMethod = async (method: 'upi' | 'cash', authenticatorCode = '') => {
    if (!sessionId) return;
    if (method === 'cash' && !authenticatorCode) return;
    setPaymentMethod(method);
    setPaymentMethodSelected(true);
    setPaymentStatus('creating');
    setPaymentError('');
    setOperatorSetupNotice('');
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (method === 'cash') headers['x-printdesk-operator-code'] = authenticatorCode;
      const response = await fetch(method === 'cash' ? '/api/payments/cash/confirm' : '/api/payments/qr', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionId,
          amountPaise: Math.round(total * 100),
          purpose: phoneTransferOnly ? 'phone-transfer' : 'print',
          files: fileLines.map(({ file, settings }) => ({
            fileId: file.id,
            colorMode: settings.colorMode,
            orientation: settings.orientation,
            copies: settings.copies,
            pageRange: !file.isImage && settings.pageMode === 'custom' ? settings.pageRange : '',
            duplex: sides === 'duplex',
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.error === 'pricing-changed') applyPricing(result.pricing);
        throw new Error(result.error === 'payment-gateway-not-configured'
          ? 'Configure Razorpay keys and enable UPI QR payments on the merchant account.'
          : result.error === 'payment-upi-not-enabled'
            ? 'Razorpay has not enabled UPI transactions for this merchant account yet. Ask the station operator to check the merchant setup.'
          : result.error === 'operator-authenticator-not-configured'
            ? 'Set up the station authenticator before authorizing payments.'
          : result.error === 'authenticator-code-invalid-or-used'
            ? 'Authenticator code was incorrect, expired, or already used. Wait for the next code and retry. Five wrong codes lock authorization for 5 minutes.'
            : result.error === 'session-expired'
              ? 'This job link expired. Go back to the welcome page to start a new job.'
              : result.error === 'pricing-changed'
                ? 'Pricing changed. Review the updated total, then retry payment.'
              : result.error === 'page-count-pending'
                ? 'The station is still counting pages. Wait a moment, then retry.'
              : result.error === 'page-count-unavailable'
                ? 'The station could not count pages. Use a readable supported file or PDF.'
              : result.error === 'pricing-quote-locked'
                ? 'The paid job settings cannot be changed. Start a new job.'
              : 'Could not create a payment QR. Check gateway setup and retry.');
      }
      setPaymentImageUrl(result.imageUrl || '');
      setPaymentStatus(result.status === 'paid' ? 'paid' : 'waiting');
      if (method === 'cash') setCashOperatorCode('');
      if (result.status === 'paid') {
        notifyPaymentConfirmed();
      }
    } catch (error) {
      setPaymentError(error instanceof Error
        ? error.message
        : method === 'cash' ? 'Could not confirm cash receipt.' : 'Could not create a payment QR.');
      setPaymentStatus('failed');
    }
  };

  const payWithWallet = async () => {
    if (!sessionId || !walletAvailable || !canContinue) return;
    const retryingPendingPayment = paymentStatus === 'waiting';
    setPaymentMethod('wallet');
    setPaymentMethodSelected(true);
    setPaymentStatus('creating');
    setPaymentError('');
    setWalletRefundStatus(null);
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/wallet-payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          institutionCode: studentInstitutionCode.trim().toUpperCase(),
          departmentCode: studentDepartmentCode.trim().toUpperCase(),
          studentId: studentId.trim().toUpperCase(),
          pin: walletPin,
          amountPaise: Math.round(total * 100),
          purpose: phoneTransferOnly ? 'phone-transfer' : 'print',
          files: fileLines.map(({ file, settings }) => ({
            fileId: file.id,
            colorMode: settings.colorMode,
            orientation: settings.orientation,
            copies: settings.copies,
            pageRange: !file.isImage && settings.pageMode === 'custom' ? settings.pageRange : '',
            duplex: sides === 'duplex',
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          'wallet-id-or-pin-invalid': 'Student ID or print PIN is incorrect.',
          'wallet-pin-locked': 'Wallet PIN is locked after repeated attempts. Reset it in the mobile app.',
          'wallet-insufficient-balance': 'Insufficient wallet balance. Add funds in the mobile app or choose UPI.',
          'wallet-central-unavailable': 'The central wallet service is unavailable. Retry with the same student details when it reconnects; do not use another payment method until a pending attempt is confirmed.',
          'wallet-disabled': 'Wallet payments are not enabled at this station.',
          'wallet-print-only': 'Wallet can only be used for print jobs.',
          'wallet-payment-refunded': 'This wallet payment was refunded. Start a new payment attempt.',
          'wallet-payment-already-created': 'This payment is still being reconciled. Retry with the same student details.',
          'wallet-payment-pending-reconciliation': 'A previous wallet request may have completed. Retry with the same student details and print PIN; do not choose another payment method until it is confirmed.',
          'payment-in-progress': 'A payment request is already in progress. Please wait.',
          'pricing-changed': 'Pricing changed. Review the updated total, then retry.',
          'pricing-quote-locked': 'The paid job settings cannot be changed. Start a new job.',
          'page-count-pending': 'The station is still counting pages. Wait a moment, then retry.',
          'page-count-unavailable': 'The station could not count pages. Use a readable supported file or PDF.',
          'session-expired': 'This job link expired. Go back to the welcome page to start a new job.',
        };
        throw new Error(messages[result.error] || 'Could not verify the wallet payment. Please retry or choose UPI.');
      }
      setWalletBalancePaise(Number.isSafeInteger(result.walletBalancePaise) ? result.walletBalancePaise : null);
      setWalletPin('');
      setPaymentStatus(result.status === 'paid' ? 'paid' : 'waiting');
      if (result.status === 'paid') notifyPaymentConfirmed();
    } catch (error) {
      setWalletPin('');
      setPaymentError(error instanceof Error ? error.message : 'Could not verify the wallet payment.');
      setPaymentStatus(retryingPendingPayment
        || (error instanceof Error && error.message.includes('central wallet service is unavailable'))
        ? 'waiting'
        : 'failed');
    }
  };

  useEffect(() => {
    if (stage !== 'payment' || paymentMethod !== 'upi' || paymentStatus !== 'setup'
      || !paymentMethodSelected || !sessionId || !canContinue) return;
    void confirmPaymentMethod('upi');
  }, [stage, paymentMethod, paymentStatus, paymentMethodSelected, sessionId, canContinue]);

  useEffect(() => {
    if (stage !== 'payment' || paymentStatus !== 'paid') return;
    const timer = window.setTimeout(() => setStage(phoneTransferOnly ? 'phone-transfer' : 'print'), 1_200);
    return () => window.clearTimeout(timer);
  }, [stage, paymentStatus, phoneTransferOnly]);

  const confirmAuthenticatorSetup = async () => {
    if (!/^\d{6}$/.test(operatorTotpCode)) return;
    setPaymentError('');
    setOperatorSetupNotice('');
    try {
      const response = await fetch('/api/operator/totp/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: operatorTotpCode }),
      });
      const result = await response.json();
      if (response.status === 409) {
        setOperatorTotpConfigured(true);
        setOperatorTotpSetupUri('');
        setOperatorTotpCode('');
        setOperatorSetupNotice('Authenticator is already linked. Enter its current code to authorize a payment.');
        return;
      }
      if (!response.ok || !result.configured) throw new Error('Code was invalid or already used. Enter the latest authenticator code.');
      setOperatorTotpConfigured(true);
      setOperatorTotpSetupUri('');
      setOperatorTotpCode('');
      setOperatorSetupNotice('Authenticator linked. Wait for its next 30-second code before authorizing a payment.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not confirm authenticator setup.';
      setOperatorSetupNotice(message);
      if (stage === 'payment') setPaymentError(message);
    }
  };

  const printErrorMessage = (code?: string) => {
    switch (code) {
      case 'print-service-not-installed': return 'The print helper (SumatraPDF) is not installed on this station.';
      case 'word-conversion-failed': return 'Microsoft Word could not open this document. Close any Word dialogs and retry.';
      case 'file-content-mismatch': return 'A file does not match its type and was not printed.';
      case 'unsupported-file-type': return 'Unsupported print format. Use PDF, DOC, DOCX, JPG/JPEG, or PNG.';
      case 'payment-required': return 'Payment has not been confirmed for this job.';
      case 'wallet-refund-pending': return 'The failed print payment is being reconciled with the central wallet. Wait before retrying.';
      case 'print-already-started': return 'This job was already sent to the printer.';
      case 'printer-busy': return 'The printer is busy with another job. Retry in a moment.';
      case 'session-expired': return 'This job expired. Start a new job.';
      case 'paid-options-changed': return 'Print settings differ from the paid job. Ask the attendant for help.';
      case 'pricing-quote-unavailable': return 'This paid job has no verified price. Ask the attendant for help.';
      default: return 'The printer did not accept the job. Check that it is on, has paper, and is connected, then retry.';
    }
  };

  const sendToPrinter = async () => {
    if (!sessionId) return;
    setPrintState('printing');
    setPrintJobSubmitted(false);
    setPrinterQueueAvailable(null);
    setPrinterQueueCount(null);
    setPrintError('');
    try {
      const response = await fetch('/api/print/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          files: fileLines.map(({ file, settings }) => ({
            fileId: file.id,
            colorMode: settings.colorMode,
            orientation: settings.orientation,
            copies: settings.copies,
            pageRange: !file.isImage && settings.pageMode === 'custom' ? settings.pageRange : '',
            duplex: sides === 'duplex',
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(printErrorMessage(result.error));
    } catch (error) {
      setPrintError(error instanceof Error ? error.message : printErrorMessage());
      setPrintState('failed');
    }
  };

  const printTestPage = async () => {
    setTestPrintBusy(true);
    setTestPrintNote('');
    try {
      const response = await fetch('/api/print/test', { method: 'POST' });
      const result = await response.json();
      setTestPrintNote(response.ok ? 'Test page sent to the printer.' : printErrorMessage(result.error));
    } catch {
      setTestPrintNote('Could not reach the station service.');
    } finally {
      setTestPrintBusy(false);
    }
  };

  useEffect(() => {
    if (stage !== 'print' || !['printing', 'sent'].includes(printState) || !sessionId
      || (printState === 'sent' && printerQueueAvailable === true && printerQueueCount === 0)) return;
    let active = true;
    const checkPrint = async () => {
      try {
        const response = await fetch(`/api/print/jobs/${encodeURIComponent(sessionId)}`);
        const result = await response.json();
        if (!active || !response.ok) return;
        if (result.status === 'sent') {
          setPrintJobSubmitted(true);
          setPrinterQueueAvailable(result.queue?.available === true);
          setPrinterQueueCount(result.queue?.available === true && Number.isInteger(result.queue.count) ? result.queue.count : null);
          if (result.queue?.available === true && result.queue.count === 0) setPrintState('sent');
        }
        else if (result.status === 'failed') {
          setPrintError(printErrorMessage(result.error));
          setPrintState('failed');
        }
      } catch {
        return;
      }
    };
    const timer = window.setInterval(checkPrint, 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [printState, printerQueueAvailable, printerQueueCount, sessionId, stage]);

  useEffect(() => {
    if (stage !== 'print' || printState !== 'failed' || paymentMethod !== 'wallet' || !sessionId) return;
    let active = true;
    const checkWalletRefund = async () => {
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/payment`, { cache: 'no-store' });
        if (!response.ok) return;
        const result = await response.json();
        if (!active || result.method !== 'wallet') return;
        setWalletRefundStatus(result.refundStatus || null);
        if (result.status === 'refunded') {
          setPaymentMethod('wallet');
          setPaymentMethodExpanded('wallet');
          setPaymentStatus('setup');
          setPaymentMethodSelected(true);
          setPrintState('idle');
          setStage('payment');
        }
      } catch {
        return;
      }
    };
    void checkWalletRefund();
    const timer = window.setInterval(checkWalletRefund, 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [paymentMethod, printState, sessionId, stage]);

  const moveToPayment = async () => {
    if (!canContinue || pdfPreparationBusy || !sessionId) return;
    setPdfPreparationBusy(true);
    setPdfPreparationError('');
    try {
      const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/prepare-pdfs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          files: fileLines.map(({ file, settings }) => ({ fileId: file.id, orientation: settings.orientation })),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error === 'word-conversion-failed'
          ? 'Install Microsoft Word on this station to convert DOC/DOCX files.'
          : result.error === 'page-count-unavailable'
            ? 'The converted PDF page count could not be read. Check the source document and try again.'
            : result.error === 'file-too-large'
              ? 'A converted PDF exceeds the station file-size limit.'
              : result.error === 'session-expired'
                ? 'This job expired. Start a new job.'
                : result.error === 'file-conversion-in-progress'
                  ? 'File conversion is already running. Please wait and try again.'
                  : `Could not prepare PDF files (${result.error || response.status}). Check the files and try again.`);
      }

      const preparedFiles = Array.isArray(result.files) ? result.files : [];
      if (preparedFiles.length !== files.length) throw new Error('The station returned an incomplete PDF file list. Please retry.');
      const existingFiles = new Map(files.map((file) => [file.id, file]));
      const nextFiles: PrintFile[] = preparedFiles.map((prepared: {
        id: string;
        name: string;
        size: number;
        mimeType: string;
        url: string;
        pages: number | null;
        pagesChecked: boolean;
      }) => {
        const existing = existingFiles.get(prepared.id);
        if (!existing) throw new Error('The station returned an unknown file. Please retry.');
        return {
          ...existing,
          name: prepared.name,
          size: prepared.size,
          type: prepared.mimeType,
          url: prepared.url,
          isImage: prepared.mimeType.startsWith('image/'),
          pages: typeof prepared.pages === 'number' ? prepared.pages : null,
          pagesChecked: Boolean(prepared.pagesChecked),
        };
      });
      setFiles(nextFiles);
      setPreviewAttempt((attempt) => attempt + 1);

      const nextFilesById = new Map(nextFiles.map((file) => [file.id, file]));
      const changedPageRange = fileLines.some(({ file, settings }) => {
        const prepared = nextFilesById.get(file.id);
        return prepared && Boolean(rangeProblem(settings, prepared, prepared.pages || 0));
      });
      if (changedPageRange) {
        setPdfPreparationError("PDF conversion changed a file's page count. Review the page range and continue again.");
        return;
      }

      setPaymentStatus('setup');
      setPaymentMethod('upi');
      setPaymentMethodSelected(false);
      setPaymentMethodExpanded(null);
      setPaymentImageUrl('');
      setPaymentError('');
      setStage('payment');
    } catch (error) {
      setPdfPreparationError(error instanceof Error ? error.message : 'Could not prepare PDF files. Please retry.');
    } finally {
      setPdfPreparationBusy(false);
    }
  };

  const toggleApplyAll = (checked: boolean) => {
    if (checked) {
      setSharedSettings(fileSettings[files[0]?.id] ?? defaultFileSettings);
    } else {
      setFileSettings(Object.fromEntries(files.map((file) => [file.id, { ...sharedSettings }])));
    }
    setApplyAll(checked);
    setPaymentStatus('setup');
    setPdfPreparationError('');
  };

  const updateShared = (patch: Partial<FileSettings>) => {
    setSharedSettings((current) => ({ ...current, ...patch }));
    setPaymentStatus('setup');
    setPdfPreparationError('');
  };

  const pageCountFieldFor = (file: PrintFile) => {
    if (file.isImage) return null;
    if (file.pages) return <div className="control-group"><span className="field-title">{tx('Pages in this file', 'இந்த கோப்பில் உள்ள பக்கங்கள்')}</span><span className="detected-pages">{file.pages} {tx('page(s)', 'பக்கங்கள்')}</span></div>;
    if (!file.pagesChecked) return <div className="control-group"><span className="field-title">{tx('Pages in this file', 'இந்த கோப்பில் உள்ள பக்கங்கள்')}</span><span className="detected-pages">{tx('Counting pages…', 'பக்கங்களை எண்ணுகிறது…')}</span></div>;
    return <div className="control-group"><span className="field-title">{tx('Pages in this file', 'இந்த கோப்பில் உள்ள பக்கங்கள்')}</span><span className="field-error" role="alert">{tx('Could not count pages. Use a readable supported file or PDF.', 'பக்கங்களை எண்ண முடியவில்லை. படிக்கக்கூடிய ஆதரிக்கப்பட்ட கோப்பு அல்லது PDF-ஐப் பயன்படுத்தவும்.')}</span></div>;
  };

  const sharedPageField = () => {
    const documents = files.filter((file) => !file.isImage);
    if (!documents.length) return null;
    const unknown = documents.filter((file) => !file.pages);
    if (!unknown.length) return <div className="control-group"><span className="field-title">{tx('Pages', 'பக்கங்கள்')}</span><span className="detected-pages">{tx('Counted for each file', 'ஒவ்வொரு கோப்பிற்கும் எண்ணப்பட்டது')}</span></div>;
    if (unknown.some((file) => !file.pagesChecked)) return <div className="control-group"><span className="field-title">{tx('Pages', 'பக்கங்கள்')}</span><span className="detected-pages">{tx('Counting pages…', 'பக்கங்களை எண்ணுகிறது…')}</span></div>;
    return <p className="field-error" role="alert">{tx('Could not count pages for some files. Use readable supported files or PDFs.', 'சில கோப்புகளின் பக்கங்களை எண்ண முடியவில்லை. படிக்கக்கூடிய ஆதரிக்கப்பட்ட கோப்புகள் அல்லது PDF-களைப் பயன்படுத்தவும்.')}</p>;
  };

  const renderSettingsFields = (settings: FileSettings, hidePages: boolean, errorText: string, label: string, change: (patch: Partial<FileSettings>) => void, pageCountField: JSX.Element | null) => <>
    <fieldset className="control-group"><legend>{tx('Color', 'நிறம்')}</legend><div className="segmented-control"><button className={settings.colorMode === 'bw' ? 'chosen' : ''} onClick={() => change({ colorMode: 'bw' })}><span className="mode-dot mono" /> {tx('Black & white', 'கருப்பு வெள்ளை')}</button><button className={settings.colorMode === 'color' ? 'chosen' : ''} onClick={() => change({ colorMode: 'color' })}><span className="mode-dot color" /> {tx('Color', 'வண்ணம்')}</button></div></fieldset>
    <fieldset className="control-group"><legend>{tx('Page orientation · A4 paper', 'பக்கத் திசை · A4 காகிதம்')}</legend><div className="segmented-control"><button className={settings.orientation === 'portrait' ? 'chosen' : ''} onClick={() => change({ orientation: 'portrait' })}><RectangleVertical size={15} /> {tx('Portrait', 'நீளவாக்கு')}</button><button className={settings.orientation === 'landscape' ? 'chosen' : ''} onClick={() => change({ orientation: 'landscape' })}><RectangleHorizontal size={15} /> {tx('Landscape', 'அகலவாக்கு')}</button></div><small className="helper-text">{tx('Pages fit A4 without cropping. Portrait content rotates 90° on landscape paper to keep its size.', 'பக்கங்கள் வெட்டப்படாமல் A4-ல் பொருந்தும். அளவைக் காக்க, அகலவாக்குத் தாளில் நீளவாக்கு உள்ளடக்கம் 90° சுழற்றப்படும்.')}</small></fieldset>
    <div className="form-row">{pageCountField}<div className="control-group"><span className="field-title">{tx('Copies', 'பிரதிகள்')}</span><span className="number-stepper"><button aria-label={`${tx('Remove one copy of', 'ஒரு பிரதியைக் குறைக்கவும்')} ${label}`} onClick={() => change({ copies: Math.max(1, settings.copies - 1) })}><Minus size={15} /></button><strong>{settings.copies}</strong><button aria-label={`${tx('Add one copy of', 'ஒரு பிரதியைச் சேர்க்கவும்')} ${label}`} onClick={() => change({ copies: Math.min(99, settings.copies + 1) })}><Plus size={15} /></button></span></div></div>
    {!hidePages && <fieldset className="control-group"><legend>{tx('Pages to print', 'Print செய்ய வேண்டிய பக்கங்கள்')}</legend><div className="page-choice"><div className="segmented-control compact"><button className={settings.pageMode === 'all' ? 'chosen' : ''} onClick={() => change({ pageMode: 'all' })}>{tx('All pages', 'அனைத்து பக்கங்கள்')}</button><button className={settings.pageMode === 'custom' ? 'chosen' : ''} onClick={() => change({ pageMode: 'custom' })}>{tx('Custom range', 'தேர்ந்தெடுத்த வரம்பு')}</button></div>{settings.pageMode === 'custom' && <input className="range-field" aria-label={`${tx('Custom page range for', 'பக்க வரம்பு')} ${label}`} value={settings.pageRange} onChange={(event) => change({ pageRange: event.target.value })} placeholder="1-3, 6" />}</div><small className={`helper-text ${errorText ? 'field-error' : ''}`} role={errorText ? 'alert' : undefined}>{errorText || tx('Use commas and hyphens, such as 1-3, 6.', 'உதாரணம்: 1-3, 6. கமா மற்றும் ஹைபனைப் பயன்படுத்தவும்.')}</small></fieldset>}
  </>;

  const startNewJob = () => {
    setUsbFilesImported(false);
    setUsbImportedDrive('');
    setUsbEjectComplete(false);
    setUsbEjectError('');
    regenerateQr();
    setSides('single');
    if (onStartNewJob) onStartNewJob();
    else onBackToServices?.();
  };

  useEffect(() => {
    if (stage !== 'print' || printState !== 'sent' || printerQueueAvailable !== true || printerQueueCount !== 0) return;
    const usbEjectPending = collectionStatus === 'received' && usbFilesImported && !usbEjectComplete;
    const timeout = window.setTimeout(startNewJob, collectionStatus === 'received' && !usbEjectPending ? 3_000 : 180_000);
    return () => window.clearTimeout(timeout);
  }, [stage, printState, printerQueueAvailable, printerQueueCount, collectionStatus, usbFilesImported, usbEjectComplete]);

  useEffect(() => {
    if (!phoneTransferOnly || stage !== 'phone-transfer' || paymentStatus !== 'paid' || !scanPhoneTransfer) return;
    const timeout = window.setTimeout(startNewJob, 180_000);
    return () => window.clearTimeout(timeout);
  }, [phoneTransferOnly, stage, paymentStatus, Boolean(scanPhoneTransfer)]);

  const changeVoiceLanguage = (next: VoiceLanguage) => {
    setVoiceLanguage(next);
    try { window.localStorage.setItem(voiceStorageKey, next); } catch { /* The preference remains available for this page session. */ }
  };

  const handleStationVoiceCommand = (transcript: string) => {
    const command = normalizedVoiceCommand(transcript);
    const matches = (english: string[], tamil: string[]) => voiceCommandMatches(command, voiceLanguage === 'ta' ? tamil : english);
    if (stage === 'welcome' && matches(['continue', 'start', 'next'], ['தொடரவும்', 'அடுத்தது', 'தொடங்கு'])) {
      if (!validIndianMobileNumber(customerPhone)) return spokenText(voiceLanguage, 'Please enter a valid 10-digit Indian mobile number first.', 'முதலில் சரியான 10 இலக்க இந்திய கைபேசி எண்ணை உள்ளிடவும்.');
      void continueFromWelcome();
      return spokenText(voiceLanguage, 'Thank you. Preparing your secure upload QR code.', 'நன்றி. உங்கள் பாதுகாப்பான பதிவேற்ற QR குறியீட்டைத் தயார் செய்கிறேன்.');
    }
    if (stage === 'connect' && matches(['connected', 'wifi connected', 'show upload qr'], ['இணைந்தது', 'வைஃபை இணைந்தது', 'இரண்டாவது QR காட்டு'])) {
      return spokenText(voiceLanguage, 'Once your phone is connected, scan the second QR to open PrinScaX and share your files.', 'தொலைபேசி இணைந்ததும், இரண்டாவது QR-ஐ ஸ்கேன் செய்து PrinScaX-ஐத் திறந்து கோப்புகளைப் பகிருங்கள்.');
    }
    if (stage === 'receive') {
      if (matches(['choose files', 'browse files', 'select files', 'upload files'], ['கோப்புகளைத் தேர்வு', 'கோப்புகளை தேர்வு', 'கோப்புகளைத் தேர்ந்தெடு', 'பதிவேற்று'])) {
        if (receiveStatus === 'failed') return spokenText(voiceLanguage, 'The transfer failed. Say regenerate QR or use the button on screen.', 'கோப்பு பரிமாற்றம் தோல்வியடைந்தது. QR ஐ மீண்டும் உருவாக்கவும் அல்லது திரையில் உள்ள பொத்தானைப் பயன்படுத்தவும்.');
        fileInput.current?.click();
        return spokenText(voiceLanguage, 'Choose your documents in the file picker.', 'கோப்பு தேர்வியில் ஆவணங்களைத் தேர்ந்தெடுக்கவும்.');
      }
      if (receiveStatus === 'success' && matches(['continue', 'print options', 'next'], ['தொடரவும்', 'அச்சு விருப்பங்கள்', 'அடுத்தது'])) {
        setStage('options');
        return spokenText(voiceLanguage, 'Opening print options.', 'அச்சு விருப்பங்களைத் திறக்கிறேன்.');
      }
      if (matches(['back', 'go back'], ['பின்னால்', 'திரும்பு', 'முந்தையது'])) {
        if (onBackToServices) onBackToServices();
        else setStage('welcome');
        return spokenText(voiceLanguage, 'Returning to the welcome page.', 'வரவேற்புப் பக்கத்திற்குத் திரும்புகிறேன்.');
      }
    }
    if (stage === 'options') {
      if (matches(['black and white', 'black white', 'monochrome'], ['கருப்பு வெள்ளை', 'கருப்பு மற்றும் வெள்ளை', 'கருப்பு வெள்ளையில்'])) {
        setSharedSettings((current) => ({ ...current, colorMode: 'bw' }));
        setFileSettings(Object.fromEntries(files.map((file) => [file.id, { ...(fileSettings[file.id] ?? defaultFileSettings), colorMode: 'bw' }])));
        setPaymentStatus('setup');
        return spokenText(voiceLanguage, 'Black and white selected for the files.', 'கோப்புகளுக்கு கருப்பு வெள்ளை தேர்ந்தெடுக்கப்பட்டது.');
      }
      if (matches(['color', 'colour'], ['நிறம்', 'வண்ணம்', 'கலர்'])) {
        setSharedSettings((current) => ({ ...current, colorMode: 'color' }));
        setFileSettings(Object.fromEntries(files.map((file) => [file.id, { ...(fileSettings[file.id] ?? defaultFileSettings), colorMode: 'color' }])));
        setPaymentStatus('setup');
        return spokenText(voiceLanguage, 'Color selected for the files.', 'கோப்புகளுக்கு வண்ண அச்சு தேர்ந்தெடுக்கப்பட்டது.');
      }
      if (matches(['all pages', 'every page'], ['அனைத்து பக்கங்கள்', 'எல்லா பக்கங்களும்'])) {
        setSharedSettings((current) => ({ ...current, pageMode: 'all' }));
        setFileSettings(Object.fromEntries(files.map((file) => [file.id, { ...(fileSettings[file.id] ?? defaultFileSettings), pageMode: 'all' }])));
        setPaymentStatus('setup');
        return spokenText(voiceLanguage, 'All pages selected.', 'அனைத்து பக்கங்களும் தேர்ந்தெடுக்கப்பட்டன.');
      }
      if (matches(['one copy', 'single copy'], ['ஒரு நகல்', 'ஒரு காப்பி'])) {
        setSharedSettings((current) => ({ ...current, copies: 1 }));
        setFileSettings(Object.fromEntries(files.map((file) => [file.id, { ...(fileSettings[file.id] ?? defaultFileSettings), copies: 1 }])));
        setPaymentStatus('setup');
        return spokenText(voiceLanguage, 'One copy selected for the files.', 'கோப்புகளுக்கு ஒரு நகல் தேர்ந்தெடுக்கப்பட்டது.');
      }
      if (matches(['continue', 'payment', 'next'], ['தொடரவும்', 'கட்டணம்', 'அடுத்தது'])) {
        if (!canContinue) return spokenText(voiceLanguage, 'Check the print options and price on screen before continuing.', 'தொடர்வதற்கு முன் திரையில் அச்சு விருப்பங்களையும் விலையையும் சரிபார்க்கவும்.');
        moveToPayment();
        return spokenText(voiceLanguage, 'Opening payment. Complete payment using the controls on screen.', 'கட்டணப் பக்கத்தைத் திறக்கிறேன். திரையில் உள்ள கட்டுப்பாடுகள் மூலம் கட்டணத்தைச் செலுத்தவும்.');
      }
      if (matches(['back', 'documents', 'go back'], ['பின்னால்', 'ஆவணங்கள்', 'திரும்பு'])) {
        setStage('receive');
        return spokenText(voiceLanguage, 'Returning to the documents.', 'ஆவணங்களுக்குத் திரும்புகிறேன்.');
      }
    }
    if (stage === 'payment' && paymentStatus !== 'paid' && matches(['back', 'print options', 'go back'], ['பின்னால்', 'அச்சு விருப்பங்கள்', 'திரும்பு'])) {
      setStage('options');
      setPaymentStatus('setup');
      setPaymentError('');
      return spokenText(voiceLanguage, 'Returning to print options.', 'அச்சு விருப்பங்களுக்குத் திரும்புகிறேன்.');
    }
    if (stage === 'payment' || stage === 'print') return spokenText(voiceLanguage, 'For security, payment and printing must be confirmed with the on-screen controls.', 'பாதுகாப்பிற்காக, கட்டணம் மற்றும் அச்சிடுதலை திரையில் உள்ள கட்டுப்பாடுகள் மூலம் உறுதிப்படுத்தவும்.');
    return spokenText(voiceLanguage, 'I did not recognize that command. Say continue, back, choose files, black and white, or color.', 'கட்டளை புரியவில்லை. தொடரவும், திரும்பு, கோப்புகளைத் தேர்வு, கருப்பு வெள்ளை அல்லது வண்ணம் என்று சொல்லவும்.');
  };

  const stationVoiceGuide = stage === 'welcome'
    ? spokenText(voiceLanguage, 'YOUR NEIGHBOURHOOD SERVICE STATION. A warm welcome from Keshar CSC. I’m Printa, your friendly print assistant. I’ll guide you from file upload to collecting your printouts. Please enter your 10-digit mobile number and choose Continue. Your number is linked to this print job so the attendant can identify it.', 'உங்கள் அருகிலுள்ள சேவை நிலையத்திற்கு வரவேற்கிறோம். Keshar CSC சார்பாக அன்பான வரவேற்பு. நான் பிரிண்டா, உங்கள் அன்பான அச்சு உதவியாளர். கோப்புகளைப் பதிவேற்றுவது முதல் அச்சுப் பிரதிகளைப் பெறுவது வரை வழிகாட்டுவேன். உங்கள் 10 இலக்க கைபேசி எண்ணை உள்ளிட்டு தொடரவும் என்பதைத் தேர்ந்தெடுக்கவும். உங்கள் வேலையைப் பணியாளர் அடையாளம் காண இந்த எண் இணைக்கப்படும்.')
    : stage === 'connect'
      ? spokenText(voiceLanguage, 'First scan the Wi-Fi QR code to connect your phone, if needed. Then scan the second QR code to open PrinScaX and send your documents to the station.', 'தேவைப்பட்டால் முதலில் Wi-Fi QR குறியீட்டை ஸ்கேன் செய்து தொலைபேசியை இணைக்கவும். பின்னர் இரண்டாவது QR குறியீட்டை ஸ்கேன் செய்து PrinScaX-ஐத் திறந்து ஆவணங்களை நிலையத்திற்கு அனுப்பவும்.')
    : stage === 'receive'
      ? receiveStatus === 'success'
        ? spokenText(voiceLanguage, 'I received your files successfully. Please verify the files shown on screen. Choose Add more files to scan the QR and send another batch, or continue to print options when ready.', 'உங்கள் கோப்புகள் வெற்றிகரமாக வந்துவிட்டன. திரையில் காட்டப்படும் கோப்புகளைச் சரிபார்க்கவும். மேலும் கோப்புகளைச் சேர்க்க என்பதைத் தேர்ந்தெடுத்து QR-ஐ ஸ்கேன் செய்து அனுப்பலாம் அல்லது தயாரானதும் அச்சு விருப்பங்களுக்குச் செல்லலாம்.')
        : receiveStatus === 'failed'
          ? spokenText(voiceLanguage, `I could not receive the files. ${receiveError} Please check the file and try again, or ask the attendant for a new upload QR code.`, `கோப்புகளைப் பெற முடியவில்லை. ${receiveError} கோப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும் அல்லது புதிய பதிவேற்ற QR குறியீட்டைக் கேளுங்கள்.`)
        : spokenText(voiceLanguage, 'Your files will appear here after upload. On your phone, tap Choose files, add your documents or images, then tap Send to print station. I will confirm when they arrive.', 'பதிவேற்றியதும் உங்கள் கோப்புகள் இங்கே தோன்றும். தொலைபேசியில் கோப்புகளைத் தேர்வு என்பதைத் தட்டி ஆவணங்கள் அல்லது படங்களைச் சேர்த்து, அச்சு நிலையத்திற்கு அனுப்பு என்பதைத் தட்டுங்கள். கோப்புகள் வந்ததும் நான் உறுதிப்படுத்துவேன்.')
      : stage === 'options'
        ? spokenText(voiceLanguage, 'Please select your print options. Choose black and white or color, set copies and pages, and review the total on screen. When everything looks right, choose Continue to payment.', 'அச்சிடும் விருப்பங்களைத் தேர்ந்தெடுக்கவும். கருப்பு வெள்ளை அல்லது வண்ணம், பிரதிகள் மற்றும் பக்கங்களை அமைத்து, திரையில் மொத்தத் தொகையைச் சரிபார்க்கவும். எல்லாம் சரியாக இருந்தால் கட்டணத்திற்குத் தொடரவும் என்பதைத் தேர்ந்தெடுக்கவும்.')
        : stage === 'payment'
          ? paymentStatus === 'paid'
            ? phoneTransferOnly
              ? spokenText(voiceLanguage, 'Payment confirmed. Preparing your phone transfer.', 'கட்டணம் உறுதிசெய்யப்பட்டது. தொலைபேசி பரிமாற்றம் தயாராகிறது.')
              : spokenText(voiceLanguage, `Payment is confirmed for ${total.toFixed(2)} rupees. Please click Send to printer.`, `${total.toFixed(2)} ரூபாய்க்கான கட்டணம் உறுதிசெய்யப்பட்டது. அச்சுப்பொறிக்கு அனுப்பு என்பதைத் தட்டவும்.`)
            : spokenText(voiceLanguage, `The amount due is ${total.toFixed(2)} rupees. Choose UPI or Student Wallet and wait for payment verification before continuing.`, `செலுத்த வேண்டிய தொகை ${total.toFixed(2)} ரூபாய். UPI அல்லது Student Wallet-ஐத் தேர்ந்தெடுத்து, தொடர்வதற்கு முன் கட்டண உறுதிப்பாட்டிற்காகக் காத்திருக்கவும்.`)
          : stage === 'phone-transfer'
            ? spokenText(voiceLanguage, 'First scan the Wi-Fi QR to connect your phone, if needed. Then scan the PrinScaX QR and approve access to download your documents.', 'தேவைப்பட்டால் முதலில் Wi-Fi QR-ஐ ஸ்கேன் செய்து தொலைபேசியை இணைக்கவும். பின்னர் PrinScaX QR-ஐ ஸ்கேன் செய்து, ஆவணங்களைப் பதிவிறக்க அனுமதி அளிக்கவும்.')
          : stage === 'print'
            ? printState === 'sent'
              ? printerQueueAvailable !== true
                ? spokenText(voiceLanguage, 'The job was sent to the printer. I am checking the printer queue before asking you to confirm collection.', 'வேலை அச்சுப்பொறிக்கு அனுப்பப்பட்டது. பெற்றதை உறுதிப்படுத்தக் கேட்பதற்கு முன் அச்சுப்பொறி வரிசையைச் சரிபார்க்கிறேன்.')
                : printerQueueCount !== 0
                  ? spokenText(voiceLanguage, 'Your job is in the printer queue. Please wait while the queued pages print.', 'அச்சுப்பொறி வரிசையில் உங்கள் வேலை உள்ளது. வரிசையிலுள்ள பக்கங்கள் அச்சாகும் வரை காத்திருக்கவும்.')
                  : collectionStatus === 'received'
                ? spokenText(voiceLanguage, 'Thank you for confirming that you received your printouts. Thanks for visiting PrinScaX, and we hope to see you again soon!', 'அச்சுப் பிரதிகளைப் பெற்றுவிட்டதாக உறுதிசெய்ததற்கு நன்றி. PrinScaX-க்கு வருகை தந்ததற்கும் நன்றி. மீண்டும் வருக!')
                : collectionStatus === 'not-received'
                  ? spokenText(voiceLanguage, 'I’m sorry you have not received your printouts yet. Please ask the attendant for help. Thank you for visiting Keshar CSC; we hope to see you again soon.', 'அச்சுப் பிரதிகள் இன்னும் கிடைக்காததற்கு வருந்துகிறோம். உதவிக்கு நிலையப் பணியாளரை அணுகவும். Keshar CSC-க்கு வருகை தந்ததற்கு நன்றி. மீண்டும் வருக!')
                  : spokenText(voiceLanguage, 'Your printouts were sent to the printer. Please collect them from the tray, then tap Received or Not received.', 'உங்கள் அச்சுப் பிரதிகள் அச்சுப்பொறிக்கு அனுப்பப்பட்டுவிட்டன. அச்சுத் தட்டிலிருந்து அவற்றை எடுத்துக்கொண்டு, கீழே உள்ள பொத்தான்களில் ஒன்றைத் தேர்ந்தெடுக்கவும்.')
              : printState === 'printing'
                ? spokenText(voiceLanguage, 'Your job is being sent to the printer. Please wait a moment.', 'உங்கள் அச்சு வேலை அச்சுப்பொறிக்கு அனுப்பப்படுகிறது. சிறிது நேரம் காத்திருக்கவும்.')
                : spokenText(voiceLanguage, 'Payment is confirmed. Please click Send to printer to start printing.', 'கட்டணம் உறுதிசெய்யப்பட்டது. அச்சிடத் தொடங்க அச்சுப்பொறிக்கு அனுப்பு என்பதைத் தட்டவும்.')
            : '';

  const togglePaymentMethod = (method: 'upi' | 'wallet') => {
    if (['creating', 'waiting'].includes(paymentStatus) && paymentMethod !== method) return;
    if (paymentMethodExpanded === method) {
      setPaymentMethodExpanded(null);
      return;
    }
    if (paymentStatus === 'failed' && paymentMethod !== method) {
      setPaymentStatus('setup');
      setPaymentError('');
    }
    setPaymentMethod(method);
    setPaymentMethodSelected(true);
    setPaymentMethodExpanded(method);
  };

  const setUsbSearchAtCursor = (value: string, cursor: number) => {
    setUsbSearchQuery(value);
    window.requestAnimationFrame(() => {
      const input = usbSearchInput.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(cursor, cursor);
    });
  };

  const insertUsbSearchText = (text: string) => {
    const input = usbSearchInput.current;
    const start = input?.selectionStart ?? usbSearchQuery.length;
    const end = input?.selectionEnd ?? start;
    setUsbSearchAtCursor(`${usbSearchQuery.slice(0, start)}${text}${usbSearchQuery.slice(end)}`, start + text.length);
  };

  const backspaceUsbSearch = () => {
    const input = usbSearchInput.current;
    const start = input?.selectionStart ?? usbSearchQuery.length;
    const end = input?.selectionEnd ?? start;
    if (start === 0 && end === 0) return;
    const previousCharacter = start === end ? Array.from(usbSearchQuery.slice(0, start)).pop() : '';
    const removeFrom = start - (previousCharacter?.length || 0);
    setUsbSearchAtCursor(`${usbSearchQuery.slice(0, removeFrom)}${usbSearchQuery.slice(end)}`, removeFrom);
  };

  const normalizedUsbSearch = usbSearchQuery.normalize('NFKC').toLowerCase().trim();
  const matchingUsbFiles = usbFiles.filter((file) => !normalizedUsbSearch
    || `${file.name} ${file.path}`.normalize('NFKC').toLowerCase().includes(normalizedUsbSearch));

  return (
    <div className="customer-app">
      <header className="site-header">
        <a className="brand" href="/" onClick={(event) => { event.preventDefault(); startNewJob(); }} aria-label="PrinScaX home">
          <span className="brand-mark"><Layers2 size={19} strokeWidth={2.2} /></span>
          <span>PrinScaX<span className="brand-period">.</span></span>
        </a>
        <div className="header-actions">{stage === 'welcome' && <button className="admin-header-button" onClick={() => { setAdminTab('pricing'); setAdminPin(''); setAdminPinMessage(''); setStage('admin-login'); }}><Settings2 size={15} /> Admin</button>}{stage === 'admin' && <button className="admin-header-button" onClick={() => { lockPriceControl(); if (onBackToServices) onBackToServices(); else setStage('welcome'); }}><ArrowLeft size={15} /> Back to station</button>}<div className="header-state"><span className="live-dot" /> PRINT STATION</div></div>
      </header>

      <main ref={flowMainRef} className={`flow-main print-flow-main stage-${stage}`}>
        {stage !== 'admin' && stage !== 'admin-login' && <nav className="stepper" aria-label="Print order progress">
          {stageLabels.map((label, index) => <div className={`step ${index === currentStage ? 'active' : ''} ${index < currentStage ? 'done' : ''}`} key={label}>
            <span className="step-dot">{index < currentStage ? <Check size={13} /> : `0${index + 1}`}</span>
            <span className="step-label">{localizedStageLabels[index]}</span>
            {index < stageLabels.length - 1 && <span className="step-rule" />}
          </div>)}
        </nav>}
        {stage !== 'admin' && stage !== 'admin-login' && <VoiceControls language={voiceLanguage} onLanguageChange={changeVoiceLanguage} guide={stationVoiceGuide} onCommand={handleStationVoiceCommand} enabled={voiceEnabled} showControls={false} />}
        {['admin', 'options', 'payment'].includes(stage) && pricingError && <div className="payment-error" role="alert"><span>{pricingError}</span><button type="button" className="text-button" onClick={() => void loadPricing()}>Retry pricing</button></div>}

        {stage === 'admin-login' && <section className="flow-panel admin-page">
          <div className="admin-page-heading"><div><span className="overline">PrinScaX · STATION ADMIN</span><h1>Admin access</h1><p>Enter the manager PIN to open Admin.</p></div><span className="stage-icon"><ShieldCheck size={20} /></span></div>
          <form className="price-lock-panel" onSubmit={(event) => { event.preventDefault(); void unlockAdmin(); }}>
            <label className="price-lock-field">Manager PIN<input type="password" inputMode="numeric" autoComplete="off" required minLength={4} maxLength={8} value={adminPin} disabled={adminPinChecking} onChange={(event) => { setAdminPin(event.target.value.replace(/\D/g, '').slice(0, 8)); setAdminPinMessage(''); }} placeholder="4-8 digit PIN" /></label>
            <div className="price-lock-actions"><button type="submit" className="primary-button" disabled={adminPinChecking || adminPin.length < 4}>{adminPinChecking ? 'Checking...' : 'Open Admin'}</button><button type="button" className="text-button" disabled={adminPinChecking} onClick={() => { setAdminPin(''); setAdminPinMessage(''); if (onBackToServices) onBackToServices(); else setStage('welcome'); }}>Cancel</button></div>
            {adminPinMessage && <small className="price-lock-error" role="alert">{adminPinMessage}</small>}
          </form>
        </section>}

        {stage === 'admin' && <section className="flow-panel admin-page">
          <div className="admin-page-heading"><div><span className="overline">PrinScaX · STATION ADMIN</span><h1>Admin controls</h1><p>Manage station pricing and operator security settings.</p></div><span className="stage-icon"><Settings2 size={20} /></span></div>
          <div className="admin-tabs" role="tablist" aria-label="Admin control categories"><button role="tab" aria-selected={adminTab === 'pricing'} className={adminTab === 'pricing' ? 'selected' : ''} onClick={() => setAdminTab('pricing')}><IndianRupee size={15} /> Pricing</button><button role="tab" aria-selected={adminTab === 'authenticator'} className={adminTab === 'authenticator' ? 'selected' : ''} onClick={() => setAdminTab('authenticator')}><ShieldCheck size={15} /> Authenticator</button><button role="tab" aria-selected={adminTab === 'wifi'} className={adminTab === 'wifi' ? 'selected' : ''} onClick={() => setAdminTab('wifi')}><Wifi size={15} /> Wi-Fi</button><button role="tab" aria-selected={adminTab === 'customers'} className={adminTab === 'customers' ? 'selected' : ''} onClick={() => setAdminTab('customers')}><FileText size={15} /> Customers</button><button role="tab" aria-selected={adminTab === 'voice'} className={adminTab === 'voice' ? 'selected' : ''} onClick={() => setAdminTab('voice')}><Volume2 size={15} /> Voice</button></div>
          {adminTab === 'pricing' && <section className="admin-tab-panel" role="tabpanel" aria-label="Pricing"><div className="admin-pricing-heading"><div><span className="overline">CUSTOMER RATES</span><h2>Pricing rates</h2></div><IndianRupee size={18} /></div>
            {priceControlUnlocked ? <>
              <div className="price-control-header"><span>Price controls unlocked</span><button type="button" className="text-button" onClick={lockPriceControl}>Lock pricing</button></div>
              <div className="rate-grid">
                <label>Black &amp; white <small>INR / page</small><input type="number" min="0" step="0.01" disabled={!pricingReady || pricingSaving} value={bwRate} onChange={(event) => setBwRate(Math.max(0, Number(event.target.value)))} /></label>
                <label>Color <small>INR / page</small><input type="number" min="0" step="0.01" disabled={!pricingReady || pricingSaving} value={colorRate} onChange={(event) => setColorRate(Math.max(0, Number(event.target.value)))} /></label>
                <label>Two-sided <small>INR / page</small><input type="number" min="0" step="0.01" disabled={!pricingReady || pricingSaving} value={duplexRate} onChange={(event) => setDuplexRate(Math.max(0, Number(event.target.value)))} /></label>
                <label>Scan <small>INR / page</small><input type="number" min="0" step="0.01" disabled={!pricingReady || pricingSaving} value={scanRate} onChange={(event) => setScanRate(Math.max(0, Number(event.target.value)))} /></label>
              </div>
              <label className="price-lock-field">Manager PIN to save<input type="password" inputMode="numeric" autoComplete="off" minLength={4} maxLength={8} value={priceControlPin} onChange={(event) => { setPriceControlPin(event.target.value.replace(/\D/g, '').slice(0, 8)); setPriceControlMessage(''); }} placeholder="4-8 digit PIN" /></label>
              <div className="price-lock-actions"><button type="button" className="primary-button" disabled={!pricingReady || pricingSaving || priceControlPin.length < 4} onClick={() => void savePricing()}>{pricingSaving ? 'Saving...' : 'Save pricing'}</button></div>
              {priceControlMessage && <small role="status">{priceControlMessage}</small>}
            </> : <div className="price-lock-panel"><p>Enter the manager PIN to update the rates shown to customers.</p><label className="price-lock-field">Manager PIN<input type="password" inputMode="numeric" autoComplete="off" required minLength={4} value={priceControlPin} onChange={(event) => { setPriceControlPin(event.target.value.replace(/\D/g, '').slice(0, 8)); setPriceControlMessage(''); }} placeholder="4-8 digit PIN" /></label><div className="price-lock-actions"><button type="button" className="outline-button" disabled={priceControlChecking || priceControlPin.length < 4} onClick={() => void unlockPriceControl()}>{priceControlChecking ? 'Checking...' : 'Unlock price controls'}</button></div>{priceControlMessage && <small className="price-lock-error" role="status">{priceControlMessage}</small>}</div>}
          </section>}
          {adminTab === 'authenticator' && <section className="admin-tab-panel" role="tabpanel" aria-label="Authenticator"><div className="admin-pricing-heading"><div><span className="overline">OPERATOR SECURITY</span><h2>Station authenticator</h2></div><ShieldCheck size={18} /></div>{operatorTotpConfigured ? <div className="admin-auth-ready"><BadgeCheck size={20} /><div><strong>Authenticator is linked</strong><p>Use its current six-digit code to authorize cash confirmations and payment QR creation.</p></div></div> : <><p className="admin-tab-description">Link an authenticator app to authorize payments at this station. Scan the setup QR, then confirm with the current six-digit code.</p>{operatorTotpSetupUri ? <div className="authenticator-qr admin-auth-qr"><QRCodeSVG value={operatorTotpSetupUri} size={180} bgColor="#ffffff" fgColor="#173d32" level="M" /></div> : <div className="payment-waiting">Loading authenticator setup…</div>}<label className="admin-auth-code">Authenticator code<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={operatorTotpCode} onChange={(event) => setOperatorTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} /></label><button type="button" className="outline-button" disabled={operatorTotpCode.length !== 6 || !operatorTotpSetupUri} onClick={() => void confirmAuthenticatorSetup()}>Confirm authenticator setup</button></>}{operatorSetupNotice && <div className="payment-waiting" role="status">{operatorSetupNotice}</div>}</section>}
          {adminTab === 'wifi' && <section className="admin-tab-panel" role="tabpanel" aria-label="Wi-Fi settings"><div className="admin-pricing-heading"><div><span className="overline">CUSTOMER NETWORK</span><h2>Guest Wi-Fi QR</h2></div><Wifi size={18} /></div><p className="admin-tab-description">These details are encoded in the first QR shown to customers.</p><label className="wifi-admin-field">Guest network name<input required disabled={wifiLoadedFor !== stage} value={wifiName} onChange={(event) => { setWifiName(event.target.value); setWifiSaved(false); setWifiNote(''); }} autoComplete="off" /></label><label className="wifi-admin-field">Guest network password<input type="password" required minLength={8} disabled={wifiLoadedFor !== stage} value={wifiPassword} onChange={(event) => { setWifiPassword(event.target.value); setWifiSaved(false); setWifiNote(''); }} autoComplete="new-password" /></label><div className="wifi-actions"><button className="primary-button" disabled={wifiLoadedFor !== stage || !wifiName.trim() || wifiPassword.length < 8 || wifiSaved} onClick={() => void saveWifi()}>Save Wi-Fi settings</button>{wifiSaved && <button className="text-button" onClick={() => void forgetWifi()}>Forget saved network</button>}</div>{wifiNote && <div className="payment-waiting" role="status">{wifiNote}</div>}</section>}
          {adminTab === 'voice' && <section className="admin-tab-panel" role="tabpanel" aria-label="Voice settings">
            <div className="admin-pricing-heading"><div><span className="overline">CUSTOMER GUIDANCE</span><h2>Voice assistant</h2></div><Volume2 size={18} /></div>
            <p className="admin-tab-description">Enable automatic spoken guidance for the welcome, print and phone upload pages. Voice controls stay hidden, and microphone commands are unavailable. Browsers may require interaction before playing audio.</p>
            {voiceSettingAvailable ? <div className="wifi-actions"><button type="button" className="outline-button" disabled={voiceSettingBusy} onClick={() => void onSaveVoiceSetting(!voiceEnabled)}>{voiceSettingBusy ? 'Saving…' : voiceEnabled ? 'Disable voice assistant' : 'Enable voice assistant'}</button><span role="status">{voiceEnabled ? 'Enabled' : 'Disabled'}</span></div> : !voiceSettingError && <p className="admin-tab-description" role="status">Loading voice setting…</p>}
            {voiceSettingError && <div className="payment-error" role="alert"><span>{voiceSettingError}</span><button type="button" className="text-button" disabled={voiceSettingBusy} onClick={() => void onReloadVoiceSetting()}>Retry</button></div>}
          </section>}
          {adminTab === 'customers' && <section className="admin-tab-panel customer-records-panel" role="tabpanel" aria-label="Customer records"><div className="admin-pricing-heading"><div><span className="overline">LOCAL STATION LOG · 90-DAY RETENTION</span><h2>Customer visits</h2></div><FileText size={18} /></div><p className="admin-tab-description">Phone numbers and visit date/time are stored on this station. Customer photos are not captured.</p>{customerRecordsError ? <p className="customer-records-message" role="alert">{customerRecordsError}</p> : customerRecords.length ? <div className="customer-records-table-wrap"><table className="customer-records-table"><thead><tr><th>Mobile number</th><th>Date and time</th><th>Photo</th><th>Manage</th></tr></thead><tbody>{customerRecords.map((record) => <tr key={record.id}><td>+91 {record.phone}</td><td>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(record.createdAt))}</td><td>{record.photo ? 'Stored' : 'Not captured'}</td><td><button type="button" className="record-delete-button" aria-label={`Delete record for ${record.phone}`} title="Delete customer record" disabled={deletingCustomerRecord === record.id} onClick={() => void deleteCustomerRecord(record.id)}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div> : <p className="customer-records-message">No customer visits recorded yet.</p>}</section>}
        </section>}

        {stage === 'welcome' && <section className="flow-panel welcome-panel">
          <div className="welcome-brand-band">
            <span className="welcome-brand-mark"><Layers2 size={23} /></span>
            <span className="welcome-brand-name">PrinScaX</span>
            <span className="welcome-brand-rule" />
            <span className="welcome-brand-subtitle">{spokenText(voiceLanguage, 'PRINT · SCAN · CONNECT', 'அச்சு · ஸ்கேன் · இணைப்பு')}</span>
          </div>
          <div className="welcome-copy">
            {onBackToServices && <button className="text-button service-back-button" onClick={onBackToServices}><ArrowLeft size={15} /> {spokenText(voiceLanguage, 'Back to services', 'சேவைத் தேர்வுக்குத் திரும்பு')}</button>}
            <h1>{spokenText(voiceLanguage, 'Welcome to', 'வரவேற்கிறோம்')}<br /><em>PrinScaX</em></h1>
            <label className="customer-phone-field"><span>{spokenText(voiceLanguage, 'Mobile number', 'கைபேசி எண்')}</span><span className="phone-input-wrap"><span>+91</span><input type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} required value={customerPhone} onChange={(event) => { setCustomerPhone(event.target.value.replace(/\D/g, '').slice(0, 10)); setSessionError(''); }} aria-label={spokenText(voiceLanguage, '10-digit Indian mobile number', '10 இலக்க இந்திய கைபேசி எண்')} placeholder={spokenText(voiceLanguage, 'Enter 10-digit number', '10 இலக்க எண்ணை உள்ளிடவும்')} /></span><small>{spokenText(voiceLanguage, 'Your number helps the attendant identify your print job.', 'உங்கள் அச்சு வேலையைப் பணியாளர் அடையாளம் காண இந்த எண் உதவும்.')}</small></label>
            {sessionError && <p className="welcome-error" role="alert">{sessionError}</p>}
            <button className="welcome-continue-button" disabled={startingSession || customerPhone.length !== 10} onClick={() => void continueFromWelcome()}>{startingSession ? spokenText(voiceLanguage, 'Preparing your session…', 'தயாராகிறது…') : spokenText(voiceLanguage, 'Continue', 'தொடரவும்')} <ArrowRight size={19} /></button>
            <p className="welcome-consent-note"><ShieldCheck size={14} /> {spokenText(voiceLanguage, 'Your number is used for this print job only.', 'உங்கள் எண் இந்த அச்சு வேலைக்காக மட்டும் பயன்படுத்தப்படும்.')}</p>
          </div>
        </section>}

        {stage === 'connect' && <section className="flow-panel connect-panel">
          <div className="stage-heading"><div><span className="overline">{tx('STEP 02 · CONNECT · CUSTOMER', 'படி 02 · இணைப்பு · வாடிக்கையாளர்')} +91 {customerPhone}</span><h1>{tx('Connect & send', 'இணைந்து அனுப்புங்கள்')}</h1><p>{tx('Connect to Wi-Fi first if needed, then scan the PrinScaX QR to send your documents.', 'தேவைப்பட்டால் முதலில் Wi-Fi இணைப்பைப் பெறுங்கள்; பின்னர் ஆவணங்களை அனுப்ப PrinScaX QR-ஐ ஸ்கேன் செய்யுங்கள்.')}</p></div><span className="stage-icon"><Wifi size={20} /></span></div>
          <QrScanAppNote language={voiceLanguage} purpose="print" />
          <div className="phone-transfer-qr-grid">
            <section className="phone-transfer-qr-card">
              <strong>{tx('1 · Connect to Wi-Fi', '1 · Wi-Fi இணைப்பு')}</strong>
              <p>{tx('Scan this QR if your phone is not already connected.', 'உங்கள் தொலைபேசி ஏற்கனவே இணைக்கப்படவில்லை என்றால் இந்த QR-ஐ ஸ்கேன் செய்யவும்.')}</p>
              {wifiQrValue ? <><QRCodeSVG className="paid-scan-share-qr" value={wifiQrValue} title={tx('Scan to connect to station Wi-Fi', 'நிலைய Wi-Fi-யுடன் இணைய ஸ்கேன் செய்யவும்')} size={190} bgColor="#ffffff" fgColor="#173d32" level="M" /><small>{wifiName}</small></> : <div className="phone-transfer-qr-placeholder" role="status">{wifiLoadedFor !== stage ? tx('Loading saved Wi-Fi…', 'சேமித்த Wi-Fi தகவல் ஏற்றப்படுகிறது…') : tx('Wi-Fi QR is unavailable. Ask the attendant to configure station Wi-Fi, or connect manually.', 'Wi-Fi QR கிடைக்கவில்லை. நிலைய Wi-Fi-ஐ அமைக்கப் பணியாளரிடம் கேளுங்கள் அல்லது கைமுறையாக இணையுங்கள்.')}{wifiLoadedFor === stage && wifiNote && <small>{wifiNote}</small>}</div>}
            </section>
            <section className="phone-transfer-qr-card" aria-live="polite">
              <strong>{tx('2 · Open PrinScaX on your phone', '2 · தொலைபேசியில் PrinScaX-ஐத் திறக்கவும்')}</strong>
              <p>{tx('Scan this QR to choose and send your documents to the station.', 'ஆவணங்களைத் தேர்ந்தெடுத்து நிலையத்திற்கு அனுப்ப இந்த QR-ஐ ஸ்கேன் செய்யவும்.')}</p>
              {sessionId ? <><QRCodeSVG className="paid-scan-share-qr" value={uploadUrl} title={tx('Scan to upload documents to the station', 'நிலையத்திற்கு ஆவணங்களைப் பதிவேற்ற ஸ்கேன் செய்யவும்')} size={190} bgColor="#ffffff" fgColor="#173d32" level="M" /><small>{tx('Keep this upload link private.', 'இந்தப் பதிவேற்ற இணைப்பை ரகசியமாக வைத்திருங்கள்.')}</small></> : <div className="phone-transfer-qr-placeholder" role="status">{sessionError || tx('Preparing upload QR…', 'பதிவேற்ற QR தயாராகிறது…')}</div>}
            </section>
          </div>
          <div className="connect-actions"><button className="text-button" onClick={() => { setSessionError(''); if (onBackToServices) onBackToServices(); else setStage('welcome'); }}><ArrowLeft size={15} /> {spokenText(voiceLanguage, 'Back', 'பின்னால்')}</button><div className="connect-source-actions"><button type="button" className="outline-button institutional-docs-button" disabled={!sessionId} onClick={() => setShowInstitutionalDocuments(true)}><FolderOpen size={16} /> {tx('Institutional Documents', 'நிறுவன ஆவணங்கள்')}</button><button className="outline-button usb-select-button" disabled={!sessionId || usbBusy} onClick={() => { setStage('receive'); void scanUsbFiles(); }}><HardDrive size={16} /> {usbBusy ? tx('Finding USB files…', 'USB கோப்புகளைத் தேடுகிறது…') : tx('Select files from USB', 'USB-லிருந்து கோப்புகளைத் தேர்வு')}</button></div></div>
          {sessionError && <button className="text-button retry-api-button" onClick={() => void requestIntakeSession(customerPhone)}><RotateCcw size={14} /> Retry connection</button>}
        </section>}

        {stage === 'connect' && showInstitutionalDocuments && sessionId && <InstitutionalDocumentsDialog
          sessionId={sessionId}
          language={voiceLanguage}
          onClose={() => setShowInstitutionalDocuments(false)}
          onFilesAdded={() => { setShowInstitutionalDocuments(false); setReceiveStatus('waiting'); setStage('receive'); }}
        />}

        {stage === 'receive' && <section className="flow-panel receive-panel">
          <div className="stage-heading"><div><span className="overline">{tx('STEP 03 · DOCUMENT INTAKE · CUSTOMER', 'படி 03 · ஆவணப் பதிவேற்றம் · வாடிக்கையாளர்')} +91 {customerPhone}</span><h1>{tx('Receive your documents', 'உங்கள் ஆவணங்களைப் பெறுங்கள்')}</h1><p>{tx('Choose files here, or scan the upload QR from a phone connected to PrinScaX Wi-Fi.', 'இங்கே கோப்புகளைத் தேர்ந்தெடுக்கவும் அல்லது PrinScaX Wi-Fi-யுடன் இணைந்த தொலைபேசியில் பதிவேற்ற QR-ஐ ஸ்கேன் செய்யவும்.')}</p></div><div className="stage-heading-actions">{receiveStatus === 'success' && files.length > 0 && <button type="button" className="primary-button stage-continue-button" onClick={() => setStage('options')}>{tx('Continue to Print options', 'Print விருப்பங்களுக்குத் தொடரவும்')} <ArrowRight size={16} /></button>}<span className="stage-icon"><Upload size={20} /></span></div></div>
          <div className="back-row receive-back-row"><button type="button" className="text-button" onClick={() => setStage('connect')}><ArrowLeft size={15} /> {tx('Back to QR', 'QR திரைக்குத் திரும்பு')}</button></div>
          {receiveStatus === 'failed' ? <div className="failure-state" role="alert">
            <span className="failure-icon"><CircleAlert size={24} /></span><div><h2>{tx('Document transfer failed', 'கோப்பு அனுப்புதல் தோல்வியடைந்தது')}</h2><p>{receiveError || tx('Regenerate the intake QR to start a new session.', 'புதிய அமர்வைத் தொடங்க intake QR-ஐ மீண்டும் உருவாக்கவும்.')}</p></div>
            <button className="primary-button" onClick={startNewJob}><RotateCcw size={16} /> {tx('Regenerate QR', 'QR-ஐ மீண்டும் உருவாக்கவும்')}</button>
          </div> : <>
            <div className={`upload-zone ${dragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files); }}>
              <span className="upload-symbol"><Upload size={22} /></span><strong>{tx('Drop files to receive them', 'கோப்புகளை இங்கே விடுங்கள்')}</strong><span>{tx('PDF, PNG, JPEG, Excel, or DOCX · up to 25 MB', 'PDF, PNG, JPEG, Excel அல்லது DOCX · 25 MB வரை')}</span>
              <div className="upload-zone-actions"><button className="outline-button" onClick={() => fileInput.current?.click()}>{tx('Browse this device', 'இந்த சாதனத்தில் தேடவும்')}</button><button className="outline-button usb-select-button" onClick={() => void scanUsbFiles()} disabled={usbBusy}><HardDrive size={16} /> {usbBusy ? tx('Finding USB files…', 'USB கோப்புகளைத் தேடுகிறது…') : tx('Select files from USB', 'USB-லிருந்து கோப்புகளைத் தேர்வு')}</button></div>
              <input ref={fileInput} className="visually-hidden" type="file" multiple accept=".pdf,.docx,.jpg,.jpeg,.png,.xls,.xlsx" onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ''; }} />
            </div>
            {(usbBusy || usbError || usbFiles.length > 0) && <div className="usb-panel" role="region" aria-label={tx('USB file selection', 'USB கோப்பு தேர்வு')}>
              <div className="usb-panel-heading"><div><strong><HardDrive size={17} /> {usbBusy ? usbActivity === 'checking' ? tx('Checking selected files…', 'தேர்ந்தெடுத்த கோப்புகளைச் சரிபார்க்கிறது…') : tx('Finding files on USB…', 'USB-யில் கோப்புகளைத் தேடுகிறது…') : tx('USB files', 'USB கோப்புகள்')}</strong><span>{usbBusy ? usbActivity === 'checking' ? tx('Windows Defender is checking only the files you selected.', 'Windows Defender நீங்கள் தேர்ந்தெடுத்த கோப்புகளை மட்டும் சரிபார்க்கிறது.') : tx('Supported files from all folders will appear here. Defender checks your selection before import.', 'அனைத்து கோப்புறைகளிலும் உள்ள ஆதரிக்கப்படும் கோப்புகள் இங்கே தோன்றும். இறக்குமதிக்கு முன் தேர்ந்தெடுத்தவற்றை Defender சரிபார்க்கும்.') : tx('Choose files from any folder. Windows Defender checks only selected files before they are imported.', 'எந்தக் கோப்புறையிலிருந்தும் கோப்புகளைத் தேர்ந்தெடுக்கவும். இறக்குமதிக்கு முன் தேர்ந்தெடுத்த கோப்புகளை மட்டும் Windows Defender சரிபார்க்கும்.')}</span></div><div className="usb-panel-actions"><button type="button" className="text-button" onClick={() => setStage('connect')}><ArrowLeft size={15} /> {tx('Back to QR', 'QR திரைக்குத் திரும்பு')}</button><button className="text-button" onClick={() => void scanUsbFiles()} disabled={usbBusy}>{tx('Rescan', 'மீண்டும் ஸ்கேன்')}</button></div></div>
              {usbError && <div className="upload-message upload-error" role="alert"><CircleAlert size={17} /><span>{usbError}</span></div>}
              {usbFiles.length > 0 && <>
                <div className="usb-search-tools">
                  <label className="usb-search-field">
                    <Search size={17} aria-hidden="true" />
                    <input
                      ref={usbSearchInput}
                      type="search"
                      data-global-virtual-keyboard="off"
                      aria-label={tx('Search USB files and folders', 'USB கோப்புகள் மற்றும் கோப்புறைகளைத் தேடவும்')}
                      placeholder={tx('Search file or folder name…', 'கோப்பு அல்லது கோப்புறை பெயரைத் தேடவும்…')}
                      value={usbSearchQuery}
                      onChange={(event) => setUsbSearchQuery(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="outline-button usb-keyboard-toggle"
                    aria-expanded={usbKeyboardOpen}
                    aria-controls="usb-search-keyboard"
                    onClick={() => setUsbKeyboardOpen((open) => !open)}
                  ><Keyboard size={16} /> {usbKeyboardOpen ? tx('Hide keyboard', 'விசைப்பலகையை மறை') : tx('Keyboard', 'விசைப்பலகை')}</button>
                </div>
                {usbKeyboardOpen && <div id="usb-search-keyboard" className="usb-search-keyboard" role="group" aria-label={tx('USB search virtual keyboard', 'USB தேடல் மெய்நிகர் விசைப்பலகை')}>
                  <div className="usb-search-keyboard-heading">
                    <strong>{tx('Virtual keyboard', 'மெய்நிகர் விசைப்பலகை')}</strong>
                    <div className="usb-keyboard-languages">
                      <button type="button" aria-pressed={usbKeyboardLanguage === 'en'} onClick={() => setUsbKeyboardLanguage('en')}>English</button>
                      <button type="button" aria-pressed={usbKeyboardLanguage === 'ta'} onClick={() => setUsbKeyboardLanguage('ta')}>தமிழ்</button>
                    </div>
                  </div>
                  <div className="usb-search-key-rows">
                    {(usbKeyboardLanguage === 'en'
                      ? usbEnglishKeyboardRows.map((row) => row.split(''))
                      : usbTamilKeyboardRows).map((row, rowIndex) => <div className="usb-search-key-row" key={`usb-key-row-${rowIndex}`}>
                      {row.map((key, keyIndex) => <button
                        type="button"
                        className="usb-search-key"
                        key={`${rowIndex}-${keyIndex}`}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => insertUsbSearchText(key)}
                      >{key}</button>)}
                    </div>)}
                  </div>
                  <div className="usb-search-keyboard-actions">
                    <button type="button" className="usb-search-key usb-search-space" onPointerDown={(event) => event.preventDefault()} onClick={() => insertUsbSearchText(' ')}>{tx('Space', 'இடைவெளி')}</button>
                    {['.', '-', '_'].map((key) => <button type="button" className="usb-search-key" key={key} onPointerDown={(event) => event.preventDefault()} onClick={() => insertUsbSearchText(key)}>{key}</button>)}
                    <button type="button" className="usb-search-key" aria-label={tx('Backspace', 'பின்னோக்கு')} onPointerDown={(event) => event.preventDefault()} onClick={backspaceUsbSearch}>⌫</button>
                    <button type="button" className="usb-search-key" onPointerDown={(event) => event.preventDefault()} onClick={() => setUsbSearchAtCursor('', 0)}>{tx('Clear', 'அழி')}</button>
                  </div>
                </div>}
                <span className="usb-search-count" aria-live="polite">{tx(`Showing ${matchingUsbFiles.length} of ${usbFiles.length} files`, `${usbFiles.length} கோப்புகளில் ${matchingUsbFiles.length} காட்டப்படுகிறது`)}</span>
                {matchingUsbFiles.length ? <div className="usb-file-list">{matchingUsbFiles.map((file) => {
                const isSelected = selectedUsbPaths.includes(file.path);
                const tooLarge = file.size <= 0 || file.size > 25_000_000;
                const folder = file.path.split(/[\\/]/).slice(0, -1).join(' / ');
                return <label className="usb-file-row" key={file.path}><input type="checkbox" checked={isSelected} disabled={tooLarge || (!isSelected && selectedUsbPaths.length >= Math.max(0, 10 - files.length))} onChange={(event) => setSelectedUsbPaths((current) => event.target.checked ? [...current, file.path] : current.filter((path) => path !== file.path))} /><span><strong>{file.name}</strong><small>{folder && `${folder} · `}{formatBytes(file.size)} · {file.type.toUpperCase().slice(1)}{tooLarge ? ` · ${tx('Unavailable (max 25 MB)', 'கிடைக்காது (அதிகபட்சம் 25 MB)')}` : ''}</small></span></label>;
                })}</div> : <p className="usb-search-empty" role="status">{tx('No USB files match your search.', 'உங்கள் தேடலுக்கு USB கோப்புகள் எதுவும் பொருந்தவில்லை.')}</p>}
                <button className="primary-button" disabled={!selectedUsbPaths.length || usbBusy} onClick={() => void addSelectedUsbFiles()}><HardDrive size={16} /> {usbBusy ? usbActivity === 'checking' ? tx('Checking selected files…', 'தேர்ந்தெடுத்த கோப்புகளைச் சரிபார்க்கிறது…') : tx('Working…', 'செயல்படுகிறது…') : tx('Add selected USB files', 'தேர்ந்தெடுத்த USB கோப்புகளைச் சேர்க்கவும்')}</button>
              </>}
            </div>}
            {receiveStatus === 'success' ? <div className="received-block" role="status">
              <div className="success-banner"><BadgeCheck size={20} /><div><strong>{tx('Documents received successfully', 'ஆவணங்கள் வெற்றிகரமாகப் பெறப்பட்டன')}</strong><span>{files.length} {tx('file(s) ready for print setup', 'கோப்புகள் Print அமைப்புக்கு தயாராக உள்ளன')}</span></div></div>
              <div className="received-list">{files.map((file) => <div className="received-file" key={file.id}>
                <span className={`document-icon ${file.isImage ? 'image' : ''}`}>{file.isImage ? <img src={file.url} alt="" /> : <FileText size={19} />}</span>
                <span className="document-name"><strong>{file.name}</strong><small>{formatBytes(file.size)} · {file.isImage ? 'Image' : file.type === 'application/pdf' ? 'PDF document' : 'Document'}</small></span>
                <span className="received-check"><Check size={15} /> {tx('Received', 'பெறப்பட்டது')}</span><button type="button" className="file-delete-button" aria-label={`${tx('Delete', 'நீக்கு')} ${file.name}`} onClick={() => void deleteReceivedFile(file)}><Trash2 size={15} /></button>
              </div>)}</div>
              {addMoreFilesReady && <div className="add-more-qr-panel" role="status">
                <div><strong>{tx('Scan to add more files', 'மேலும் கோப்புகளைச் சேர்க்க ஸ்கேன் செய்யுங்கள்')}</strong><span>{tx('Use the same phone Camera or Lens app to scan this QR. Your received files will stay unchanged.', 'அதே தொலைபேசியின் கேமரா அல்லது Lens செயலியில் இந்த QR-ஐ ஸ்கேன் செய்யுங்கள். ஏற்கனவே பெற்ற கோப்புகள் மாற்றமின்றி இருக்கும்.')}</span></div>
                <QRCodeSVG value={uploadUrl} size={160} bgColor="#ffffff" fgColor="#173d32" level="M" />
              </div>}
              {addMoreFilesError && <div className="upload-message upload-error" role="alert"><CircleAlert size={17} /><span>{addMoreFilesError}</span></div>}
              <div className="received-actions"><button className="outline-button" disabled={addMoreFilesBusy} onClick={() => void enableMoreUploads()}><Upload size={15} /> {addMoreFilesBusy ? tx('Preparing upload…', 'பதிவேற்றத்தைத் தயார் செய்கிறது…') : tx('Add more files', 'மேலும் கோப்புகளைச் சேர்க்கவும்')}</button><button className="primary-button" disabled={!files.length} onClick={() => setStage('options')}>{tx('Continue to Print options', 'Print விருப்பங்களுக்கு Continue')} <ArrowRight size={16} /></button></div>
            </div> : <div className="receive-footer"><button type="button" className="text-button" onClick={() => setStage('connect')}><ArrowLeft size={15} /> {tx('Back to QR', 'QR திரைக்குத் திரும்பு')}</button><span className="demo-caption">{tx('Waiting for files from this device or a phone on the same PrinScaX Wi-Fi.', 'இந்த சாதனம் அல்லது அதே PrinScaX Wi-Fi-யில் உள்ள தொலைபேசியிலிருந்து கோப்புகளுக்காகக் காத்திருக்கிறது.')}</span></div>}
          </>}
        </section>}

        {stage === 'options' && <section className="flow-panel options-panel">
          <div className="stage-heading"><div><button type="button" className="text-button options-back-button" onClick={() => onBackToDocuments ? onBackToDocuments() : setStage('receive')}><ArrowLeft size={15} /> {tx('Back to documents', 'ஆவணங்களுக்கு திரும்பு')}</button><span className="overline">{tx('STEP 04 · PRINT SETUP', 'படி 04 · PRINT அமைப்பு')}</span><h1>{tx('Choose your Print options', 'உங்கள் Print விருப்பங்களைத் தேர்ந்தெடுக்கவும்')}</h1><p>{files.length} {tx('received file(s). Set your Print options.', 'பெறப்பட்ட கோப்புகள். Print விருப்பங்களை அமைக்கவும்.')}</p></div><div className="stage-heading-actions"><button type="button" className="primary-button stage-continue-button" disabled={!canContinue || pdfPreparationBusy} onClick={() => void moveToPayment()}>{pdfPreparationBusy ? tx('Converting to PDF…', 'PDF-ஆக மாற்றுகிறது…') : tx('Continue to payment', 'கட்டணத்திற்கு தொடரவும்')} <ArrowRight size={16} /></button><span className="stage-icon"><Settings2 size={20} /></span></div></div>
          {pdfPreparationBusy && <div className="payment-waiting" role="status">{tx('Preparing all files as PDFs before payment…', 'கட்டணத்திற்கு முன் எல்லா கோப்புகளையும் PDF-ஆகத் தயார் செய்கிறது…')}</div>}
          {pdfPreparationError && <div className="payment-error" role="alert">{pdfPreparationError}</div>}
          {files.some((f) => /^image\/(jpeg|png|jpg)/.test(f.type)) && (
            <div style={{ marginBottom: '16px' }}>
              <button
                type="button"
                className="outline-button"
                onClick={() => setShowImageAdjustment(true)}
              >
                <RotateCcw size={15} /> {tx('Preview & adjust images', 'படங்களை முன்னோட்ட & சரிசெய்யவும்')}
              </button>
              <small style={{ marginLeft: '8px', color: '#708579' }}>
                {tx('Crop, adjust contrast, and enhance image quality', 'பிரித்தெடு, வெட்ட மற்றும் படத்தின் தரத்தை மேம்படுத்தவும்')}
              </small>
            </div>
          )}
          {files.some((file) => !file.pagesChecked) && <div className="payment-waiting" role="status">{tx('Counting pages automatically…', 'பக்கங்கள் தானாக எண்ணப்படுகின்றன…')}</div>}
          {files.some((file) => file.pagesChecked && !file.pages) && <div className="payment-error" role="alert">{tx('Pages could not be counted. Replace the affected file with a readable supported file or PDF.', 'பக்கங்களை எண்ண முடியவில்லை. படிக்கக்கூடிய ஆதரிக்கப்பட்ட கோப்பு அல்லது PDF-ஆக மாற்றவும்.')}</div>}
          {pricingReady && files.length > 0 && files.every((file) => file.pagesChecked && file.pages) && total < 1 && <div className="payment-error" role="alert">{tx('The payment amount must be at least INR 1. Ask the attendant to check pricing.', 'கட்டணத் தொகை குறைந்தது INR 1 ஆக இருக்க வேண்டும். விலையைச் சரிபார்க்கப் பணியாளரிடம் கேளுங்கள்.')}</div>}
          <div className="option-layout">
            <div className="option-controls">
              {fileLines.length > 1 && <label className="select-all-row"><input type="checkbox" checked={applyAll} onChange={(event) => toggleApplyAll(event.target.checked)} /><span><strong>{tx('Select all files', 'அனைத்து கோப்புகளையும் தேர்வு')}</strong><small>{tx('Use the same print options for all', 'அனைத்து கோப்புகளுக்கும் ஒரே Print விருப்பங்கள்')} {fileLines.length} {tx('files', 'கோப்புகள்')}</small></span></label>}
              {applyAll && fileLines.length > 1 ? <details className="file-options-card">
                <summary className="file-options-summary">
                  <span className="file-options-head"><span className="document-icon"><Layers2 size={19} /></span><span className="document-name"><strong>{tx('All', 'அனைத்து')} {fileLines.length} {tx('files', 'கோப்புகள்')}</strong><small>{tx('One set of options applies to every file', 'அனைத்து கோப்புகளுக்கும் ஒரே அமைப்பு')}</small></span><span className="file-options-cost">INR {total.toFixed(2)}</span></span>
                  <span className="file-options-expand">{tx('Print settings', 'அச்சு அமைப்புகள்')}<ChevronDown size={18} /></span>
                </summary>
                <div className="file-options-fields">
                  {renderSettingsFields(sharedSettings, files.every((file) => file.isImage), fileLines.find((line) => line.problem)?.problem ?? '', 'all files', updateShared, sharedPageField())}
                </div>
              </details> : fileLines.map(({ file, settings, problem, cost }) => <details className="file-options-card" key={file.id}>
                <summary className="file-options-summary">
                  <span className="file-options-head"><span className={`document-icon ${file.isImage ? 'image' : ''}`}>{file.isImage ? <img src={file.url} alt="" /> : <FileText size={19} />}</span><span className="document-name"><strong>{file.name}</strong><small>{formatBytes(file.size)} · {file.isImage ? tx('Image', 'படம்') : tx('Document', 'ஆவணம்')}</small></span><span className="file-options-cost">INR {cost.toFixed(2)}</span></span>
                  <span className="file-options-expand">{tx('Print settings', 'அச்சு அமைப்புகள்')}<ChevronDown size={18} /></span>
                </summary>
                <div className="file-options-fields">
                  {renderSettingsFields(settings, file.isImage, problem, file.name, (patch) => updateFileSettings(file.id, patch), pageCountFieldFor(file))}
                </div>
              </details>)}
              <fieldset className="control-group"><legend>{tx('Paper sides', 'காகித அச்சு பக்கம்')}</legend><div className="side-choice"><button className={`side-card ${sides === 'single' ? 'selected' : ''}`} onClick={() => setSides('single')}><span className="sheet-icon one-sided"><i /></span><span><strong>{tx('One-sided', 'ஒரு பக்கம்')}</strong><small>{tx('Print on one side', 'ஒரு பக்கத்தில் Print')}</small></span>{sides === 'single' && <Check size={16} />}</button><button className={`side-card ${sides === 'duplex' ? 'selected' : ''}`} disabled={!duplexAvailable} title={duplexAvailable ? tx('Print on both sides using the configured duplex printer', 'அமைக்கப்பட்ட இருபக்க அச்சுப்பொறியில் இரு பக்கங்களிலும் அச்சிடவும்') : tx('Configure a duplex-capable printer and set PRINTER_DUPLEX=true in .env', '.env-ல் PRINTER_DUPLEX=true என அமைத்து இருபக்க அச்சுப்பொறியை உள்ளமைக்கவும்')} onClick={() => setSides('duplex')}><span className="sheet-icon two-sided"><i /><i /></span><span><strong>{tx('Two-sided', 'இரு பக்கம்')}</strong><small>{duplexAvailable ? tx('Print both sides', 'இரு பக்கங்களிலும் அச்சிடவும்') : tx('Configure a duplex printer first', 'முதலில் இருபக்க அச்சுப்பொறியை உள்ளமைக்கவும்')}</small></span>{sides === 'duplex' && <Check size={16} />}</button></div></fieldset>
            </div>
            <aside className="options-sidebar">
              <section className="print-preview-panel" aria-label={tx('Print preview', 'அச்சு முன்னோட்டம்')}>
                <div className="preview-heading"><div><span className="receipt-kicker">{tx('LIVE PREVIEW', 'நேரடி முன்னோட்டம்')}</span><h2>{tx('A4 print preview', 'A4 அச்சு முன்னோட்டம்')}</h2></div><div className="preview-actions">{previewLine?.file.isImage && <button type="button" className="outline-button preview-rotate-button" disabled={previewRotationBusy || previewLoading} onClick={() => void rotatePreviewImage()} aria-label={tx(`Rotate ${previewLine.file.name} 90 degrees clockwise`, `${previewLine.file.name} படத்தை 90° கடிகாரத் திசையில் சுழற்று`)}>{previewRotationBusy ? <LoaderCircle className="scan-spin" size={15} /> : <RotateCw size={15} />}{tx('Rotate 90°', '90° சுழற்று')}</button>}<Printer size={17} /></div></div>
                {fileLines.length > 1 && <label className="preview-file-select"><span>{tx('Preview file', 'முன்னோட்ட கோப்பு')}</span><select value={previewLine?.file.id || ''} onChange={(event) => setPreviewFileId(event.target.value)}>{fileLines.map(({ file }) => <option key={file.id} value={file.id}>{file.name}</option>)}</select></label>}
                <div className={`print-preview-page ${previewOrientation}`}>
                  {previewUrl ? <iframe key={previewUrl} src={`${previewUrl}#toolbar=0&navpanes=0&scrollbar=0`} title={tx(`A4 ${previewOrientation} preview of ${previewLine?.file.name || 'document'}`, `A4 ${previewOrientation} ஆவண முன்னோட்டம்`)} /> : <div className="preview-placeholder">{previewLoading ? tx('Preparing page preview…', 'பக்க முன்னோட்டம் தயாராகிறது…') : tx('Preview will appear here.', 'முன்னோட்டம் இங்கே தோன்றும்.')}</div>}
                  {previewLoading && previewUrl && <span className="preview-loading">{tx('Updating preview…', 'முன்னோட்டம் புதுப்பிக்கப்படுகிறது…')}</span>}
                </div>
                {previewError ? <div className="preview-error-wrap"><p className="preview-note preview-error" role="alert">{previewError}</p><button type="button" className="text-button" disabled={previewLoading} onClick={() => setPreviewAttempt((attempt) => attempt + 1)}>{tx('Retry preview', 'முன்னோட்டத்தை மீண்டும் முயற்சிக்கவும்')}</button></div> : <p className="preview-note">{tx('First selected page · scaled to fit A4 without cropping.', 'தேர்ந்தெடுத்த முதல் பக்கம் · வெட்டப்படாமல் A4-ல் பொருந்தும் வகையில் அளவிடப்பட்டது.')}</p>}
              </section>
              <section className="job-receipt"><span className="receipt-kicker">{tx('YOUR PRINT JOB', 'உங்கள் Print வேலை')}</span><h2>{tx('Review your price', 'விலையைச் சரிபார்க்கவும்')}</h2><div className="receipt-files">{fileLines.map(({ file, settings, pages, cost }) => <div className="receipt-file receipt-file-detail" key={file.id}><FileText size={15} /><span>{file.name}<small>{settings.colorMode === 'bw' ? tx('Black & white', 'கருப்பு வெள்ளை') : tx('Color', 'வண்ணம்')} · {pages} {tx('page(s)', 'பக்கங்கள்')} × {settings.copies} {tx('copy/copies', 'பிரதிகள்')}</small></span><strong>INR {cost.toFixed(2)}</strong></div>)}</div><div className="receipt-row"><span>{tx('Printed pages', 'Print பக்கங்கள்')}</span><strong>{totalSheets}</strong></div><div className="receipt-row"><span>{tx('Paper sides', 'காகித அச்சு பக்கம்')}</span><strong>{sides === 'duplex' ? tx('Two-sided', 'இரு பக்கம்') : tx('One-sided', 'ஒரு பக்கம்')}</strong></div><div className="receipt-total"><span>{tx('Estimated total', 'மதிப்பிடப்பட்ட தொகை')}</span><strong><small>INR</small> {total.toFixed(2)}</strong></div><button className="primary-button full-button" disabled={!canContinue || pdfPreparationBusy} onClick={() => void moveToPayment()}>{pdfPreparationBusy ? tx('Converting to PDF…', 'PDF-ஆக மாற்றுகிறது…') : tx('Continue to payment', 'கட்டணத்திற்கு Continue')} <ArrowRight size={16} /></button><p className="receipt-note"><ShieldCheck size={14} /> {tx('Final amount shown before payment.', 'கட்டணத்திற்கு முன் இறுதித் தொகை காட்டப்படும்.')}</p></section></aside>
          </div>
          <div className="back-row"><button className="text-button" onClick={() => onBackToDocuments ? onBackToDocuments() : setStage('receive')}><ArrowLeft size={15} /> {tx('Back to documents', 'ஆவணங்களுக்கு திரும்பு')}</button></div>
        </section>}

        {stage === 'payment' && <section className="flow-panel payment-stage">
          <div className="stage-heading"><div><span className="overline">{tx('STEP 05 · PAYMENT', 'படி 05 · கட்டணம்')}</span><h1>{phoneTransferOnly ? tx('Pay to send scans to your phone', 'ஸ்கேன் ஆவணங்களைத் தொலைபேசிக்கு அனுப்பக் கட்டணம் செலுத்துங்கள்') : tx('Pay for your Print job', 'உங்கள் Print வேலைக்குப் பணம் செலுத்துங்கள்')}</h1><p>{phoneTransferOnly
            ? tx('Pay by UPI only. After payment is confirmed, PrinScaX will show a separate QR for your scanned documents. This will not send anything to the printer.', 'UPI மூலம் மட்டும் செலுத்துங்கள். கட்டணம் உறுதிசெய்யப்பட்டதும், ஸ்கேன் ஆவணங்களுக்கான தனி QR குறியீட்டை PrinScaX காட்டும். ஆவணங்கள் அச்சுப்பொறிக்கு அனுப்பப்படாது.')
            : tx('Choose UPI or Student Wallet. Payment must be verified before printing.', 'UPI அல்லது Student Wallet-ஐத் தேர்ந்தெடுக்கவும். அச்சிடுவதற்கு முன் கட்டணம் உறுதிப்படுத்தப்பட வேண்டும்.')}</p></div><span className={`payment-pill ${paymentStatus}`}>{paymentStatus === 'paid' ? <><Check size={13} /> {paymentMethod === 'cash' ? tx('CASH CONFIRMED', 'ரொக்கம் உறுதி') : paymentMethod === 'wallet' ? tx('WALLET PAID', 'Wallet செலுத்தப்பட்டது') : tx('PAID · VERIFIED', 'செலுத்தப்பட்டது · உறுதி')}</> : paymentStatus === 'failed' ? <><CircleAlert size={13} /> {tx('PAYMENT SETUP FAILED', 'கட்டண அமைப்பு தோல்வி')}</> : paymentStatus === 'creating' ? tx('CREATING PAYMENT', 'கட்டணத்தை உருவாக்குகிறது') : paymentStatus === 'waiting' ? paymentMethod === 'cash' ? tx('CASH CONFIRMATION', 'ரொக்க உறுதிப்பாடு') : paymentMethod === 'wallet' ? tx('CHECKING WALLET', 'Wallet சரிபார்க்கப்படுகிறது') : tx('AWAITING VERIFICATION', 'உறுதிப்பாட்டுக்காக காத்திருக்கிறது') : tx('PAYMENT NOT STARTED', 'கட்டணம் தொடங்கவில்லை')}</span></div>
          {paymentStatus === 'paid' && <div className="payment-confirmed-panel" role="status"><Check size={42} /><strong>{tx('Payment confirmed', 'கட்டணம் உறுதிசெய்யப்பட்டது')}</strong><span>{phoneTransferOnly ? tx('Preparing your phone transfer…', 'தொலைபேசி பரிமாற்றம் தயாராகிறது…') : paymentMethod === 'wallet' && walletBalancePaise !== null ? tx(`Wallet balance after payment: INR ${(walletBalancePaise / 100).toFixed(2)}. Preparing your print page…`, `கட்டணத்திற்குப் பின் Wallet இருப்பு: INR ${(walletBalancePaise / 100).toFixed(2)}. அச்சுப் பக்கத்தைத் தயாரிக்கிறது…`) : tx('Payment received securely. Preparing your print page…', 'கட்டணம் பாதுகாப்பாகப் பெறப்பட்டது. உங்கள் அச்சுப் பக்கத்தைத் தயாரிக்கிறோம்…')}</span></div>}
          {phoneTransferOnly && files.some((file) => !file.pagesChecked) && <div className="payment-waiting" role="status">{tx('Counting scanned pages automatically…', 'ஸ்கேன் செய்த பக்கங்கள் தானாக எண்ணப்படுகின்றன…')}</div>}
          {phoneTransferOnly && files.some((file) => file.pagesChecked && !file.pages) && <div className="payment-error" role="alert">{tx('Pages could not be counted. Return to the scanned documents and try again.', 'பக்கங்களை எண்ண முடியவில்லை. ஸ்கேன் செய்த ஆவணங்களுக்குத் திரும்பி மீண்டும் முயற்சிக்கவும்.')}</div>}
          {phoneTransferOnly && pricingReady && files.length > 0 && files.every((file) => file.pagesChecked && file.pages) && total < 1 && <div className="payment-error" role="alert">{tx('The payment amount must be at least INR 1. Ask the attendant to check pricing.', 'கட்டணத் தொகை குறைந்தது INR 1 ஆக இருக்க வேண்டும். விலையைச் சரிபார்க்கப் பணியாளரிடம் கேளுங்கள்.')}</div>}
          {paymentStatus !== 'paid' && <>
          <div className="back-row payment-back-row">
            {phoneTransferOnly
              ? <button className="text-button" disabled={['creating', 'waiting'].includes(paymentStatus)} onClick={() => onBackToDocuments ? onBackToDocuments() : setStage('options')}><ArrowLeft size={15} /> {tx('Back to scanned documents', 'ஸ்கேன் செய்யப்பட்ட ஆவணங்களுக்குத் திரும்பு')}</button>
              : <button className="text-button" disabled={['creating', 'waiting'].includes(paymentStatus)} onClick={() => { setPaymentStatus('setup'); setPaymentError(''); setStage('options'); }}><ArrowLeft size={15} /> {tx('Back to Print options', 'Print விருப்பங்களுக்குத் திரும்பு')}</button>}
          </div>
          <div className="payment-layout"><div className="payment-qr-column">
            <div className="payment-method-accordion">
              <h2>{tx('Choose a payment method', 'கட்டண முறையைத் தேர்ந்தெடுக்கவும்')}</h2>
              <section className={`payment-method-option ${paymentMethodExpanded === 'upi' ? 'expanded' : ''}`}>
                <button type="button" className="payment-method-toggle" aria-expanded={paymentMethodExpanded === 'upi'} aria-controls="upi-payment-modal" disabled={['creating', 'waiting'].includes(paymentStatus) && paymentMethod !== 'upi'} onClick={() => togglePaymentMethod('upi')}>
                  <span><strong>{tx('Pay by UPI', 'UPI மூலம் செலுத்துங்கள்')}</strong><small>{tx('Scan a single-use QR with any UPI app.', 'எந்த UPI app-யிலும் ஒருமுறை QR-ஐ ஸ்கேன் செய்யுங்கள்.')}</small></span><ChevronDown size={18} />
                </button>
              </section>
              {!phoneTransferOnly && <section className={`payment-method-option ${paymentMethodExpanded === 'wallet' ? 'expanded' : ''}`}>
                <button type="button" className="payment-method-toggle" aria-expanded={paymentMethodExpanded === 'wallet'} aria-controls="wallet-payment-details" disabled={['creating', 'waiting'].includes(paymentStatus) && paymentMethod !== 'wallet'} onClick={() => togglePaymentMethod('wallet')}>
                  <span><strong>{tx('Pay by Student Wallet', 'Student Wallet மூலம் செலுத்துங்கள்')}</strong><small>{tx('Use your Student ID and six-digit print PIN.', 'உங்கள் Student ID மற்றும் ஆறு இலக்க print PIN-ஐப் பயன்படுத்தவும்.')}</small></span><ChevronDown size={18} />
                </button>
                {paymentMethodExpanded === 'wallet' && <div className="payment-method-content" id="wallet-payment-details">
                  <p>{paymentStatus === 'waiting'
                    ? tx('A previous request may have reached the central ledger. Keep the same student details and retry with your print PIN when the central connection is available. Do not select another payment method until this request is resolved.', 'முந்தைய கோரிக்கை மைய லெட்ஜரை அடைந்திருக்கலாம். அதே student விவரங்களுடன் மைய இணைப்பு கிடைக்கும்போது print PIN மூலம் மீண்டும் முயற்சிக்கவும். இந்தக் கோரிக்கை தீரும் வரை வேறு கட்டண முறையைத் தேர்ந்தெடுக்க வேண்டாம்.')
                    : tx('Enter the institution, department, Student ID, and six-digit print PIN created in the mobile app.', 'மொபைல் செயலியில் உருவாக்கிய institution, department, Student ID மற்றும் ஆறு இலக்க print PIN-ஐ உள்ளிடவும்.')}</p>
                  {!walletAvailable && <p className="payment-error" role="alert">{tx('The central student wallet is currently unavailable. Check the station wallet configuration and central service.', 'மைய student wallet தற்போது கிடைக்கவில்லை. நிலைய wallet அமைப்பு மற்றும் மைய சேவையைச் சரிபார்க்கவும்.')}</p>}
                  {walletRefundStatus === 'refunded' && <div className="payment-waiting" role="status">{tx('The failed print was refunded to your wallet. You can try paying again.', 'தோல்வியடைந்த அச்சுப் பணம் Wallet-க்கு திருப்பிச் செலுத்தப்பட்டது. மீண்டும் செலுத்தலாம்.')}</div>}
                  {['setup', 'failed', 'waiting'].includes(paymentStatus) && <>
                    <label htmlFor="print-institution-code">{tx('Institution code', 'Institution code')}<input id="print-institution-code" autoComplete="off" maxLength={32} value={studentInstitutionCode} readOnly={paymentStatus === 'waiting'} onChange={(event) => setStudentInstitutionCode(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32))} placeholder="COLLEGE-A" /></label>
                    <label htmlFor="print-department-code">{tx('Department / class code', 'Department / class code')}<input id="print-department-code" autoComplete="off" maxLength={32} value={studentDepartmentCode} readOnly={paymentStatus === 'waiting'} onChange={(event) => setStudentDepartmentCode(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32))} placeholder="CSE" /></label>
                    <label htmlFor="print-student-id">{tx('Student ID', 'Student ID')}<input id="print-student-id" autoComplete="off" maxLength={64} value={studentId} readOnly={paymentStatus === 'waiting'} onChange={(event) => setStudentId(event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 64))} placeholder="STU-001" /></label>
                    <label htmlFor="print-wallet-pin">{tx('Six-digit print PIN', 'ஆறு இலக்க print PIN')}<input id="print-wallet-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={walletPin} onChange={(event) => setWalletPin(event.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
                    <button type="button" className="primary-button full-button" disabled={!walletAvailable || !studentInstitutionCode || !studentDepartmentCode || !studentId || walletPin.length !== 6 || !canContinue} onClick={() => void payWithWallet()}>{paymentStatus === 'waiting' ? tx('Retry student payment', 'Student கட்டணத்தை மீண்டும் முயற்சிக்கவும்') : tx('Pay with Student Wallet', 'Student Wallet மூலம் செலுத்துங்கள்')} <ArrowRight size={16} /></button>
                  </>}
                </div>}
              </section>}
            </div>
            </div>
            <div className="payment-detail-column">
            <div className="amount-card"><span>{tx('AMOUNT DUE', 'செலுத்த வேண்டிய தொகை')}</span><strong><small>INR</small> {total.toFixed(2)}</strong><div className="amount-summary">{files.length} {tx('document(s)', 'ஆவணங்கள்')} <i /> {totalSheets} {tx('printed page(s)', 'Print பக்கங்கள்')}</div></div>
            <div className="payment-notice"><ShieldCheck size={16} /><span>{paymentMethod === 'wallet'
              ? tx('The central Student Wallet verifies the balance and records payment before printing is enabled.', 'அச்சிடுதல் இயக்கப்படுவதற்கு முன் மைய Student Wallet இருப்பைச் சரிபார்த்து கட்டணத்தைப் பதிவு செய்கிறது.')
              : phoneTransferOnly
                ? tx('Razorpay verifies the captured payment server-side before the phone-sharing page opens. A QR scan or payment message alone is not proof of payment.', 'தொலைபேசி பகிர்வுப் பக்கம் திறப்பதற்கு முன் Razorpay சரிபார்க்கப்பட்ட கட்டணத்தை சேவையகத்தில் சரிபார்க்கிறது. QR ஸ்கேன் அல்லது கட்டணச் செய்தி மட்டும் கட்டணச் சான்றல்ல.')
                : tx('Razorpay verifies the captured payment server-side before printing is enabled. A QR scan or payment message alone is not proof of payment.', 'அச்சிடுதல் இயக்கப்படுவதற்கு முன் Razorpay சரிபார்க்கப்பட்ட கட்டணத்தை சேவையகத்தில் சரிபார்க்கிறது. QR ஸ்கேன் அல்லது கட்டணச் செய்தி மட்டும் கட்டணச் சான்றல்ல.')}</span></div>
            {paymentMethod === 'cash' && (paymentStatus === 'setup' || paymentStatus === 'failed') && <div className="operator-auth-panel">
              <strong>{tx('Station authenticator', 'நிலைய authenticator')}</strong>
              {!operatorTotpConfigured ? <>
                <p>{tx('Scan this setup QR with an authenticator app, then enter its current code.', 'இந்த setup QR-ஐ authenticator app மூலம் ஸ்கேன் செய்து தற்போதைய code-ஐ உள்ளிடவும்.')}</p>
                {operatorTotpSetupUri ? <div className="authenticator-qr"><QRCodeSVG value={operatorTotpSetupUri} size={154} bgColor="#ffffff" fgColor="#173d32" level="M" /></div> : <div className="payment-waiting">{tx('Loading secure authenticator setup…', 'பாதுகாப்பான authenticator அமைப்பு ஏற்றப்படுகிறது…')}</div>}
                <label htmlFor="operator-totp-code">{tx('Authenticator code', 'Authenticator code')}<input id="operator-totp-code" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={operatorTotpCode} onChange={(event) => setOperatorTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
                <button type="button" className="outline-button full-button" disabled={operatorTotpCode.length !== 6 || !operatorTotpSetupUri} onClick={() => void confirmAuthenticatorSetup()}>{tx('Confirm authenticator setup', 'Authenticator அமைப்பை உறுதிசெய்யவும்')}</button>
              </> : <>
                <p>{tx('Collect the cash first. The station OTP is for the attendant only; do not share it with the customer.', 'முதலில் ரொக்கத்தைப் பெறுங்கள். Station OTP பணியாளருக்கு மட்டும்; வாடிக்கையாளருடன் பகிர வேண்டாம்.')}</p>
                <label htmlFor="cash-operator-totp-code">{tx('Station authenticator code · attendant only', 'Station authenticator code · பணியாளர் மட்டும்')}<input id="cash-operator-totp-code" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={cashOperatorCode} onChange={(event) => setCashOperatorCode(event.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
                <button type="button" className="primary-button full-button" disabled={cashOperatorCode.length !== 6 || !canContinue} onClick={() => void confirmPaymentMethod('cash', cashOperatorCode)}>{phoneTransferOnly ? tx('Cash received · confirm payment', 'ரொக்கம் பெற்றது · கட்டணத்தை உறுதிசெய்யவும்') : tx('Cash received · confirm & continue to printing', 'ரொக்கம் பெற்றது · உறுதிசெய்து அச்சிடத் தொடரவும்')} <ArrowRight size={16} /></button>
              </>}
              {operatorSetupNotice && <div className="payment-waiting" role="status">{operatorSetupNotice}</div>}
            </div>}
            {paymentStatus === 'creating' && <div className="payment-waiting" role="status">{paymentMethod === 'cash' ? tx('Recording cash confirmation…', 'ரொக்க உறுதிப்பாடு பதிவு செய்யப்படுகிறது…') : paymentMethod === 'wallet' ? tx('Checking central wallet balance…', 'மைய Wallet இருப்பைச் சரிபார்க்கிறது…') : tx('Creating payment QR…', 'கட்டண QR உருவாகிறது…')}</div>}
            {paymentStatus === 'waiting' && paymentMethod === 'upi' && <div className="payment-waiting" role="status"><strong>{phoneTransferOnly ? tx('Please wait for payment verification. The phone-sharing page will open automatically.', 'கட்டணம் சரிபார்க்கப்படும் வரை காத்திருக்கவும். தொலைபேசி பகிர்வுப் பக்கம் தானாகத் திறக்கும்.') : tx('Please wait up to 30 seconds after your successful payment. We will take you to collect your print.', 'கட்டணம் வெற்றிகரமாக முடிந்த பிறகு 30 விநாடிகள் வரை காத்திருக்கவும். உங்கள் அச்சைப் பெறும் பக்கத்திற்கு உங்களை அழைத்துச் செல்வோம்.')}</strong></div>}
            {paymentError && <div className="payment-error" role="alert"><CircleAlert size={17} /><div><strong>Payment status</strong><span>{paymentError}</span></div></div>}
          </div></div>
          </>}
          {paymentMethodExpanded === 'upi' && <div className="payment-qr-modal-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setPaymentMethodExpanded(null); }}>
            <section className="payment-qr-modal" id="upi-payment-modal" role="dialog" aria-modal="true" aria-label={tx('UPI payment QR code', 'UPI கட்டண QR குறியீடு')} onKeyDown={(event) => { if (event.key === 'Escape') setPaymentMethodExpanded(null); }}>
              <header className="payment-qr-modal-header">
                <button type="button" className="icon-button" autoFocus aria-label={tx('Close payment QR', 'கட்டண QR-ஐ மூடு')} onClick={() => setPaymentMethodExpanded(null)}><X size={19} /></button>
              </header>
              {['waiting', 'paid'].includes(paymentStatus) && paymentImageUrl
                ? <img className="payment-qr-modal-image" src={paymentImageUrl} alt={tx('UPI payment QR code', 'UPI கட்டண QR குறியீடு')} />
                : <div className="payment-qr-modal-status" role="status"><LoaderCircle className="payment-progress-spin" size={28} /><span>{paymentStatus === 'failed' ? tx('Could not create the payment QR.', 'கட்டண QR-ஐ உருவாக்க முடியவில்லை.') : tx('Creating payment QR…', 'கட்டண QR உருவாகிறது…')}</span></div>}
              {paymentStatus === 'failed' && <>
                {paymentError && <div className="payment-error" role="alert"><CircleAlert size={17} /><span>{paymentError}</span></div>}
                <button type="button" className="primary-button full-button" disabled={!sessionId || !canContinue} onClick={() => void confirmPaymentMethod('upi')}>{tx('Retry UPI payment', 'UPI கட்டணத்தை மீண்டும் முயற்சிக்கவும்')} <ArrowRight size={16} /></button>
              </>}
            </section>
          </div>}
        </section>}

        {stage === 'phone-transfer' && phoneTransferOnly && paymentStatus === 'paid' && scanPhoneTransfer && <section className="flow-panel phone-transfer-stage">
          <div className="stage-heading"><div><span className="overline">{tx('STEP 06 · SEND TO PHONE', 'படி 06 · தொலைபேசிக்கு அனுப்பு')}</span><h1>{tx('Get your scanned documents', 'ஸ்கேன் ஆவணங்களைப் பெறுங்கள்')}</h1><p>{tx('Payment confirmed. Connect to Wi-Fi first if needed, then scan the PrinScaX QR to download your PDFs.', 'கட்டணம் உறுதிசெய்யப்பட்டது. தேவைப்பட்டால் முதலில் Wi-Fi இணைப்பைப் பெறுங்கள்; பின்னர் PDF-களைப் பதிவிறக்க PrinScaX QR-ஐ ஸ்கேன் செய்யுங்கள்.')}</p></div><span className="payment-pill paid"><Check size={13} /> {tx('PAYMENT CONFIRMED', 'கட்டணம் உறுதி')}</span></div>
          <QrScanAppNote language={voiceLanguage} purpose="download" />
          <div className="phone-transfer-qr-grid">
            <section className="phone-transfer-qr-card">
              <strong>{tx('1 · Connect to Wi-Fi', '1 · Wi-Fi இணைப்பு')}</strong>
              <p>{tx('Scan this QR if your phone is not already connected.', 'உங்கள் தொலைபேசி ஏற்கனவே இணைக்கப்படவில்லை என்றால் இந்த QR-ஐ ஸ்கேன் செய்யவும்.')}</p>
              {wifiQrValue ? <><QRCodeSVG className="paid-scan-share-qr" value={wifiQrValue} title={tx('Scan to connect to station Wi-Fi', 'நிலைய Wi-Fi-யுடன் இணைய ஸ்கேன் செய்யவும்')} size={190} bgColor="#ffffff" fgColor="#173d32" level="M" /><small>{wifiName}</small></> : <div className="phone-transfer-qr-placeholder" role="status">{wifiLoadedFor !== stage ? tx('Loading saved Wi-Fi…', 'சேமித்த Wi-Fi தகவல் ஏற்றப்படுகிறது…') : tx('Wi-Fi QR is unavailable. Ask the attendant to configure station Wi-Fi, or connect manually.', 'Wi-Fi QR கிடைக்கவில்லை. நிலைய Wi-Fi-ஐ அமைக்கப் பணியாளரிடம் கேளுங்கள் அல்லது கைமுறையாக இணையுங்கள்.')}{wifiLoadedFor === stage && wifiNote && <small>{wifiNote}</small>}</div>}
            </section>
            <section className="phone-transfer-qr-card" aria-live="polite">
              <strong>{tx('2 · Open PrinScaX on your phone', '2 · தொலைபேசியில் PrinScaX-ஐத் திறக்கவும்')}</strong>
              <p>{tx('Scan this QR, approve access, and download your scanned PDFs.', 'இந்த QR-ஐ ஸ்கேன் செய்து, அனுமதி அளித்து, ஸ்கேன் செய்யப்பட்ட PDF-களைப் பதிவிறக்கவும்.')}</p>
              {scanPhoneTransfer.status === 'ready' ? <><QRCodeSVG className="paid-scan-share-qr" value={scanPhoneTransfer.url} title={tx('Scan to access the scanned PDFs on your phone', 'தொலைபேசியில் ஸ்கேன் செய்யப்பட்ட PDF-களைப் பெற ஸ்கேன் செய்யவும்')} size={190} bgColor="#ffffff" fgColor="#173d32" level="M" /><small>{tx(`Link expires ${new Date(scanPhoneTransfer.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Keep it private.`, `இந்த இணைப்பு ${new Date(scanPhoneTransfer.expiresAt).toLocaleTimeString('ta-IN', { hour: '2-digit', minute: '2-digit' })} மணிக்கு காலாவதியாகும். இதை ரகசியமாக வைத்திருங்கள்.`)}</small></> : <>
                {scanPhoneTransfer.status === 'preparing' && <span className="paid-scan-share-status"><LoaderCircle className="scan-transfer-spin" size={17} />{tx('Preparing your secure QR…', 'பாதுகாப்பான QR தயாராகிறது…')}</span>}
                {scanPhoneTransfer.status === 'failed' && <div className="payment-error" role="alert"><CircleAlert size={16} /><span>{scanPhoneTransfer.error}</span></div>}
                {(scanPhoneTransfer.status === 'idle' || scanPhoneTransfer.status === 'failed') && onRetryScanPhoneTransfer && <button className="outline-button" onClick={onRetryScanPhoneTransfer}><QrCode size={16} />{tx('Prepare phone-sharing QR', 'தொலைபேசி QR-ஐத் தயாரிக்கவும்')}</button>}
              </>}
            </section>
          </div>
          <div className="phone-transfer-footer"><button type="button" className="text-button new-job-button" onClick={startNewJob}><RotateCcw size={15} />{tx('Start over · Print / Scan', 'மீண்டும் தொடங்கு · Print / Scan')}</button><small>{tx('Returning to the welcome screen in 3 minutes.', '3 நிமிடங்களில் வரவேற்புத் திரைக்குத் திரும்பும்.')}</small></div>
        </section>}

        {stage === 'print' && paymentStatus === 'paid' && <section className="flow-panel print-stage">
          <div className="print-status-icon">{printState === 'failed' ? <CircleAlert size={30} /> : <BadgeCheck size={30} />}</div>
          <span className="overline">{tx('STEP 06 · PRINTING', 'படி 06 · அச்சிடுதல்')} · {paymentMethod === 'cash' ? tx('CASH CONFIRMED BY ATTENDANT', 'பணியாளர் ரொக்கப் பணத்தை உறுதிசெய்துள்ளார்') : paymentMethod === 'wallet' ? tx('PAID FROM PRINSCAX WALLET', 'PRINSCAX WALLET மூலம் செலுத்தப்பட்டது') : tx('VERIFIED BY GATEWAY', 'கட்டணச் சேவை மூலம் உறுதிசெய்யப்பட்டது')}</span>
          <h1>{printState === 'sent' ? printerQueueAvailable !== true ? tx('Checking printer queue…', 'அச்சுப்பொறி வரிசையைச் சரிபார்க்கிறது…') : printerQueueCount !== 0 ? tx('Waiting for printer queue', 'அச்சுப்பொறி வரிசைக்காகக் காத்திருக்கிறது') : tx('Sent to printer', 'அச்சுப்பொறிக்கு அனுப்பப்பட்டது') : printState === 'printing' ? tx('Printing…', 'அச்சிடப்படுகிறது…') : printState === 'failed' ? tx('Printing needs attention', 'அச்சிடுவதில் சிக்கல்') : tx('Payment received', 'கட்டணம் பெறப்பட்டது')}</h1>
          <p className="print-intro">{printState === 'sent' ? collectionStatus === 'received' ? tx('Thank you for confirming that you received your printouts. Thanks for visiting Keshar CSC; we hope to see you again soon.', 'அச்சுப் பிரதிகளைப் பெற்றுவிட்டதாக உறுதிசெய்ததற்கு நன்றி. Keshar CSC-க்கு வருகை தந்ததற்கும் நன்றி. மீண்டும் வருக!') : collectionStatus === 'not-received' ? tx('Sorry you have not received your printouts. Please ask the attendant for help. Thanks for visiting Keshar CSC; hope to see you again soon.', 'அச்சுப் பிரதிகள் இன்னும் கிடைக்காததற்கு வருந்துகிறோம். உதவிக்கு நிலையப் பணியாளரை அணுகவும். Keshar CSC-க்கு வருகை தந்ததற்கு நன்றி. மீண்டும் வருக!') : tx('Please collect your printouts from the tray, then confirm below.', 'அச்சுத் தட்டிலிருந்து உங்கள் அச்சுப் பிரதிகளை எடுத்துக்கொண்டு, கீழே உறுதிப்படுத்தவும்.') : printState === 'printing' ? tx('Preparing and sending the job to the printer. Keep this screen open.', 'அச்சு வேலை தயாராகி அச்சுப்பொறிக்கு அனுப்பப்படுகிறது. இந்தத் திரையைத் திறந்தே வைத்திருக்கவும்.') : printState === 'failed' ? tx('The printer could not complete this job. Check the message below and ask the attendant for help.', 'அச்சுப்பொறியால் இந்த வேலையை முடிக்க முடியவில்லை. கீழே உள்ள செய்தியைப் பார்த்து, உதவிக்கு நிலையப் பணியாளரை அணுகவும்.') : paymentMethod === 'cash' ? tx('Cash was confirmed by the attendant. Review the job, then tap Send to printer.', 'பணியாளர் ரொக்கப் பணத்தை உறுதிசெய்துள்ளார். விவரங்களைச் சரிபார்த்து, அச்சிடத் தொடங்க கீழே உள்ள பொத்தானைத் தேர்ந்தெடுக்கவும்.') : tx('Razorpay confirmed the payment. Review the job, then tap Send to printer.', 'Razorpay மூலம் கட்டணம் உறுதிசெய்யப்பட்டுள்ளது. விவரங்களைச் சரிபார்த்து, அச்சிடத் தொடங்க கீழே உள்ள பொத்தானைத் தேர்ந்தெடுக்கவும்.')}</p>
          {printState === 'printing' && printJobSubmitted && <div className="payment-waiting" role="status"><span className="live-dot" />{printerQueueAvailable !== true ? tx('Job submitted. Checking the Windows printer queue…', 'வேலை சமர்ப்பிக்கப்பட்டது. Windows அச்சுப்பொறி வரிசையைச் சரிபார்க்கிறது…') : tx(`${printerQueueCount} job(s) remain in the printer queue. The collection question will appear when it is empty.`, `அச்சுப்பொறி வரிசையில் ${printerQueueCount} வேலை(கள்) உள்ளன. வரிசை காலியானதும் பெற்றதை உறுதிப்படுத்தும் கேள்வி தோன்றும்.`)}</div>}
          <div className="final-job-summary"><div className="final-summary-head"><Printer size={18} /><strong>{tx('Print job summary', 'அச்சு வேலை விவரம்')}</strong></div>{fileLines.map(({ file, settings, pages, cost }) => <div className="final-file" key={file.id}><FileText size={16} /><span>{file.name}<small className="final-file-detail">{settings.colorMode === 'bw' ? tx('Black & white', 'கருப்பு வெள்ளை') : tx('Color', 'வண்ணம்')} · {pages} {tx('page(s)', 'பக்கங்கள்')} × {settings.copies} {tx('copy/copies', 'பிரதிகள்')}</small></span><small>INR {cost.toFixed(2)}</small></div>)}<div className="final-settings"><span>{sides === 'duplex' ? tx('Two-sided', 'இருபக்க அச்சு') : tx('One-sided', 'ஒருபக்க அச்சு')}</span><i /><span>{totalSheets} {tx('printed page(s) in total', 'மொத்தம் அச்சிடப்பட்ட பக்கங்கள்')}</span></div><div className="final-total"><span>{tx('Paid amount', 'செலுத்திய தொகை')}{paymentMethod === 'cash' ? ` · ${tx('cash', 'ரொக்கம்')}` : ''}</span><strong>INR {total.toFixed(2)}</strong></div></div>
          {printError && <div className="payment-error" role="alert"><CircleAlert size={17} /><div><strong>{tx('Printer status', 'Printer நிலை')}</strong><span>{printError}</span></div></div>}
          {paymentMethod === 'wallet' && walletRefundStatus === 'pending' && <div className="payment-waiting" role="status">{tx('The central wallet is confirming the failed-print result. Please wait; do not retry yet.', 'மைய Wallet அச்சுத் தோல்வியை உறுதிசெய்கிறது. காத்திருக்கவும்; இப்போது மீண்டும் முயற்சிக்க வேண்டாம்.')}</div>}
          <p className="print-demo-note" role="note">{tx('The job is sent to the configured Windows printer. Check the physical tray and confirm collection below.', 'வேலை அமைக்கப்பட்ட Windows அச்சுப்பொறிக்கு அனுப்பப்படுகிறது. அச்சுத் தட்டைப் பார்த்து கீழே பெறுதலை உறுதிப்படுத்தவும்.')}</p>
          {printState === 'sent' ? <>
            {printerQueueAvailable !== true
              ? <div className="payment-waiting" role="status"><span className="live-dot" />{tx('Checking the printer queue… Collection confirmation will appear when the queue is empty.', 'அச்சுப்பொறி வரிசையைச் சரிபார்க்கிறது… வரிசை காலியானதும் பெற்றதை உறுதிப்படுத்தும் தேர்வு தோன்றும்.')}</div>
              : printerQueueCount !== 0
                ? <div className="payment-waiting" role="status"><span className="live-dot" />{tx(`${printerQueueCount ?? '…'} job(s) remain in the printer queue. Please wait for the queue to empty.`, `அச்சுப்பொறி வரிசையில் ${printerQueueCount ?? '…'} வேலை(கள்) உள்ளன. வரிசை காலியாகும் வரை காத்திருக்கவும்.`)}</div>
                : <>
                  {collectionStatus === null ? <div className="collection-confirmation" role="group" aria-label={tx('Print collection confirmation', 'அச்சுப் பிரதிகளைப் பெற்றதை உறுதிசெய்யவும்')}><strong>{tx('Printer queue is empty. Have you received your printouts?', 'அச்சுப்பொறி வரிசை காலியாக உள்ளது. உங்கள் அச்சுப் பிரதிகளைப் பெற்றுவிட்டீர்களா?')}</strong><div><button className="collection-button received" onClick={() => setCollectionStatus('received')}><Check size={16} /> {tx('Received', 'ஆம், பெற்றுவிட்டேன்')}</button><button className="collection-button not-received" onClick={() => setCollectionStatus('not-received')}><CircleAlert size={16} /> {tx('Not received', 'இல்லை, இன்னும் கிடைக்கவில்லை')}</button></div></div> : <div className={`collection-result ${collectionStatus}`} role="status">{collectionStatus === 'received' ? <Check size={16} /> : <CircleAlert size={16} />}{collectionStatus === 'received' ? tx('Collection confirmed', 'அச்சுப் பிரதிகளைப் பெற்றது உறுதிசெய்யப்பட்டது') : tx('Please ask the attendant for help', 'உதவிக்கு நிலையப் பணியாளரை அணுகவும்')}</div>}
                  {collectionStatus === 'received' && usbFilesImported && <div className="usb-eject-panel">
                    <p>{tx('Your printouts are ready. Safely remove your USB drive when finished.', 'உங்கள் அச்சுப் பிரதிகள் தயார். முடிந்ததும் USB இயக்ககத்தைப் பாதுகாப்பாக அகற்றவும்.')}</p>
                    <button type="button" className="outline-button" disabled={usbEjectBusy || usbEjectComplete} onClick={() => void safelyRemoveUsbDrive()}>
                      <HardDrive size={16} /> {usbEjectBusy ? tx('Safely removing…', 'பாதுகாப்பாக அகற்றுகிறது…') : usbEjectComplete ? tx('USB drive safely removed', 'USB இயக்ககம் பாதுகாப்பாக அகற்றப்பட்டது') : tx('Safely remove USB drive', 'USB இயக்ககத்தைப் பாதுகாப்பாக அகற்று')}
                    </button>
                    {usbEjectError && <p className="usb-eject-error" role="alert">{usbEjectError} {tx('This does not affect PrinScaX or your print job.', 'இதனால் PrinScaX அல்லது உங்கள் அச்சு வேலை பாதிக்கப்படாது.')}</p>}
                    {usbEjectComplete && <p className="usb-eject-success" role="status">{tx('Windows confirmed the USB drive is safe to remove. Your print job is complete.', 'USB இயக்ககத்தை அகற்றுவது பாதுகாப்பானது என Windows உறுதிப்படுத்தியது. உங்கள் அச்சு வேலை முடிந்தது.')}</p>}
                  </div>}
                  <div className="print-submitted"><Check size={17} /> {tx('Printer queue is empty', 'அச்சுப்பொறி வரிசை காலியாக உள்ளது')}</div>
                </>}
          </> : <button className="primary-button print-submit" disabled={printState === 'printing'} onClick={() => void sendToPrinter()}><Printer size={17} /> {printState === 'printing' ? tx('Printing…', 'Print ஆகிறது…') : printState === 'failed' ? tx('Retry printing', 'மீண்டும் Print') : tx('Send to printer', 'Printer-க்கு அனுப்பு')}</button>}
          <button className="text-button new-job-button" onClick={startNewJob}><RotateCcw size={15} /> {tx('Start a new Print job', 'புதிய அச்சு வேலையைத் தொடங்கவும்')}</button>
        </section>}

        <footer className="site-footer"><span><ShieldCheck size={14} /> {phoneTransferOnly ? tx('Transfer files are removed when the link expires.', 'இணைப்பு காலாவதியாகும்போது பரிமாற்றக் கோப்புகள் நீக்கப்படும்.') : tx('Files are removed after printing or when the session expires.', 'Print முடிந்ததும் அல்லது அமர்வு காலாவதியானதும் கோப்புகள் நீக்கப்படும்.')}</span>{!phoneTransferOnly && <span className="footer-tools">{testPrintNote && <span role="status">{testPrintNote}</span>}<button className="text-button" disabled={testPrintBusy} onClick={() => void printTestPage()}><Printer size={14} /> {testPrintBusy ? tx('Printing…', 'Print ஆகிறது…') : tx('Print a test page', 'சோதனை Print')}</button></span>}</footer>

        {stage === 'receive' && usbActivity === 'checking' && <div className="modal-overlay usb-scan-overlay">
          <section className="usb-scan-dialog" role="alertdialog" aria-modal="true" aria-labelledby="usb-scan-title" aria-describedby="usb-scan-description">
            <LoaderCircle className="usb-scan-spinner" size={34} aria-hidden="true" />
            <h2 id="usb-scan-title">{tx('Scanning your selected files', 'நீங்கள் தேர்ந்தெடுத்த கோப்புகளை ஸ்கேன் செய்கிறது')}</h2>
            <p id="usb-scan-description">{tx('Please wait up to 30 seconds. Windows Defender is scanning your files before they are added. If the check takes longer, keep waiting; PrinScaX will continue when it finishes.', 'தயவுசெய்து 30 விநாடிகள் வரை காத்திருக்கவும். சேர்ப்பதற்கு முன் Windows Defender உங்கள் கோப்புகளை ஸ்கேன் செய்கிறது. அதிக நேரம் எடுத்தால், ஸ்கேன் முடியும் வரை காத்திருக்கவும்; முடிந்ததும் PrinScaX தொடரும்.')}</p>
          </section>
        </div>}

        {showImageAdjustment && (
          <ImageAdjustmentModal
            files={files
              .filter((f) => /^image\/(jpeg|png|jpg)/.test(f.type))
              .map((f) => ({ id: f.id, name: f.name, mimeType: f.type, url: f.url }))}
            onClose={() => setShowImageAdjustment(false)}
            onSave={handleImageAdjustmentSave}
          />
        )}
      </main>
    </div>
  );
}

const uploadMimeTypes: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

function CustomerUpload({ sessionId, voiceEnabled }: { sessionId: string; voiceEnabled: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>(readVoiceLanguage);
  const [sessionReady, setSessionReady] = useState(false);
  const [networkConfirmed, setNetworkConfirmed] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [existingFileCount, setExistingFileCount] = useState(0);
  const [uploadVersion, setUploadVersion] = useState(0);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const singleFileInput = useRef<HTMLInputElement>(null);
  const [awaitingStation, setAwaitingStation] = useState(false);
  const [stationSlow, setStationSlow] = useState(false);
  const completedUploadStorageKey = `printdesk-upload-completed-${sessionId}`;
  const [finished, setFinished] = useState(() => {
    try {
      return window.sessionStorage.getItem(completedUploadStorageKey) === 'true';
    } catch {
      return false;
    }
  });

  const hasCompletedUpload = () => {
    try {
      return window.sessionStorage.getItem(completedUploadStorageKey) === 'true';
    } catch {
      return false;
    }
  };

  const leaveCompletedUploadPage = () => {
    window.close();
    window.setTimeout(() => {
      if (!window.closed) window.location.replace('about:blank');
    }, 1_500);
  };

  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(leaveCompletedUploadPage, 1_500);
    return () => window.clearTimeout(timer);
  }, [finished]);

  useEffect(() => {
    if (!awaitingStation) return;
    let active = true;
    const slowTimer = window.setTimeout(() => { if (active) setStationSlow(true); }, 30_000);
    const check = async () => {
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}`);
        if (!active) return;
        if (response.status === 410 || response.status === 404) {
          if (hasCompletedUpload()) setFinished(true);
          else setSessionExpired(true);
          setAwaitingStation(false);
          return;
        }
        if (!response.ok) return;
        const session = await response.json();
        const currentUploadVersion = Number.isSafeInteger(session.uploadVersion) ? session.uploadVersion : 0;
        if (currentUploadVersion !== uploadVersion) {
          setUploadVersion(currentUploadVersion);
          setExistingFileCount(session.files?.length || 0);
          setAwaitingStation(false);
          setStationSlow(false);
          setStatus(spokenText(voiceLanguage, 'The station is ready for more files. Choose and send them when you are ready.', 'மேலும் கோப்புகளைப் பெற நிலையம் தயாராக உள்ளது. தயாரானதும் அவற்றைத் தேர்ந்தெடுத்து அனுப்புங்கள்.'));
          return;
        }
        const sentFiles: { stationReceived?: boolean }[] = session.files || [];
        if (!sentFiles.length || !sentFiles.every((file) => file.stationReceived)) return;
        const finish = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/finish`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ uploadVersion }),
        });
        if (!active) return;
        if (!finish.ok) {
          if (finish.status === 409) return;
          throw new Error(`Could not complete the upload session (${finish.status}).`);
        }
        setAwaitingStation(false);
        setFinished(true);
      } catch (error) {
        if (active) console.error('Could not confirm mobile upload receipt:', error);
        return;
      }
    };
    void check();
    const timer = window.setInterval(check, 1_500);
    return () => {
      active = false;
      window.clearTimeout(slowTimer);
      window.clearInterval(timer);
    };
  }, [awaitingStation, sessionId, uploadVersion, voiceLanguage]);

  useEffect(() => {
    let active = true;
    fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}`)
      .then(async (response) => {
        if (response.status === 410 || response.status === 404) {
          if (active && hasCompletedUpload()) setFinished(true);
          else if (active) setSessionExpired(true);
          return;
        }
        if (!response.ok) throw new Error('Could not check this upload session.');
        const session = await response.json();
        if (active) {
          setExistingFileCount(session.files?.length || 0);
          setUploadVersion(Number.isSafeInteger(session.uploadVersion) ? session.uploadVersion : 0);
          setSessionReady(true);
        }
      })
      .catch(() => {
        if (active) setError('Unable to reach the print station. Connect to PrinScaX Wi-Fi and retry.');
      });
    return () => { active = false; };
  }, [sessionId]);

  const selectFiles = (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setError('');
    setStatus('');
    const incomingFiles = Array.from(fileList);
    const availableSlots = Math.max(0, 10 - existingFileCount - selectedFiles.length);
    const nextFiles = incomingFiles.slice(0, availableSlots);
    const invalidFile = nextFiles.find((file) => {
      const extension = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
      return !uploadMimeTypes[extension] || file.size > 25_000_000 || file.size === 0;
    });
    if (invalidFile) {
      setError(`${invalidFile.name} is empty, too large, or an unsupported file type.`);
      return;
    }
    if (incomingFiles.length > availableSlots) setError(`You can add up to ${availableSlots} more files to this job.`);
    if (nextFiles.length) setSelectedFiles((current) => [...current, ...nextFiles]);
  };

  const uploadFiles = async () => {
    if (!selectedFiles.length || uploading) return;
    setUploading(true);
    setError('');
    let uploadedCount = 0;
    let failed = false;
    for (const file of selectedFiles) {
      const extension = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
      try {
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(sessionId)}/files`, {
          method: 'POST',
          headers: {
            'content-type': uploadMimeTypes[extension],
            'x-file-name': encodeURIComponent(file.name),
          },
          body: file,
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          if (response.status === 410) setSessionExpired(true);
          throw new Error(result.error === 'file-too-large' ? `${file.name} exceeds the 25 MB limit.` : result.error === 'session-file-limit-reached' ? 'This job already has the maximum of 10 files.' : result.error === 'upload-closed' ? 'This job was already sent. Ask the attendant for a new QR code.' : `Could not upload ${file.name}.`);
        }
        uploadedCount += 1;
        setExistingFileCount((count) => count + 1);
      } catch (uploadError) {
        failed = true;
        setError(uploadError instanceof Error ? uploadError.message : `Could not upload ${file.name}.`);
        break;
      }
    }
    if (uploadedCount) {
      setStatus(`${uploadedCount} file${uploadedCount === 1 ? '' : 's'} sent to the print station.`);
      setSelectedFiles((files) => files.slice(uploadedCount));
      if (!failed) {
        setStationSlow(false);
        setAwaitingStation(false);
        try {
          window.sessionStorage.setItem(completedUploadStorageKey, 'true');
        } catch {
          // The completion screen still works if browser storage is unavailable.
        }
        setFinished(true);
      }
    }
    setUploading(false);
  };

  const changeVoiceLanguage = (next: VoiceLanguage) => {
    setVoiceLanguage(next);
    try { window.localStorage.setItem(voiceStorageKey, next); } catch { /* The preference remains available for this page session. */ }
  };

  const handleUploadVoiceCommand = (transcript: string) => {
    const command = normalizedVoiceCommand(transcript);
    const matches = (english: string[], tamil: string[]) => voiceCommandMatches(command, voiceLanguage === 'ta' ? tamil : english);
    if (finished && matches(['close', 'close page'], ['மூடு', 'பக்கத்தை மூடு'])) {
      window.close();
      return spokenText(voiceLanguage, 'Closing this page.', 'இந்தப் பக்கத்தை மூடுகிறேன்.');
    }
    if (!networkConfirmed && matches(['continue', 'connected', 'start'], ['தொடரவும்', 'இணைத்துவிட்டேன்', 'தொடங்கு'])) {
      if (!sessionReady) return spokenText(voiceLanguage, 'The station is still checking this job link.', 'நிலையம் இந்த வேலை இணைப்பைச் சரிபார்க்கிறது.');
      setNetworkConfirmed(true);
      return spokenText(voiceLanguage, 'Choose documents or images to upload.', 'பதிவேற்ற ஆவணங்கள் அல்லது படங்களைத் தேர்ந்தெடுக்கவும்.');
    }
    if (networkConfirmed && matches(['choose files', 'browse files', 'select files', 'add files'], ['கோப்புகளைத் தேர்வு', 'கோப்புகளை தேர்வு', 'கோப்புகளைத் தேர்ந்தெடு', 'கோப்புகளைச் சேர்'])) {
      if (awaitingStation || uploading || existingFileCount >= 10) return spokenText(voiceLanguage, 'File selection is unavailable right now.', 'இப்போது கோப்புகளைத் தேர்ந்தெடுக்க முடியாது.');
      fileInput.current?.click();
      return spokenText(voiceLanguage, 'Choose your documents in the file picker.', 'கோப்பு தேர்வியில் ஆவணங்களைத் தேர்ந்தெடுக்கவும்.');
    }
    if (networkConfirmed && matches(['send files', 'upload files', 'send', 'upload'], ['கோப்புகளை அனுப்பு', 'அனுப்பு', 'பதிவேற்று', 'கோப்புகளை பதிவேற்று'])) {
      if (!selectedFiles.length) return spokenText(voiceLanguage, 'Choose at least one file first.', 'முதலில் குறைந்தது ஒரு கோப்பையாவது தேர்ந்தெடுக்கவும்.');
      if (awaitingStation || uploading) return spokenText(voiceLanguage, 'The upload is already in progress.', 'கோப்பு பதிவேற்றம் ஏற்கனவே நடைபெறுகிறது.');
      void uploadFiles();
      return spokenText(voiceLanguage, 'Sending files to the print station.', 'கோப்புகளை அச்சு நிலையத்திற்கு அனுப்புகிறேன்.');
    }
    if (awaitingStation) return spokenText(voiceLanguage, 'Please wait for the station to confirm it received your files.', 'உங்கள் கோப்புகள் வந்ததை நிலையம் உறுதிப்படுத்தும் வரை காத்திருக்கவும்.');
    return spokenText(voiceLanguage, 'I did not recognize that command. Say continue, choose files, or send files.', 'கட்டளை புரியவில்லை. தொடரவும், கோப்புகளைத் தேர்வு அல்லது கோப்புகளை அனுப்பு என்று சொல்லவும்.');
  };

  if (finished) {
    return <div className="upload-complete-message" role="status"><strong>{spokenText(voiceLanguage, 'Thank you. We appreciate your patience.', 'நன்றி. உங்கள் பொறுமையை நாங்கள் பாராட்டுகிறோம்.')}</strong></div>;
  }

  const uploadVoiceGuide = sessionExpired
    ? spokenText(voiceLanguage, 'This upload link has expired. Please ask the attendant to show a new QR code.', 'இந்தப் பதிவேற்ற இணைப்பு காலாவதியானது. புதிய QR குறியீட்டைக் காட்டுமாறு பணியாளரிடம் கேளுங்கள்.')
    : finished
      ? spokenText(voiceLanguage, 'I received your files successfully at PrinScaX. Please return to the attendant so they can verify your files and continue your print order. Thank you!', 'உங்கள் கோப்புகள் PrinScaX-க்கு வெற்றிகரமாக வந்துவிட்டன. கோப்புகளைச் சரிபார்த்து அச்சு ஆர்டரைத் தொடர பணியாளரிடம் செல்லுங்கள். நன்றி!')
      : awaitingStation
        ? spokenText(voiceLanguage, 'Your upload is complete. I am waiting for the print station to confirm your files arrived. Please keep this page open for a moment.', 'பதிவேற்றம் முடிந்தது. உங்கள் கோப்புகள் வந்ததை அச்சு நிலையம் உறுதிப்படுத்த காத்திருக்கிறேன். சிறிது நேரம் இந்தப் பக்கத்தைத் திறந்தே வைத்திருக்கவும்.')
        : !networkConfirmed
          ? spokenText(voiceLanguage, 'A warm welcome to PrinScaX! I am Printa, your friendly print assistant. Please connect to the shop Wi-Fi first, then tap I am connected to choose your documents.', 'PrinScaX-க்கு அன்பான வரவேற்பு! நான் பிரிண்டா, உங்கள் அன்பான அச்சு உதவியாளர். முதலில் கடையின் Wi-Fi-யுடன் இணைந்து, ஆவணங்களைத் தேர்ந்தெடுக்க இணைந்துவிட்டேன் என்பதைத் தட்டவும்.')
          : selectedFiles.length
            ? spokenText(voiceLanguage, `${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} selected. Tap Send to print station.`, `${selectedFiles.length} கோப்புகள் தேர்ந்தெடுக்கப்பட்டன. அச்சு நிலையத்திற்கு அனுப்பு என்பதைத் தட்டவும்.`)
            : spokenText(voiceLanguage, 'Tap Choose files to add your documents or images, then tap Send to print station. I will let you know when your files arrive.', 'ஆவணங்கள் அல்லது படங்களைச் சேர்க்க கோப்புகளைத் தேர்வு என்பதைத் தட்டவும். பின்னர் அச்சு நிலையத்திற்கு அனுப்பு என்பதைத் தட்டுங்கள். உங்கள் கோப்புகள் வந்ததும் தெரிவிக்கிறேன்.');

  const uploadInstruction = sessionExpired
    ? spokenText(voiceLanguage, 'This job link has expired. Ask the attendant to show a new QR code.', 'இந்த வேலை இணைப்பு காலாவதியானது. புதிய QR குறியீட்டைக் காட்டுமாறு பணியாளரிடம் கேளுங்கள்.')
    : finished
      ? spokenText(voiceLanguage, 'Your files have reached PrinScaX. If you need to send more, ask the attendant to tap Add more files and scan the QR again.', 'உங்கள் கோப்புகள் PrinScaX-ஐ அடைந்துவிட்டன. மேலும் கோப்புகளை அனுப்ப வேண்டுமானால், மேலும் கோப்புகளைச் சேர்க்க என்பதைத் திறந்து QR-ஐ மீண்டும் ஸ்கேன் செய்யுமாறு பணியாளரிடம் கேளுங்கள்.')
      : !networkConfirmed
        ? spokenText(voiceLanguage, 'Connect to the shop Wi-Fi, then tap I am connected to continue.', 'கடையின் Wi-Fi-யுடன் இணைந்து, தொடர இணைந்துவிட்டேன் என்பதைத் தட்டுங்கள்.')
        : awaitingStation
          ? spokenText(voiceLanguage, 'Files sent. Please wait while the station confirms receipt.', 'கோப்புகள் அனுப்பப்பட்டன. நிலையம் பெற்றதை உறுதிப்படுத்தும் வரை காத்திருக்கவும்.')
          : spokenText(voiceLanguage, 'Choose files, select your documents or images, then tap Send to print station.', 'கோப்புகளைத் தேர்வு என்பதைத் தட்டி ஆவணங்கள் அல்லது படங்களைத் தேர்ந்தெடுத்து, அச்சு நிலையத்திற்கு அனுப்பு என்பதைத் தட்டுங்கள்.');

  return (
    <div className="customer-app upload-app">
      <header className="site-header">
        <a className="brand" href="/" aria-label={spokenText(voiceLanguage, 'PrinScaX home', 'PrinScaX முகப்பு')}><span className="brand-mark"><Layers2 size={19} strokeWidth={2.2} /></span><span>PrinScaX<span className="brand-period">.</span></span></a>
        <div className="header-state"><Wifi size={14} /> {spokenText(voiceLanguage, 'LOCAL UPLOAD', 'உள்ளூர் பதிவேற்றம்')}</div>
      </header>
      <main className="customer-upload-main">
        <section className="customer-upload-panel">
          <h1>{spokenText(voiceLanguage, 'Upload files to PrinScaX', 'PrinScaX-க்கு கோப்புகளைப் பதிவேற்றுங்கள்')}</h1>
          <VoiceControls language={voiceLanguage} onLanguageChange={changeVoiceLanguage} guide={uploadVoiceGuide} onCommand={handleUploadVoiceCommand} enabled={voiceEnabled} showControls={false} />
          {sessionExpired ? <div className="upload-message upload-error" role="alert"><CircleAlert size={19} /><span>{uploadInstruction}</span></div> : finished ? <div className="network-confirmation" role="status"><BadgeCheck size={28} /><h2>{spokenText(voiceLanguage, 'Received by the print station', 'அச்சு நிலையம் கோப்புகளைப் பெற்றது')}</h2><p>{spokenText(voiceLanguage, 'Your files arrived. Returning to the previous page shortly. If this tab stays open, tap Done to return.', 'உங்கள் கோப்புகள் வந்துவிட்டன. விரைவில் முந்தைய பக்கத்திற்குத் திரும்பும். இந்த tab திறந்திருந்தால், முடிந்தது என்பதைத் தட்டி திரும்பவும்.')}</p><button className="primary-button full-button" onClick={leaveCompletedUploadPage}>{spokenText(voiceLanguage, 'Done', 'முடிந்தது')}</button><p className="upload-privacy-note"><Wifi size={14} /> {spokenText(voiceLanguage, 'To leave the shop network, open your phone Wi-Fi settings and choose Forget for the PrinScaX guest network.', 'கடை நெட்வொர்க்கிலிருந்து வெளியேற, தொலைபேசியின் Wi-Fi அமைப்புகளில் PrinScaX விருந்தினர் நெட்வொர்க்கை மறக்கவும்.')}</p></div> : <>
            {!networkConfirmed ? <div className="network-confirmation"><Wifi size={24} /><h2>{sessionReady ? spokenText(voiceLanguage, 'PrinScaX is reachable', 'PrinScaX இணைப்பு கிடைக்கிறது') : spokenText(voiceLanguage, 'Checking your job link…', 'வேலை இணைப்பைச் சரிபார்க்கிறது…')}</h2><p>{sessionReady ? spokenText(voiceLanguage, 'After joining the shop guest Wi-Fi, continue to choose documents for this job.', 'கடை விருந்தினர் Wi-Fi-யுடன் இணைந்த பிறகு, இந்த வேலைக்கான ஆவணங்களைத் தேர்வு செய்ய தொடரவும்.') : spokenText(voiceLanguage, 'Connect to the shop Wi-Fi, then this page will check the job link.', 'கடை Wi-Fi-யுடன் இணையுங்கள்; இந்தப் பக்கம் வேலை இணைப்பைச் சரிபார்க்கும்.')}</p><button className="primary-button full-button" disabled={!sessionReady} onClick={() => setNetworkConfirmed(true)}>{spokenText(voiceLanguage, 'I’m connected, continue', 'இணைந்துவிட்டேன், தொடரவும்')} <ArrowRight size={16} /></button></div> : <>
            <div className="phone-upload-box">
              <span className="upload-symbol"><Upload size={22} /></span>
              <strong>{spokenText(voiceLanguage, 'Select documents or images', 'ஆவணங்கள் அல்லது படங்களைத் தேர்ந்தெடுக்கவும்')}</strong>
              <span>{spokenText(voiceLanguage, 'PDF, DOC/DOCX, JPG/JPEG, or PNG · up to 25 MB each', 'PDF, DOC/DOCX, JPG/JPEG அல்லது PNG · ஒவ்வொன்றும் 25 MB வரை')}</span>
              <button className="outline-button" disabled={!sessionReady || uploading || awaitingStation || existingFileCount + selectedFiles.length >= 10} onClick={() => fileInput.current?.click()}>{spokenText(voiceLanguage, selectedFiles.length ? 'Add more files' : 'Choose files', selectedFiles.length ? 'மேலும் கோப்புகளைச் சேர்' : 'கோப்புகளைத் தேர்வு')} <Upload size={15} /></button>
              <input ref={fileInput} className="visually-hidden" type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(event) => { selectFiles(event.target.files); event.target.value = ''; }} />
              {selectedFiles.length > 0 && <><button className="outline-button" disabled={!sessionReady || uploading || awaitingStation || existingFileCount + selectedFiles.length >= 10} onClick={() => singleFileInput.current?.click()}>{spokenText(voiceLanguage, 'Add one from another folder', 'மற்றொரு கோப்புறையிலிருந்து ஒன்றைச் சேர்')} <Upload size={15} /></button><input ref={singleFileInput} className="visually-hidden" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(event) => { selectFiles(event.target.files); event.target.value = ''; }} /></>}
              <small className="phone-upload-folder-hint">{spokenText(voiceLanguage, 'For files in different folders, select files from one folder and return here, then add files again. Or use “Add one from another folder” to pick each file separately. Earlier selections stay on this page.', 'வெவ்வேறு கோப்புறைகளிலிருந்து கோப்புகளைச் சேர்க்க, ஒரு கோப்புறையிலிருந்து கோப்புகளைத் தேர்ந்தெடுத்து இங்கே திரும்பி மீண்டும் கோப்புகளைச் சேர்க்கவும். அல்லது ஒவ்வொரு கோப்பாகத் தேர்வு செய்ய மற்றொரு கோப்புறையிலிருந்து ஒன்றைச் சேர் என்பதைப் பயன்படுத்தவும். முன்பு தேர்ந்தெடுத்தவை இங்கே இருக்கும்.')}</small>
            </div>
            {selectedFiles.length > 0 && <div className="phone-file-list" aria-live="polite">{selectedFiles.map((file, index) => <div className="phone-file" key={`${file.name}-${file.lastModified}-${index}`}><FileText size={16} /><span>{file.name}</span><small>{formatBytes(file.size)}</small><button aria-label={`Remove ${file.name}`} disabled={uploading} onClick={() => setSelectedFiles((files) => files.filter((_, fileIndex) => fileIndex !== index))}><X size={15} /></button></div>)}</div>}
            {error && <div className="upload-message upload-error" role="alert"><CircleAlert size={17} /><span>{error}</span></div>}
            {status && <div className="upload-message upload-success" role="status"><BadgeCheck size={18} /><span>{awaitingStation ? `${status} ${spokenText(voiceLanguage, 'Waiting for the print station to confirm…', 'அச்சு நிலையத்தின் உறுதிப்பாட்டுக்காகக் காத்திருக்கிறது…')}${stationSlow ? spokenText(voiceLanguage, ' This is taking longer than usual — please ask the attendant to check the station.', ' வழக்கத்தைவிட அதிக நேரமாகிறது — நிலையத்தைச் சரிபார்க்க பணியாளரிடம் கேளுங்கள்.') : ''}` : `${status} ${spokenText(voiceLanguage, 'You can choose more files if needed.', 'தேவைப்பட்டால் மேலும் கோப்புகளைத் தேர்ந்தெடுக்கலாம்.')}`}</span></div>}
            <button className="primary-button full-button phone-upload-submit" disabled={!sessionReady || !selectedFiles.length || uploading || awaitingStation} onClick={() => void uploadFiles()}>{uploading ? spokenText(voiceLanguage, 'Uploading…', 'பதிவேற்றுகிறது…') : spokenText(voiceLanguage, 'Send to print station', 'அச்சு நிலையத்திற்கு அனுப்பு')} <ArrowRight size={16} /></button>
            <p className="upload-privacy-note"><ShieldCheck size={14} /> {spokenText(voiceLanguage, 'Uploads are attached to this expiring job link and stored on the print station.', 'பதிவேற்றங்கள் காலாவதியாகும் இந்த வேலை இணைப்புடன் இணைக்கப்பட்டு அச்சு நிலையத்தில் சேமிக்கப்படும்.')}</p>
            </>}
          </>}
        </section>
      </main>
    </div>
  );
}

export default App;