import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, FileText, Layers2, Printer, ScanLine, Settings2, ShieldCheck } from 'lucide-react';
import PrintdeskApp from './features/printing/PrintdeskApp';
import { serviceHomeConfig } from './features/home/service-home.config';
import { speakStationText, stopStationSpeech } from './features/home/station-speech';
import type { InitialPrintFile } from './features/printing/print-types';
import './styles.css';

const ScanHome = lazy(() => import('./features/scanning/ScanHome').then((module) => ({ default: module.ScanHome })));
const ScanTransferPage = lazy(() => import('./features/scanning/ScanTransferPage').then((module) => ({ default: module.ScanTransferPage })));
type Service = 'print' | 'scan';
type VoiceLanguage = 'en' | 'ta';
type ScanPhoneTransfer = { status: 'idle' | 'preparing' | 'ready' | 'failed'; url: string; expiresAt: string; error: string };
const validIndianMobileNumber = (value: string) => /^[6-9]\d{9}$/.test(value);
const spokenText = (language: VoiceLanguage, english: string, tamil: string) => language === 'ta' ? tamil : english;

function App() {
  const uploadMatch = window.location.pathname.match(/^\/(?:prinscax\/)?upload\/([a-zA-Z0-9_-]{24,64})\/?$/);
  const scanTransferMatch = window.location.pathname.match(/^\/scan-transfer\/([a-zA-Z0-9_-]{43})\/?$/);
  const stationScreensaverEnabled = !uploadMatch && !scanTransferMatch;
  const [service, setService] = useState<Service | null>(uploadMatch ? 'print' : null);
  const [language, setLanguage] = useState<VoiceLanguage>('en');
  const [languageSelected, setLanguageSelected] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [customerPhone, setCustomerPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [printEntryStage, setPrintEntryStage] = useState<'welcome' | 'admin' | 'options' | 'payment'>('welcome');
  const [scanSessionId, setScanSessionId] = useState('');
  const [scanPrintFiles, setScanPrintFiles] = useState<InitialPrintFile[]>([]);
  const [scanDuplexEnabled, setScanDuplexEnabled] = useState(false);
  const [scanPhoneTransferRequestId, setScanPhoneTransferRequestId] = useState(0);
  const [scanPhoneTransfer, setScanPhoneTransfer] = useState<ScanPhoneTransfer>({ status: 'idle', url: '', expiresAt: '', error: '' });
  const [scanPhoneTransferCheckout, setScanPhoneTransferCheckout] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean | null>(null);
  const [voiceSettingError, setVoiceSettingError] = useState('');
  const [voiceSettingBusy, setVoiceSettingBusy] = useState(false);
  const voiceSettingRequest = useRef(0);
  const voiceSettingSaving = useRef(false);
  const scanPhoneTransferSequence = useRef(0);
  const sleepingRef = useRef(false);
  const screenWakeLockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!stationScreensaverEnabled) return;
    let sleepTimer: number;
    let disposed = false;
    let wakeLockRequest: Promise<void> | null = null;
    const requestScreenWakeLock = () => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (screenWakeLockRef.current && !screenWakeLockRef.current.released) return;
      if (wakeLockRequest) return;
      wakeLockRequest = (async () => {
        try {
          const wakeLock = await navigator.wakeLock.request('screen');
          if (disposed) {
            await wakeLock.release();
            return;
          }
          screenWakeLockRef.current = wakeLock;
          wakeLock.addEventListener('release', () => {
            if (screenWakeLockRef.current === wakeLock) screenWakeLockRef.current = null;
          }, { once: true });
        } catch (error) {
          console.warn('Could not keep the kiosk display awake:', error);
        } finally {
          wakeLockRequest = null;
        }
      })();
    };
    const resetSleepTimer = () => {
      window.clearTimeout(sleepTimer);
      sleepTimer = window.setTimeout(() => {
        sleepingRef.current = true;
        setSleeping(true);
      }, 2 * 60 * 1_000);
    };
    const handleActivity = (event: Event) => {
      if (event.type === 'pointerdown' || event.type === 'keydown' || event.type === 'touchstart') requestScreenWakeLock();
      if (sleepingRef.current) {
        if (event.type === 'pointerdown' || event.type === 'touchstart') {
          requestScreenWakeLock();
          resetSleepTimer();
          return;
        }
        if (event.type === 'keydown') {
          event.preventDefault();
          event.stopPropagation();
        }
        sleepingRef.current = false;
        setSleeping(false);
      }
      resetSleepTimer();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') requestScreenWakeLock();
    };

    resetSleepTimer();
    document.addEventListener('pointerdown', handleActivity, true);
    document.addEventListener('mousemove', handleActivity, true);
    document.addEventListener('keydown', handleActivity, true);
    document.addEventListener('touchstart', handleActivity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      disposed = true;
      window.clearTimeout(sleepTimer);
      document.removeEventListener('pointerdown', handleActivity, true);
      document.removeEventListener('mousemove', handleActivity, true);
      document.removeEventListener('keydown', handleActivity, true);
      document.removeEventListener('touchstart', handleActivity, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const wakeLock = screenWakeLockRef.current;
      screenWakeLockRef.current = null;
      if (wakeLock && !wakeLock.released) {
        void wakeLock.release().catch((error: unknown) => {
          console.warn('Could not release the kiosk display wake lock:', error);
        });
      }
    };
  }, [stationScreensaverEnabled]);

  const loadVoiceSetting = async () => {
    if (voiceSettingSaving.current) return;
    const requestId = ++voiceSettingRequest.current;
    try {
      const response = await fetch('/api/station/voice', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('enabled' in data) || typeof data.enabled !== 'boolean') throw new Error('Invalid response');
      if (requestId !== voiceSettingRequest.current) return;
      setVoiceEnabled(data.enabled);
      setVoiceSettingError('');
    } catch (error) {
      if (requestId !== voiceSettingRequest.current) return;
      console.error('Could not load voice setting:', error);
      setVoiceEnabled(null);
      setVoiceSettingError('Could not load the voice setting. Please retry.');
    }
  };

  useEffect(() => {
    void loadVoiceSetting();
    const refresh = () => { void loadVoiceSetting(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 10_000);
    return () => {
      voiceSettingRequest.current += 1;
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (voiceEnabled !== true) stopStationSpeech();
  }, [voiceEnabled]);

  useEffect(() => {
    if (service !== 'scan') return;
    let disposed = false;
    const setScanLighting = async (active: boolean) => {
      try {
        const response = await fetch('/api/station/scan-light', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ active }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (error) {
        if (!disposed) console.warn(`Could not switch scan lighting ${active ? 'on' : 'off'}:`, error);
      }
    };
    void setScanLighting(true);
    return () => {
      disposed = true;
      void setScanLighting(false);
    };
  }, [service]);

  const saveVoiceSetting = async (enabled: boolean) => {
    if (voiceSettingSaving.current) return;
    voiceSettingSaving.current = true;
    const requestId = ++voiceSettingRequest.current;
    setVoiceSettingBusy(true);
    setVoiceSettingError('');
    try {
      const response = await fetch('/api/station/voice', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('enabled' in data) || data.enabled !== enabled) throw new Error('Invalid response');
      if (requestId === voiceSettingRequest.current) setVoiceEnabled(enabled);
    } catch (error) {
      if (requestId !== voiceSettingRequest.current) return;
      console.error('Could not save voice setting:', error);
      setVoiceEnabled(null);
      setVoiceSettingError('Could not save the voice setting. Please retry.');
    } finally {
      voiceSettingSaving.current = false;
      setVoiceSettingBusy(false);
    }
  };

  const requestScanPhoneTransfer = () => {
    setScanPhoneTransfer({ status: 'preparing', url: '', expiresAt: '', error: '' });
    scanPhoneTransferSequence.current += 1;
    setScanPhoneTransferRequestId(scanPhoneTransferSequence.current);
  };

  const acknowledgeScanPhoneTransferRequest = (requestId: number) => {
    setScanPhoneTransferRequestId((current) => current === requestId ? 0 : current);
  };

  const updateScanPhoneTransfer = (
    status: ScanPhoneTransfer['status'],
    url = '',
    expiresAt = '',
    error = '',
  ) => setScanPhoneTransfer({ status, url, expiresAt, error });

  const returnToServices = () => {
    setPrintEntryStage('welcome');
    setScanSessionId('');
    setScanPrintFiles([]);
    setScanDuplexEnabled(false);
    setScanPhoneTransferRequestId(0);
    setScanPhoneTransfer({ status: 'idle', url: '', expiresAt: '', error: '' });
    setScanPhoneTransferCheckout(false);
    setService(null);
  };

  const returnToServiceWelcome = () => {
    setLanguage('en');
    setLanguageSelected(false);
    setCustomerPhone('');
    setPhoneError('');
    returnToServices();
  };

  const wakeStation = () => {
    sleepingRef.current = false;
    setSleeping(false);
    returnToServiceWelcome();
  };

  const welcomeSpeech = (next: VoiceLanguage) => spokenText(
    next,
    'Welcome to Keshar PrinScaX. Enter your mobile number, then choose Print or Scan to continue.',
    'கேஷர்  PrinScaX-க்கு வரவேற்கிறோம். உங்கள் கைபேசி எண்ணை உள்ளிட்டு, அச்சு அல்லது ஸ்கேன் சேவையைத் தேர்ந்தெடுத்து தொடரவும்.',
  );

  const playWelcomeSpeech = (next: VoiceLanguage) => {
    if (voiceEnabled !== true) return;
    void speakStationText(welcomeSpeech(next), next, {
      onError: (kind) => {
        if (kind === 'blocked') {
          setVoiceNotice(spokenText(next, 'The browser blocked automatic speech. Touch the page, then select the language again.', 'உலாவி தானியங்கி குரலைத் தடுத்தது. பக்கத்தைத் தொட்டு மொழியை மீண்டும் தேர்ந்தெடுக்கவும்.'));
          return;
        }
        setVoiceNotice(next === 'ta'
          ? 'தமிழ் குரல் இயங்கவில்லை. நிர்வாகத்தில் குரலை இயக்கி, நிலையத்துக்கு இணையம் உள்ளதா எனச் சரிபார்த்து, மீண்டும் தமிழைத் தேர்ந்தெடுக்கவும்.'
          : 'Speech guidance could not play. Check that audio is enabled.');
      },
    });
  };

  const selectLanguage = (next: VoiceLanguage) => {
    setLanguage(next);
    setLanguageSelected(true);
    setVoiceNotice('');
    try {
      window.localStorage.setItem('printdesk-voice-language', next);
    } catch {
      // Keep the selected language for this page session.
    }
    playWelcomeSpeech(next);
  };

  useEffect(() => {
    if (voiceEnabled !== true || !languageSelected || service !== null) return;
    playWelcomeSpeech(language);
  }, [voiceEnabled, service]);

  if (scanTransferMatch) {
    const transferLanguage = new URLSearchParams(window.location.search).get('lang') === 'ta' ? 'ta' : 'en';
    return <Suspense fallback={<main className="scan-transfer-page"><section className="scan-transfer-card">Loading secure transfer…</section></main>}>
      <ScanTransferPage token={scanTransferMatch[1]} language={transferLanguage} />
    </Suspense>;
  }

  if (uploadMatch) {
    return <PrintdeskApp
      initialVoiceLanguage={undefined}
      initialCustomerPhone={undefined}
      initialStage={printEntryStage}
      onBackToServices={undefined}
      voiceEnabled={voiceEnabled === true}
      voiceSettingError={voiceSettingError}
      voiceSettingBusy={voiceSettingBusy}
      voiceSettingAvailable={voiceEnabled !== null}
      onSaveVoiceSetting={saveVoiceSetting}
      onReloadVoiceSetting={loadVoiceSetting}
    />;
  }

  const tamil = language === 'ta';
  const choosePrint = () => {
    if (!validIndianMobileNumber(customerPhone)) {
      setPhoneError(spokenText(language, 'Enter a valid 10-digit Indian mobile number before continuing.', 'தொடர்வதற்கு முன் சரியான 10 இலக்க இந்திய கைபேசி எண்ணை உள்ளிடவும்.'));
      return;
    }
    setPhoneError('');
    setService('print');
  };
  const chooseScan = () => {
    if (!validIndianMobileNumber(customerPhone)) {
      setPhoneError(spokenText(language, 'Enter a valid 10-digit Indian mobile number before continuing.', 'தொடர்வதற்கு முன் சரியான 10 இலக்க இந்திய கைபேசி எண்ணை உள்ளிடவும்.'));
      return;
    }
    setPhoneError('');
    setScanSessionId('');
    setScanPrintFiles([]);
    setScanPhoneTransferRequestId(0);
    setScanPhoneTransfer({ status: 'idle', url: '', expiresAt: '', error: '' });
    setScanPhoneTransferCheckout(false);
    setService('scan');
  };
  return (
    <>
    {service === 'print' && <PrintdeskApp
      voiceEnabled={voiceEnabled === true}
      voiceSettingError={voiceSettingError}
      voiceSettingBusy={voiceSettingBusy}
      voiceSettingAvailable={voiceEnabled !== null}
      onSaveVoiceSetting={saveVoiceSetting}
      onReloadVoiceSetting={loadVoiceSetting}
      initialVoiceLanguage={language}
      initialCustomerPhone={printEntryStage === 'admin' ? undefined : customerPhone}
      initialStage={printEntryStage}
      initialSessionId={scanSessionId ? scanSessionId : undefined}
      initialFiles={scanSessionId ? scanPrintFiles : undefined}
      initialDuplexEnabled={scanSessionId ? scanDuplexEnabled : undefined}
      phoneTransferOnly={scanPhoneTransferCheckout}
      onPaymentConfirmed={scanPhoneTransferCheckout ? requestScanPhoneTransfer : undefined}
      scanPhoneTransfer={scanPhoneTransferCheckout ? scanPhoneTransfer : undefined}
      onRetryScanPhoneTransfer={scanPhoneTransferCheckout ? requestScanPhoneTransfer : undefined}
      onBackToServices={returnToServices}
      onStartNewJob={returnToServiceWelcome}
      onBackToDocuments={scanSessionId ? () => setService('scan') : undefined}
    />}
    {(service === 'scan' || Boolean(scanSessionId)) && <div
      className={`scan-service-host${service === 'scan' ? '' : ' scan-service-host-hidden'}`}
      aria-hidden={service !== 'scan'}
    >
      <Suspense fallback={<main className="flow-main"><div className="flow-panel">{spokenText(language, 'Loading scan service…', 'ஸ்கேன் சேவை ஏற்றப்படுகிறது…')}</div></main>}>
        <ScanHome
          language={language}
          voiceEnabled={voiceEnabled === true}
          customerPhone={customerPhone}
          phoneTransferRequestId={scanPhoneTransferRequestId}
          onPhoneTransferRequestHandled={acknowledgeScanPhoneTransferRequest}
          onPhoneTransferChange={updateScanPhoneTransfer}
          onBack={returnToServices}
          onContinueToPrint={(sessionId, files, _paymentConfigured, duplexEnabled) => {
            setScanSessionId(sessionId);
            setScanPrintFiles(files);
            setScanDuplexEnabled(duplexEnabled);
            setScanPhoneTransferCheckout(false);
            setPrintEntryStage('options');
            setService('print');
          }}
          onContinueToPhonePayment={(sessionId, files, _paymentConfigured, duplexEnabled) => {
            setScanSessionId(sessionId);
            setScanPrintFiles(files);
            setScanDuplexEnabled(duplexEnabled);
            setScanPhoneTransferRequestId(0);
            setScanPhoneTransfer({ status: 'idle', url: '', expiresAt: '', error: '' });
            setScanPhoneTransferCheckout(true);
            setPrintEntryStage('payment');
            setService('print');
          }}
        />
      </Suspense>
    </div>}
    {service === null && <div className="customer-app">
      <header className="site-header">
        <img className="welcome-header-logo" src={new URL('../Logo_V1.png', import.meta.url).href} alt="Keshar CSC PrinScaX" />
        {!uploadMatch && <button className="admin-header-button" onClick={() => { setPrintEntryStage('admin'); setService('print'); }}><Settings2 size={15} /> {tamil ? 'நிர்வாகம்' : 'Admin'}</button>}
      </header>
      <main className="flow-main service-home-main">
        <section className="flow-panel service-home-panel">
          <div className="welcome-brand-band">
            <span className="welcome-brand-mark"><Layers2 size={23} /></span>
            <span className="welcome-brand-name">PrinScaX</span>
            <span className="welcome-brand-rule" />
                  <span className="welcome-brand-subtitle">{tamil ? 'அச்சு · ஸ்கேன் · நகல்' : 'PRINT · SCAN · XEROX'}</span>
          </div>
          <div className="service-home-copy">
            <h1>{tamil ? 'PrinScaX-க்கு வரவேற்கிறோம்' : 'Welcome to PrinScaX'}</h1>
            <fieldset className="welcome-language-options">
              <legend>{tamil ? 'உங்கள் மொழியைத் தேர்ந்தெடுக்கவும்' : 'Choose your language'}</legend>
              <label>
                <input
                  type="radio"
                  name="welcome-language"
                  value="en"
                  checked={languageSelected && language === 'en'}
                  onClick={() => selectLanguage('en')}
                  onChange={() => undefined}
                />
                <span>English</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="welcome-language"
                  value="ta"
                  checked={languageSelected && language === 'ta'}
                  onClick={() => selectLanguage('ta')}
                  onChange={() => undefined}
                />
                <span>தமிழ்</span>
              </label>
            </fieldset>
            {voiceNotice && <p className="welcome-error" role="status">{voiceNotice}</p>}
            <label className="customer-phone-field service-phone-field">
              <span>{spokenText(language, 'Mobile number', 'கைபேசி எண்')}</span>
              <span className="phone-input-wrap">
                <span>+91</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  required
                  value={customerPhone}
                  onChange={(event) => {
                    setCustomerPhone(event.target.value.replace(/\D/g, '').slice(0, 10));
                    setPhoneError('');
                  }}
                  aria-label={spokenText(language, '10-digit Indian mobile number', '10 இலக்க இந்திய கைபேசி எண்')}
                  placeholder={spokenText(language, 'Enter 10-digit number', '10 இலக்க எண்ணை உள்ளிடவும்')}
                />
              </span>
              <small>{spokenText(language, 'Your number helps the attendant identify your job.', 'உங்கள் வேலையைப் பணியாளர் அடையாளம் காண இந்த எண் உதவும்.')}</small>
            </label>
            {phoneError && <p className="welcome-error" role="alert">{phoneError}</p>}
            <div className="service-choice-grid">
              <button className="service-choice-card print-choice" onClick={() => { setPrintEntryStage('welcome'); choosePrint(); }}>
                <span className="service-choice-icon"><Printer size={24} /></span>
                <span className="service-choice-copy">
                  <strong>{tamil ? 'அச்சிடுதல்' : serviceHomeConfig.print.title}</strong>
                  <small>{tamil ? 'கோப்புகளைப் பதிவேற்றி அச்சிடுங்கள்' : serviceHomeConfig.print.description}</small>
                </span>
                <ArrowRight size={19} />
              </button>
              <button className="service-choice-card scan-choice" onClick={chooseScan}>
                <span className="service-choice-icon"><ScanLine size={24} /></span>
                <span className="service-choice-copy">
                  <strong>{tamil ? 'ஸ்கேன் (Xerox)' : serviceHomeConfig.scan.title}</strong>
                  <small>{tamil ? 'ஆவணங்களை ஸ்கேன் செய்து நகலெடுக்கவும்' : serviceHomeConfig.scan.description}</small>
                </span>
                <FileText size={19} />
              </button>
            </div>
            <p className="welcome-consent-note"><ShieldCheck size={14} /> {spokenText(language, 'Your number is used for this job only.', 'உங்கள் எண் இந்த வேலைக்காக மட்டும் பயன்படுத்தப்படும்.')}</p>
          </div>
        </section>
      </main>
    </div>}
    {sleeping && <div className="kiosk-sleep-overlay" role="dialog" aria-modal="true" aria-label={spokenText(language, 'PrinScaX screensaver', 'PrinScaX திரைச் சேமிப்பு')} onClick={wakeStation}>
      <img className="kiosk-sleep-image" src={new URL('./assets/prinscax-screensaver.jpeg', import.meta.url).href} alt="" />
    </div>}
    </>
  );
}

export default App;
