import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import * as Sharing from 'expo-sharing';
import WifiManager from 'react-native-wifi-reborn';
import { apiUrl, parsePairing, type Pairing } from './src/pairing';
import WalletScreen from './src/WalletScreen';

type TransferFile = { id: string; name: string; size: number };
type Transfer = { consentRequired: boolean; expiresAt: string; fileCount: number; files: TransferFile[] };
type Stage = 'home' | 'scan' | 'connect' | 'upload' | 'download' | 'wallet';

const cache = new Directory(Paths.cache, 'prinscax-transfer');
const types: Record<string, string> = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
};

function isFiles(value: unknown): value is TransferFile[] {
  return Array.isArray(value) && value.every((item: unknown) => {
    if (!item || typeof item !== 'object') return false;
    const file = item as Partial<TransferFile>;
    return typeof file.id === 'string' && /^[a-f0-9-]{36}$/i.test(file.id)
      && typeof file.name === 'string' && typeof file.size === 'number' && file.size > 0 && file.size <= 25_000_000;
  });
}

async function request(url: string, init: Parameters<typeof fetch>[1] = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, { ...init, credentials: 'include', redirect: 'error', signal: controller.signal });
    if (!response.ok) {
      if (response.status === 410) throw new Error('This session has expired. Ask the station for a new QR code.');
      if (response.status === 403) throw new Error('Access was denied or uploads are closed. Check the station and try again.');
      if (response.status === 413) throw new Error('This file exceeds the station size limit.');
      if (response.status === 415) throw new Error('This file type is not supported by the station.');
      if (response.status === 429) throw new Error('This transfer has reached its device approval limit.');
      throw new Error(`The station could not complete the request (HTTP ${response.status}).`);
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function Button({ title, onPress, disabled = false, secondary = false }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]}><Text style={secondary ? styles.secondaryText : styles.buttonText}>{title}</Text></Pressable>;
}

