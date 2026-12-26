import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, CircleAlert, LoaderCircle, RotateCcw, RotateCw, ScanLine, Trash2 } from 'lucide-react';
import type { InitialPrintFile } from '../printing/print-types';
import { getScanDocument, scanConfig, type ScanDocumentConfig, type ScanDocumentKind } from './scan.config';
import { speakStationText, stopStationSpeech } from '../home/station-speech';
import { cropDocumentFromImage, cropImageToBounds, orientA4CapturePortrait, type NormalizedCrop } from './scan-crop';
import { enhanceScanImage } from './scan-enhance';
import { createScannedDocumentPdf } from './scan-pdf';
import './scan.css';

const scannerBedReferenceUrl = new URL('./scan-bed-reference.png', import.meta.url).href;

type CapturedDocument = { config: ScanDocumentConfig; sides: string[] };
type PendingDocumentPreview = CapturedDocument & { previewUrl: string };
type CameraZoomRange = { min: number; max: number };
type CameraZoomCapabilities = MediaTrackCapabilities & { zoom?: CameraZoomRange };
type CameraZoomSettings = MediaTrackSettings & { zoom?: number };
type CameraZoomConstraint = MediaTrackConstraintSet & { zoom: number };
type CameraFocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type CameraFocusSettings = MediaTrackSettings & { focusMode?: string };
type CameraFocusConstraint = MediaTrackConstraintSet & { focusMode: string };
type CropEdges = { left: boolean; right: boolean; top: boolean; bottom: boolean };
type CropDrag = {
  pointerId: number;
  mode: 'create' | 'move' | 'resize';
  startX: number;
  startY: number;
  initialCrop?: NormalizedCrop;
  edges?: CropEdges;
};

function cropFromEdges(left: number, top: number, right: number, bottom: number): NormalizedCrop | null {
  const cropLeft = Math.max(0, Math.min(1, Math.min(left, right)));
  const cropTop = Math.max(0, Math.min(1, Math.min(top, bottom)));
  const cropRight = Math.max(0, Math.min(1, Math.max(left, right)));
  const cropBottom = Math.max(0, Math.min(1, Math.max(top, bottom)));
  if (cropRight - cropLeft < 0.01 || cropBottom - cropTop < 0.01) return null;
  return { x: cropLeft, y: cropTop, width: cropRight - cropLeft, height: cropBottom - cropTop };
}

