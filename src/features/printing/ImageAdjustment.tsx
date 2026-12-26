import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw, RotateCw, X } from 'lucide-react';
import { enhanceScanImage } from '../scanning/scan-enhance';
import { cropImageToBounds, type NormalizedCrop } from '../scanning/scan-crop';
import { rotateImageUrl } from './image-rotation';
import '../scanning/scan.css';

export type ImageAdjustmentFile = {
  id: string;
  name: string;
  mimeType: string;
  url: string;
  adjustedUrl?: string;
};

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

function getEdgesFromPointer(x: number, y: number, crop: NormalizedCrop, handleSize = 0.03): CropEdges {
  const left = Math.abs(x - crop.x) < handleSize;
  const right = Math.abs(x - (crop.x + crop.width)) < handleSize;
  const top = Math.abs(y - crop.y) < handleSize;
  const bottom = Math.abs(y - (crop.y + crop.height)) < handleSize;
  return { left, right, top, bottom };
}

export function ImageAdjustmentModal({
  files,
  onClose,
  onSave,
}: {
  files: ImageAdjustmentFile[];
  onClose: () => void;
  onSave: (adjustedFiles: ImageAdjustmentFile[]) => void | Promise<void>;
}) {
  const imageRef = useRef<HTMLImageElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cropDragRef = useRef<CropDrag | null>(null);
  const enhancementRequestRef = useRef(0);

  const imageFiles = files.filter((f) => /^image\/(jpeg|png|jpg)/.test(f.mimeType));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [manualCrop, setManualCrop] = useState<NormalizedCrop | null>(null);
  const [contrast, setContrast] = useState(50);
  const [rotation, setRotation] = useState(0);
  const [rotatedSourceUrl, setRotatedSourceUrl] = useState(imageFiles[0]?.url ?? '');
  const [adjustedUrls, setAdjustedUrls] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const currentFile = imageFiles[currentIndex];

  useEffect(() => {
    setManualCrop(null);
    setContrast(50);
    setRotation(0);
    setRotatedSourceUrl(currentFile?.url ?? '');
  }, [currentFile?.id]);

  const applyEnhancement = async () => {
    if (!currentFile) return;
    try {
      setBusy(true);
      setError('');
      const enhancementRequest = ++enhancementRequestRef.current;
      let enhanced = rotatedSourceUrl || currentFile.url;

      if (manualCrop && imageRef.current) {
        const cropped = await cropImageToBounds(
          enhanced,
          manualCrop,
        );
        enhanced = cropped;
      }

      if (contrast !== 50) {
        enhanced = await enhanceScanImage(enhanced, contrast - 50, true);
      }

      if (enhancementRequest === enhancementRequestRef.current) {
        setAdjustedUrls((prev) => new Map(prev).set(currentFile.id, enhanced));
      }
    } catch (err) {
      setError(`Could not adjust image: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setBusy(true);
    const timer = setTimeout(() => {
      void applyEnhancement();
    }, 500);
    return () => clearTimeout(timer);
  }, [manualCrop, contrast, currentFile, rotatedSourceUrl]);

  const handleCropPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!currentFile || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;

    if (manualCrop) {
      const edges = getEdgesFromPointer(x, y, manualCrop);
      if (edges.left || edges.right || edges.top || edges.bottom) {
        cropDragRef.current = {
          pointerId: event.pointerId,
          mode: 'resize',
          startX: x,
          startY: y,
          initialCrop: manualCrop,
          edges,
        };
        (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
        return;
      }

      if (
        x >= manualCrop.x &&
        x <= manualCrop.x + manualCrop.width &&
        y >= manualCrop.y &&
        y <= manualCrop.y + manualCrop.height
      ) {
        cropDragRef.current = {
          pointerId: event.pointerId,
          mode: 'move',
          startX: x,
          startY: y,
          initialCrop: manualCrop,
        };
        (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
        return;
      }
    }

    cropDragRef.current = {
      pointerId: event.pointerId,
      mode: 'create',
      startX: x,
      startY: y,
    };
    (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
  };

  const handleCropPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!cropDragRef.current || cropDragRef.current.pointerId !== event.pointerId || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;

    const drag = cropDragRef.current;

    if (drag.mode === 'create') {
      const newCrop = cropFromEdges(drag.startX, drag.startY, x, y);
      setManualCrop(newCrop);
    } else if (drag.mode === 'move' && drag.initialCrop) {
      const offsetX = x - drag.startX;
      const offsetY = y - drag.startY;
      const newCrop: NormalizedCrop = {
        x: Math.max(0, Math.min(1 - drag.initialCrop.width, drag.initialCrop.x + offsetX)),
        y: Math.max(0, Math.min(1 - drag.initialCrop.height, drag.initialCrop.y + offsetY)),
        width: drag.initialCrop.width,
        height: drag.initialCrop.height,
      };
      setManualCrop(newCrop);
    } else if (drag.mode === 'resize' && drag.initialCrop && drag.edges) {
      const edges = drag.edges;
      let { x: left, y: top, width, height } = drag.initialCrop;

      if (edges.left) {
        const delta = x - drag.startX;
        left = drag.initialCrop.x + delta;
        width = drag.initialCrop.width - delta;
      } else if (edges.right) {
        width = drag.initialCrop.width + (x - drag.startX);
      }

      if (edges.top) {
        const delta = y - drag.startY;
        top = drag.initialCrop.y + delta;
        height = drag.initialCrop.height - delta;
      } else if (edges.bottom) {
        height = drag.initialCrop.height + (y - drag.startY);
      }

      const newCrop = cropFromEdges(left, top, left + width, top + height);
      if (newCrop) setManualCrop(newCrop);
    }
  };

  const handleCropPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (cropDragRef.current?.pointerId === event.pointerId) {
      (event.currentTarget as HTMLDivElement).releasePointerCapture(event.pointerId);
      cropDragRef.current = null;
    }
  };

  const handleSave = async () => {
    const updated = files.map((f) => ({
      ...f,
      adjustedUrl: adjustedUrls.get(f.id) || f.adjustedUrl,
    }));
    setBusy(true);
    setError('');
    try {
      await onSave(updated);
    } catch (err) {
      setError(`Could not save image adjustments: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    setManualCrop(null);
    setContrast(50);
    setRotation(0);
    setRotatedSourceUrl(currentFile.url);
    setAdjustedUrls((prev) => {
      const next = new Map(prev);
      next.delete(currentFile.id);
      return next;
    });
  };

  const handleRotate = async () => {
    if (!currentFile || busy) return;
    enhancementRequestRef.current += 1;
    setBusy(true);
    setError('');
    try {
      setRotatedSourceUrl(await rotateImageUrl(rotatedSourceUrl || currentFile.url));
      setRotation((current) => current + 90);
    } catch (err) {
      setError(`Could not rotate image: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setBusy(false);
    }
  };

  if (imageFiles.length === 0) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
          <p>No images to adjust. Click close to continue.</p>
          <button className="primary-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const displayUrl = adjustedUrls.get(currentFile.id) || currentFile.adjustedUrl || rotatedSourceUrl || currentFile.url;
  const isAdjusted = adjustedUrls.has(currentFile.id) || !!currentFile.adjustedUrl || rotation > 0;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog image-adjustment-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Preview & Adjust Image</h2>
            <p className="overline">
              {currentIndex + 1} of {imageFiles.length}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close adjustment"
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="adjustment-preview">
            <div
              ref={containerRef}
              className="scan-crop-editor"
              onPointerDown={handleCropPointerDown}
              onPointerMove={handleCropPointerMove}
              onPointerUp={handleCropPointerUp}
              onPointerCancel={handleCropPointerUp}
            >
              <img ref={imageRef} src={displayUrl} alt={currentFile.name} />
              {manualCrop && (
                <>
                  <div
                    className="scan-crop-selection"
                    style={{
                      left: `${manualCrop.x * 100}%`,
                      top: `${manualCrop.y * 100}%`,
                      width: `${manualCrop.width * 100}%`,
                      height: `${manualCrop.height * 100}%`,
                    }}
                  >
                    <span className="scan-crop-handle scan-crop-handle-nw" />
                    <span className="scan-crop-handle scan-crop-handle-n" />
                    <span className="scan-crop-handle scan-crop-handle-ne" />
                    <span className="scan-crop-handle scan-crop-handle-e" />
                    <span className="scan-crop-handle scan-crop-handle-se" />
                    <span className="scan-crop-handle scan-crop-handle-s" />
                    <span className="scan-crop-handle scan-crop-handle-sw" />
                    <span className="scan-crop-handle scan-crop-handle-w" />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="adjustment-controls">
            <div className="scan-contrast-control">
              <label htmlFor="contrast-slider">
                Contrast <span style={{ float: 'right' }}>({contrast - 50})</span>
              </label>
              <input
                id="contrast-slider"
                type="range"
                min="0"
                max="100"
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                disabled={busy}
              />
            </div>

            <div style={{ fontSize: '12px', color: '#666', marginTop: '4px' }}>
              {manualCrop
                ? '✓ Crop active • Drag to move or resize'
                : 'Click and drag to create a crop area'}
            </div>

            {error && <div className="payment-error" role="alert">{error}</div>}

            <div className="adjustment-button-group">
              <button
                type="button"
                className="outline-button"
                onClick={() => void handleRotate()}
                disabled={busy}
                aria-label={`Rotate ${currentFile.name} 90 degrees clockwise`}
              >
                <RotateCw size={16} /> Rotate 90°
              </button>
              <button
                type="button"
                className="outline-button"
                onClick={handleReset}
                disabled={busy || (!manualCrop && contrast === 50 && rotation === 0)}
              >
                <RotateCcw size={16} /> Reset
              </button>
              {isAdjusted && (
                <span style={{ fontSize: '12px', color: '#4d7656' }}>✓ Changes saved</span>
              )}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <div className="navigation-buttons">
            {imageFiles.length > 1 && (
              <>
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => setCurrentIndex((i) => (i - 1 + imageFiles.length) % imageFiles.length)}
                  disabled={busy}
                >
                  <ChevronLeft size={16} /> Previous
                </button>
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => setCurrentIndex((i) => (i + 1) % imageFiles.length)}
                  disabled={busy}
                >
                  Next <ChevronRight size={16} />
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            className="primary-button"
            onClick={handleSave}
            disabled={busy}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
