import { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileText, LoaderCircle, ScanLine, ShieldCheck } from 'lucide-react';
import './scan-transfer.css';

type TransferFile = { id: string; name: string; size: number };
type TransferState = {
  consentRequired: boolean;
  expiresAt: string;
  fileCount: number;
  files: TransferFile[];
};

function isTransferFile(value: unknown): value is TransferFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<TransferFile>;
  return typeof file.id === 'string' && typeof file.name === 'string' && Number.isFinite(file.size);
}

function isConsentResponse(value: unknown): value is { expiresAt: string; files: TransferFile[] } {
  if (!value || typeof value !== 'object') return false;
  const response = value as { expiresAt?: unknown; files?: unknown };
  return typeof response.expiresAt === 'string' && Array.isArray(response.files) && response.files.every(isTransferFile);
}

function isTransferState(value: unknown): value is TransferState {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<TransferState>;
  return typeof data.consentRequired === 'boolean'
    && typeof data.expiresAt === 'string'
    && Number.isInteger(data.fileCount)
    && Array.isArray(data.files)
    && data.files.every(isTransferFile);
}

function formatFileSize(size: number) {
  if (size < 1_000_000) return `${Math.max(1, Math.round(size / 1_000))} KB`;
  return `${(size / 1_000_000).toFixed(1)} MB`;
}