export default function App() {
  const [permission, askPermission] = useCameraPermissions();
  const [stage, setStage] = useState<Stage>('home');
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const scanLock = useRef(false);

  useEffect(() => {
    try {
      if (cache.exists) cache.delete();
    } catch {
      setError('Could not clear previous temporary documents. Clear app storage before continuing.');
    }
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => void run(async () => {
    if (Platform.OS === 'android') await WifiManager.forceWifiUsageWithOptions(false, { noInternet: false });
    if (cache.exists) cache.delete();
    setPairing(null);
    setTransfer(null);
    setConsent(false);
    scanLock.current = false;
    setStage('home');
  });

  const scan = (value: string) => {
    if (scanLock.current) return;
    scanLock.current = true;
    try {
      setPairing(parsePairing(value));
      setError('');
      setStage('connect');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Invalid station QR.');
      scanLock.current = false;
    }
  };

  const loadTransfer = async (current: Pairing) => {
    const response = await request(apiUrl(current));
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') throw new Error('The transfer response is invalid.');
    const item = data as Partial<Transfer>;
    if (typeof item.consentRequired !== 'boolean' || typeof item.expiresAt !== 'string'
      || !Number.isInteger(item.fileCount) || !isFiles(item.files)) throw new Error('The transfer response is invalid.');
    setTransfer(item as Transfer);
  };

  const continueConnected = async (current: Pairing) => {
    if (current.kind === 'download') {
      await loadTransfer(current);
      setStage('download');
    } else {
      await request(apiUrl(current));
      setStage('upload');
    }
    setPairing({ ...current, password: '' });
  };

  const connect = () => pairing && void run(async () => {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Location permission is needed to join Wi-Fi automatically. You can connect in phone settings instead.');
    }
    try {
      await WifiManager.connectToProtectedWifiSSID({ ssid: pairing.ssid, password: pairing.password, isWEP: false });
      if (Platform.OS === 'android') await WifiManager.forceWifiUsageWithOptions(true, { noInternet: true });
    } catch {
      throw new Error('Could not join Wi-Fi automatically. Connect in phone settings, then choose “I connected manually”.');
    }
    await continueConnected(pairing);
  });

  const upload = () => pairing && void run(async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: Object.values(types), copyToCacheDirectory: true });
    if (result.canceled) return;
    const asset = result.assets[0];
    const file = new File(asset.uri);
    try {
      const mime = types[asset.name.split('.').pop()?.toLowerCase() || ''];
      if (!mime) throw new Error('Choose a PDF, Word document, JPG or PNG file.');
      if (!file.size || file.size > 25_000_000) throw new Error('Choose a non-empty file under 25 MB.');
      await request(`${apiUrl(pairing)}/files`, {
        method: 'POST', headers: { 'content-type': mime, 'x-file-name': encodeURIComponent(asset.name) }, body: file,
      });
      setMessage('File sent to the station. You can send another file or continue on the station.');
    } finally {
      if (file.exists) file.delete();
    }
  });

  const approve = () => pairing && consent && void run(async () => {
    const response = await request(`${apiUrl(pairing)}/consent`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: true }),
    });
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') throw new Error('The transfer response is invalid.');
    const item = data as { expiresAt?: unknown; files?: unknown };
    if (typeof item.expiresAt !== 'string' || !isFiles(item.files)) throw new Error('The transfer response is invalid.');
    setTransfer({ consentRequired: false, expiresAt: item.expiresAt, files: item.files, fileCount: item.files.length });
    setConsent(false);
  });

  const share = (file: TransferFile) => pairing && void run(async () => {
    if (!await Sharing.isAvailableAsync()) throw new Error('Sharing is not available on this device.');
    const response = await request(`${apiUrl(pairing)}/files/${file.id}`);
    if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/pdf')) throw new Error('The station did not return a PDF.');
    const length = Number(response.headers.get('content-length'));
    if (!Number.isInteger(length) || length !== file.size || length > 25_000_000) throw new Error('The downloaded file has an invalid size.');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== length) throw new Error('The downloaded file is incomplete.');
    if (!cache.exists) cache.create();
    const local = new File(cache, `${file.id}.pdf`);
    if (local.exists) local.delete();
    await local.write(bytes);
    await Sharing.shareAsync(local.uri, { mimeType: 'application/pdf', dialogTitle: 'Save or share scanned document' });
    setMessage('Use the share sheet to save the PDF. Temporary copies are cleared when you finish.');
  });

  return <View style={styles.screen}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {stage !== 'wallet' && <>
      <Text style={styles.brand}>PrinScaX</Text>
      <Text style={styles.badge}>LOCAL TEST BUILD · NOT FOR SENSITIVE DOCUMENTS</Text>
      <Text style={styles.description}>Wi-Fi details and documents travel without encryption in this test build. Only use a trusted network.</Text>
    </>}
    {stage === 'home' && <>
      <Text style={styles.title}>Connect to a station</Text>
      <Text style={styles.description}>On the station choose “PrinScaX app · one QR (test)”, then scan it here.</Text>
      <Button title="Scan station QR" disabled={busy} onPress={() => { setError(''); scanLock.current = false; setStage('scan'); }} />
      <Button title="Open PrinScaX Wallet" secondary onPress={() => { setError(''); setMessage(''); setStage('wallet'); }} />
    </>}
    {stage === 'wallet' && <WalletScreen onClose={() => setStage('home')} />}
    {stage === 'scan' && <>
      <Text style={styles.title}>Scan the station QR</Text>
      {!permission?.granted ? <Button title="Allow camera" onPress={() => void askPermission()} /> :
        <CameraView style={styles.camera} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => scan(data)} />}
      {permission && !permission.granted && !permission.canAskAgain && <Button title="Open phone settings to allow camera" secondary onPress={() => void Linking.openSettings()} />}
      <Button title="Cancel" secondary onPress={reset} />
    </>}
    {stage === 'connect' && pairing && <>
      <Text style={styles.title}>Join station Wi-Fi</Text>
      <Text style={styles.description}>Network: {pairing.ssid}{'\n'}Your phone may ask for permission to join. Wi-Fi must be enabled.</Text>
      <Button title="Join Wi-Fi" disabled={busy} onPress={connect} />
      <Button title="Open phone settings" disabled={busy} secondary onPress={() => void Linking.openSettings()} />
      <Button title="I connected manually" disabled={busy} secondary onPress={() => void run(async () => { await continueConnected(pairing); })} />
      <Button title="Cancel" disabled={busy} secondary onPress={reset} />
    </>}
    {stage === 'upload' && <>
      <Text style={styles.title}>Send a document</Text>
      <Text style={styles.description}>Choose PDF, Word, JPG or PNG. The station accepts up to 10 files, 25 MB each.</Text>
      <Button title="Choose and send a file" disabled={busy} onPress={upload} />
      <Button title="Finish" disabled={busy} secondary onPress={reset} />
    </>}
    {stage === 'download' && transfer && <>
      <Text style={styles.title}>{transfer.consentRequired ? 'Review before opening files' : 'Your scanned documents'}</Text>
      {transfer.consentRequired ? <>
        <Text style={styles.description}>{transfer.fileCount} scanned PDF(s) are ready. File names remain hidden until you approve.</Text>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent(!consent)} style={styles.consent}><Text>{consent ? '☑' : '☐'} I agree to view and download these documents on this device.</Text></Pressable>
        <Button title="Approve and view documents" disabled={!consent || busy} onPress={approve} />
      </> : <>
        <Text style={styles.description}>Available until {new Date(transfer.expiresAt).toLocaleTimeString()}. Choose a file to save or share.</Text>
        {transfer.files.map((file) => <Button key={file.id} title={`Save / share: ${file.name}`} disabled={busy} secondary onPress={() => share(file)} />)}
      </>}
      <Button title="Finish" disabled={busy} secondary onPress={reset} />
    </>}
    {busy && <ActivityIndicator size="large" color="#176b50" />}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {!!message && <Text style={styles.success}>{message}</Text>}
  </ScrollView></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f3f8f4' },
  content: { flexGrow: 1, padding: 24, paddingTop: 64, gap: 14 },
  brand: { fontSize: 28, fontWeight: '800', color: '#164b39' },
  badge: { fontWeight: '700', fontSize: 12, color: '#80511f' },
  title: { fontSize: 24, fontWeight: '700', color: '#173d32', marginTop: 18 },
  description: { fontSize: 15, lineHeight: 23, color: '#53685e' },
  button: { backgroundColor: '#176b50', padding: 15, borderRadius: 10, alignItems: 'center' },
  secondary: { backgroundColor: '#e1ede5' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: '#176b50', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  camera: { height: 300, borderRadius: 12, overflow: 'hidden' },
  consent: { backgroundColor: '#e1ede5', padding: 16, borderRadius: 10 },
  error: { color: '#a32e27', fontSize: 14 },
  success: { color: '#176b50', fontSize: 14 },
});