export function ScanHome({ language, voiceEnabled = false, customerPhone, phoneTransferRequestId, onPhoneTransferRequestHandled, onPhoneTransferChange, onBack, onContinueToPrint, onContinueToPhonePayment }: {
  language: 'en' | 'ta';
  voiceEnabled?: boolean;
  customerPhone: string;
  phoneTransferRequestId: number;
  onPhoneTransferRequestHandled: (requestId: number) => void;
  onPhoneTransferChange: (status: 'idle' | 'preparing' | 'ready' | 'failed', url?: string, expiresAt?: string, error?: string) => void;
  onBack: () => void;
  onContinueToPrint: (sessionId: string, files: InitialPrintFile[], paymentConfigured: boolean, duplexPrintingEnabled: boolean) => void;
  onContinueToPhonePayment: (sessionId: string, files: InitialPrintFile[], paymentConfigured: boolean, duplexPrintingEnabled: boolean) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewUrlRef = useRef('');
  const cropDragRef = useRef<CropDrag | null>(null);
  const enhancementRequestRef = useRef(0);
  const scannerBedReferenceCaptureRef = useRef('');
  const scannerZoomPendingRef = useRef(false);
  const cameraRequestStartedRef = useRef(false);
  const lastPhoneTransferRequestRef = useRef(0);
  const documentTypeSelectRef = useRef<HTMLSelectElement>(null);
  const placementGuideOkRef = useRef<HTMLButtonElement>(null);
  const placementGuideWasOpenRef = useRef(false);
  const [cameraStarted, setCameraStarted] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [kind, setKind] = useState<ScanDocumentKind | ''>('');
  const [placementGuideOpen, setPlacementGuideOpen] = useState(false);
  const [currentSide, setCurrentSide] = useState(0);
  const [capture, setCapture] = useState('');
  const [adjustedCapture, setAdjustedCapture] = useState('');
  const [contrast, setContrast] = useState(50);
  const [adjustmentBusy, setAdjustmentBusy] = useState(false);
  const [sourceCapture, setSourceCapture] = useState('');
  const [autoCapture, setAutoCapture] = useState('');
  const [scannerBedReferenceReady, setScannerBedReferenceReady] = useState(false);
  const [captureResolution, setCaptureResolution] = useState('');
  const [manualCropActive, setManualCropActive] = useState(false);
  const [manualCrop, setManualCrop] = useState<NormalizedCrop | null>(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<PendingDocumentPreview | null>(null);
  const [activeSides, setActiveSides] = useState<string[]>([]);
  const [documents, setDocuments] = useState<CapturedDocument[]>([]);
  const [selectingNextDocument, setSelectingNextDocument] = useState(false);
  const [error, setError] = useState('');

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [phoneTransferBusy, setPhoneTransferBusy] = useState(false);

  useEffect(() => {
    onPhoneTransferChange('idle');
  }, [documents]);

  const tamil = language === 'ta';

  useEffect(() => {
    if (!placementGuideOpen) {
      if (placementGuideWasOpenRef.current) {
        placementGuideWasOpenRef.current = false;
        window.requestAnimationFrame(() => documentTypeSelectRef.current?.focus());
      }
      return;
    }

    placementGuideWasOpenRef.current = true;
    placementGuideOkRef.current?.focus();
    const handleDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPlacementGuideOpen(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        placementGuideOkRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleDialogKeyDown);
    return () => window.removeEventListener('keydown', handleDialogKeyDown);
  }, [placementGuideOpen]);

  useEffect(() => {
    if (!voiceEnabled) {
      stopStationSpeech();
      return;
    }
    void speakStationText(
      tamil
        ? 'ஸ்கேன் சேவை. ஆவண வகையைத் தேர்ந்தெடுத்து, கேமராவில் வைத்து படம் எடுக்கவும்.'
        : 'Scan service. Choose a document type, place it on the camera, then capture.',
      language,
    );
    return () => stopStationSpeech();
  }, [voiceEnabled, language, tamil]);
  const selectedDocument = kind ? getScanDocument(kind) : undefined;
  const isA4Document = selectedDocument?.layout === 'a4-single' || selectedDocument?.layout === 'a4-double';
  const showDocumentsReview = documents.length > 0
    && !capture
    && activeSides.length === 0
    && !pendingPreview
    && !selectingNextDocument;
  const usesScannerBedReference = /t1000|usb\s*2\.0\s*camera/i.test(
    streamRef.current?.getVideoTracks()[0]?.label || '',
  );
  useEffect(() => {
    setAdjustedCapture(capture);
  }, [capture]);

  useEffect(() => {
    const request = ++enhancementRequestRef.current;
    if (!capture) {
      setAdjustedCapture(capture);
      setAdjustmentBusy(false);
      return;
    }

    setAdjustmentBusy(true);
    const timer = window.setTimeout(() => {
      void enhanceScanImage(capture, contrast, isA4Document).then((result) => {
        if (request === enhancementRequestRef.current) {
          setAdjustedCapture(result);
          setAdjustmentBusy(false);
        }
      }).catch((caught: unknown) => {
        if (request === enhancementRequestRef.current) {
          setError(caught instanceof Error ? caught.message : 'Could not adjust the captured image.');
          setAdjustmentBusy(false);
        }
      });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      if (request === enhancementRequestRef.current) enhancementRequestRef.current += 1;
    };
  }, [capture, contrast, isA4Document]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  function captureScannerBedReference() {
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return false;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    scannerBedReferenceCaptureRef.current = canvas.toDataURL('image/png');
    setScannerBedReferenceReady(true);
    return true;
  }

  useEffect(() => {
    if (!cameraStarted || !selectedDocument) return;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;

    const zoomRange = (track.getCapabilities() as CameraZoomCapabilities).zoom;
    if (!zoomRange) return;
    const targetZoom = selectedDocument.id === 'id-card'
      ? Math.max(zoomRange.min, Math.min(2, zoomRange.max))
      : zoomRange.min;
    if (Math.abs(((track.getSettings() as CameraZoomSettings).zoom ?? zoomRange.min) - targetZoom) < 0.01) return;

    let active = true;
    scannerZoomPendingRef.current = true;
    scannerBedReferenceCaptureRef.current = '';
    setScannerBedReferenceReady(false);
    const zoomConstraint: CameraZoomConstraint = { zoom: targetZoom };
    void track.applyConstraints({ advanced: [zoomConstraint] }).then(async () => {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      if (!active) return;
      scannerZoomPendingRef.current = false;
      if (usesScannerBedReference && !captureScannerBedReference()) {
        setCameraError(tamil
          ? 'பெரிதாக்கிய பிறகு வெற்று தளக் குறிப்பைப் புதுப்பிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'
          : 'Could not refresh the empty-bed reference after camera zoom. Try again.');
      }
    }).catch(() => {
      if (!active) return;
      scannerZoomPendingRef.current = false;
      if (usesScannerBedReference) captureScannerBedReference();
      if (selectedDocument.id === 'id-card') {
        setCameraError(tamil
          ? 'இந்த கேமராவில் தானியங்கி பெரிதாக்கம் கிடைக்கவில்லை; அசல் பெரிதாக்கத்தில் தொடர்கிறது.'
          : 'Automatic zoom is unavailable on this camera; continuing at its current zoom.');
      }
    });

    return () => {
      active = false;
      scannerZoomPendingRef.current = false;
    };
  }, [cameraStarted, selectedDocument?.id, usesScannerBedReference, tamil]);

  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraStarted || !video || !stream) return;
    video.srcObject = stream;
    let active = true;
    let animationFrame = 0;
    const captureInitialReference = () => {
      if (!active) return;
      const label = stream.getVideoTracks()[0]?.label || '';
      if (/t1000|usb\s*2\.0\s*camera/i.test(label) && !scannerZoomPendingRef.current && !scannerBedReferenceCaptureRef.current) {
        if (captureScannerBedReference()) return;
      }
      animationFrame = window.requestAnimationFrame(captureInitialReference);
    };
    void video.play().then(() => {
      animationFrame = window.requestAnimationFrame(captureInitialReference);
    }).catch(() => setCameraError('Could not start camera preview. Check browser camera permissions.'));
    return () => {
      active = false;
      window.cancelAnimationFrame(animationFrame);
    };
  }, [cameraStarted]);

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(tamil ? 'இந்த உலாவியில் கேமரா அணுகல் கிடைக்கவில்லை. Chrome-ஐப் பயன்படுத்தவும்.' : 'Camera access is unavailable in this browser. Use Chrome.');
      return false;
    }
    setCameraBusy(true);
    setCameraError('');
    scannerBedReferenceCaptureRef.current = '';
    setScannerBedReferenceReady(false);
    try {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      let cameraId = '';
      let selectedCamera: MediaDeviceInfo | undefined;
      if (navigator.mediaDevices.enumerateDevices) {
        const available = await navigator.mediaDevices.enumerateDevices();
        const cameras = available.filter((device) => device.kind === 'videoinput');
        const preferred = cameras.find((device) => /camo/i.test(device.label))
          || cameras.find((device) => /t1000|usb\s*2\.0\s*camera/i.test(device.label))
          || cameras.find((device) => /phocus\s*18a/i.test(device.label));
        if (preferred?.deviceId) {
          cameraId = preferred.deviceId;
          selectedCamera = preferred;
        }
      }
      const isDroidCam = /droidcam/i.test(selectedCamera?.label || '');
      const isCamo = /camo/i.test(selectedCamera?.label || '');
      const isT1000 = /t1000|usb\s*2\.0\s*camera/i.test(selectedCamera?.label || '');
      const requestedWidth = isCamo ? 1920 : scanConfig.captureWidth;
      const requestedHeight = isCamo ? 1080 : scanConfig.captureHeight;
      const cameraConstraints: MediaTrackConstraints = {
        ...(cameraId ? { deviceId: { exact: cameraId } } : {}),
        ...((isDroidCam || isT1000) ? {} : {
          width: { ideal: requestedWidth },
          height: { ideal: requestedHeight },
          ...(!isCamo ? {
            aspectRatio: { ideal: scanConfig.captureWidth / scanConfig.captureHeight },
          } : {}),
        }),
      };
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: cameraConstraints,
      });
      streamRef.current = nextStream;
      setCameraStarted(true);
      const track = nextStream.getVideoTracks()[0];
      const isT1000Track = isT1000 || /t1000|usb\s*2\.0\s*camera/i.test(track?.label || '');
      if (isT1000Track) setScannerBedReferenceReady(false);
      let resolutionWarning = '';
      let focusWarning = '';
      if (track && typeof track.getCapabilities === 'function') {
        const focusModes = (track.getCapabilities() as CameraFocusCapabilities).focusMode;
        const currentFocusMode = (track.getSettings() as CameraFocusSettings).focusMode;
        if (focusModes?.includes('continuous') && currentFocusMode !== 'continuous') {
          try {
            const focusConstraint: CameraFocusConstraint = { focusMode: 'continuous' };
            await track.applyConstraints({ advanced: [focusConstraint] });
          } catch {
            focusWarning = tamil
              ? 'தொடர்ச்சியான தானியங்கி ஃபோகஸை இயக்க முடியவில்லை. எழுத்துகள் மங்கலாக இருந்தால், கேமரா ஃபோகஸைச் சரிபார்த்து, ஒளி பிரதிபலிப்பைத் தவிர்க்கவும்.'
              : 'Could not enable continuous autofocus. If text looks blurred, check the camera focus and avoid glare.';
          }
        }
      }
      if (isT1000Track && typeof track.getCapabilities === 'function') {
        const capabilities = track.getCapabilities();
        const maximumWidth = capabilities.width?.max;
        const maximumHeight = capabilities.height?.max;
        if (maximumWidth && maximumHeight) {
          try {
            await track.applyConstraints({
              width: { ideal: maximumWidth },
              height: { ideal: maximumHeight },
            });
          } catch {
            resolutionWarning = tamil
              ? 'அதிகபட்ச கேமரா தீர்மானத்தை அமைக்க முடியவில்லை; இயக்கி வழங்கும் தீர்மானம் பயன்படுத்தப்படுகிறது.'
              : 'Could not request the camera’s maximum resolution; using the resolution provided by its driver.';
          }
        }
      }
      const settings = track.getSettings();
      const cameraWarning = [focusWarning, resolutionWarning].filter(Boolean).join(' ');
      if (cameraWarning) {
        setCameraError(cameraWarning);
      } else if (settings.width && settings.height && !isDroidCam && !isT1000Track && (
        settings.width < requestedWidth || settings.height < requestedHeight
        || (!isCamo && Math.abs(settings.width / settings.height - scanConfig.captureWidth / scanConfig.captureHeight) > 0.03)
      )) {
        setCameraError(tamil
          ? `கேமரா ${settings.width}×${settings.height} அளவில் படம் அனுப்புகிறது; ${requestedWidth}×${requestedHeight} கேட்டோம். இந்த மூலத் தீர்மானத்திலேயே படம் வெட்டப்படும்; குறைந்த விவரத்தை மென்பொருள் மீட்டெடுக்க முடியாது.`
          : `Camera stream is ${settings.width}×${settings.height}; ${requestedWidth}×${requestedHeight} was requested. Cropping uses this source resolution; software cannot restore missing detail.`);
      }
      return true;
    } catch (caught) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraStarted(false);
      const name = caught instanceof DOMException ? caught.name : '';
      setCameraError(name === 'NotAllowedError'
        ? (tamil ? 'கேமரா அனுமதி மறுக்கப்பட்டது. Chrome தள அமைப்புகளில் கேமரா அனுமதியை வழங்கி மீண்டும் முயற்சிக்கவும்.' : 'Camera permission was denied. Allow camera access in Chrome site settings, then try again.')
        : name === 'NotFoundError'
          ? (tamil ? 'கேமரா கிடைக்கவில்லை. ஸ்கேனர் கேமராவின் USB இணைப்பைச் சரிபார்க்கவும்.' : 'No camera found. Check the scanner camera USB connection.')
          : (tamil ? 'கேமராவைத் திறக்க முடியவில்லை. வேறு செயலி அதை பயன்படுத்துகிறதா எனச் சரிபார்க்கவும்.' : 'Could not open the camera. Check whether another app is using it.'));
      return false;
    } finally {
      setCameraBusy(false);
    }
  };

  useEffect(() => {
    if (cameraRequestStartedRef.current) return;
    cameraRequestStartedRef.current = true;
    void startCamera();
  }, []);

  const takeCapture = async () => {
    const video = videoRef.current;
    if (usesScannerBedReference && !scannerBedReferenceCaptureRef.current) {
      setCameraError(tamil
        ? 'வெற்று தளக் குறிப்பு தயார் இல்லை. ஆவணத்தை அகற்றி, தளக் குறிப்பைப் பிடிக்கவும்.'
        : 'The empty-bed reference is not ready. Remove the document and capture the scanner-bed reference first.');
      return;
    }
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
      setCameraError(tamil ? 'கேமரா படம் தயாராகவில்லை. சிறிது நேரம் காத்திருந்து மீண்டும் முயற்சிக்கவும்.' : 'The camera image is not ready. Wait a moment and try again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError(tamil ? 'படத்தைப் பிடிக்க முடியவில்லை.' : 'Could not capture the image.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCaptureBusy(true);
    setError('');
    setCameraError('');
    let sourceImage = '';
    try {
      const aspectRatio = selectedDocument?.layout === 'a4-single' || selectedDocument?.layout === 'a4-double'
        ? scanConfig.a4AspectRatio
        : undefined;
      sourceImage = canvas.toDataURL('image/png');
      if (aspectRatio) sourceImage = await orientA4CapturePortrait(sourceImage);
      let croppedImage = await cropDocumentFromImage(
        sourceImage,
        aspectRatio,
        usesScannerBedReference
          ? scannerBedReferenceCaptureRef.current || scannerBedReferenceUrl
          : undefined,
        selectedDocument?.useCardCrop ?? false,
        selectedDocument?.id === 'large-id',
        selectedDocument?.id === 'id-card' ? scanConfig.idCardCropMarginMm : 0,
      );
      if (!croppedImage) {
        setSourceCapture(sourceImage);
        setAutoCapture('');
        setCaptureResolution(`${canvas.width}×${canvas.height}`);
        setCapture(sourceImage);
        setManualCropActive(true);
        setManualCrop(null);
        setCameraError('');
        return;
      }
      setSourceCapture(sourceImage);
      setAutoCapture(croppedImage);
      setManualCropActive(false);
      setManualCrop(null);
      const croppedPreview = new Image();
      croppedPreview.src = croppedImage;
      await croppedPreview.decode();
      setCaptureResolution(`${croppedPreview.naturalWidth}×${croppedPreview.naturalHeight}`);
      setCapture(croppedImage);
    } catch (caught) {
      const cause = caught instanceof Error ? caught.message : String(caught);
      if (sourceImage) {
        setSourceCapture(sourceImage);
        setAutoCapture('');
        setCaptureResolution(`${canvas.width}×${canvas.height}`);
        setCapture(sourceImage);
        setManualCropActive(true);
        setManualCrop(null);
        setCameraError('');
        setError(tamil
          ? `தானியங்கி வெட்டு தோல்வியடைந்தது; மூலப் படம் கைமுறை வெட்டுக்கு திறக்கப்பட்டுள்ளது. விவரம்: ${cause}`
          : `Automatic cropping failed; the original capture is open for manual cropping. Details: ${cause}`);
      } else {
        setCameraError(tamil
          ? `படத்தைத் தயாரிக்க முடியவில்லை. விவரம்: ${cause}`
          : `Could not prepare the captured image. Details: ${cause}`);
      }
    } finally {
      setCaptureBusy(false);
    }
  };

  const startManualCrop = () => {
    setManualCrop(null);
    setManualCropActive(true);
  };

  const retakeCapture = () => {
    setCapture('');
    setSourceCapture('');
    setAutoCapture('');
    setCaptureResolution('');
    setManualCropActive(false);
    setManualCrop(null);
    setError('');
  };

  const applyManualCrop = async () => {
    if (!sourceCapture || !manualCrop || !selectedDocument) return;
    setPreviewBusy(true);
    setError('');
    try {
      const cropped = await cropImageToBounds(sourceCapture, manualCrop);
      const image = new Image();
      image.src = cropped;
      await image.decode();
      setCaptureResolution(`${image.naturalWidth}×${image.naturalHeight}`);
      setCapture(cropped);
      setManualCropActive(false);
      setManualCrop(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not apply the crop to the captured image.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleCropPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const startX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const startY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    let mode: CropDrag['mode'] = 'create';
    let edges: CropEdges | undefined;
    if (manualCrop) {
      const thresholdX = 14 / bounds.width;
      const thresholdY = 14 / bounds.height;
      const withinHorizontal = startX >= manualCrop.x - thresholdX && startX <= manualCrop.x + manualCrop.width + thresholdX;
      const withinVertical = startY >= manualCrop.y - thresholdY && startY <= manualCrop.y + manualCrop.height + thresholdY;
      const nearLeft = withinVertical && Math.abs(startX - manualCrop.x) <= thresholdX;
      const nearRight = withinVertical && Math.abs(startX - (manualCrop.x + manualCrop.width)) <= thresholdX;
      const nearTop = withinHorizontal && Math.abs(startY - manualCrop.y) <= thresholdY;
      const nearBottom = withinHorizontal && Math.abs(startY - (manualCrop.y + manualCrop.height)) <= thresholdY;
      if (nearLeft || nearRight || nearTop || nearBottom) {
        mode = 'resize';
        edges = { left: nearLeft, right: nearRight, top: nearTop, bottom: nearBottom };
      } else if (
        startX >= manualCrop.x && startX <= manualCrop.x + manualCrop.width
        && startY >= manualCrop.y && startY <= manualCrop.y + manualCrop.height
      ) {
        mode = 'move';
      }
    }
    cropDragRef.current = { pointerId: event.pointerId, mode, startX, startY, initialCrop: manualCrop || undefined, edges };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (mode === 'create') setManualCrop(null);
  };

  const handleCropPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const endX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const endY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    if (drag.mode === 'create') {
      setManualCrop(cropFromEdges(drag.startX, drag.startY, endX, endY));
      return;
    }
    const initial = drag.initialCrop;
    if (!initial) return;
    if (drag.mode === 'move') {
      const x = Math.max(0, Math.min(1 - initial.width, initial.x + endX - drag.startX));
      const y = Math.max(0, Math.min(1 - initial.height, initial.y + endY - drag.startY));
      setManualCrop({ ...initial, x, y });
      return;
    }
    const edges = drag.edges;
    if (!edges) return;
    let left = initial.x;
    let right = initial.x + initial.width;
    let top = initial.y;
    let bottom = initial.y + initial.height;
    if (edges.left) left = Math.min(endX, right - 0.01);
    if (edges.right) right = Math.max(endX, left + 0.01);
    if (edges.top) top = Math.min(endY, bottom - 0.01);
    if (edges.bottom) bottom = Math.max(endY, top + 0.01);
    setManualCrop(cropFromEdges(left, top, right, bottom));
  };

  const finishCropDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (cropDragRef.current?.pointerId === event.pointerId) cropDragRef.current = null;
  };

  const acceptCapture = async () => {
    if (!capture || !adjustedCapture || adjustmentBusy || !selectedDocument || previewBusy) return;
    const nextSides = [...activeSides, adjustedCapture];
    if (nextSides.length < selectedDocument.sides) {
      setActiveSides(nextSides);
      setCapture('');
      setSourceCapture('');
      setAutoCapture('');
      setCaptureResolution('');
      setManualCropActive(false);
      setManualCrop(null);
      setCurrentSide(nextSides.length);
      setError('');
      return;
    }
    setPreviewBusy(true);
    try {
      const result = await createScannedDocumentPdf(selectedDocument, nextSides);
      const previewUrl = URL.createObjectURL(new Blob([result.bytes], { type: 'application/pdf' }));
      previewUrlRef.current = previewUrl;
      setPendingPreview({ config: selectedDocument, sides: nextSides, previewUrl });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraStarted(false);
      setActiveSides([]);
      setCurrentSide(0);
      setCapture('');
      setSourceCapture('');
      setAutoCapture('');
      setCaptureResolution('');
      setManualCropActive(false);
      setManualCrop(null);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not prepare this document preview.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const approvePreview = () => {
      if (!pendingPreview) return;
      setDocuments((current) => [...current, { config: pendingPreview.config, sides: pendingPreview.sides }]);
      URL.revokeObjectURL(pendingPreview.previewUrl);
      previewUrlRef.current = '';
      setPendingPreview(null);
      setCapture('');
      setSourceCapture('');
      setAutoCapture('');
      setCaptureResolution('');
      setManualCropActive(false);
      setManualCrop(null);
      setKind('');
      setError('');
  };

  const rotatePreview = async () => {
    if (!pendingPreview || previewBusy) return;
    setPreviewBusy(true);
    try {
      const rotatedSides = await Promise.all(pendingPreview.sides.map(async (dataUrl) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalHeight;
        canvas.height = image.naturalWidth;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not rotate the scan preview.');
        context.translate(canvas.width, 0);
        context.rotate(Math.PI / 2);
        context.drawImage(image, 0, 0);
        return canvas.toDataURL('image/png');
      }));
      const result = await createScannedDocumentPdf(pendingPreview.config, rotatedSides);
      const previewUrl = URL.createObjectURL(new Blob([result.bytes], { type: 'application/pdf' }));
      URL.revokeObjectURL(pendingPreview.previewUrl);
      previewUrlRef.current = previewUrl;
      setPendingPreview({ ...pendingPreview, sides: rotatedSides, previewUrl });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not rotate the scan preview.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const rescanPreview = async () => {
    if (!pendingPreview || cameraBusy) return;
    setCapture('');
    setSourceCapture('');
    setAutoCapture('');
    setCaptureResolution('');
    setManualCropActive(false);
    setManualCrop(null);
    setCurrentSide(0);
    setActiveSides([]);
    setKind(pendingPreview.config.id);
    setError('');
    const started = await startCamera();
    if (started) {
      URL.revokeObjectURL(pendingPreview.previewUrl);
      previewUrlRef.current = '';
      setPendingPreview(null);
    }
  };

  const discardLastDocument = () => {
    setDocuments((current) => current.slice(0, -1));
    setError('');
  };

  const sendScansToPhone = async () => {
    if (phoneTransferBusy) return;
    if (!documents.length) {
      onPhoneTransferChange('failed', '', '', 'No scanned documents are available to share.');
      return;
    }
    setPhoneTransferBusy(true);
    onPhoneTransferChange('preparing');
    setError('');
    try {
      const healthResponse = await fetch('/api/health');
      const health = await healthResponse.json();
      if (!healthResponse.ok || typeof health.publicBaseUrl !== 'string' || !health.publicBaseUrl) {
        throw new Error(tamil
          ? 'தொலைபேசியை அடையக்கூடிய நிலைய URL கிடைக்கவில்லை. நிலையத்தின் LAN இணைப்பைச் சரிபார்க்கவும்.'
          : 'Could not determine a phone-reachable station address. Check the station LAN connection.');
      }
      const createResponse = await fetch('/api/scan-transfers', { method: 'POST' });
      const transfer = await createResponse.json();
      if (!createResponse.ok) {
        if (createResponse.status === 404) {
          throw new Error(tamil
            ? 'தொலைபேசி பரிமாற்ற API பழைய பதிப்பில் உள்ளது. PrinScaX நிலையத்தை மறுதொடக்கம் செய்து மீண்டும் முயற்சிக்கவும்.'
            : 'The phone-transfer API is out of date. Restart the PrinScaX station server, then try again.');
        }
        if (transfer.error === 'too-many-active-scan-transfers') {
          throw new Error('Too many active phone transfers. Please wait a few minutes and try again.');
        }
        if (createResponse.status === 403) {
          throw new Error(tamil
            ? 'பரிமாற்றத்தை நிலையக் கணினியில் இருந்து தொடங்கவும்.'
            : 'Start the phone transfer from the PrinScaX station computer.');
        }
        throw new Error(`Could not create a secure phone transfer (server returned ${createResponse.status}).`);
      }
      if (!transfer.transferId || !transfer.token) throw new Error('The station returned an invalid phone-transfer response.');

      for (const [index, document] of documents.entries()) {
        setUploadProgress(`${tamil ? 'தொலைபேசிக்காகத் தயாரிக்கிறது' : 'Preparing phone file'} ${index + 1} / ${documents.length}`);
        const result = await createScannedDocumentPdf(document.config, document.sides);
        const filename = `${document.config.fileLabel.replace(/[^a-z0-9-]+/gi, '-')}-${index + 1}.pdf`;
        const file = new File([result.bytes], filename, { type: 'application/pdf' });
        if (file.size > scanConfig.maxFileBytes) throw new Error(`${filename} is larger than the 25 MB transfer limit.`);
        const response = await fetch(`/api/scan-transfers/${encodeURIComponent(transfer.transferId)}/files`, {
          method: 'POST',
          headers: { 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent(filename) },
          body: file,
        });
        const upload = await response.json();
        if (!response.ok) throw new Error(upload.error === 'file-too-large'
          ? `${filename} is larger than the 25 MB transfer limit.`
          : upload.error === 'scan-transfer-file-limit-reached'
            ? 'The station file-count limit was reached. Send fewer scanned documents in this transfer.'
            : `Could not prepare ${filename} for phone transfer.`);
      }
      const completeResponse = await fetch(`/api/scan-transfers/${encodeURIComponent(transfer.transferId)}/complete`, { method: 'POST' });
      if (!completeResponse.ok) throw new Error('Could not finish preparing the phone transfer.');
      onPhoneTransferChange(
        'ready',
        `${health.publicBaseUrl}/scan-transfer/${encodeURIComponent(transfer.token)}?lang=${language}`,
        transfer.expiresAt,
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not prepare the scanned documents for phone transfer.';
      setError(message);
      onPhoneTransferChange('failed', '', '', message);
    } finally {
      setPhoneTransferBusy(false);
      setUploadProgress('');
    }
  };

  useEffect(() => {
    if (phoneTransferRequestId === 0 || lastPhoneTransferRequestRef.current === phoneTransferRequestId) return;
    lastPhoneTransferRequestRef.current = phoneTransferRequestId;
    onPhoneTransferRequestHandled(phoneTransferRequestId);
    void sendScansToPhone();
  }, [phoneTransferRequestId]);

  const uploadScans = async (destination: 'print' | 'phone' = 'print') => {
    if (!documents.length || uploading) return;
    setUploading(true);
    setError('');
    let activeSessionId = '';
    try {
      const healthResponse = await fetch('/api/health');
      const health = await healthResponse.json();
      if (!healthResponse.ok) throw new Error('Could not connect to the PrinScaX station.');
      const sessionResponse = await fetch('/api/intake/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerPhone }),
      });
      const session = await sessionResponse.json();
      if (!sessionResponse.ok || !session.sessionId) throw new Error(session.error === 'invalid-customer-phone'
        ? 'Enter a valid mobile number on the welcome screen before scanning.'
        : destination === 'phone'
          ? 'Could not start a phone-transfer payment for the scans.'
          : 'Could not start a print job for the scans.');
      activeSessionId = session.sessionId;
      const uploadedFiles: InitialPrintFile[] = [];
      for (const [index, document] of documents.entries()) {
        setUploadProgress(`${tamil ? 'ஆவணத்தைத் தயாரிக்கிறது' : 'Preparing document'} ${index + 1} / ${documents.length}`);
        const result = await createScannedDocumentPdf(document.config, document.sides);
        const filename = `${document.config.fileLabel.replace(/[^a-z0-9-]+/gi, '-')}-${index + 1}.pdf`;
        const file = new File([result.bytes], filename, { type: 'application/pdf' });
        if (file.size > scanConfig.maxFileBytes) throw new Error(`${filename} is larger than the 25 MB upload limit.`);
        setUploadProgress(`${tamil ? 'நிலையத்திற்கு அனுப்புகிறது' : 'Sending to station'} ${index + 1} / ${documents.length}`);
        const response = await fetch(`/api/intake/sessions/${encodeURIComponent(activeSessionId)}/files`, {
          method: 'POST',
          headers: { 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent(filename) },
          body: file,
        });
        const uploaded = await response.json();
        if (!response.ok) throw new Error(uploaded.error === 'file-too-large'
          ? `${filename} is larger than the 25 MB upload limit.`
          : `Could not save ${filename} at the PrinScaX station.`);
        uploadedFiles.push({
          id: uploaded.file.id,
          name: uploaded.file.name,
          size: uploaded.file.size,
          mimeType: uploaded.file.mimeType,
          url: `/api/intake/sessions/${encodeURIComponent(activeSessionId)}/files/${uploaded.file.id}`,
          pages: result.pageCount,
        });
      }
      if (destination === 'phone') {
        onContinueToPhonePayment(activeSessionId, uploadedFiles, Boolean(health.paymentConfigured), Boolean(health.duplexPrintingEnabled));
      } else {
        onContinueToPrint(activeSessionId, uploadedFiles, Boolean(health.paymentConfigured), Boolean(health.duplexPrintingEnabled));
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : destination === 'phone'
        ? 'Could not prepare the scanned documents for payment.'
        : 'Could not prepare the scanned documents for printing.');
    } finally {
      setUploading(false);
      setUploadProgress('');
    }
  };

  const captureInstructions = selectedDocument
    ? selectedDocument.id === 'large-id'
      ? (tamil
        ? 'வெற்று தளக் குறிப்பு தயார் ஆன பிறகு, 30 × 9 செ.மீ. பெரிய ஆதாரை கிடைமட்டமாகத் திருப்பி, அதன் 30 செ.மீ. நீளமான பக்கம் A5 வெள்ளை வழிகாட்டியின் நீளமான பக்கத்துக்கு இணையாக இருக்குமாறு நடுவில் வைக்கவும். வழிகாட்டியின் இரு முனைகளையும் தலா சுமார் 4.5 செ.மீ. தாண்டும்; 9 செ.மீ. பக்கம் வழிகாட்டிக்குள் இருக்கும். முழு ஆவணமும் கேமராவில் தெரிய வேண்டும்.'
        : 'After the empty-bed reference is ready, rotate the 30 × 9 cm large Aadhaar to landscape and center it with its 30 cm side parallel to the A5 guide’s long edge. It extends about 4.5 cm past each end of the guide; the 9 cm side stays within the guide. Keep the whole document visible in the camera.')
      : selectedDocument.layout === 'a4-single' || selectedDocument.layout === 'a4-double'
        ? (tamil
          ? 'முழு A4 தாளையும் கேமரா காட்சிக்குள் வைத்து, காட்சியின் பெரும்பகுதியை நிரப்புமாறு நடுவில் வைக்கவும். முழு கேமரா படம் பயன்படுத்தப்படுவதால், தாளின் எந்த விளிம்பும் காட்சிக்கு வெளியே இருக்கக் கூடாது.'
          : 'Center the full A4 sheet and make it fill as much of the camera view as possible. The entire camera frame is retained for A4 scans, so keep every paper edge inside the view.')
      : usesScannerBedReference
      ? (tamil ? 'ஆவணத்தை கருப்பு ஸ்கேனர் தளத்தின் வெள்ளை செவ்வகக் கோட்டுக்குள் முழுவதுமாக வைக்கவும். வெற்று தளப் படத்துடன் ஒப்பிட்டு ஆவணம் தனியாக்கப்படும்.' : 'Place the full document inside the white rectangular guide on the black scanner bed. PrinScaX compares against the empty-bed reference to isolate it.')
      : selectedDocument.layout === 'small-id-side-by-side'
        ? (tamil ? 'வெள்ளைத் தாளை அப்படியே வைத்து, அட்டையை அதன் மேல் தெளிவாக வைக்கவும். வெள்ளையல்லாத அட்டைப் பகுதியை தானாகத் தனியாக்கி முன்னோட்டம் காட்டப்படும்.' : 'Keep the white sheet in place and position the card clearly on it. The non-white document area will be isolated automatically and previewed.')
          : (tamil ? 'வெள்ளை பின்னணி தாளை அப்படியே வைத்து, A4 ஆவணத்தை முழுவதுமாகக் கேமராவில் காட்டவும். படம் தானாக A4 உருவப்பட வடிவில் தனியாக்கப்படும்.' : 'Keep the white backing sheet in place and show the entire A4 document to the camera. The image will be isolated and fitted to portrait A4 automatically.')
    : '';
  const qualityInstructions = tamil
    ? 'தெளிவான அச்சுக்கு: ஆவணத்தை தட்டையாகவும் அசையாமலும் வைக்கவும். மென்மையான சமமான ஒளியைப் பயன்படுத்தி, நேரடி ஒளி பிரதிபலிப்பைத் தவிர்க்கவும்; கேமரா ஃபோகஸ் செய்யச் சிறிது நேரம் காத்திருந்து, எழுத்துகள் தெளிவாக உள்ளதா முன்னோட்டத்தில் சரிபார்க்கவும்.'
    : 'For a clearer print: keep the document flat and steady, use soft even lighting, avoid direct reflections or glare, and allow the camera to focus. Check that the text is sharp in the preview before approving.';
  const placementGuideKind = !selectedDocument
    ? 'unselected'
    : isA4Document
      ? 'a4'
      : selectedDocument.id === 'large-id'
        ? 'large-id'
        : selectedDocument.id === 'ration-card'
          ? 'ration-card'
          : 'id-card';
  const placementGuideNote = !selectedDocument
    ? (tamil ? 'வழிகாட்டியைக் காண ஆவண வகையைத் தேர்ந்தெடுக்கவும்.' : 'Choose a document type to see its placement guide.')
    : selectedDocument.id === 'large-id'
      ? (tamil ? 'பெரிய ஆதாரை கிடைமட்டமாக வைக்கவும்; 30 செ.மீ. விளிம்பை A5 வழிகாட்டியின் நீண்ட விளிம்புடன் ஒழுங்குபடுத்தவும்.' : 'Place the large Aadhaar horizontally, centered, with its 30 cm edge aligned to the A5 guide’s long edge.')
      : isA4Document
        ? (tamil ? 'A4 தாளை கிடைமட்டமாக நடுவில் வைத்து, நான்கு விளிம்புகளும் கேமரா காட்சிக்குள் இருக்கட்டும்.' : 'Center the A4 sheet in landscape orientation and keep all four edges inside the camera view.')
        : selectedDocument.id === 'ration-card'
          ? (tamil ? 'குடும்ப அட்டையை A5 வழிகாட்டியின் உள்ளே நடுவில் வைத்து, முழு அட்டையும் காட்சிக்குள் இருக்கட்டும்.' : 'Center the ration card inside the A5 guide and keep the full card in view.')
          : (tamil ? 'அடையாள அட்டையை நடுவிலுள்ள சிறிய வெள்ளை மூலைக் குறிகளுக்குள் வைக்கவும்.' : 'Place the ID card inside the small centered white corner marks.');

  return (
    <main className="flow-main scan-home-main">
      <section className="flow-panel scan-workflow-panel">
        <button className="text-button scan-back-button" onClick={onBack}><ArrowLeft size={15} />{tamil ? 'சேவைத் தேர்வுக்குத் திரும்பு' : 'Back to services'}</button>
        <div className="scan-workflow-heading">
          <span className="scan-home-icon"><ScanLine size={26} /></span>
          <div><span className="overline">{tamil ? 'ஸ்கேன் · நகல் சேவை' : 'DOCUMENT SCAN · XEROX'}</span><h1>{tamil ? 'ஆவணத்தை ஸ்கேன் செய்யுங்கள்' : 'Scan Document'}</h1></div>
        </div>
        {!pendingPreview && !showDocumentsReview && <div className="scan-document-picker">
          <label>{tamil ? 'எந்த ஆவணத்தை ஸ்கேன் செய்ய வேண்டும்?' : 'Choose a document type'}
            <select ref={documentTypeSelectRef} required value={kind} disabled={Boolean(capture) || activeSides.length > 0} onChange={(event) => {
              const nextKind = event.target.value as ScanDocumentKind | '';
              setKind(nextKind);
              setPlacementGuideOpen(Boolean(nextKind));
              if (nextKind) setSelectingNextDocument(false);
              setCurrentSide(0);
              setActiveSides([]);
              retakeCapture();
              setError('');
            }}>
              <option value="">{tamil ? 'ஆவண வகையைத் தேர்ந்தெடுக்கவும்' : 'Select a document type'}</option>
              {scanConfig.documents.map((document) => <option value={document.id} key={document.id}>{tamil ? document.tamilLabel : document.label}</option>)}
            </select>
          </label>
        </div>}
        {pendingPreview ? (
          <section className="scan-final-preview" aria-label={tamil ? 'ஸ்கேன் முன்னோட்டம்' : 'Scanned document preview'}>
            <h2>{tamil ? 'அச்சிடுவதற்கு முன் ஆவணத்தைச் சரிபார்க்கவும்' : 'Preview the document before printing'}</h2>
            <p>{tamil
              ? 'இது அச்சிடப்படும் A4 வடிவம். சரியாக இருந்தால் பயன்படுத்தவும்; இல்லையெனில் மீண்டும் ஸ்கேன் செய்யவும்.'
              : 'This is the A4 layout that will be sent to print. Approve it if it looks right, or rescan the document.'}</p>
            <iframe className="scan-pdf-preview" src={pendingPreview.previewUrl} title={tamil ? 'அச்சிடப்படும் ஆவணத்தின் முன்னோட்டம்' : 'Print layout preview'} />
            {error && <div className="scan-message scan-warning" role="alert"><CircleAlert size={17} />{error}</div>}
            <div className="scan-action-row">
              <button className="outline-button" disabled={cameraBusy} onClick={() => void rescanPreview()}>
                {cameraBusy ? <LoaderCircle className="scan-spin" size={15} /> : <RotateCcw size={15} />}
                {tamil ? 'மீண்டும் ஸ்கேன் செய்' : 'Rescan document'}
              </button>
              <button className="outline-button" disabled={cameraBusy || previewBusy} onClick={() => void rotatePreview()}>
                {previewBusy ? <LoaderCircle className="scan-spin" size={15} /> : <RotateCw size={15} />}
                {tamil ? '90° சுழற்று' : 'Rotate 90°'}
              </button>
              <button className="primary-button" disabled={cameraBusy} onClick={approvePreview}>
                <Check size={16} />{tamil ? 'சரியாக உள்ளது, பயன்படுத்தவும்' : 'Looks good, use this scan'}
              </button>
            </div>
          </section>
        ) : null}
        {!pendingPreview && <>
          {!cameraStarted && cameraBusy && <div className="scan-camera-setup" role="status">
            <p>{tamil ? 'கேமரா அனுமதிக்காக காத்திருக்கிறது…' : 'Waiting for camera permission…'}</p>
          </div>}
        </>}
        {cameraError && <div className="scan-message scan-warning" role="alert"><CircleAlert size={17} />{cameraError}</div>}

        {cameraStarted && <>
          <div className="scan-video-frame">
            <video
              ref={videoRef}
              className={capture ? 'scan-live-video-hidden' : undefined}
              autoPlay
              playsInline
              muted
              aria-label={tamil ? 'நேரலை கேமரா காட்சி' : 'Live camera preview'}
            />
            {capture
              ? <img className="scan-viewer-capture" src={adjustedCapture || capture} alt={tamil ? `${currentSide === 0 ? 'முன்' : 'பின்'} பக்கப் படம்` : `Captured ${currentSide === 0 ? 'front' : 'back'} side`} />
              : <span className="scan-video-badge"><span /></span>}
          </div>
          {selectedDocument && !capture && (
            <div className="scan-capture-step">
              <button className="primary-button scan-capture-button" disabled={captureBusy || (usesScannerBedReference && !scannerBedReferenceReady)} onClick={() => void takeCapture()}>
                {captureBusy ? <LoaderCircle className="scan-spin" size={17} /> : <Camera size={17} />}
                {captureBusy
                  ? (tamil ? 'ஆவணத்தைத் தனியாக்குகிறது…' : 'Isolating document…')
                  : selectedDocument.sides === 2
                    ? (tamil
                      ? currentSide === 0 ? 'முன்பக்கத்தைப் படம் எடு' : 'பின்பக்கத்தைப் படம் எடு'
                      : currentSide === 0 ? 'Capture front' : 'Capture back')
                    : (tamil ? 'படம் எடு' : 'Capture')}
              </button>
            </div>
          )}
          {capture && manualCropActive && sourceCapture && <div className="scan-capture-review">
            <h2>{!autoCapture
              ? (tamil ? 'ஆவணம் தானாகக் கண்டறியப்படவில்லை — பகுதியை இழுத்துத் தேர்ந்தெடுக்கவும்' : 'Document not detected automatically — drag to select it')
              : (tamil ? 'வெட்ட வேண்டிய பகுதியை இழுத்துத் தேர்ந்தெடுக்கவும்' : 'Drag to select the area to crop')}</h2>
            <p>{manualCrop
              ? (tamil ? 'தேர்வை நகர்த்த நடுவில் இழுக்கவும்; நான்கு விளிம்புகள் அல்லது மூலைகளில் இழுத்து அளவை மாற்றவும். புதிய தேர்வுக்கு வெளியே இழுக்கவும்.' : 'Drag inside to move the crop. Drag any edge or corner to resize it. Drag outside the box to start a new selection.')
              : (tamil ? 'ஆவணத்தைச் சுற்றி இழுத்து தேர்வு செய்யவும். பின்னர் நான்கு விளிம்புகள் அல்லது மூலைகளை இழுத்து துல்லியமாக மாற்றலாம்.' : 'Drag around the document to create a freeform crop. Then drag any of the four edges or corners to fine-tune it.')}</p>
            <div
              className="scan-crop-editor"
              onPointerDown={handleCropPointerDown}
              onPointerMove={handleCropPointerMove}
              onPointerUp={finishCropDrag}
              onPointerCancel={finishCropDrag}
            >
              <img src={sourceCapture} alt={tamil ? 'வெட்டத் தேர்வு செய்யும் மூலப் படம்' : 'Original image for crop selection'} draggable={false} />
              {manualCrop && <span className="scan-crop-selection" style={{
                left: `${manualCrop.x * 100}%`,
                top: `${manualCrop.y * 100}%`,
                width: `${manualCrop.width * 100}%`,
                height: `${manualCrop.height * 100}%`,
              }}>
                <i className="scan-crop-handle scan-crop-handle-n" />
                <i className="scan-crop-handle scan-crop-handle-e" />
                <i className="scan-crop-handle scan-crop-handle-s" />
                <i className="scan-crop-handle scan-crop-handle-w" />
                <i className="scan-crop-handle scan-crop-handle-nw" />
                <i className="scan-crop-handle scan-crop-handle-ne" />
                <i className="scan-crop-handle scan-crop-handle-sw" />
                <i className="scan-crop-handle scan-crop-handle-se" />
              </span>}
            </div>
            {error && <div className="scan-message scan-warning" role="alert"><CircleAlert size={17} />{error}</div>}
            <div className="scan-action-row">
              <button className="outline-button" disabled={previewBusy} onClick={() => {
                if (autoCapture) {
                  setCapture(autoCapture);
                  setManualCropActive(false);
                  setManualCrop(null);
                  setError('');
                } else {
                  retakeCapture();
                }
              }}>
                <RotateCcw size={15} />{autoCapture
                  ? (tamil ? 'தானியங்கி வெட்டைப் பயன்படுத்து' : 'Use automatic crop')
                  : (tamil ? 'மீண்டும் படம் எடு' : 'Retake photo')}
              </button>
              <button className="primary-button" disabled={previewBusy || !manualCrop} onClick={() => void applyManualCrop()}>
                {previewBusy ? <LoaderCircle className="scan-spin" size={16} /> : <Check size={16} />}
                {previewBusy ? (tamil ? 'வெட்டுகிறது…' : 'Applying crop…') : (tamil ? 'இந்த வெட்டைப் பயன்படுத்து' : 'Apply crop')}
              </button>
            </div>
          </div>}

          {capture && !manualCropActive && <div className="scan-capture-review">
            <div className="scan-action-row scan-capture-review-actions">
              <button className="outline-button" disabled={previewBusy || adjustmentBusy || !sourceCapture} onClick={startManualCrop}><ScanLine size={15} />{tamil ? 'வெட்டைப் சரிசெய்' : 'Adjust crop'}</button>
              <button className="outline-button" disabled={previewBusy || adjustmentBusy} onClick={retakeCapture}><RotateCcw size={15} />{tamil ? 'மீண்டும் படம் எடு' : 'Retake'}</button>
              <button className="primary-button" disabled={previewBusy || adjustmentBusy} onClick={() => void acceptCapture()}>
                {previewBusy ? <LoaderCircle className="scan-spin" size={16} /> : <Check size={16} />}
                {previewBusy
                  ? (tamil ? 'முன்னோட்டத்தைத் தயாரிக்கிறது…' : 'Preparing preview…')
                  : selectedDocument && currentSide + 1 < selectedDocument.sides
                    ? (tamil ? 'முன்பக்கத்தைப் பயன்படுத்து · பின்பக்கத்தை எடு' : 'Use front & capture back')
                    : (tamil ? 'இந்த ஆவணத்தைப் பயன்படுத்து' : 'Use this document')}
              </button>
            </div>
            <section className="scan-image-adjustments" aria-label={tamil ? 'பட அமைப்புகள்' : 'Image adjustment options'}>
              <strong>{tamil ? 'பட அமைப்புகள்' : 'Image adjustment options'}</strong>
              <label className="scan-contrast-control">
                <span>{tamil ? `மாறுபாடு: ${contrast}` : `Contrast: ${contrast}`}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={contrast}
                  disabled={adjustmentBusy}
                  onChange={(event) => setContrast(Number(event.target.value))}
                />
              </label>
            </section>
            {captureResolution && <p className="scan-capture-resolution">{tamil ? 'படத் தீர்மானம்' : 'Image resolution'}: {captureResolution} px</p>}
            {adjustmentBusy && <p className="scan-capture-resolution">{tamil ? 'முன்னோட்டம் புதுப்பிக்கப்படுகிறது…' : 'Updating preview…'}</p>}
            {error && <div className="scan-message scan-warning" role="alert"><CircleAlert size={17} />{error}</div>}
          </div>}
        </>}

        {showDocumentsReview && (
          <section className="scan-documents-review" aria-label={tamil ? 'ஸ்கேன் செய்யப்பட்ட ஆவணங்கள்' : 'Scanned documents'}>
            <div className="scan-documents-title"><strong>{tamil ? `ஸ்கேன் செய்யப்பட்ட ஆவணங்கள் (${documents.length})` : `Scanned Documents (${documents.length})`}</strong><button className="text-button" onClick={discardLastDocument}><Trash2 size={14} />{tamil ? 'கடைசியை நீக்கு' : 'Remove last'}</button></div>
            <ol>{documents.map((document, index) => <li key={`${document.config.id}-${index}`}><Check size={15} /><span>{tamil ? document.config.tamilLabel : document.config.label}</span><small>{document.sides.length} {tamil ? 'படங்கள்' : 'side(s)'}</small><button type="button" className="file-delete-button" aria-label={`${tamil ? 'ஆவணத்தை நீக்கு' : 'Delete scanned document'} ${tamil ? document.config.tamilLabel : document.config.label}`} onClick={() => setDocuments((current) => current.filter((_, documentIndex) => documentIndex !== index))}><Trash2 size={14} /></button></li>)}</ol>
            <p>{tamil ? 'மற்றொரு ஆவணத்தை ஸ்கேன் செய்யவும் அல்லது அச்சிட/தொலைபேசிக்கு அனுப்பத் தேர்வு செய்யவும்.' : 'Scan another document, continue to print, or send the scans to a phone.'}</p>
            {error && <div className="scan-message scan-warning" role="alert"><CircleAlert size={17} />{error}</div>}
            <div className="scan-action-row">
              <button className="outline-button scan-next-document-button" onClick={() => { setSelectingNextDocument(true); setKind(''); setCurrentSide(0); setActiveSides([]); retakeCapture(); void startCamera(); }}><Camera size={16} />{tamil ? 'அடுத்த ஆவணத்தை ஸ்கேன் செய்' : 'Next document to scan'}</button>
              <button className="outline-button scan-phone-transfer-button" disabled={uploading} onClick={() => void uploadScans('phone')}>
                {uploading ? <LoaderCircle className="scan-spin" size={16} /> : <ScanLine size={16} />}
                {uploading ? uploadProgress : (tamil ? 'தொலைபேசிக்கு ஸ்கேன் ஆவணங்களை அனுப்பு' : 'Send scanned documents to phone')}
              </button>
              <button className="primary-button" disabled={uploading} onClick={() => void uploadScans()}>{uploading ? <LoaderCircle className="scan-spin" size={16} /> : <ArrowRight size={16} />}{uploading ? uploadProgress : (tamil ? 'அச்சிடத் தொடரவும்' : 'Continue to print')}</button>
            </div>
          </section>
        )}
      </section>
      {placementGuideOpen && selectedDocument && <div className="modal-overlay scan-placement-overlay">
        <section className="modal-dialog scan-placement-dialog" role="dialog" aria-modal="true" aria-labelledby="scan-placement-title" aria-describedby="scan-placement-description">
          <header className="modal-header">
            <div>
              <span className="overline">{tamil ? 'ஆவணத்தை வைக்கும் வழிகாட்டி' : 'DOCUMENT PLACEMENT GUIDE'}</span>
              <h2 id="scan-placement-title">{tamil ? 'கருப்பு reference pad-இல் ஆவணத்தை வைக்கவும்' : 'Place the document on the black reference pad'}</h2>
            </div>
          </header>
          <div className="modal-body scan-placement-modal-body">
            <div className="scan-placement-tip">
              <h3>{tamil ? 'மஞ்சள் குறிக்குள் ஆவணத்தை வைக்கவும்' : 'Place your document inside the highlighted area'}</h3>
              <div className={`scan-placement-illustration scan-placement-illustration-${placementGuideKind}`}>
                <img src={scannerBedReferenceUrl} alt="" aria-hidden="true" />
                <span className="scan-placement-target" aria-hidden="true" />
                <span className="scan-placement-target-label" aria-hidden="true">
                  {placementGuideKind === 'a4'
                    ? 'A4'
                    : placementGuideKind === 'large-id'
                      ? (tamil ? 'பெரிய ஆதார்' : 'Large Aadhaar')
                      : placementGuideKind === 'ration-card'
                        ? (tamil ? 'குடும்ப அட்டை' : 'Ration card')
                        : (tamil ? 'அடையாள அட்டை' : 'ID card')}
                </span>
              </div>
              <p id="scan-placement-description">{captureInstructions}</p>
              <small>{placementGuideNote}</small>
              <p className="scan-placement-quality-note">{qualityInstructions}</p>
            </div>
          </div>
          <footer className="modal-footer scan-placement-modal-footer">
            <button ref={placementGuideOkRef} type="button" className="primary-button" onClick={() => setPlacementGuideOpen(false)}>
              <Check size={16} />{tamil ? 'சரி' : 'OK'}
            </button>
          </footer>
        </section>
      </div>}
    </main>
  );
}
