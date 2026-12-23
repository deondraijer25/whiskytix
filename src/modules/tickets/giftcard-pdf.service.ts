import { PDFDocument, rgb, StandardFonts, PDFFont, PDFPage, RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { generateRawQrPngDataUrl } from './qr.service.js';
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export interface GiftCardPdfOptions {
  code: string;
  initialAmountCents: number;
  remainingAmountCents?: number;
  buyerName?: string;
  recipientName?: string;
  personalMessage?: string;
  validUntil?: string;
  festivalId?: string;
  sourceOrderNumber?: string;
}

interface GiftCardTheme {
  id: 'denhaag' | 'amsterdam' | 'gent';
  name: string;
  url: string;
  email: string;
  primary: string;
  pillBg: string;
  pillBorder: string;
}

const THEMES: Record<'denhaag' | 'amsterdam' | 'gent', GiftCardTheme> = {
  denhaag: {
    id: 'denhaag',
    name: 'International Whisky Festival',
    url: 'https://www.whiskyfestival.nl',
    email: 'info@whiskyfestival.nl',
    primary: '#006448',
    pillBg: '#E8F4EE',
    pillBorder: '#AED6C3',
  },
  amsterdam: {
    id: 'amsterdam',
    name: 'Amsterdam Whisky Festival',
    url: 'https://www.whiskyfest.nl',
    email: 'info@whiskyfest.nl',
    primary: '#8C0223',
    pillBg: '#FCEBEF',
    pillBorder: '#EAB8C4',
  },
  gent: {
    id: 'gent',
    name: 'Gents Whisky Festival',
    url: 'https://whiskyfestival.be',
    email: 'info@whiskyfestival.be',
    primary: '#1E3A8A',
    pillBg: '#ECF2FC',
    pillBorder: '#BDCEF4',
  },
};

const NL_MONTHS_LONG = [
  'januari',
  'februari',
  'maart',
  'april',
  'mei',
  'juni',
  'juli',
  'augustus',
  'september',
  'oktober',
  'november',
  'december',
];

const __dirnameLocal = path.dirname(fileURLToPath(import.meta.url));

function resolveAssetPath(...segments: string[]): string | null {
  const candidates = [
    path.join(process.cwd(), 'src', 'assets', ...segments),
    path.join(process.cwd(), 'dist', 'assets', ...segments),
    path.resolve(__dirnameLocal, '..', '..', 'assets', ...segments),
    path.resolve(__dirnameLocal, '..', '..', '..', 'src', 'assets', ...segments),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function formatEur(cents: number): string {
  const eur = Math.max(0, cents) / 100;
  return `€ ${eur.toFixed(2).replace('.', ',')}`;
}

function formatDateLongNl(raw?: string): string {
  if (!raw) return '2 jaar na uitgifte';
  const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const day = parseInt(m[3], 10);
    const monIdx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
    return `${day} ${NL_MONTHS_LONG[monIdx]} ${m[1]}`;
  }
  return cleanText(raw);
}

function cleanText(input: string): string {
  return (input || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .trim();
}

function fitSingleLine(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = cleanText(text);
  if (!clean) return '';
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let out = clean;
  while (out.length > 3 && font.widthOfTextAtSize(`${out}...`, size) > maxWidth) {
    out = out.slice(0, -1).trimEnd();
  }
  return `${out}...`;
}

function wrapLines(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] {
  const clean = cleanText(text);
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const cand = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(cand, size) <= maxWidth) {
      cur = cand;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) {
        lines.push(fitSingleLine(words.slice(i).join(' '), font, size, maxWidth));
        return lines;
      }
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.slice(0, maxLines);
}

/**
 * Draws text with custom letter-spacing (in pt) for refined editorial uppercase eyebrows & codes.
 */
function drawTrackedText(
  page: PDFPage,
  text: string,
  opts: { x: number; y: number; size: number; font: PDFFont; color: RGB; tracking: number; alignRight?: boolean }
) {
  const chars = Array.from(text);
  const widths = chars.map((c) => opts.font.widthOfTextAtSize(c, opts.size));
  const totalW = widths.reduce((s, w) => s + w, 0) + Math.max(0, chars.length - 1) * opts.tracking;
  let cursorX = opts.alignRight ? opts.x - totalW : opts.x;
  for (let i = 0; i < chars.length; i++) {
    page.drawText(chars[i], {
      x: cursorX,
      y: opts.y,
      size: opts.size,
      font: opts.font,
      color: opts.color,
    });
    cursorX += widths[i] + opts.tracking;
  }
  return totalW;
}

/**
 * Draws a crisp rounded rectangle via SVG path in pdf-lib (positioned in standard PDF bottom-left coordinates).
 */
function drawRoundedCard(
  page: PDFPage,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    r: number;
    fill?: RGB;
    opacity?: number;
    borderColor?: RGB;
    borderWidth?: number;
  }
) {
  const { x, y, w, h } = opts;
  const r = Math.min(opts.r, w / 2, h / 2);
  // drawSvgPath uses Y-down from (x, y + h) top-left!
  const d = [
    `M ${r} 0`,
    `H ${w - r}`,
    `A ${r} ${r} 0 0 1 ${w} ${r}`,
    `V ${h - r}`,
    `A ${r} ${r} 0 0 1 ${w - r} ${h}`,
    `H ${r}`,
    `A ${r} ${r} 0 0 1 0 ${h - r}`,
    `V ${r}`,
    `A ${r} ${r} 0 0 1 ${r} 0`,
    'Z',
  ].join(' ');

  page.drawSvgPath(d, {
    x,
    y: y + h,
    color: opts.fill,
    opacity: opts.opacity,
    borderColor: opts.borderColor,
    borderWidth: opts.borderWidth,
  });
}

const svgPngCache = new Map<string, Buffer>();
const fileBufferCache = new Map<string, Buffer>();

function loadCachedFile(...segments: string[]): Buffer | null {
  const key = segments.join('/');
  if (fileBufferCache.has(key)) return fileBufferCache.get(key)!;
  const full = resolveAssetPath(...segments);
  if (!full) return null;
  const buf = fs.readFileSync(full);
  fileBufferCache.set(key, buf);
  return buf;
}

function loadSvgAsPng(filename: string, heightPx: number): Buffer | null {
  const key = `${filename}@${heightPx}`;
  if (svgPngCache.has(key)) return svgPngCache.get(key)!;
  const full = resolveAssetPath('logos', filename);
  if (!full) return null;
  try {
    const svg = fs.readFileSync(full, 'utf8');
    const resvg = new Resvg(svg, { fitTo: { mode: 'height', value: heightPx } });
    const png = Buffer.from(resvg.render().asPng());
    svgPngCache.set(key, png);
    return png;
  } catch (err) {
    console.warn(`Could not rasterize ${filename}:`, err);
    return null;
  }
}

function loadColorLogoPng(city: 'denhaag' | 'amsterdam' | 'gent', heightPx = 220): Buffer | null {
  return loadSvgAsPng(`logo-${city}-color.svg`, heightPx) || loadSvgAsPng(`logo-${city}.svg`, heightPx);
}

function loadWhiteLogoPng(city: 'denhaag' | 'amsterdam' | 'gent', heightPx = 360): Buffer | null {
  return loadSvgAsPng(`logo-wit-${city}.svg`, heightPx) || loadColorLogoPng(city, heightPx);
}

/**
 * Generates an editorial, printwerk-level A4 Portrait Gift Card PDF (595.28 x 841.89 pt):
 * - Full-bleed atmospheric Whisky Barrel Hero with city brand gradient + white stamp logo
 * - Floating white QR card gracefully overlapping the hero edge
 * - Real Bourbon Rough display typography + Plus Jakarta Sans body typography
 * - Calm parchment whitespace, delicate champagne hairlines, zero harsh black frames
 * - All 3 official festival logos in the calm bottom footer
 */
export async function generateGiftCardPdf(options: GiftCardPdfOptions): Promise<Uint8Array> {
  const rawCity = (options.festivalId || '').toLowerCase();
  const cityKey: 'denhaag' | 'amsterdam' | 'gent' = rawCity.includes('amsterdam')
    ? 'amsterdam'
    : rawCity.includes('gent')
    ? 'gent'
    : 'denhaag';
  const theme = THEMES[cityKey];

  const cleanCode = cleanText(options.code || '').toUpperCase();
  const cleanOrderNum = cleanText(options.sourceOrderNumber || '').replace(/^#+/, '').trim();
  const amountStr = formatEur(options.initialAmountCents);
  const remainingCents =
    typeof options.remainingAmountCents === 'number'
      ? Math.max(0, options.remainingAmountCents)
      : Math.max(0, options.initialAmountCents);
  const isExhausted = remainingCents <= 0;

  const recName = cleanText(options.recipientName || '');
  const buyName = cleanText(options.buyerName || '');
  const personalMsg = cleanText(options.personalMessage || '');
  const validUntilLong = formatDateLongNl(options.validUntil);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();

  // Embed real brand fonts (with safe fallback to Helvetica if missing)
  const loadFont = async (file: string, fallback: StandardFonts): Promise<PDFFont> => {
    const buf = loadCachedFile('fonts', file);
    if (buf) {
      try {
        return await pdfDoc.embedFont(buf);
      } catch (e) {
        console.warn(`Could not embed ${file}, falling back:`, e);
      }
    }
    return await pdfDoc.embedFont(fallback);
  };

  const fontDisplay = await loadFont('bourbon-rough-n4.otf', StandardFonts.HelveticaBold);
  const fontRegular = await loadFont('PlusJakartaSans-400-normal.ttf', StandardFonts.Helvetica);
  const fontMedium = await loadFont('PlusJakartaSans-500-normal.ttf', StandardFonts.Helvetica);
  const fontSemiBold = await loadFont('PlusJakartaSans-600-normal.ttf', StandardFonts.HelveticaBold);
  const fontBold = await loadFont('PlusJakartaSans-700-normal.ttf', StandardFonts.HelveticaBold);
  const fontItalic = await loadFont('PlusJakartaSans-400-italic.ttf', StandardFonts.HelveticaOblique);

  // Color Palette (calm editorial luxury)
  const cPaper = hexToRgb('#FAF7F2');
  const cWhite = rgb(1, 1, 1);
  const cInk = hexToRgb('#1D1C1A');
  const cText = hexToRgb('#3D3934');
  const cMuted = hexToRgb('#6E665D');
  const cChampagne = hexToRgb('#CAAC8E');
  const cChampagneLight = hexToRgb('#E8D8C3');
  const cLine = hexToRgb('#E2D8CA');
  const cSoftSurface = hexToRgb('#F3E8DB');
  const cPrimary = hexToRgb(theme.primary);
  const cPillBg = isExhausted ? hexToRgb('#FDECEC') : hexToRgb(theme.pillBg);
  const cPillBorder = isExhausted ? hexToRgb('#F2B8B5') : hexToRgb(theme.pillBorder);
  const cPillText = isExhausted ? hexToRgb('#B42318') : cPrimary;

  const marginX = 44;
  const contentW = width - marginX * 2; // 507.28 pt

  // 1. FULL PAGE WARM COTTON PAPER BACKGROUND
  page.drawRectangle({ x: 0, y: 0, width, height, color: cPaper });

  // =========================================================================
  // 2. FULL-BLEED EDITORIAL HERO (Barrels Photo + Homepage Brand Gradient)
  // =========================================================================
  const heroH = 280;
  const heroY = height - heroH; // 561.89 pt

  const heroJpg = loadCachedFile('giftcard', `hero-${cityKey}.jpg`);
  if (heroJpg) {
    const heroImg = await pdfDoc.embedJpg(heroJpg);
    page.drawImage(heroImg, { x: 0, y: heroY, width, height: heroH });
  } else {
    page.drawRectangle({ x: 0, y: heroY, width, height: heroH, color: cPrimary });
  }

  // Refined champagne gold hairline along bottom edge of Hero
  page.drawRectangle({ x: 0, y: heroY, width, height: 2.5, color: cChampagne });

  // Hero Top-Left: Official White Monochrome Stamp Logo prominently sized (96 pt tall, 560px high-DPI)
  const whiteLogoBuf = loadWhiteLogoPng(cityKey, 560);
  if (whiteLogoBuf) {
    const logoImg = await pdfDoc.embedPng(whiteLogoBuf);
    const logoH = 96;
    const logoW = (logoImg.width / logoImg.height) * logoH;
    page.drawImage(logoImg, {
      x: marginX,
      y: height - 24 - logoH,
      width: logoW,
      height: logoH,
    });
  }

  // Hero Top-Right: Subtle Order / Voucher Tag
  const topTag = cleanOrderNum ? `OFFICI\u00CBLE CADEAUBON  \u2022  #${cleanOrderNum}` : 'OFFICI\u00CBLE CADEAUBON';
  drawTrackedText(page, topTag, {
    x: width - marginX,
    y: height - 50,
    size: 7.5,
    font: fontSemiBold,
    color: cChampagneLight,
    tracking: 1.1,
    alignRight: true,
  });

  // Hero Left Typography: Eyebrow + Real Bourbon Rough Display Title + Subtitle
  drawTrackedText(page, theme.name.toUpperCase(), {
    x: marginX,
    y: heroY + 132,
    size: 8.5,
    font: fontSemiBold,
    color: cChampagne,
    tracking: 1.4,
  });

  page.drawText('WHISKY FESTIVAL', {
    x: marginX,
    y: heroY + 89,
    size: 38,
    font: fontDisplay,
    color: cWhite,
  });

  page.drawText('CADEAUBON', {
    x: marginX,
    y: heroY + 49,
    size: 38,
    font: fontDisplay,
    color: cChampagneLight,
  });

  page.drawText('Vrij te besteden in Den Haag, Amsterdam & Gent', {
    x: marginX,
    y: heroY + 24,
    size: 10,
    font: fontRegular,
    color: hexToRgb('#F2E9DD'),
  });

  // =========================================================================
  // 3. FLOATING WHITE QR CARD OVERLAPPING THE HERO EDGE (Right side)
  // =========================================================================
  const qrCardW = 148;
  const qrCardH = 178;
  const qrCardX = width - marginX - qrCardW; // 403.28 pt
  // Overlap 84 pt inside the dark hero and 94 pt gracefully onto the parchment paper below
  const qrCardY = heroY - 94; // 467.89 pt

  // Vintage tactile letterpress drop shadow (crisp Whisky Festival branding style)
  drawRoundedCard(page, {
    x: qrCardX + 3.5,
    y: qrCardY - 3.5,
    w: qrCardW,
    h: qrCardH,
    r: 8,
    fill: cInk,
  });

  // Pure white floating QR surface with signature vintage charcoal frame
  drawRoundedCard(page, {
    x: qrCardX,
    y: qrCardY,
    w: qrCardW,
    h: qrCardH,
    r: 8,
    fill: cWhite,
    borderColor: cInk,
    borderWidth: 1.75,
  });

  const qrDataUrl = await generateRawQrPngDataUrl(theme.url, 420);
  const qrImg = await pdfDoc.embedPng(Buffer.from(qrDataUrl.split(',')[1], 'base64'));
  const qrSize = 114;
  page.drawImage(qrImg, {
    x: qrCardX + (qrCardW - qrSize) / 2,
    y: qrCardY + qrCardH - 16 - qrSize,
    width: qrSize,
    height: qrSize,
  });

  const qrLabel = 'SCAN & BESTEL';
  const qrLabelW =
    Array.from(qrLabel).reduce((s, c) => s + fontSemiBold.widthOfTextAtSize(c, 8), 0) +
    (qrLabel.length - 1) * 0.9;
  drawTrackedText(page, qrLabel, {
    x: qrCardX + (qrCardW - qrLabelW) / 2,
    y: qrCardY + 28,
    size: 8,
    font: fontSemiBold,
    color: cPrimary,
    tracking: 0.9,
  });

  const qrSub = 'Direct naar de ticketshop';
  const qrSubW = fontRegular.widthOfTextAtSize(qrSub, 7.5);
  page.drawText(qrSub, {
    x: qrCardX + (qrCardW - qrSubW) / 2,
    y: qrCardY + 14,
    size: 7.5,
    font: fontRegular,
    color: cMuted,
  });

  // =========================================================================
  // 4. VALUE FOCAL BLOCK (Left of overlapping QR card, breathing on parchment)
  // =========================================================================
  drawTrackedText(page, 'WAARDE VAN DEZE CADEAUBON', {
    x: marginX,
    y: heroY - 30,
    size: 8,
    font: fontSemiBold,
    color: cMuted,
    tracking: 1.2,
  });

  page.drawText(amountStr, {
    x: marginX,
    y: heroY - 78,
    size: 46,
    font: fontDisplay,
    color: cPrimary,
  });

  page.drawText(`Geldig t/m ${validUntilLong}  \u2022  Ook in delen te besteden`, {
    x: marginX,
    y: heroY - 98,
    size: 9.2,
    font: fontMedium,
    color: cText,
  });

  // =========================================================================
  // 5. REFINED WHITE VOUCHER DETAILS CARD (VOOR / VAN + BERICHT + CODE)
  // =========================================================================
  const hasMessage = personalMsg.length > 0;
  const msgLines = hasMessage ? wrapLines(`"${personalMsg}"`, fontItalic, 10.5, contentW - 64, 3) : [];
  const msgBandH = hasMessage ? Math.max(46, msgLines.length * 15 + 22) : 0;
  const topMetaH = 62;
  const codeStripH = 74;
  const detailsH = topMetaH + msgBandH + codeStripH;
  const detailsTop = heroY - 124; // 437.89 pt
  const detailsY = detailsTop - detailsH;

  // Vintage tactile letterpress shadow matching QR card & Whisky Festival drukwerk
  drawRoundedCard(page, {
    x: marginX + 3.5,
    y: detailsY - 3.5,
    w: contentW,
    h: detailsH,
    r: 8,
    fill: cInk,
  });

  // Crisp white card with signature vintage charcoal border
  drawRoundedCard(page, {
    x: marginX,
    y: detailsY,
    w: contentW,
    h: detailsH,
    r: 8,
    fill: cWhite,
    borderColor: cInk,
    borderWidth: 1.6,
  });

  // Top Row: VOOR | VAN cleanly separated by a hairline
  const halfW = contentW / 2;
  const col1X = marginX + 24;
  const col2X = marginX + halfW + 24;

  drawTrackedText(page, 'VOOR', {
    x: col1X,
    y: detailsTop - 22,
    size: 7.5,
    font: fontSemiBold,
    color: cMuted,
    tracking: 1.1,
  });
  page.drawText(fitSingleLine(recName || buyName || 'Een echte whiskyliefhebber', fontSemiBold, 13, halfW - 44), {
    x: col1X,
    y: detailsTop - 42,
    size: 13,
    font: fontSemiBold,
    color: cInk,
  });

  page.drawLine({
    start: { x: marginX + halfW, y: detailsTop - 14 },
    end: { x: marginX + halfW, y: detailsTop - topMetaH + 14 },
    thickness: 0.75,
    color: cLine,
  });

  drawTrackedText(page, 'VAN', {
    x: col2X,
    y: detailsTop - 22,
    size: 7.5,
    font: fontSemiBold,
    color: cMuted,
    tracking: 1.1,
  });
  page.drawText(fitSingleLine(buyName || 'Whisky Festival', fontSemiBold, 13, halfW - 44), {
    x: col2X,
    y: detailsTop - 42,
    size: 13,
    font: fontSemiBold,
    color: cInk,
  });

  // Middle Row (Optional Personal Message)
  if (hasMessage) {
    const msgTop = detailsTop - topMetaH;
    page.drawLine({
      start: { x: marginX + 24, y: msgTop },
      end: { x: marginX + contentW - 24, y: msgTop },
      thickness: 0.7,
      color: cLine,
    });
    // Subtle vertical champagne quote bar
    page.drawRectangle({
      x: marginX + 24,
      y: msgTop - msgBandH + 12,
      width: 2.2,
      height: msgBandH - 24,
      color: cChampagne,
    });
    const textBlockH = msgLines.length * 15;
    const firstLineY = msgTop - (msgBandH - textBlockH) / 2 - 11;
    msgLines.forEach((line, idx) => {
      page.drawText(line, {
        x: marginX + 36,
        y: firstLineY - idx * 15,
        size: 10.5,
        font: fontItalic,
        color: cText,
      });
    });
  }

  // Bottom Code Strip inside card (warm signature champagne-beige surface + vintage dashed tear-line)
  const codeTop = detailsY + codeStripH;
  page.drawRectangle({
    x: marginX + 1.5,
    y: detailsY + 8,
    width: contentW - 3,
    height: codeStripH - 8,
    color: cSoftSurface,
  });
  drawRoundedCard(page, {
    x: marginX + 1.5,
    y: detailsY + 1.5,
    w: contentW - 3,
    h: 16,
    r: 7,
    fill: cSoftSurface,
  });
  // Vintage ticket-stub dashed champagne separator line
  for (let x = marginX + 10; x < marginX + contentW - 10; x += 8) {
    page.drawLine({
      start: { x, y: codeTop },
      end: { x: Math.min(x + 4.5, marginX + contentW - 10), y: codeTop },
      thickness: 1.1,
      color: cChampagne,
    });
  }

  drawTrackedText(page, 'PERSOONLIJKE CADEAUBONCODE', {
    x: marginX + 24,
    y: codeTop - 22,
    size: 7.5,
    font: fontSemiBold,
    color: cMuted,
    tracking: 1.2,
  });

  drawTrackedText(page, cleanCode, {
    x: marginX + 24,
    y: codeTop - 50,
    size: 20,
    font: fontBold,
    color: cPrimary,
    tracking: 1.4,
  });

  // Refined Status Pill on right side of Code Strip
  const pillLabel = isExhausted ? 'Volledig besteed' : 'Geldige cadeaubon';
  const pillTextW = fontSemiBold.widthOfTextAtSize(pillLabel, 8.5);
  const pillW = pillTextW + 36;
  const pillH = 26;
  const pillX = marginX + contentW - 24 - pillW;
  const pillY = detailsY + (codeStripH - pillH) / 2;

  drawRoundedCard(page, {
    x: pillX,
    y: pillY,
    w: pillW,
    h: pillH,
    r: 13,
    fill: cPillBg,
    borderColor: cPillBorder,
    borderWidth: 0.9,
  });

  if (isExhausted) {
    page.drawLine({ start: { x: pillX + 12, y: pillY + 16 }, end: { x: pillX + 18, y: pillY + 10 }, thickness: 1.5, color: cPillText });
    page.drawLine({ start: { x: pillX + 12, y: pillY + 10 }, end: { x: pillX + 18, y: pillY + 16 }, thickness: 1.5, color: cPillText });
  } else {
    page.drawLine({ start: { x: pillX + 12, y: pillY + 12.5 }, end: { x: pillX + 15, y: pillY + 9.5 }, thickness: 1.5, color: cPillText });
    page.drawLine({ start: { x: pillX + 15, y: pillY + 9.5 }, end: { x: pillX + 20.5, y: pillY + 16.5 }, thickness: 1.5, color: cPillText });
  }

  page.drawText(pillLabel, {
    x: pillX + 26,
    y: pillY + 9.5,
    size: 8.5,
    font: fontSemiBold,
    color: cPillText,
  });

  // =========================================================================
  // 6. OPEN EDITORIAL LOWER SECTION (2 Calm Columns, Zero Boxes)
  // =========================================================================
  const infoTopY = detailsY - 22;
  page.drawLine({
    start: { x: marginX, y: infoTopY },
    end: { x: width - marginX, y: infoTopY },
    thickness: 0.75,
    color: cLine,
  });

  const infoColGap = 32;
  const infoColW = (contentW - infoColGap) / 2;
  const leftColX = marginX;
  const rightColX = marginX + infoColW + infoColGap;
  const headingY = infoTopY - 18;

  // Left Column: Zo verzilver je de cadeaubon
  drawTrackedText(page, 'ZO WERKT HET', {
    x: leftColX,
    y: headingY,
    size: 8,
    font: fontSemiBold,
    color: cPrimary,
    tracking: 1.2,
  });

  const steps = [
    '1. Kies tickets, masterclasses of bottelingen op een van de 3 websites.',
    '2. Vul jouw cadeauboncode in tijdens het afrekenen.',
    '3. Eventueel restsaldo blijft automatisch op dezelfde code staan.',
  ];
  let stepY = headingY - 16;
  for (const s of steps) {
    const wrapped = wrapLines(s, fontRegular, 8.6, infoColW, 2);
    for (const ln of wrapped) {
      page.drawText(ln, { x: leftColX, y: stepY, size: 8.6, font: fontRegular, color: cText });
      stepY -= 12;
    }
    stepY -= 3;
  }

  // Right Column: Waar te besteden
  drawTrackedText(page, 'VRIJ TE BESTEDEN BIJ ALLE 3 EDITIES', {
    x: rightColX,
    y: headingY,
    size: 8,
    font: fontSemiBold,
    color: cPrimary,
    tracking: 1.2,
  });

  const festivals = [
    { title: 'International Whisky Festival (Den Haag)', site: 'www.whiskyfestival.nl' },
    { title: 'Amsterdam Whisky Festival', site: 'www.whiskyfest.nl' },
    { title: 'Gents Whisky Festival', site: 'www.whiskyfestival.be' },
  ];
  let festY = headingY - 16;
  for (const f of festivals) {
    page.drawText(f.title, { x: rightColX, y: festY, size: 8.6, font: fontSemiBold, color: cInk });
    page.drawText(f.site, { x: rightColX, y: festY - 10.5, size: 8, font: fontRegular, color: cMuted });
    festY -= 25;
  }

  // =========================================================================
  // 7. PROMINENT VINTAGE FOOTER BAND (All 3 Official Festival Logos + Contact)
  // =========================================================================
  const footerBandH = 98;
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height: footerBandH,
    color: cSoftSurface,
  });
  page.drawRectangle({
    x: 0,
    y: footerBandH,
    width,
    height: 1.5,
    color: cChampagne,
  });

  // Bottom-Left: All 3 official full-color festival logos prominently sized (46 pt tall)
  const footerCities: Array<'denhaag' | 'amsterdam' | 'gent'> = ['denhaag', 'amsterdam', 'gent'];
  let logoCursorX = marginX;
  for (const fc of footerCities) {
    const pngBuf = loadColorLogoPng(fc, 280);
    if (pngBuf) {
      try {
        const img = await pdfDoc.embedPng(pngBuf);
        const hLogo = 46;
        const wLogo = (img.width / img.height) * hLogo;
        page.drawImage(img, {
          x: logoCursorX,
          y: (footerBandH - hLogo) / 2,
          width: wLogo,
          height: hLogo,
        });
        logoCursorX += wLogo + 16;
      } catch {}
    }
  }

  // Bottom-Right: Prominent, crisp editorial contact & NIX18 block aligned vertically with logos
  drawTrackedText(page, 'WHISKY FESTIVAL BENELUX', {
    x: width - marginX,
    y: 64,
    size: 7.8,
    font: fontSemiBold,
    color: cPrimary,
    tracking: 1.3,
    alignRight: true,
  });

  const line1 = `Vragen over uw cadeaubon? ${theme.email}`;
  const line1W = fontSemiBold.widthOfTextAtSize(line1, 9.4);
  page.drawText(line1, {
    x: width - marginX - line1W,
    y: 46,
    size: 9.4,
    font: fontSemiBold,
    color: cInk,
  });

  const line2 = 'Zonder extra kosten  \u2022  Toegang festival uitsluitend 18+ (NIX18)';
  const line2W = fontRegular.widthOfTextAtSize(line2, 8.2);
  page.drawText(line2, {
    x: width - marginX - line2W,
    y: 31,
    size: 8.2,
    font: fontRegular,
    color: cText,
  });

  return await pdfDoc.save();
}
