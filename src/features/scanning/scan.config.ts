export type ScanDocumentKind =
  | 'id-card'
  | 'large-id'
  | 'a4-single'
  | 'a4-double'
  | 'ration-card';

export type ScanLayout = 'small-id-side-by-side' | 'large-rotated-side-by-side' | 'a4-single' | 'a4-double' | 'ration-stacked';

export type ScanDocumentConfig = {
  id: ScanDocumentKind;
  label: string;
  tamilLabel: string;
  sides: 1 | 2;
  layout: ScanLayout;
  fileLabel: string;
  useCardCrop: boolean;
};

export const scanConfig = {
  title: 'Scan (Xerox)',
  captureWidth: 1488,
  captureHeight: 2104,
  a4AspectRatio: 210 / 297,
  a4TrimMarginMm: 5,
  idCardWidthMm: 85.6,
  idCardHeightMm: 54,
  idCardCropMarginMm: 2.5,
  largeIdWidthMm: 300,
  largeIdHeightMm: 90,
  largeIdCropMarginMm: 5,
  scannerGuideWidthMm: 210,
  scannerGuideHeightMm: 148,
  maxFileBytes: 25_000_000,
  documents: [
    {
      id: 'id-card',
      label: 'Small ID / business cards (Aadhaar, PAN, Voter ID, Driving Licence, Government ID)',
      tamilLabel: 'சிறிய அடையாள / வணிக அட்டைகள் (ஆதார், PAN, வாக்காளர் அட்டை, ஓட்டுநர் உரிமம், அரசு அடையாள அட்டை)',
      sides: 2,
      layout: 'small-id-side-by-side',
      fileLabel: 'ID card',
      useCardCrop: true,
    },
    {
      id: 'large-id',
      label: 'Large Aadhaar / large ration card',
      tamilLabel: 'பெரிய ஆதார் அட்டை / பெரிய குடும்ப அட்டை',
      sides: 2,
      layout: 'large-rotated-side-by-side',
      fileLabel: 'Large ID',
      useCardCrop: true,
    },
    {
      id: 'a4-single',
      label: 'A4 document (one side)',
      tamilLabel: 'A4 ஆவணம் (ஒரு பக்கம்)',
      sides: 1,
      layout: 'a4-single',
      fileLabel: 'A4 document',
      useCardCrop: false,
    },
    {
      id: 'a4-double',
      label: 'A4 document / marksheet (both sides)',
      tamilLabel: 'A4 ஆவணம் / மதிப்பெண் பட்டியல் (இரு பக்கங்கள்)',
      sides: 2,
      layout: 'a4-double',
      fileLabel: 'A4 double-sided document',
      useCardCrop: false,
    },
    {
      id: 'ration-card',
      label: 'Ration card (both sides, stacked)',
      tamilLabel: 'குடும்ப அட்டை (இரு பக்கங்கள், ஒன்றன் கீழ் ஒன்று)',
      sides: 2,
      layout: 'ration-stacked',
      fileLabel: 'Ration card',
      useCardCrop: true,
    },
  ] satisfies ScanDocumentConfig[],
} as const;

export function getScanDocument(kind: ScanDocumentKind) {
  return scanConfig.documents.find((document) => document.id === kind);
}
