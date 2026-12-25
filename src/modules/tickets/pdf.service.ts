import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { generateQrPngDataUrl, generateRawQrPngDataUrl } from './qr.service.js';
import {
  FOOEVENTS_AMSTERDAM_MIDDAG_PNG_BASE64,
  FOOEVENTS_AMSTERDAM_AVOND_PNG_BASE64,
} from '../../assets/legacy/fooeventsLegacyTiles.js';
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __pdfFilename = fileURLToPath(import.meta.url);
const __pdfDirname = path.dirname(__pdfFilename);

export function isLegacyFooEventsTicket(
  cityKey: string,
  orderNumber?: string,
  ticketCode?: string
): boolean {
  const normCity = (cityKey || '').toLowerCase();
  if (!normCity.includes('amsterdam')) return false;
  const cleanOrder = (orderNumber || '').replace(/^#+/, '').trim();
  const cleanCode = (ticketCode || '').replace(/^#+/, '').trim();
  return /^WP-/i.test(cleanOrder) || /^\d{9,12}$/.test(cleanCode);
}

export interface TicketPdfOptions {
  ticketCode: string;
  orderNumber?: string;
  attendeeName?: string;
  cityName?: string;
  sessionTitle?: string;
  dateStr?: string;
  timeStr?: string;
  itemNumber?: string;
  ticketStatus?: 'valid' | 'checked_in' | 'cancelled' | 'swapped';
}

interface FestivalTheme {
  name: string;
  shortName: string;
  venue: string;
  address: string;
  transit: string;
  parking: string;
  established: string;
  edition: string;
  email: string;
  watermark: string;
  datesShort: string;
  defaultMonth: string;
  defaultDay: string;
  year: string;
  pillLocation: string;
  colors: {
    primary: string;       // Main brand accent (Royal Blue for Gent)
    accent: string;        // Gold / warm accent
    charcoal: string;      // Deep charred oak black (#1D1C1A)
    muted: string;         // Secondary muted sage / grey (#7A7268)
    parchment: string;     // Warm vintage cotton paper background (#FAF7F2)
    cardBg: string;        // Pure white card background (#FFFFFF)
    boxBorder: string;     // High-contrast tactile border (#1D1C1A)
    recessedBg: string;    // Recessed info box (#FAF7F2)
    recessedBorder: string;// Soft beige border (#E2D9CC)
    pillBg: string;        // Status pill background (#EBF3FB)
    pillBorder: string;    // Status pill border (#BFDBFE)
  };
}

const FESTIVAL_THEMES: Record<string, FestivalTheme> = {
  gent: {
    name: 'Gents Whisky Festival',
    shortName: 'Whisky Fest Gent',
    venue: 'De Oude Vismijn Gent',
    address: 'Rekelingestraat 5, 9000 Gent (Belgi\u00eb)',
    transit: 'Tram 1 of 4: halte Gravensteen (1 min. lopen)',
    parking: 'Parking Vrijdagmarkt of Sint-Michiels (5-7 min.)',
    established: 'EST. 2004',
    edition: '26e Editie',
    email: 'info@whiskyfestival.be',
    watermark: 'GWF',
    datesShort: '1 en 2 Oktober 2027',
    defaultMonth: 'OKT',
    defaultDay: '01',
    year: '2027',
    pillLocation: 'DE OUDE VISMIJN  \u2022  GENT',
    colors: {
      primary: '#1E3A8A',        // Gent Royal Blue (--whisky-gold-dark)
      accent: '#CAAC8E',         // Gent Vintage Beige/Gold (--whisky-gold)
      charcoal: '#1D1C1A',       // Charred oak cask black (--text-charcoal)
      muted: '#4C5752',          // Soft dark sage (--text-muted from Gent global.css)
      parchment: '#FAF7F2',      // Warm vintage cotton paper (--bg-parchment)
      cardBg: '#FFFFFF',         // Pure thick cotton white card
      boxBorder: '#1D1C1A',      // 2px solid letterpress border
      recessedBg: '#FAF7F2',     // Recessed meta box background
      recessedBorder: '#DED6C9', // Soft beige border (--border-color from Gent global.css)
      pillBg: '#EBF3FB',         // Status pill light blue (rgba(30, 58, 138, 0.08))
      pillBorder: '#BFDBFE',     // Status pill light blue border (rgba(30, 58, 138, 0.3))
    },
  },
  denhaag: {
    name: 'International Whisky Festival',
    shortName: 'Whisky Fest Den Haag',
    venue: 'Grote Kerk Den Haag',
    address: 'Rond de Grote Kerk 12, 2513 AM Den Haag',
    transit: 'Tram 2, 3 of 6: halte Grote Markt (2 min. lopen)',
    parking: 'Q-Park Grote Markt of Lutherse Burgwal',
    established: 'EST. 2000',
    edition: '26e Editie',
    email: 'beheer@whiskyfestival.nl',
    watermark: 'WF',
    datesShort: '12, 13 en 14 November 2027',
    defaultMonth: 'NOV',
    defaultDay: '12',
    year: '2027',
    pillLocation: 'GROTE KERK  \u2022  DEN HAAG',
    colors: {
      primary: '#006448',        // Den Haag Pine Green
      accent: '#CAAC8E',         // Champagne Gold
      charcoal: '#171614',       // Charred Oak Charcoal
      muted: '#5A524A',          // Warm Muted Sage
      parchment: '#FAF7F2',      // Warm vintage paper
      cardBg: '#FFFFFF',         // Pure white card
      boxBorder: '#171614',      // Charred oak border
      recessedBg: '#FAF7F2',     // Recessed box
      recessedBorder: '#C1D4CE', // Soft sage border
      pillBg: '#E6F4EA',         // Soft green pill
      pillBorder: '#A8DAB5',     // Soft green border
    },
  },
  amsterdam: {
    name: 'Amsterdam Whisky Festival',
    shortName: 'Whisky Fest Amsterdam',
    venue: 'De Hallen Amsterdam',
    address: 'Hannie Dankbaarpassage 47, 1053 RT Amsterdam',
    transit: 'Tram 7 of 17: halte Ten Katemarkt (2 min.)',
    parking: 'ParkBee De Hallen of Q-Park Europarking',
    established: 'EST. 2025',
    edition: 'Editie 2027',
    email: 'info@whiskyfest.nl',
    watermark: 'AMS',
    datesShort: 'Zaterdag 16 januari 2027',
    defaultMonth: 'JAN',
    defaultDay: '16',
    year: '2027',
    pillLocation: 'DE HALLEN  \u2022  AMSTERDAM',
    colors: {
      primary: '#8C0223',        // Amsterdam Crimson Red
      accent: '#CAAC8E',         // Warm Gold
      charcoal: '#1E1C1A',       // Anthracite Black
      muted: '#4B4642',          // Warm Muted Charcoal
      parchment: '#FAF7F2',      // Warm paper
      cardBg: '#FFFFFF',         // Pure white card
      boxBorder: '#1E1C1A',      // Anthracite border
      recessedBg: '#FAF7F2',     // Recessed box
      recessedBorder: '#E8D5D5', // Soft crimson border
      pillBg: '#FCE8EC',         // Soft red pill
      pillBorder: '#F5B7C2',     // Soft red border
    },
  },
};

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return rgb(r, g, b);
}

const logoPngCache = new Map<string, Buffer>();

/**
 * Loads and rasterizes the official festival logo SVG to a high-res PNG buffer
 */
function getFestivalLogoPng(cityKey: string): Buffer | null {
  if (logoPngCache.has(cityKey)) {
    return logoPngCache.get(cityKey)!;
  }
  const possiblePaths = [
    path.resolve(__pdfDirname, '..', '..', 'assets', 'logos', `logo-${cityKey}-color.svg`),
    path.resolve(__pdfDirname, '..', '..', 'assets', 'logos', `logo-${cityKey}.svg`),
    path.resolve(__pdfDirname, '..', '..', '..', 'src', 'assets', 'logos', `logo-${cityKey}-color.svg`),
    path.resolve(__pdfDirname, '..', '..', '..', 'src', 'assets', 'logos', `logo-${cityKey}.svg`),
    path.join(process.cwd(), 'src', 'assets', 'logos', `logo-${cityKey}-color.svg`),
    path.join(process.cwd(), 'src', 'assets', 'logos', `logo-${cityKey}.svg`),
    path.join(process.cwd(), 'dist', 'assets', 'logos', `logo-${cityKey}.svg`),
    path.join(process.cwd(), 'public', `logo-${cityKey}.svg`),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      try {
        const svgContent = fs.readFileSync(p, 'utf8');
        const resvg = new Resvg(svgContent, { fitTo: { mode: 'height', value: 300 } });
        const pngBuf = Buffer.from(resvg.render().asPng());
        logoPngCache.set(cityKey, pngBuf);
        return pngBuf;
      } catch (err) {
        console.error(`Error rasterizing SVG logo for ${cityKey}:`, err);
      }
    }
  }
  return null;
}