export function ScanTransferPage({ token, language }: { token: string; language: 'en' | 'ta' }) {
  const text = (english: string, tamil: string) => language === 'ta' ? tamil : english;
  const [transfer, setTransfer] = useState<TransferState | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadTransfer = async () => {
    setBusy(true);
    setError('');
    setTransfer(null);
    try {
      const response = await fetch(`/api/scan-transfers/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === 'scan-transfer-expired-or-unavailable'
        ? text('This transfer link has expired or is no longer available. Ask the station to create a new QR code.', 'இந்த இணைப்பு காலாவதியாகிவிட்டது அல்லது கிடைக்கவில்லை. புதிய QR குறியீட்டை உருவாக்க நிலையத்திடம் கேளுங்கள்.')
        : text('Could not load this transfer. Please try again.', 'இந்த ஆவணங்களை ஏற்ற முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
      if (!isTransferState(data)) throw new Error(text('The transfer response was invalid. Please try again.', 'பரிமாற்றத் தகவல் சரியாக இல்லை. மீண்டும் முயற்சிக்கவும்.'));
      setTransfer(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text('Could not load this transfer. Please try again.', 'இந்த ஆவணங்களை ஏற்ற முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadTransfer();
  }, [token]);

  const approveAccess = async () => {
    if (!consentChecked || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/scan-transfers/${encodeURIComponent(token)}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ consent: true }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === 'scan-transfer-expired-or-unavailable'
        ? text('This transfer link has expired. Ask the station to create a new QR code.', 'இந்த இணைப்பு காலாவதியாகிவிட்டது. புதிய QR குறியீட்டை உருவாக்க நிலையத்திடம் கேளுங்கள்.')
        : data.error === 'scan-transfer-device-limit-reached'
          ? text('This transfer has reached its device approval limit. Ask the station for a new QR code.', 'இந்தப் பரிமாற்றத்திற்கான சாதன அனுமதி வரம்பு எட்டப்பட்டது. புதிய QR குறியீட்டை உருவாக்க நிலையத்திடம் கேளுங்கள்.')
          : text('Could not approve access. Please try again.', 'அனுமதியை உறுதிப்படுத்த முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
      if (!isConsentResponse(data)) throw new Error(text('The transfer response was invalid. Please try again.', 'பரிமாற்றத் தகவல் சரியாக இல்லை. மீண்டும் முயற்சிக்கவும்.'));
      setTransfer({ consentRequired: false, ...data, fileCount: data.files.length });
      setConsentChecked(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text('Could not approve access. Please try again.', 'அனுமதியை உறுதிப்படுத்த முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'));
    } finally {
      setBusy(false);
    }
  };

  const expiresAt = transfer ? new Date(transfer.expiresAt).toLocaleTimeString(language === 'ta' ? 'ta-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' }) : '';

  return <main className="scan-transfer-page" lang={language === 'ta' ? 'ta' : 'en'}>
    <section className="scan-transfer-card" aria-labelledby="scan-transfer-title">
      <div className="scan-transfer-brand"><span><ScanLine size={20} aria-hidden="true" /></span><strong>PrinScaX</strong></div>
      {busy && !transfer && <div className="scan-transfer-status"><LoaderCircle className="scan-transfer-spin" size={23} />{text('Loading secure transfer…', 'பாதுகாப்பான இணைப்பு ஏற்றப்படுகிறது…')}</div>}
      {error && <div className="scan-transfer-error" role="alert">{error}<button onClick={() => void loadTransfer()} disabled={busy}>{text('Try again', 'மீண்டும் முயற்சிக்கவும்')}</button></div>}
      {transfer && <>
        <div className="scan-transfer-icon"><ShieldCheck size={30} /></div>
        <h1 id="scan-transfer-title">{transfer.consentRequired
          ? text('Review before opening files', 'கோப்புகளைத் திறப்பதற்கு முன் அனுமதி அளிக்கவும்')
          : text('Your scanned documents', 'உங்கள் ஸ்கேன் செய்யப்பட்ட ஆவணங்கள்')}</h1>
        {transfer.consentRequired ? <>
          <p className="scan-transfer-description">{text(
            `The station is ready to share ${transfer.fileCount} scanned PDF${transfer.fileCount === 1 ? '' : 's'} with this phone. No file names or documents are shown until you approve.`,
            `இந்த நிலையம் ${transfer.fileCount} ஸ்கேன் PDF கோப்புகளை இந்தத் தொலைபேசியுடன் பகிரத் தயாராக உள்ளது. நீங்கள் அனுமதிக்கும் வரை கோப்புப் பெயர்களும் ஆவணங்களும் காட்டப்படாது.`,
          )}</p>
          <div className="scan-transfer-consent">
            <label>
              <input type="checkbox" checked={consentChecked} onChange={(event) => setConsentChecked(event.currentTarget.checked)} />
              <span>{text('I agree to view and download these scanned documents on this device.', 'இந்தச் சாதனத்தில் இந்த ஸ்கேன் ஆவணங்களைப் பார்க்கவும் பதிவிறக்கவும் ஒப்புக்கொள்கிறேன்.')}</span>
            </label>
            <button className="scan-transfer-approve" disabled={!consentChecked || busy} onClick={() => void approveAccess()}>
              {busy ? <LoaderCircle className="scan-transfer-spin" size={18} /> : <CheckCircle2 size={18} />}
              {text('Approve and view documents', 'அனுமதித்து ஆவணங்களைப் பார்க்கவும்')}
            </button>
          </div>
        </> : <>
          <p className="scan-transfer-description">{text(`Download each PDF separately. Files are available until ${expiresAt}.`, `ஒவ்வொரு PDF-யையும் தனித்தனியாகப் பதிவிறக்கவும். ${expiresAt} வரை கோப்புகள் கிடைக்கும்.`)}</p>
          <ul className="scan-transfer-files">
            {transfer.files.map((file) => <li key={file.id}>
              <span className="scan-transfer-file-icon"><FileText size={21} /></span>
              <span className="scan-transfer-file-info"><strong>{file.name}</strong><small>{formatFileSize(file.size)}</small></span>
              <a className="scan-transfer-download" href={`/api/scan-transfers/${encodeURIComponent(token)}/files/${encodeURIComponent(file.id)}`} download aria-label={`${text('Download', 'பதிவிறக்கு')} ${file.name}`}><Download size={19} /><span>{text('Download', 'பதிவிறக்கு')}</span></a>
            </li>)}
          </ul>
        </>}
        <p className="scan-transfer-privacy">{text('This link works only until it expires. Keep it private and do not forward it.', 'இந்த இணைப்பு காலாவதியாகும் வரை மட்டுமே செயல்படும். இதை ரகசியமாக வைத்திருங்கள்; மற்றவர்களுக்கு அனுப்ப வேண்டாம்.')}</p>
      </>}
    </section>
  </main>;
}
