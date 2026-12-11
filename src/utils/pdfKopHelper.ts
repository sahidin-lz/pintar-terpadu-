import type { jsPDF } from 'jspdf';

export const KOP_HEADER_URL = '/assets/aistudio/KOP_HEADER_0291845d.png';
export const KOP_FOOTER_URL = '/assets/aistudio/KOP_FOOTER_46c1c574.png';

const HEADER_ASPECT = 2536 / 381; // ~6.656
const FOOTER_ASPECT = 2482 / 272; // ~9.125

let cachedHeaderDataUrl: string | null = null;
let cachedFooterDataUrl: string | null = null;
let preloadPromise: Promise<{ header: string | null; footer: string | null }> | null = null;

function fetchImageAsDataUrl(url: string): Promise<string | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(null);
  }
  return fetch(url)
    .then((res) => (res.ok ? res.blob() : null))
    .then(
      (blob) =>
        new Promise<string | null>((resolve) => {
          if (!blob) {
            resolve(null);
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            resolve(typeof reader.result === 'string' ? reader.result : null);
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        }),
    )
    .catch(() => null);
}

/**
 * Preloads the official SMAIT As-Syifa Boarding School Wanareja - Subang
 * Kop Header & Kop Footer PNG images into memory so both sync and async PDF
 * generators can embed them instantaneously with zero network delay.
 */
export function preloadKopAssets(): Promise<{ header: string | null; footer: string | null }> {
  if (cachedHeaderDataUrl && cachedFooterDataUrl) {
    return Promise.resolve({ header: cachedHeaderDataUrl, footer: cachedFooterDataUrl });
  }
  if (preloadPromise) return preloadPromise;

  preloadPromise = Promise.all([
    cachedHeaderDataUrl ? Promise.resolve(cachedHeaderDataUrl) : fetchImageAsDataUrl(KOP_HEADER_URL),
    cachedFooterDataUrl ? Promise.resolve(cachedFooterDataUrl) : fetchImageAsDataUrl(KOP_FOOTER_URL),
  ])
    .then(([header, footer]) => {
      if (header) cachedHeaderDataUrl = header;
      if (footer) cachedFooterDataUrl = footer;
      return { header: cachedHeaderDataUrl, footer: cachedFooterDataUrl };
    })
    .finally(() => {
      preloadPromise = null;
    });

  return preloadPromise;
}

export function getCachedKopAssets(): { header: string | null; footer: string | null } {
  return {
    header: cachedHeaderDataUrl,
    footer: cachedFooterDataUrl,
  };
}

/**
 * Returns the recommended bottom margin (mm) to reserve for the official KOP Footer
 * so AutoTable rows and signature blocks never collide with the footer image.
 */
export function getKopFooterReservedHeight(doc: jsPDF): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  const isLandscapeCompact = pageHeight <= 225;
  return isLandscapeCompact ? 22 : 28;
}

/**
 * Draws the official SMAIT As-Syifa Boarding School Wanareja - Subang KOP Header
 * at the top of the current page while preserving the exact image aspect ratio.
 * Returns the Y coordinate (mm) where document title / content should begin.
 */
export function drawOfficialKopHeader(doc: jsPDF): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const isPortrait = pageWidth <= 225;
  const isLandscapeCompact = pageHeight <= 225;
  const { header } = getCachedKopAssets();

  if (header) {
    try {
      if (isPortrait) {
        const imgW = pageWidth;
        const imgH = imgW / HEADER_ASPECT;
        doc.addImage(header, 'PNG', 0, 0, imgW, imgH, 'KOP_HEADER_IMG', 'FAST');
        doc.setDrawColor(30, 58, 95);
        doc.setLineWidth(0.5);
        doc.line(14, imgH + 1.8, pageWidth - 14, imgH + 1.8);
        doc.setLineWidth(0.2);
        doc.line(14, imgH + 2.8, pageWidth - 14, imgH + 2.8);
        return imgH + 7.5;
      }

      // Landscape (A4 / A3): keep crisp proportions and leave generous vertical table space
      const imgH = isLandscapeCompact ? 24 : 28;
      const imgW = Math.min(pageWidth - 20, imgH * HEADER_ASPECT);
      const actualH = imgW / HEADER_ASPECT;
      const x = (pageWidth - imgW) / 2;
      doc.addImage(header, 'PNG', x, 1.5, imgW, actualH, 'KOP_HEADER_IMG', 'FAST');
      doc.setDrawColor(30, 58, 95);
      doc.setLineWidth(0.5);
      doc.line(14, actualH + 3, pageWidth - 14, actualH + 3);
      doc.setLineWidth(0.2);
      doc.line(14, actualH + 4, pageWidth - 14, actualH + 4);
      return actualH + 8;
    } catch {
      // Fall through to vector text fallback
    }
  }

  // Fallback header if PNG is not yet cached
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(30, 58, 95);
  doc.text('SMAIT AS-SYIFA BOARDING SCHOOL WANAREJA - SUBANG', pageWidth / 2, 13, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(161, 120, 22);
  doc.text('NPSN : 69988763 · Sistem Informasi Manajemen Terpadu (SIM PINTAR)', pageWidth / 2, 18, {
    align: 'center',
  });
  doc.setDrawColor(30, 58, 95);
  doc.setLineWidth(0.6);
  doc.line(14, 21, pageWidth - 14, 21);
  doc.setLineWidth(0.2);
  doc.line(14, 22, pageWidth - 14, 22);
  return 27;
}

/**
 * Stamps the official SMAIT As-Syifa Boarding School Wanareja - Subang KOP Footer
 * onto the bottom of EVERY page of the PDF, preserving exact aspect ratio.
 */
export function drawOfficialKopFooterAllPages(doc: jsPDF): void {
  const totalPages = doc.getNumberOfPages();
  const { footer } = getCachedKopAssets();

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    doc.setPage(pageNum);
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const isLandscapeCompact = pageHeight <= 225;

    if (footer) {
      try {
        const targetH = isLandscapeCompact ? 15.5 : 20.5;
        const imgW = Math.min(pageWidth - 16, targetH * FOOTER_ASPECT);
        const actualH = imgW / FOOTER_ASPECT;
        const x = (pageWidth - imgW) / 2;
        const y = pageHeight - actualH - 2;

        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.line(14, y - 1.5, pageWidth - 14, y - 1.5);
        doc.addImage(footer, 'PNG', x, y, imgW, actualH, 'KOP_FOOTER_IMG', 'FAST');

        if (totalPages > 1) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7);
          doc.setTextColor(100, 116, 139);
          doc.text(`Hal. ${pageNum} / ${totalPages}`, pageWidth - 14, y - 2.6, { align: 'right' });
        }
        continue;
      } catch {
        // Fall through to text fallback
      }
    }

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(14, pageHeight - 11, pageWidth - 14, pageHeight - 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      'SMAIT As-Syifa Boarding School Wanareja - Subang · Blok Lw. Peuris Rt. 07 Rw. 02 Wanareja Subang - Jawa Barat 41211',
      14,
      pageHeight - 6.5,
    );
    if (totalPages > 1) {
      doc.text(`Hal. ${pageNum} / ${totalPages}`, pageWidth - 14, pageHeight - 6.5, { align: 'right' });
    }
  }
}