export function parseTicketDateTime(
  cityKey: string,
  sessionTitle: string,
  rawDateStr?: string,
  rawTimeStr?: string
): {
  dayName: string;
  day: string;
  month: string;
  year: string;
  timeStr: string;
} {
  const titleLower = sessionTitle.toLowerCase();
  let dayName = '';
  let day = '';
  let month = '';
  let year = '2027';
  const cleanRawTime = (rawTimeStr || '').trim();
  let timeStr = (cleanRawTime && !/^tijd volgt$/i.test(cleanRawTime) && !/^n\.?v\.?t\.?$/i.test(cleanRawTime))
    ? cleanRawTime.replace(/–/g, '-')
    : '';

  // 1. If explicit dateStr is provided, parse it
  if (rawDateStr && rawDateStr.trim() && rawDateStr !== 'Festivaldag') {
    const dLower = rawDateStr.toLowerCase();

    // Check multi-day range first (e.g. "12-14 nov 2027" or "2-4 okt 2026")
    const rangeMatch = rawDateStr.match(/\b(\d{1,2}\s*[-–]\s*\d{1,2})\s*(?:okt|oct|nov|dec|jan|feb|mrt|mar|apr|mei|may|jun|jul|aug|sep)/i);
    if (rangeMatch) {
      day = rangeMatch[1].replace(/\s+/g, '');
      dayName = 'VR - ZO';
    } else {
      // Day name
      if (dLower.includes('vrijdag')) dayName = 'VRIJDAG';
      else if (dLower.includes('zaterdag')) dayName = 'ZATERDAG';
      else if (dLower.includes('zondag')) dayName = 'ZONDAG';

      // Day number (e.g. "3" or "03" or "4" or "14")
      const monthDayMatch = rawDateStr.match(/\b([0-3]?\d)\s*(?:okt|oct|nov|dec|jan|feb|mrt|mar|apr|mei|may|jun|jul|aug|sep)/i);
      if (monthDayMatch) {
        day = monthDayMatch[1].padStart(2, '0');
      } else {
        const isoMatch = rawDateStr.match(/\d{4}-\d{2}-([0-3]\d)/);
        if (isoMatch) {
          day = isoMatch[1];
        } else {
          const anyDayMatch = rawDateStr.match(/\b([0-3]?\d)\b/);
          if (anyDayMatch) {
            day = anyDayMatch[1].padStart(2, '0');
          }
        }
      }
    }

    // Month
    if (dLower.includes('okt') || dLower.includes('oct')) month = 'OKT';
    else if (dLower.includes('nov')) month = 'NOV';
    else if (dLower.includes('jan')) month = 'JAN';

    // Year
    const yearMatch = rawDateStr.match(/\b(202\d)\b/);
    if (yearMatch) {
      year = yearMatch[1];
    }
  }

  // 2. City specific fallbacks ONLY when day, month, dayName or timeStr are not provided
  if (cityKey === 'gent') {
    month = month || 'OKT';
    year = year || '2027';

    if (!dayName) {
      if (titleLower.includes('vrijdag')) dayName = 'VRIJDAG';
      else if (titleLower.includes('zaterdag')) dayName = 'ZATERDAG';
      else if (titleLower.includes('zondag')) dayName = 'ZONDAG';
      else if (titleLower.includes('botteling')) dayName = 'VR - ZA';
      else if (titleLower.includes('jura') || titleLower.includes('laphroaig') || titleLower.includes('belgian owl') || titleLower.includes('suntory')) {
        dayName = 'ZONDAG';
      } else if (titleLower.includes('rondleiding') || titleLower.includes('dada')) {
        dayName = titleLower.includes('vrijdag') ? 'VRIJDAG' : 'ZATERDAG';
      } else {
        dayName = 'ZATERDAG';
      }
    }

    if (!day) {
      if (dayName === 'VR - ZA' || dayName === 'VR - ZO') day = '1-2';
      else if (dayName === 'VRIJDAG') day = '01';
      else if (dayName === 'ZATERDAG') day = '02';
      else if (dayName === 'ZONDAG') day = '03';
      else day = '01';
    }

    if (!timeStr) {
      if (titleLower.includes('fuji')) timeStr = '21:00 - 21:45 UUR';
      else if (titleLower.includes('jura')) timeStr = '12:15 - 13:00 UUR';
      else if (titleLower.includes('laphroaig')) timeStr = '13:30 - 14:15 UUR';
      else if (titleLower.includes('cvh')) timeStr = '12:15 - 13:00 UUR';
      else if (titleLower.includes('fettercairn')) timeStr = '15:00 - 15:45 UUR';
      else if (titleLower.includes('bowmore')) timeStr = '19:30 - 20:15 UUR';
      else if (titleLower.includes('bulleit')) timeStr = '16:15 - 17:00 UUR';
      else if (titleLower.includes('belgian owl')) timeStr = '13:30 - 14:15 UUR';
      else if (titleLower.includes('suntory') || titleLower.includes('glenfiddich') || titleLower.includes('balvenie')) timeStr = '15:00 - 15:45 UUR';
      else if (titleLower.includes('boot') || titleLower.includes('bootje')) timeStr = '12:00 - 13:00 UUR';
      else if (titleLower.includes('rondleiding')) timeStr = (dayName === 'VRIJDAG') ? '18:00 - 19:30 UUR' : '11:00 - 12:30 UUR';
      else if (titleLower.includes('dada chapel') || titleLower.includes('dada')) timeStr = (dayName === 'VRIJDAG') ? '20:00 - 20:45 UUR' : '13:45 - 14:30 UUR';
      else if (titleLower.includes('botteling')) timeStr = titleLower.includes('verzend') ? 'VERZENDING PER POST' : 'AFHALEN TIJDENS FESTIVAL';
      else if (dayName === 'ZATERDAG') timeStr = titleLower.includes('avond') ? '19:00 - 23:00 UUR' : '13:00 - 17:00 UUR';
      else if (dayName === 'ZONDAG') timeStr = '13:00 - 17:00 UUR';
      else timeStr = '19:00 - 23:00 UUR';
    }
  } else if (cityKey === 'denhaag') {
    month = month || 'NOV';
    year = year || '2027';
    if (titleLower.includes('botteling') || titleLower.includes('munt') || titleLower.includes('glencairn')) {
      if (!dayName) dayName = 'VR - ZO';
      if (!day || day === '14') day = '12-14';
    }
    if (!dayName) {
      if (titleLower.includes('zaterdag')) dayName = 'ZATERDAG';
      else if (titleLower.includes('zondag')) dayName = 'ZONDAG';
      else dayName = 'VRIJDAG';
    }
    if (!day) {
      if (dayName === 'VR - ZO') day = '12-14';
      else if (dayName === 'VRIJDAG') day = '12';
      else if (dayName === 'ZATERDAG') day = '13';
      else if (dayName === 'ZONDAG') day = '14';
    }
    if (!timeStr) {
      if (titleLower.includes('botteling')) timeStr = titleLower.includes('verzend') ? 'VERZENDING PER POST' : 'AFHALEN TIJDENS FESTIVAL';
      else if (titleLower.includes('munt') || titleLower.includes('glencairn')) timeStr = 'AFHALEN TIJDENS FESTIVAL';
      else if (dayName === 'ZATERDAG') timeStr = titleLower.includes('avond') ? '19:00 - 23:00 UUR' : '13:00 - 17:00 UUR';
      else if (dayName === 'ZONDAG') timeStr = '13:00 - 17:00 UUR';
      else timeStr = titleLower.includes('vip') || titleLower.includes('middag') ? '13:00 - 17:00 UUR' : '19:00 - 23:00 UUR';
    }
  } else if (cityKey === 'amsterdam') {
    month = month || 'JAN';
    year = year || '2027';
    if (!dayName) dayName = 'ZATERDAG';
    if (!day) day = '16';
    if (!timeStr) {
      if (titleLower.includes('botteling') || titleLower.includes('kilchoman') || titleLower.includes('glen scotia')) {
        timeStr = titleLower.includes('verzend') ? 'VERZENDING PER POST' : 'AFHALEN TIJDENS FESTIVAL';
      } else {
        timeStr = titleLower.includes('avond') ? '19:00 - 23:00 UUR' : '13:00 - 17:00 UUR';
      }
    }
  }

  // Fallback defaults
  dayName = dayName || 'VRIJDAG';
  day = day || (cityKey === 'denhaag' ? '12' : cityKey === 'amsterdam' ? '16' : '01');
  month = month || (cityKey === 'denhaag' ? 'NOV' : cityKey === 'amsterdam' ? 'JAN' : 'OKT');
  if (!timeStr) timeStr = '13:00 - 17:00 UUR';
  const upperTime = timeStr.toUpperCase();
  if (timeStr.toLowerCase().endsWith(' uur')) {
    timeStr = timeStr.slice(0, -4).trim() + ' UUR';
  } else if (
    !upperTime.includes('UUR') &&
    !upperTime.includes('DAG') &&
    !upperTime.includes('AFHALEN') &&
    !upperTime.includes('VERZEND') &&
    !upperTime.includes('POST') &&
    !upperTime.includes('FESTIVAL')
  ) {
    timeStr += ' UUR';
  }

  return { dayName, day, month, year, timeStr };
}

