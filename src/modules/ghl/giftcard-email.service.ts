/**
 * Cadeaubon Transactionele E-mailservice via Leadfabriek CRM (LeadConnector API v2)
 * Ondersteunt twee duidelijke bezorgopties:
 * - deliveryMode === 'self': 1 mail naar koper met bevestiging, code en drukbare Cadeaubon-PDF.
 * - deliveryMode === 'recipient': 1 aankoopbevestiging naar koper (met kopie-link) + 1 feestelijke cadeau-mail naar ontvanger.
 */

import { StoredCoupon } from '../coupons/coupons.repository.js';

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_API_KEY = process.env.GHL_API_KEY || 'pit-150d6114-ac2c-4cf7-9d5c-ffc20499c790';
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || '1OZ9uxIBFoxwbheVC5iN';

interface CityBrandMeta {
  name: string;
  primary: string;
  dark: string;
  accentLight: string;
  fromEmail: string;
  fromName: string;
  websiteUrl: string;
  logoUrl: string;
  logoWidth: number;
  logoHeight: number;
}

const CITY_BRANDS: Record<string, CityBrandMeta> = {
  denhaag: {
    name: 'International Whisky Festival Den Haag',
    primary: '#006448',
    dark: '#004D37',
    accentLight: '#D1FAE5',
    fromEmail: 'info@whiskyfestival.nl',
    fromName: 'International Whisky Festival',
    websiteUrl: 'https://www.whiskyfestival.nl',
    logoUrl: 'https://www.whiskyfestival.nl/images/email/logo-wit-denhaag.png',
    logoWidth: 77,
    logoHeight: 84,
  },
  amsterdam: {
    name: 'Amsterdam Whisky Festival',
    primary: '#8C0223',
    dark: '#5E0117',
    accentLight: '#FCE7EC',
    fromEmail: 'info@whiskyfest.nl',
    fromName: 'Amsterdam Whisky Festival',
    websiteUrl: 'https://www.whiskyfest.nl',
    logoUrl: 'https://www.whiskyfest.nl/images/email/logo-wit-amsterdam.png',
    logoWidth: 56,
    logoHeight: 76,
  },
  gent: {
    name: 'Gents Whisky Festival',
    primary: '#1E3A8A',
    dark: '#172554',
    accentLight: '#DBEAFE',
    fromEmail: 'info@whiskyfestival.be',
    fromName: 'Gents Whisky Festival',
    websiteUrl: 'https://whiskyfestival.be',
    logoUrl: 'https://whiskyfestival.be/images/email/logo-wit-gent.png',
    logoWidth: 56,
    logoHeight: 76,
  },
};

