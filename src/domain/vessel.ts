import type { VesselTopology } from '../types.js';

export const VALID_TOPOLOGIES: ReadonlySet<VesselTopology> = new Set([
  'cylindrical',
  'conical_frustum',
  'parabolic_bowl',
  'shallow_plate',
  'multi_compartment_thali',
]);

export const DEFAULT_DEPTH_RATIOS: Record<VesselTopology, number> = {
  cylindrical: 1.4,
  conical_frustum: 0.45,
  parabolic_bowl: 0.4,
  shallow_plate: 0.085,
  multi_compartment_thali: 0.095,
};

export function calculateSurfaceAreaCm2(rimDiameterCm: number): number {
  const r = rimDiameterCm / 2.0;
  return Math.round(Math.PI * r * r * 10) / 10;
}

export function calculateTheoreticalVolumeMl(params: {
  topology: VesselTopology;
  rimDiameterCm: number;
  depthCm: number;
  baseDiameterCm?: number | null;
  surfaceAreaCm2?: number | null;
}): number {
  const rRim = (params.rimDiameterCm * 10.0) / 2.0; // mm
  const h = params.depthCm * 10.0; // mm
  let volMm3: number;

  switch (params.topology) {
    case 'cylindrical':
      volMm3 = Math.PI * rRim * rRim * h;
      break;
    case 'conical_frustum': {
      const baseDiam =
        params.baseDiameterCm !== null && params.baseDiameterCm !== undefined
          ? params.baseDiameterCm
          : params.rimDiameterCm * 0.6;
      const rBase = (baseDiam * 10.0) / 2.0;
      volMm3 = ((Math.PI * h) / 3.0) * (rRim * rRim + rRim * rBase + rBase * rBase);
      break;
    }
    case 'parabolic_bowl':
      volMm3 = 0.5 * Math.PI * rRim * rRim * h;
      break;
    case 'shallow_plate': {
      const areaMm2 = (params.surfaceAreaCm2 ?? (Math.PI * rRim * rRim) / 100.0) * 100.0;
      const effDepth = Math.min(h, 25.0);
      volMm3 = areaMm2 * effDepth * 0.75;
      break;
    }
    case 'multi_compartment_thali': {
      const areaMm2 = Math.PI * rRim * rRim;
      volMm3 = areaMm2 * Math.min(h, 30.0) * 0.85;
      break;
    }
    default:
      volMm3 = 0.5 * Math.PI * rRim * rRim * h;
  }

  return Math.round((volMm3 / 1000.0) * 10) / 10;
}

export function solveDepthCmForCapacity(params: {
  topology: VesselTopology;
  rimDiameterCm: number;
  targetCapacityMl: number;
  baseDiameterCm?: number | null;
}): number {
  const rRim = Math.max(0.5, (params.rimDiameterCm * 10.0) / 2.0);
  const volMm3 = Math.max(1000.0, params.targetCapacityMl * 1000.0);
  let hMm: number;

  switch (params.topology) {
    case 'cylindrical':
      hMm = volMm3 / (Math.PI * rRim * rRim);
      break;
    case 'conical_frustum': {
      const baseDiam =
        params.baseDiameterCm !== null && params.baseDiameterCm !== undefined
          ? params.baseDiameterCm
          : params.rimDiameterCm * 0.6;
      const rBase = Math.max(0.5, (baseDiam * 10.0) / 2.0);
      const denom = Math.PI * (rRim * rRim + rRim * rBase + rBase * rBase);
      hMm = (3.0 * volMm3) / Math.max(1.0, denom);
      break;
    }
    case 'shallow_plate':
      hMm = volMm3 / Math.max(1.0, Math.PI * rRim * rRim * 0.75);
      break;
    case 'multi_compartment_thali':
      hMm = volMm3 / Math.max(1.0, Math.PI * rRim * rRim * 0.85);
      break;
    case 'parabolic_bowl':
    default:
      hMm = (2.0 * volMm3) / (Math.PI * rRim * rRim);
      break;
  }

  return Math.round(Math.max(0.5, Math.min(40.0, hMm / 10.0)) * 100) / 100;
}

/**
 * Generates a valid, millimeter-accurate ISO 216 A4 checkerboard calibration card PDF
 * (595.28 x 841.89 pt, 15 mm squares) using pure PDF 1.4 vector primitives with zero native deps.
 */
export function generateCalibrationCardPdf(): Buffer {
  const mmToPt = 72 / 25.4;
  const pageW = 210 * mmToPt;
  const pageH = 297 * mmToPt;
  const sq = 15 * mmToPt; // 15 mm squares
  const cols = 10;
  const rows = 7;
  const boardW = cols * sq;
  const boardH = rows * sq;
  const originX = (pageW - boardW) / 2;
  const originY = (pageH - boardH) / 2;

  const ops: string[] = [];
  // Title & instructions
  ops.push('0.11 0.11 0.12 rg');
  ops.push('BT /F1 18 Tf 56 780 Td (MessMate A4 Tableware Calibration Card) Tj ET');
  ops.push('0.39 0.39 0.40 rg');
  ops.push('BT /F1 10 Tf 56 760 Td (Print at 100% scale on ISO 216 A4 paper. Place your bowl beside this checkerboard grid.) Tj ET');
  ops.push('BT /F1 10 Tf 56 744 Td (Grid specification: 10 x 7 squares, 15.0 mm square edge, 9 x 6 inner corners.) Tj ET');

  // Outer registration border
  ops.push('0 0.41 0.28 RG 1.2 w');
  ops.push(`${(originX - 12).toFixed(2)} ${(originY - 12).toFixed(2)} ${(boardW + 24).toFixed(2)} ${(boardH + 24).toFixed(2)} re S`);

  // Checkerboard squares
  ops.push('0 0 0 rg');
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) {
        const x = originX + c * sq;
        const y = originY + r * sq;
        ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${sq.toFixed(2)} ${sq.toFixed(2)} re f`);
      }
    }
  }

  // 100 mm verification ruler at bottom
  const rulerW = 100 * mmToPt;
  const rulerX = (pageW - rulerW) / 2;
  const rulerY = 120;
  ops.push('0 0 0 RG 1 w');
  ops.push(`${rulerX.toFixed(2)} ${rulerY} m ${(rulerX + rulerW).toFixed(2)} ${rulerY} l S`);
  for (let cm = 0; cm <= 10; cm++) {
    const tx = rulerX + cm * 10 * mmToPt;
    const th = cm % 5 === 0 ? 12 : 7;
    ops.push(`${tx.toFixed(2)} ${rulerY} m ${tx.toFixed(2)} ${rulerY + th} l S`);
  }
  ops.push('0.11 0.11 0.12 rg');
  ops.push(`BT /F1 9 Tf ${rulerX.toFixed(2)} ${rulerY - 16} Td (Scale Check: 100.0 mm / 10.0 cm ruler — verify with a physical ruler after printing) Tj ET`);

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