/**
 * Renders the legacy white 2-column FooEvents A4 ticket PDF for existing Whisky Fest Amsterdam customers
 * (imported #WP-* orders / 10-digit FooEvents ticket codes), completely independent of WordPress.
 */
async function generateLegacyFooEventsPdf(options: TicketPdfOptions): Promise<Uint8Array> {
  const cleanTicketCode = (options.ticketCode || '').replace(/^#+/, '').trim();
  const attendeeName = (options.attendeeName || 'Bezoeker').trim();
  const sessionLower = (options.sessionTitle || '').toLowerCase();
  const isAvond = sessionLower.includes('avond');
  const isGenodigden = sessionLower.includes('genodigd') || sessionLower.includes('gehele dag');
  const ticketStatus = options.ticketStatus || 'valid';

  const legacyTitleLine1 = 'Entreeticket WhiskyFest 16';
  const legacyTitleLine2 = isGenodigden
    ? 'januari'
    : isAvond
    ? 'januari avond'
    : 'januari middag';

  const timeLine = isGenodigden
    ? 'januari 16, 2027   13:00 CET -'
    : isAvond
    ? 'januari 16, 2027   19:00 CET -'
    : 'januari 16, 2027   13:00 CET -';
  const timeLine2 = isGenodigden
    ? '23:00 CET'
    : isAvond
    ? '23:00 CET'
    : '17:00 CET';

  // Generate raw FooEvents QR code (exact 10-digit ticket number, matching original mailbox PDF)
  const qrDataUrl = await generateRawQrPngDataUrl(cleanTicketCode, 400);
  const qrBytes = Buffer.from(qrDataUrl.split(',')[1], 'base64');

  const tileBase64 = isAvond
    ? FOOEVENTS_AMSTERDAM_AVOND_PNG_BASE64
    : FOOEVENTS_AMSTERDAM_MIDDAG_PNG_BASE64;
  const tileBytes = Buffer.from(tileBase64, 'base64');

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const qrImage = await pdfDoc.embedPng(qrBytes);
  const tileImage = await pdfDoc.embedPng(tileBytes);

  const colorWhite = rgb(1, 1, 1);
  const colorBlack = rgb(0.11, 0.11, 0.11);
  const colorMuted = rgb(0.45, 0.45, 0.45);
  const colorDivider = rgb(0.92, 0.92, 0.92);
  const colorGreen = rgb(0.19, 0.72, 0.42);
  const colorRed = rgb(0.76, 0.11, 0.15);

  // Pure white A4 background
  page.drawRectangle({ x: 0, y: 0, width, height, color: colorWhite });

  // Left column: Blue WhiskyFest tile + QR code + 10-digit code
  const leftColCenterX = 112;
  const tileSize = 114;
  const tileY = height - 158;
  page.drawImage(tileImage, {
    x: leftColCenterX - tileSize / 2,
    y: tileY,
    width: tileSize,
    height: tileSize,
  });

  const qrSize = 116;
  const qrY = tileY - 146;
  page.drawImage(qrImage, {
    x: leftColCenterX - qrSize / 2,
    y: qrY,
    width: qrSize,
    height: qrSize,
  });

  const codeW = fontRegular.widthOfTextAtSize(cleanTicketCode, 11);
  page.drawText(cleanTicketCode, {
    x: leftColCenterX - codeW / 2,
    y: qrY - 22,
    size: 11,
    font: fontRegular,
    color: colorBlack,
  });

  // Subtle vertical divider between left and right columns
  const dividerX = 216;
  page.drawLine({
    start: { x: dividerX, y: height - 42 },
    end: { x: dividerX, y: qrY - 36 },
    thickness: 0.75,
    color: colorDivider,
  });

  // Right column: Event title, date/time, venue, instructions, ticket info
  const rightX = 242;
  let curY = height - 58;

  page.drawText(legacyTitleLine1, {
    x: rightX,
    y: curY,
    size: 15.5,
    font: fontRegular,
    color: colorBlack,
  });
  curY -= 21;
  page.drawText(legacyTitleLine2, {
    x: rightX,
    y: curY,
    size: 15.5,
    font: fontRegular,
    color: colorBlack,
  });

  curY -= 36;
  page.drawText(timeLine, {
    x: rightX,
    y: curY,
    size: 10.5,
    font: fontBold,
    color: colorBlack,
  });
  curY -= 16;
  page.drawText(timeLine2, {
    x: rightX,
    y: curY,
    size: 10.5,
    font: fontBold,
    color: colorBlack,
  });

  curY -= 18;
  const drawLabelValue = (label: string, value: string, y: number) => {
    page.drawText(label, { x: rightX, y, size: 10.5, font: fontBold, color: colorBlack });
    const lw = fontBold.widthOfTextAtSize(label, 10.5);
    page.drawText(value, { x: rightX + lw + 3, y, size: 10.5, font: fontRegular, color: colorBlack });
  };

  drawLabelValue('Locatie:', 'De Hallen Amsterdam', curY);
  curY -= 16;
  drawLabelValue('Instructies:', 'Hannie Dankbaarpassage', curY);
  curY -= 16;
  page.drawText('47, 1053 RT Amsterdam', {
    x: rightX,
    y: curY,
    size: 10.5,
    font: fontRegular,
    color: colorBlack,
  });

  curY -= 34;
  drawLabelValue('Ticketnummer:', cleanTicketCode, curY);
  curY -= 18;
  drawLabelValue('Ticket Houder:', attendeeName, curY);

  // Action / status bar matching original green "Voeg toe aan agenda" pill (or red GEANNULEERD badge)
  const pillY = curY - 56;
  const pillW = 208;
  const pillH = 29;
  const isCancelled = ticketStatus === 'cancelled' || ticketStatus === 'swapped';
  page.drawRectangle({
    x: rightX,
    y: pillY,
    width: pillW,
    height: pillH,
    color: isCancelled ? colorRed : colorGreen,
  });
  const pillLabel = isCancelled
    ? ticketStatus === 'swapped'
      ? 'TICKET OMGERUILD'
      : 'TICKET GEANNULEERD'
    : 'Voeg toe aan agenda';
  const pillLabelW = fontRegular.widthOfTextAtSize(pillLabel, 11);
  page.drawText(pillLabel, {
    x: rightX + (pillW - pillLabelW) / 2,
    y: pillY + 10,
    size: 11,
    font: isCancelled ? fontBold : fontRegular,
    color: colorWhite,
  });

  // Bottom horizontal divider + centered original Dutch instruction text
  const footerLineY = qrY - 46;
  page.drawLine({
    start: { x: 28, y: footerLineY },
    end: { x: width - 145, y: footerLineY },
    thickness: 0.75,
    color: colorDivider,
  });

  const foot1 = 'Dit zijn de entree tickets. Druk ze af en neem ze mee. Of houd de code gereed op uw';
  const foot2 = 'telefoon.';
  const footCenterX = (28 + (width - 145)) / 2;
  page.drawText(foot1, {
    x: footCenterX - fontRegular.widthOfTextAtSize(foot1, 9.5) / 2,
    y: footerLineY - 24,
    size: 9.5,
    font: fontRegular,
    color: colorMuted,
  });
  page.drawText(foot2, {
    x: footCenterX - fontRegular.widthOfTextAtSize(foot2, 9.5) / 2,
    y: footerLineY - 38,
    size: 9.5,
    font: fontRegular,
    color: colorMuted,
  });

  return await pdfDoc.save();
}

export async function generateTicketPdf(options: TicketPdfOptions): Promise<Uint8Array> {
  const {
    attendeeName = 'Deon Draijer',
    cityName = 'gent',
    sessionTitle = 'VIP SESSIE \u2014 VRIJDAG',
    dateStr,
    timeStr: initialTimeStr,
    itemNumber = '1/1',
    ticketStatus = 'valid',
  } = options;

  // Sanitize order number and ticket code to avoid double ##
  const cleanOrderNumber = (options.orderNumber || 'WF1861').replace(/^#+/, '').trim();
  const cleanTicketCode = (options.ticketCode || 'WF-2026-84387-1').replace(/^#+/, '').trim();
  const formattedTicketCode = `#${cleanTicketCode}`;

  // Resolve specific festival branding
  const cityKey = cityName.toLowerCase().includes('gent')
    ? 'gent'
    : cityName.toLowerCase().includes('amsterdam')
    ? 'amsterdam'
    : 'denhaag';

  // Existing Amsterdam customers (imported from WordPress/FooEvents) get the original FooEvents PDF design
  if (isLegacyFooEventsTicket(cityKey, cleanOrderNumber, cleanTicketCode)) {
    return await generateLegacyFooEventsPdf(options);
  }

  const theme = FESTIVAL_THEMES[cityKey];

  // Resolve dates & times per festival and session (with support for explicit dateStr or catalog session)
  const dt = parseTicketDateTime(cityKey, sessionTitle, dateStr, initialTimeStr);
  const month = dt.month;
  const day = dt.day;
  const dayName = dt.dayName;
  const year = dt.year;
  const timeStr = dt.timeStr;

  // Generate high-resolution cryptographic HMAC QR code PNG
  const qrDataUrl = await generateQrPngDataUrl({
    ticketCode: formattedTicketCode,
    cityName: cityKey,
    sessionTitle,
    attendeeName,
  }, 400);

  const qrBase64 = qrDataUrl.split(',')[1];
  const qrBytes = Buffer.from(qrBase64, 'base64');

  // Load official festival logo PNG
  const logoBytes = getFestivalLogoPng(cityKey);

  // Create PDF Document (Single Portrait A4: 595.28 x 841.89 pt)
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();

  // Fonts
  const fontHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontHelveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontHelveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontTimesBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);

  // Embed QR Image
  const qrImage = await pdfDoc.embedPng(qrBytes);

  // Embed Logo Image if available
  let logoImage = null;
  if (logoBytes) {
    try {
      logoImage = await pdfDoc.embedPng(logoBytes);
    } catch (e) {
      console.warn('Could not embed logo image:', e);
    }
  }

  // Brand Color Tokens
  const colorPrimary = hexToRgb(theme.colors.primary);
  const colorCharcoal = hexToRgb(theme.colors.charcoal);
  const colorMuted = hexToRgb(theme.colors.muted);
  const colorParchment = hexToRgb(theme.colors.parchment);
  const colorWhite = hexToRgb(theme.colors.cardBg);
  const colorRecessedBg = hexToRgb(theme.colors.recessedBg);
  const colorRecessedBorder = hexToRgb(theme.colors.recessedBorder);
  const colorPillBg = hexToRgb(theme.colors.pillBg);
  const colorPillBorder = hexToRgb(theme.colors.pillBorder);
  const colorGold = hexToRgb(theme.colors.accent);

  // 1. FULL PAGE BACKGROUND: Warm Vintage Cotton Paper (#FAF7F2)
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height,
    color: colorParchment,
  });

  // Page Margins: 30 pt left and right gives 535.28 pt usable width
  const marginX = 30;
  const contentW = width - marginX * 2; // 535.28 pt

  // =========================================================================
  // 2. TOP FESTIVAL HEADER CARD: Crisp, Official, No Promo Fluff
  // =========================================================================
  const headerH = 56;
  const headerX = marginX;
  const headerY = height - 28 - headerH; // 841.89 - 28 - 56 = 757.89 pt

  // Hard Tactile Drop Shadow (3px offset)
  page.drawRectangle({
    x: headerX + 3,
    y: headerY - 3,
    width: contentW,
    height: headerH,
    color: colorCharcoal,
  });

  // Festival Color Card Surface with 2px solid Charcoal Border
  page.drawRectangle({
    x: headerX,
    y: headerY,
    width: contentW,
    height: headerH,
    color: colorPrimary,
    borderColor: colorCharcoal,
    borderWidth: 2,
  });

  // Left: Official Circular Full-Color Logo with Overlap Effect (Den Haag tactile badge / website style)
  let textStartX = headerX + 16;
  if (logoImage) {
    const logoDisplayH = 62;
    const logoDisplayW = (logoImage.width / logoImage.height) * logoDisplayH;
    const logoX = headerX + 12;
    const logoY = headerY - 6; // Subtle bottom overlap without clipping the top border
    page.drawImage(logoImage, {
      x: logoX,
      y: logoY,
      width: logoDisplayW,
      height: logoDisplayH,
    });
    // Shift banner text comfortably to the right so it never collides with the badge
    textStartX = logoX + logoDisplayW + 14;
  }

  // Festival Title (10 pt bold)
  page.drawText(theme.name.toUpperCase(), {
    x: textStartX,
    y: headerY + 31,
    size: 10,
    font: fontHelveticaBold,
    color: colorWhite,
  });

  // Festival Metadata Subtitle (8 pt)
  page.drawText(`${theme.edition}  \u2022  ${theme.venue}  \u2022  ${theme.datesShort}`, {
    x: textStartX,
    y: headerY + 15,
    size: 8,
    font: fontHelvetica,
    color: colorParchment,
  });

  // Right Side: Order Number (10 pt bold) & Status (8 pt)
  const orderRefText = `BESTELLING #${cleanOrderNumber}`;
  const orderRefW = fontHelveticaBold.widthOfTextAtSize(orderRefText, 10);
  page.drawText(orderRefText, {
    x: headerX + contentW - 16 - orderRefW,
    y: headerY + 31,
    size: 10,
    font: fontHelveticaBold,
    color: colorWhite,
  });

  const ticketCountText = `Officieel Toegangsbewijs  \u2022  Volgnr. ${itemNumber}`;
  const ticketCountW = fontHelvetica.widthOfTextAtSize(ticketCountText, 8);
  page.drawText(ticketCountText, {
    x: headerX + contentW - 16 - ticketCountW,
    y: headerY + 15,
    size: 8,
    font: fontHelvetica,
    color: colorParchment,
  });

  // =========================================================================
  // 3. MAIN TICKET CARD: Layout met QR in het Midden Boven
  // =========================================================================
  const cardW = contentW;
  const cardH = 348;
  const cardX = marginX;
  const cardY = headerY - 14 - cardH; // 757.89 - 14 - 348 = 395.89 pt

  // Hard Tactile Drop Shadow (4px offset)
  page.drawRectangle({
    x: cardX + 4,
    y: cardY - 4,
    width: cardW,
    height: cardH,
    color: colorCharcoal,
  });

  // Main Card Body (Pure White, 2px solid black border)
  page.drawRectangle({
    x: cardX,
    y: cardY,
    width: cardW,
    height: cardH,
    color: colorWhite,
    borderColor: colorCharcoal,
    borderWidth: 2,
  });

  // --- STUB AREA (Top section of ticket card: QR in het midden boven, height 160 pt) ---
  const stubH = 160;
  const stubY = cardY + cardH - stubH; // 583.89 pt

  // Stub Background (#FAF7F2 vintage paper)
  page.drawRectangle({
    x: cardX + 2,
    y: stubY,
    width: cardW - 4,
    height: stubH - 2,
    color: colorParchment,
  });

  // Perforated horizontal dashed line (2px dashed #1D1C1A)
  for (let x = cardX + 8; x < cardX + cardW - 8; x += 9) {
    page.drawLine({
      start: { x, y: stubY },
      end: { x: x + 5, y: stubY },
      thickness: 1.75,
      color: colorCharcoal,
    });
  }

  // Label: CONTROLE STUB (8 pt bold)
  const labelStub = 'CONTROLE STUB';
  const labelStubW = fontHelveticaBold.widthOfTextAtSize(labelStub, 8);
  page.drawText(labelStub, {
    x: cardX + (cardW - labelStubW) / 2,
    y: cardY + cardH - 18,
    size: 8,
    font: fontHelveticaBold,
    color: colorMuted,
  });

  // QR Code Box (White with 1.5px solid border and 2px drop shadow, centered)
  const qrBoxSize = 98;
  const qrBoxX = cardX + (cardW - qrBoxSize) / 2;
  const qrBoxY = cardY + cardH - 122;

  page.drawRectangle({
    x: qrBoxX + 2,
    y: qrBoxY - 2,
    width: qrBoxSize,
    height: qrBoxSize,
    color: colorCharcoal,
  });

  page.drawRectangle({
    x: qrBoxX,
    y: qrBoxY,
    width: qrBoxSize,
    height: qrBoxSize,
    color: colorWhite,
    borderColor: colorCharcoal,
    borderWidth: 1.5,
  });

  // Centered QR Code
  const qrImgSize = 88;
  page.drawImage(qrImage, {
    x: qrBoxX + (qrBoxSize - qrImgSize) / 2,
    y: qrBoxY + (qrBoxSize - qrImgSize) / 2,
    width: qrImgSize,
    height: qrImgSize,
  });

  const isCancelled = ticketStatus === 'cancelled';
  const isSwapped = ticketStatus === 'swapped';

  if (isCancelled) {
    // Red translucent box overlay on QR code with red X
    page.drawRectangle({
      x: qrBoxX,
      y: qrBoxY,
      width: qrBoxSize,
      height: qrBoxSize,
      color: rgb(0.9, 0.2, 0.2),
      opacity: 0.25,
    });
    page.drawLine({
      start: { x: qrBoxX + 12, y: qrBoxY + 12 },
      end: { x: qrBoxX + qrBoxSize - 12, y: qrBoxY + qrBoxSize - 12 },
      thickness: 3,
      color: rgb(0.8, 0.1, 0.1),
    });
    page.drawLine({
      start: { x: qrBoxX + 12, y: qrBoxY + qrBoxSize - 12 },
      end: { x: qrBoxX + qrBoxSize - 12, y: qrBoxY + 12 },
      thickness: 3,
      color: rgb(0.8, 0.1, 0.1),
    });
  }

  // Label: SCAN BIJ DE DEUR or status alert
  const labelScan = isCancelled ? 'NIET GELDIG (GEANNULEERD)' : isSwapped ? 'VERVALLEN (OMGERUILD)' : 'SCAN BIJ DE DEUR';
  const labelScanColor = isCancelled ? rgb(0.8, 0.1, 0.1) : isSwapped ? rgb(0.7, 0.4, 0.05) : colorPrimary;
  const labelScanW = fontHelveticaBold.widthOfTextAtSize(labelScan, 10);
  page.drawText(labelScan, {
    x: cardX + (cardW - labelScanW) / 2,
    y: cardY + cardH - 138,
    size: 10,
    font: fontHelveticaBold,
    color: labelScanColor,
  });

  // Formatted Ticket Code in Charcoal (10 pt bold)
  const formattedCode = formattedTicketCode;
  const codeW = fontHelveticaBold.widthOfTextAtSize(formattedCode, 10);
  page.drawText(formattedCode, {
    x: cardX + (cardW - codeW) / 2,
    y: cardY + cardH - 152,
    size: 10,
    font: fontHelveticaBold,
    color: isCancelled ? rgb(0.7, 0.2, 0.2) : colorCharcoal,
  });

  // --- DETAILS AREA (Bottom section of ticket card, height 188 pt) ---

  // Subdued Watermark (GWF) in HelveticaBold with 3.5% opacity
  page.drawText(theme.watermark, {
    x: cardX + cardW - 120,
    y: cardY + 24,
    size: 70,
    font: fontHelveticaBold,
    color: colorPrimary,
    opacity: 0.035,
  });

  // 1. Date Badge & Org Info Row
  const dateBadgeSize = 42;
  const dateBadgeX = cardX + 20;
  const dateBadgeY = stubY - 52; // 531.89 pt

  page.drawRectangle({
    x: dateBadgeX,
    y: dateBadgeY,
    width: dateBadgeSize,
    height: dateBadgeSize,
    color: colorCharcoal,
    borderColor: colorCharcoal,
    borderWidth: 1.5,
  });

  // Month (Gold, 8 pt bold)
  const monthText = month.toUpperCase();
  const monthW = fontHelveticaBold.widthOfTextAtSize(monthText, 8);
  page.drawText(monthText, {
    x: dateBadgeX + (dateBadgeSize - monthW) / 2,
    y: dateBadgeY + dateBadgeSize - 13,
    size: 8,
    font: fontHelveticaBold,
    color: colorGold,
  });

  // Day (White, 16 pt HelveticaBold - 100% sans-serif!)
  const dayW = fontHelveticaBold.widthOfTextAtSize(day, 16);
  page.drawText(day, {
    x: dateBadgeX + (dateBadgeSize - dayW) / 2,
    y: dateBadgeY + 7,
    size: 16,
    font: fontHelveticaBold,
    color: colorWhite,
  });

  // Org Info next to badge
  const orgX = dateBadgeX + dateBadgeSize + 12;
  page.drawText(`${theme.established}  \u2022  ${theme.edition.toUpperCase()}`, {
    x: orgX,
    y: dateBadgeY + dateBadgeSize - 11,
    size: 8,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  // Festival Name (10 pt HelveticaBold)
  page.drawText(theme.name, {
    x: orgX,
    y: dateBadgeY + dateBadgeSize - 24,
    size: 10,
    font: fontHelveticaBold,
    color: colorCharcoal,
  });

  // Venue location (8 pt)
  page.drawText(`${theme.venue}  \u2022  ${theme.address}`, {
    x: orgX,
    y: dateBadgeY + dateBadgeSize - 37,
    size: 8,
    font: fontHelvetica,
    color: colorMuted,
  });

  // Status Pill Badge (Top right of session row)
  const pillW = isCancelled ? 124 : isSwapped ? 154 : 146;
  const pillH = 22;
  const pillX = cardX + cardW - 20 - pillW;
  const pillY = dateBadgeY + dateBadgeSize - 22;

  const pillBgColor = isCancelled
    ? rgb(0.99, 0.92, 0.92)
    : isSwapped
    ? rgb(0.99, 0.96, 0.82)
    : colorPillBg;
  const pillBorderCol = isCancelled
    ? rgb(0.95, 0.65, 0.65)
    : isSwapped
    ? rgb(0.98, 0.82, 0.35)
    : colorPillBorder;
  const pillTextCol = isCancelled
    ? rgb(0.75, 0.12, 0.12)
    : isSwapped
    ? rgb(0.58, 0.28, 0.05)
    : colorPrimary;

  page.drawRectangle({
    x: pillX,
    y: pillY,
    width: pillW,
    height: pillH,
    color: pillBgColor,
    borderColor: pillBorderCol,
    borderWidth: 1,
  });

  if (isCancelled) {
    // Vector X
    page.drawLine({
      start: { x: pillX + 11, y: pillY + 14 },
      end: { x: pillX + 17, y: pillY + 8 },
      thickness: 1.5,
      color: pillTextCol,
    });
    page.drawLine({
      start: { x: pillX + 11, y: pillY + 8 },
      end: { x: pillX + 17, y: pillY + 14 },
      thickness: 1.5,
      color: pillTextCol,
    });
    page.drawText('GEANNULEERD', {
      x: pillX + 24,
      y: pillY + 7,
      size: 8,
      font: fontHelveticaBold,
      color: pillTextCol,
    });
  } else if (isSwapped) {
    page.drawText('VERVALLEN (OMGERUILD)', {
      x: pillX + 12,
      y: pillY + 7,
      size: 8,
      font: fontHelveticaBold,
      color: pillTextCol,
    });
  } else {
    // Vector checkmark inside status pill
    page.drawLine({
      start: { x: pillX + 11, y: pillY + 10 },
      end: { x: pillX + 14, y: pillY + 7 },
      thickness: 1.5,
      color: colorPrimary,
    });
    page.drawLine({
      start: { x: pillX + 14, y: pillY + 7 },
      end: { x: pillX + 19, y: pillY + 15 },
      thickness: 1.5,
      color: colorPrimary,
    });

    page.drawText('GELDIG TOEGANGSBEWIJS', {
      x: pillX + 25,
      y: pillY + 7,
      size: 8,
      font: fontHelveticaBold,
      color: colorPrimary,
    });
  }

  // 2. Divider line between Org and Session
  const dividerY = dateBadgeY - 10;
  for (let x = cardX + 18; x < cardX + cardW - 18; x += 6) {
    page.drawLine({
      start: { x, y: dividerY },
      end: { x: x + 2.5, y: dividerY },
      thickness: 1,
      color: colorRecessedBorder,
    });
  }

  // 3. Session Title (auto-scaled down from 16 pt if very long so it never overflows the card)
  const sessionY = dividerY - 19;
  const upperSessionTitle = sessionTitle.toUpperCase();
  let sessionFontSize = 16;
  const maxTitleWidth = cardW - 40;
  while (sessionFontSize > 9.5 && fontHelveticaBold.widthOfTextAtSize(upperSessionTitle, sessionFontSize) > maxTitleWidth) {
    sessionFontSize -= 0.5;
  }
  page.drawText(upperSessionTitle, {
    x: cardX + 20,
    y: sessionY,
    size: sessionFontSize,
    font: fontHelveticaBold,
    color: colorCharcoal,
  });

  // Schedule subtitle (10 pt HelveticaBold)
  const scheduleY = sessionY - 14;
  page.drawText(`${dayName} ${day} ${month} ${year}  \u2022  ${timeStr.toUpperCase()}`, {
    x: cardX + 20,
    y: scheduleY,
    size: 10,
    font: fontHelveticaBold,
    color: colorPrimary,
  });

  // 4. Recessed 3-Column Metadata Box (.ticket-meta-trio)
  const metaBoxY = cardY + 28;
  const metaBoxH = 44;
  const metaBoxW = cardW - 40;
  const metaBoxX = cardX + 20;

  page.drawRectangle({
    x: metaBoxX,
    y: metaBoxY,
    width: metaBoxW,
    height: metaBoxH,
    color: colorRecessedBg,
    borderColor: colorRecessedBorder,
    borderWidth: 1,
  });

  // Column 1: Kaarthouder (Label: 8 pt, Value: 10 pt)
  const meta1X = metaBoxX + 14;
  page.drawText('KAARTHOUDER', { x: meta1X, y: metaBoxY + 27, size: 8, font: fontHelveticaBold, color: colorMuted });
  page.drawText(attendeeName, { x: meta1X, y: metaBoxY + 11, size: 10, font: fontHelveticaBold, color: colorCharcoal });

  // Column 2: Locatie (Label: 8 pt, Value: 10 pt)
  const meta2X = metaBoxX + 175;
  page.drawText('LOCATIE', { x: meta2X, y: metaBoxY + 27, size: 8, font: fontHelveticaBold, color: colorMuted });
  page.drawText(theme.venue, { x: meta2X, y: metaBoxY + 11, size: 10, font: fontHelveticaBold, color: colorCharcoal });

  // Column 3: Ticket Code (Label: 8 pt, Value: 10 pt in Gent Royal Blue)
  const meta3X = metaBoxX + 345;
  page.drawText('TICKET CODE', { x: meta3X, y: metaBoxY + 27, size: 8, font: fontHelveticaBold, color: colorMuted });
  page.drawText(formattedCode, { x: meta3X, y: metaBoxY + 11, size: 10, font: fontHelveticaBold, color: colorPrimary });

  // 5. Disclaimer Text (8 pt)
  page.drawText('* Toegang uitsluitend voor personen van 18 jaar en ouder. Legitimatie verplicht bij de entree.', {
    x: cardX + 20,
    y: cardY + 11,
    size: 8,
    font: fontHelveticaOblique,
    color: colorMuted,
  });

  // =========================================================================
  // 4. PRAKTISCHE FESTIVALINFORMATIE (Geen vouwteksten, strak & symmetrisch)
  // =========================================================================
  const infoHeaderY = cardY - 20; // 375.89 pt

  page.drawText('PRAKTISCHE FESTIVALINFORMATIE', {
    x: marginX,
    y: infoHeaderY,
    size: 10,
    font: fontHelveticaBold,
    color: colorCharcoal,
  });

  const orderMetaStr = `Ticket ${itemNumber}  \u2022  Bestelling #${cleanOrderNumber}`;
  const orderMetaW = fontHelvetica.widthOfTextAtSize(orderMetaStr, 8);
  page.drawText(orderMetaStr, {
    x: width - marginX - orderMetaW,
    y: infoHeaderY,
    size: 8,
    font: fontHelvetica,
    color: colorMuted,
  });

  page.drawLine({
    start: { x: marginX, y: infoHeaderY - 6 },
    end: { x: width - marginX, y: infoHeaderY - 6 },
    thickness: 1,
    color: colorRecessedBorder,
  });

  // 2 Symmetrische Info Cards verdeeld over de volledige breedte (175 pt hoog)
  const colGap = 16;
  const colW = (contentW - colGap) / 2; // 259.64 pt
  const colH = 175;
  const colY = infoHeaderY - 14 - colH; // 181.89 pt

  function drawSymmetricCard(x: number, y: number, w: number, h: number) {
    page.drawRectangle({
      x: x + 3,
      y: y - 3,
      width: w,
      height: h,
      color: colorCharcoal,
    });
    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      color: colorWhite,
      borderColor: colorCharcoal,
      borderWidth: 2,
    });
  }

  const infoPillW = colW - 28;
  const infoPillH = 22;
  const infoPillY = colY + 12;

  // --- CARD 1: ADRES & PARKEREN ---
  const box1X = marginX;
  drawSymmetricCard(box1X, colY, colW, colH);

  page.drawText('ADRES & PARKEREN', { x: box1X + 14, y: colY + colH - 18, size: 10, font: fontHelveticaBold, color: colorCharcoal });
  page.drawLine({ start: { x: box1X + 14, y: colY + colH - 24 }, end: { x: box1X + colW - 14, y: colY + colH - 24 }, thickness: 0.75, color: colorRecessedBorder });

  page.drawText(theme.venue, { x: box1X + 14, y: colY + colH - 38, size: 8, font: fontHelveticaBold, color: colorCharcoal });
  page.drawText(
    `Adres:\n${theme.address}\n\nOpenbaar Vervoer:\n${theme.transit}\n\nParkeergelegenheid:\n${theme.parking}`,
    {
      x: box1X + 14,
      y: colY + colH - 52,
      size: 8,
      font: fontHelvetica,
      color: colorMuted,
      lineHeight: 11.5,
    }
  );

  page.drawRectangle({ x: box1X + 14, y: infoPillY, width: infoPillW, height: infoPillH, color: colorRecessedBg, borderColor: colorRecessedBorder, borderWidth: 1 });
  const pill1Text = theme.pillLocation;
  const pill1TextW = fontHelveticaBold.widthOfTextAtSize(pill1Text, 8);
  page.drawText(pill1Text, { x: box1X + 14 + (infoPillW - pill1TextW) / 2, y: infoPillY + 7, size: 8, font: fontHelveticaBold, color: colorPrimary });

  // --- CARD 2: SCHENKTIJDEN & REGELS ---
  const box2X = marginX + colW + colGap;
  drawSymmetricCard(box2X, colY, colW, colH);

  page.drawText('SCHENKTIJDEN & REGELS', { x: box2X + 14, y: colY + colH - 18, size: 10, font: fontHelveticaBold, color: colorCharcoal });
  page.drawLine({ start: { x: box2X + 14, y: colY + colH - 24 }, end: { x: box2X + colW - 14, y: colY + colH - 24 }, thickness: 0.75, color: colorRecessedBorder });

  page.drawText('Huisregels & Schenktijden', { x: box2X + 14, y: colY + colH - 38, size: 8, font: fontHelveticaBold, color: colorCharcoal });
  page.drawText(
    `Laatste Ronde:\n15 minuten voor het einde van de sessie\nstopt het inschenken van alle dranken.\n\nLegitimatie (Strikte NIX18 Controle):\nToegang uitsluitend voor 18 jaar en ouder.\nNeem een geldig legitimatiebewijs mee\n(paspoort, ID-kaart of rijbewijs).`,
    {
      x: box2X + 14,
      y: colY + colH - 52,
      size: 8,
      font: fontHelvetica,
      color: colorMuted,
      lineHeight: 11.5,
    }
  );

  page.drawRectangle({ x: box2X + 14, y: infoPillY, width: infoPillW, height: infoPillH, color: colorRecessedBg, borderColor: colorRecessedBorder, borderWidth: 1 });
  const pill2Text = 'NIX18 GECONTROLEERD  \u2022  TOEGANG 18+';
  const pill2TextW = fontHelveticaBold.widthOfTextAtSize(pill2Text, 8);
  page.drawText(pill2Text, { x: box2X + 14 + (infoPillW - pill2TextW) / 2, y: infoPillY + 7, size: 8, font: fontHelveticaBold, color: colorPrimary });

  // =========================================================================
  // 5. FOOTER
  // =========================================================================
  const footerLineY = colY - 16;
  page.drawLine({
    start: { x: marginX, y: footerLineY },
    end: { x: width - marginX, y: footerLineY },
    thickness: 1,
    color: colorRecessedBorder,
  });

  page.drawText('WHISKYTIX  \u2022  OFFICIEEL DIGITAAL TOEGANGSBEWIJS', {
    x: marginX,
    y: footerLineY - 14,
    size: 8,
    font: fontHelveticaBold,
    color: colorMuted,
  });

  const emailInfo = `Vragen over uw bestelling? Mail ${theme.email}`;
  const emailW = fontHelvetica.widthOfTextAtSize(emailInfo, 8);
  page.drawText(emailInfo, {
    x: width - marginX - emailW,
    y: footerLineY - 14,
    size: 8,
    font: fontHelvetica,
    color: colorMuted,
  });

  return await pdfDoc.save();
}

/**
 * Bundles multiple tickets into a single multi-page PDF document.
 * Each ticket retains its exact 1-on-1 A4 layout, rendered on its own separate page.
 */
export async function generateTicketsBundlePdf(tickets: TicketPdfOptions[]): Promise<Uint8Array> {
  if (!tickets || tickets.length === 0) {
    throw new Error('Geen tickets opgegeven voor bundel PDF');
  }

  const mergedPdf = await PDFDocument.create();

  for (const ticketOpts of tickets) {
    const singlePdfBytes = await generateTicketPdf(ticketOpts);
    const singleDoc = await PDFDocument.load(singlePdfBytes);
    const copiedPages = await mergedPdf.copyPages(singleDoc, singleDoc.getPageIndices());
    copiedPages.forEach((p) => mergedPdf.addPage(p));
  }

  return await mergedPdf.save();
}