function escapeHtml(raw?: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEur(cents: number): string {
  return `€\u00A0${(Math.max(0, cents) / 100).toFixed(2).replace('.', ',')}`;
}

function formatDateNl(raw?: string): string {
  if (!raw) return '2 jaar geldig';
  const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return raw;
}

function resolveBrand(festivalId?: string): CityBrandMeta {
  const s = (festivalId || '').toLowerCase();
  if (s.includes('amsterdam')) return CITY_BRANDS.amsterdam;
  if (s.includes('gent')) return CITY_BRANDS.gent;
  return CITY_BRANDS.denhaag;
}

function wrapEmailLayout(params: {
  brand: CityBrandMeta;
  preheader: string;
  kickerText: string;
  headerTitle: string;
  headerSub: string;
  bodyHtml: string;
}): string {
  const { brand, preheader, kickerText, headerTitle, headerSub, bodyHtml } = params;
  return `<!DOCTYPE html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeHtml(headerTitle)}</title>
  <style type="text/css">
    body { margin: 0; padding: 0; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    @media only screen and (min-width: 600px) {
      .em-outer { padding: 28px 16px 40px !important; }
      .em-header { padding: 30px 36px 26px !important; }
      .em-body { padding: 32px 36px 30px !important; }
      .em-footer { padding: 20px 36px !important; }
      .em-code { font-size: 22px !important; letter-spacing: 1.5px !important; }
      .em-amount { font-size: 38px !important; line-height: 44px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#F4F0EA;color:#1D1C1A;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
  <div style="display:none;font-size:1px;color:#F4F0EA;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F0EA;width:100%;">
    <tr>
      <td class="em-outer" align="center" style="padding:12px 8px 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#FFFFFF;border:1px solid #E2D9CC;border-radius:10px;overflow:hidden;">
          <tr>
            <td class="em-header" align="center" style="background-color:${brand.primary};padding:26px 20px 24px;border-bottom:3px solid #CAAC8E;text-align:center;">
              <img src="${brand.logoUrl}" alt="${escapeHtml(brand.name)}" width="${brand.logoWidth}" height="${brand.logoHeight}" style="display:block;margin:0 auto 14px;border:0;outline:none;text-decoration:none;height:${brand.logoHeight}px;width:${brand.logoWidth}px;" />
              <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;color:#E7D2B8;text-transform:uppercase;margin:0 0 6px;">
                ${escapeHtml(kickerText)}
              </div>
              <h1 style="margin:0;font-size:24px;line-height:30px;font-weight:700;color:#FFFFFF;letter-spacing:0.2px;">
                ${escapeHtml(headerTitle)}
              </h1>
              <p style="margin:6px 0 0;font-size:14px;line-height:20px;color:${brand.accentLight};font-weight:400;">
                ${escapeHtml(headerSub)}
              </p>
            </td>
          </tr>
          <tr>
            <td class="em-body" style="padding:24px 20px 24px;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td class="em-footer" align="center" style="background-color:#FAF7F2;border-top:1px solid #EAE2D6;padding:18px 20px;color:#64748B;font-size:12px;line-height:19px;">
              <strong style="color:#1D1C1A;">Whisky Festivals</strong> &bull; Den Haag &bull; Amsterdam &bull; Gent<br/>
              Vragen over jouw cadeaubon? Mail naar <a href="mailto:${brand.fromEmail}" style="color:${brand.primary};text-decoration:underline;">${brand.fromEmail}</a><br/>
              <span style="color:#94A3B8;font-size:11px;">Zonder extra kosten &bull; Toegang festival uitsluitend 18+ (NIX18)</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildVoucherSectionHtml(params: {
  brand: CityBrandMeta;
  code: string;
  amountText: string;
  validUntilText: string;
  pdfUrl: string;
  accountUrl?: string;
  recipientName?: string;
  buyerName?: string;
  personalMessage?: string;
}): string {
  const { brand, code, amountText, validUntilText, pdfUrl, accountUrl, recipientName, buyerName, personalMessage } = params;

  const cleanRecipient = (recipientName || '').trim();
  const cleanBuyer = (buyerName || '').trim();
  const samePerson = Boolean(cleanRecipient && cleanBuyer && cleanRecipient.toLowerCase() === cleanBuyer.toLowerCase());

  let metaBlock = '';
  if (samePerson) {
    metaBlock = `<p style="margin:14px 0 0;font-size:14px;line-height:21px;color:#475569;"><strong style="color:#1D1C1A;">Op naam van:</strong> ${escapeHtml(cleanRecipient)}</p>`;
  } else if (cleanRecipient || cleanBuyer) {
    const lines: string[] = [];
    if (cleanRecipient) lines.push(`<strong style="color:#1D1C1A;">Voor:</strong> ${escapeHtml(cleanRecipient)}`);
    if (cleanBuyer) lines.push(`<strong style="color:#1D1C1A;">Van:</strong> ${escapeHtml(cleanBuyer)}`);
    metaBlock = `<p style="margin:14px 0 0;font-size:14px;line-height:22px;color:#475569;">${lines.join('<br/>')}</p>`;
  }

  const msgBlock = personalMessage
    ? `<div style="margin:16px 0 0;padding:2px 0 2px 14px;border-left:3px solid #CAAC8E;font-style:italic;font-size:14px;line-height:22px;color:#334155;">&ldquo;${escapeHtml(personalMessage)}&rdquo;</div>`
    : '';

  const accountLinkBlock = accountUrl
    ? `<p style="margin:12px 0 0;text-align:center;font-size:13px;line-height:20px;color:#64748B;">Saldo bekijken of later opnieuw downloaden? <a href="${escapeHtml(accountUrl)}" style="color:${brand.primary};font-weight:600;text-decoration:underline;">Open Mijn Account</a></p>`
    : '';

  return `
    <div style="border-top:1px solid #EAE2D6;margin:20px 0 20px;font-size:1px;line-height:1px;">&nbsp;</div>

    <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase;color:#64748B;margin:0;">
      Cadeaubonwaarde
    </div>
    <div class="em-amount" style="margin:4px 0 6px;font-size:34px;line-height:40px;font-weight:800;color:${brand.primary};">
      ${escapeHtml(amountText)}
    </div>
    <div style="font-size:13px;line-height:20px;color:#64748B;margin:0;">
      Geldig t/m <strong style="color:#334155;">${escapeHtml(validUntilText)}</strong> &bull; Den Haag, Amsterdam &amp; Gent
    </div>

    ${metaBlock}
    ${msgBlock}

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F3E8DB;border:1px solid #DFCBB2;border-radius:8px;margin:22px 0 18px;">
      <tr>
        <td align="center" style="padding:18px 12px;">
          <div style="font-size:10px;line-height:15px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#6B5B4B;margin:0 0 6px;">
            Persoonlijke cadeauboncode
          </div>
          <div class="em-code" style="font-family:'Courier New',Courier,monospace;font-size:18px;line-height:24px;font-weight:700;letter-spacing:0.9px;color:#1D1C1A;white-space:nowrap;">
            ${escapeHtml(code)}
          </div>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td align="center" style="background-color:${brand.primary};border-radius:8px;">
          <a href="${escapeHtml(pdfUrl)}" style="display:block;padding:15px 16px;font-size:15px;line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none;text-align:center;">
            Download Cadeaubon (PDF)
          </a>
        </td>
      </tr>
    </table>

    ${accountLinkBlock}
  `;
}

export class GiftCardEmailService {
  private static getHeaders() {
    return {
      Authorization: `Bearer ${GHL_API_KEY}`,
      Version: '2021-07-28',
      'Content-Type': 'application/json',
    };
  }

  private static async upsertContact(params: {
    email: string;
    name: string;
    tags: string[];
  }): Promise<string | null> {
    const cleanEmail = params.email.trim().toLowerCase();
    const parts = (params.name || 'Bezoeker').trim().split(/\s+/);
    const firstName = parts[0] || 'Bezoeker';
    const lastName = parts.slice(1).join(' ');

    const upsertRes = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        locationId: GHL_LOCATION_ID,
        email: cleanEmail,
        firstName,
        lastName,
        name: params.name || firstName,
      }),
    });

    if (!upsertRes.ok) {
      const errText = await upsertRes.text().catch(() => '');
      console.warn(`[GiftCardEmail] Upsert failed (${upsertRes.status}):`, errText);
      return null;
    }

    const json: any = await upsertRes.json();
    const contactId = json?.contact?.id || null;

    if (contactId && params.tags.length > 0) {
      await fetch(`${GHL_API_BASE}/contacts/${contactId}/tags`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ tags: params.tags }),
      }).catch(() => {});
    }

    return contactId;
  }

  private static async sendEmailToContact(params: {
    contactId: string;
    toEmail: string;
    subject: string;
    html: string;
    brand: CityBrandMeta;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`${GHL_API_BASE}/conversations/messages`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        type: 'Email',
        contactId: params.contactId,
        emailTo: params.toEmail,
        emailFrom: `${params.brand.fromName} <${params.brand.fromEmail}>`,
        subject: params.subject,
        html: params.html,
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.warn(`[GiftCardEmail] Send email failed (${res.status}):`, txt);
      return { ok: false, error: `HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    return { ok: true };
  }

  /**
   * Pure HTML renderer for all 3 gift card email variants (used both for live sending and local visual QA).
   */
  static renderEmailVariant(
    variant: 'self' | 'buyer_confirmation' | 'recipient',
    coupon: StoredCoupon,
    options?: { festivalId?: string; publicBaseUrl?: string }
  ): { subject: string; html: string; brand: CityBrandMeta } {
    const brand = resolveBrand(options?.festivalId || coupon.city);
    const baseUrl = (options?.publicBaseUrl || process.env.PUBLIC_API_URL || 'https://whiskytix.whiskyfestival.nl').replace(/\/+$/, '');
    const festParam = (options?.festivalId || 'denhaag').toLowerCase();
    const pdfUrl = `${baseUrl}/api/gift-cards/${encodeURIComponent(coupon.code)}/pdf?city=${encodeURIComponent(festParam)}`;

    const amountCents = coupon.initialAmountCents || coupon.value || 0;
    const amountText = formatEur(amountCents);
    const validUntilText = formatDateNl(coupon.validUntil);
    const buyerName = coupon.buyerName || 'Bezoeker';
    const buyerFirst = buyerName.split(/\s+/)[0] || 'Bezoeker';
    const recipientName = coupon.recipientName || 'Whiskyliefhebber';
    const recipientFirst = recipientName.split(/\s+/)[0] || 'Whiskyliefhebber';

    const buildAccountUrl = (email?: string) => {
      if (!email) return `${brand.websiteUrl}/account`;
      return `${brand.websiteUrl}/account?email=${encodeURIComponent(email.trim().toLowerCase())}&order=${encodeURIComponent(coupon.code)}`;
    };

    const redemptionStepsHtml = `
      <div style="border-top:1px solid #EAE2D6;margin:24px 0 18px;font-size:1px;line-height:1px;">&nbsp;</div>
      <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase;color:${brand.primary};margin:0 0 10px;">
        Hoe werkt inwisselen
      </div>
      <p style="margin:0 0 6px;font-size:14px;line-height:21px;color:#334155;">
        1. Kies tickets, masterclasses of festivalbottelingen op <a href="https://www.whiskyfestival.nl" style="color:${brand.primary};font-weight:600;text-decoration:underline;">whiskyfestival.nl</a>, <a href="https://www.whiskyfest.nl" style="color:${brand.primary};font-weight:600;text-decoration:underline;">whiskyfest.nl</a> of <a href="https://whiskyfestival.be" style="color:${brand.primary};font-weight:600;text-decoration:underline;">whiskyfestival.be</a>.
      </p>
      <p style="margin:0 0 6px;font-size:14px;line-height:21px;color:#334155;">
        2. Vul de cadeauboncode in tijdens het afrekenen.
      </p>
      <p style="margin:0;font-size:14px;line-height:21px;color:#334155;">
        3. Besteed je niet het volledige bedrag in één keer? Dan blijft het overgebleven bedrag automatisch op deze code staan.
      </p>`;

    if (variant === 'self') {
      const bodyHtml = `
        <h2 style="margin:0 0 10px;font-size:18px;line-height:25px;font-weight:700;color:#1D1C1A;">Beste ${escapeHtml(buyerFirst)},</h2>
        <p style="margin:0;font-size:15px;line-height:24px;color:#334155;">
          Hartelijk dank voor je bestelling. Jouw <strong>Whisky Festival Cadeaubon van ${escapeHtml(amountText)}</strong> is direct geactiveerd en klaar om te printen of cadeau te geven.
        </p>
        ${buildVoucherSectionHtml({
          brand,
          code: coupon.code,
          amountText,
          validUntilText,
          pdfUrl,
          accountUrl: buildAccountUrl(coupon.buyerEmail),
          recipientName: coupon.recipientName,
          buyerName: coupon.buyerName,
          personalMessage: coupon.personalMessage,
        })}
        ${redemptionStepsHtml}`;

      return {
        brand,
        subject: `Jouw Whisky Festival Cadeaubon van ${amountText} (${coupon.code})`,
        html: wrapEmailLayout({
          brand,
          preheader: `Jouw Whisky Festival Cadeaubon van ${amountText} (${coupon.code}) staat klaar om te downloaden.`,
          kickerText: 'WHISKY FESTIVAL CADEAUBON',
          headerTitle: 'Jouw Cadeaubon',
          headerSub: coupon.sourceOrderNumber ? `Bestelling ${coupon.sourceOrderNumber}` : 'Direct klaar om cadeau te geven',
          bodyHtml,
        }),
      };
    }

    if (variant === 'buyer_confirmation') {
      const bodyHtml = `
        <h2 style="margin:0 0 10px;font-size:18px;line-height:25px;font-weight:700;color:#1D1C1A;">Beste ${escapeHtml(buyerFirst)},</h2>
        <p style="margin:0;font-size:15px;line-height:24px;color:#334155;">
          Bedankt voor je bestelling. De <strong>Whisky Festival Cadeaubon van ${escapeHtml(amountText)}</strong> is zojuist per e-mail verstuurd naar <strong>${escapeHtml(recipientName)}</strong> (${escapeHtml(coupon.recipientEmail || '')}).
        </p>

        <div style="border-top:1px solid #EAE2D6;margin:20px 0 18px;font-size:1px;line-height:1px;">&nbsp;</div>

        <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase;color:#64748B;margin:0 0 10px;">
          Overzicht van je bestelling
        </div>
        <p style="margin:0 0 6px;font-size:14px;line-height:22px;color:#334155;">
          <strong style="color:#1D1C1A;">Bestelnummer:</strong> ${escapeHtml(coupon.sourceOrderNumber || '-')}
        </p>
        <p style="margin:0 0 6px;font-size:14px;line-height:22px;color:#334155;">
          <strong style="color:#1D1C1A;">Waarde:</strong> ${escapeHtml(amountText)} (geldig t/m ${escapeHtml(validUntilText)})
        </p>
        <p style="margin:0 0 6px;font-size:14px;line-height:22px;color:#334155;">
          <strong style="color:#1D1C1A;">Verstuurd naar:</strong> ${escapeHtml(recipientName)} (${escapeHtml(coupon.recipientEmail || '')})
        </p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F3E8DB;border:1px solid #DFCBB2;border-radius:8px;margin:20px 0 18px;">
          <tr>
            <td align="center" style="padding:16px 12px;">
              <div style="font-size:10px;line-height:15px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#6B5B4B;margin:0 0 6px;">
                Cadeauboncode (ter referentie)
              </div>
              <div class="em-code" style="font-family:'Courier New',Courier,monospace;font-size:18px;line-height:24px;font-weight:700;letter-spacing:0.9px;color:#1D1C1A;white-space:nowrap;">
                ${escapeHtml(coupon.code)}
              </div>
            </td>
          </tr>
        </table>

        <p style="margin:0 0 16px;font-size:14px;line-height:22px;color:#475569;">
          Wil je de cadeaubon ook zelf uitprinten of bewaren? Hieronder download je direct een kopie als A4-PDF.
        </p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td align="center" style="background-color:${brand.primary};border-radius:8px;">
              <a href="${escapeHtml(pdfUrl)}" style="display:block;padding:15px 16px;font-size:15px;line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none;text-align:center;">
                Download Kopie Cadeaubon (PDF)
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:12px 0 0;text-align:center;font-size:13px;line-height:20px;color:#64748B;">
          Altijd terugzien? <a href="${escapeHtml(buildAccountUrl(coupon.buyerEmail))}" style="color:${brand.primary};font-weight:600;text-decoration:underline;">Open Mijn Account</a>
        </p>`;

      return {
        brand,
        subject: `Bevestiging: jouw Whisky Festival Cadeaubon van ${amountText} is verstuurd`,
        html: wrapEmailLayout({
          brand,
          preheader: `Bevestiging: je cadeaubon van ${amountText} is verstuurd naar ${recipientName}.`,
          kickerText: 'AANKOOPBEVESTIGING CADEAUBON',
          headerTitle: 'Cadeaubon Verstuurd',
          headerSub: coupon.sourceOrderNumber ? `Bestelling ${coupon.sourceOrderNumber}` : 'Aankoopbevestiging',
          bodyHtml,
        }),
      };
    }

    // variant === 'recipient'
    const bodyHtml = `
      <h2 style="margin:0 0 10px;font-size:18px;line-height:25px;font-weight:700;color:#1D1C1A;">Hoi ${escapeHtml(recipientFirst)},</h2>
      <p style="margin:0;font-size:15px;line-height:24px;color:#334155;">
        Goed nieuws! <strong>${escapeHtml(buyerName)}</strong> heeft je een <strong>Whisky Festival Cadeaubon ter waarde van ${escapeHtml(amountText)}</strong> cadeau gedaan.
      </p>
      ${buildVoucherSectionHtml({
        brand,
        code: coupon.code,
        amountText,
        validUntilText,
        pdfUrl,
        accountUrl: buildAccountUrl(coupon.recipientEmail),
        recipientName: coupon.recipientName,
        buyerName: coupon.buyerName,
        personalMessage: coupon.personalMessage,
      })}
      ${redemptionStepsHtml}`;

    return {
      brand,
      subject: `${buyerFirst} heeft je een Whisky Festival Cadeaubon van ${amountText} cadeau gedaan!`,
      html: wrapEmailLayout({
        brand,
        preheader: `${buyerName} heeft je een Whisky Festival Cadeaubon van ${amountText} cadeau gedaan.`,
        kickerText: 'JE HEBT EEN CADEAU ONTVANGEN',
        headerTitle: 'Whisky Festival Cadeaubon',
        headerSub: `Cadeau van ${buyerName}`,
        bodyHtml,
      }),
    };
  }

  /**
   * Sends the appropriate transactional gift card email(s) based on deliveryMode.
   * targetOverride allows admin 1-click resend to specifically 'buyer', 'recipient', or 'auto'.
   */
  static async sendGiftCardEmails(
    coupon: StoredCoupon,
    options?: {
      festivalId?: string;
      publicBaseUrl?: string;
      targetOverride?: 'auto' | 'buyer' | 'recipient';
    }
  ): Promise<{ buyerSent: boolean; recipientSent: boolean; errors: string[] }> {
    const result = { buyerSent: false, recipientSent: false, errors: [] as string[] };
    if (!GHL_API_KEY) {
      return result;
    }

    const deliveryMode = coupon.deliveryMode === 'recipient' && coupon.recipientEmail ? 'recipient' : 'self';
    const buyerName = coupon.buyerName || 'Bezoeker';
    const recipientName = coupon.recipientName || 'Whiskyliefhebber';
    const target = options?.targetOverride || 'auto';

    // 1. Send to buyer (always in 'auto', or when target === 'buyer')
    if (coupon.buyerEmail && (target === 'auto' || target === 'buyer')) {
      try {
        const buyerContactId = await this.upsertContact({
          email: coupon.buyerEmail,
          name: buyerName,
          tags: ['Klant', 'cadeaubon-koper'],
        });

        if (!buyerContactId) {
          result.errors.push('Kon koper-contact niet aanmaken in CRM.');
        } else {
          const variant = deliveryMode === 'self' ? 'self' : 'buyer_confirmation';
          const rendered = this.renderEmailVariant(variant, coupon, options);
          const sendRes = await this.sendEmailToContact({
            contactId: buyerContactId,
            toEmail: coupon.buyerEmail,
            subject: rendered.subject,
            html: rendered.html,
            brand: rendered.brand,
          });
          result.buyerSent = sendRes.ok;
          if (!sendRes.ok && sendRes.error) {
            result.errors.push(`${variant === 'self' ? 'Koper-mail' : 'Koper-bevestiging'}: ${sendRes.error}`);
          }
        }
      } catch (err: any) {
        result.errors.push(`Koper-mail fout: ${err?.message || err}`);
      }
    }

    // 2. Send festive gift email to recipient (when deliveryMode === 'recipient', or explicit admin resend to recipient)
    if (
      coupon.recipientEmail &&
      ((target === 'auto' && deliveryMode === 'recipient') || target === 'recipient')
    ) {
      try {
        // Strictly AVG-proof: tag as cadeaubon-ontvanger WITHOUT setting newsletter opt-in
        const recContactId = await this.upsertContact({
          email: coupon.recipientEmail,
          name: recipientName,
          tags: ['cadeaubon-ontvanger'],
        });

        if (!recContactId) {
          result.errors.push('Kon ontvanger-contact niet aanmaken in CRM.');
        } else {
          const rendered = this.renderEmailVariant('recipient', coupon, options);
          const sendRes = await this.sendEmailToContact({
            contactId: recContactId,
            toEmail: coupon.recipientEmail,
            subject: rendered.subject,
            html: rendered.html,
            brand: rendered.brand,
          });
          result.recipientSent = sendRes.ok;
          if (!sendRes.ok && sendRes.error) result.errors.push(`Ontvanger-mail: ${sendRes.error}`);
        }
      } catch (err: any) {
        result.errors.push(`Ontvanger-mail fout: ${err?.message || err}`);
      }
    }

    return result;
  }
}
