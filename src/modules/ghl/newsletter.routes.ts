import type { FastifyInstance } from 'fastify';

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_FIELD_OPTIN = 'retpT0hM1RLcpaj2qIKt';
const GHL_FIELD_OPTIN_DATUM = 'PxgEZ2t2YWUuhLt1xfrc';
const GHL_DEFAULT_API_KEY = 'pit-150d6114-ac2c-4cf7-9d5c-ffc20499c790';
const GHL_DEFAULT_LOCATION_ID = '1OZ9uxIBFoxwbheVC5iN';

const CITY_META: Record<string, { slug: string; tag: string; label: string }> = {
  denhaag: {
    slug: 'denhaag',
    tag: 'stad: den haag',
    label: 'International Whisky Festival Den Haag',
  },
  den_haag: {
    slug: 'denhaag',
    tag: 'stad: den haag',
    label: 'International Whisky Festival Den Haag',
  },
  amsterdam: {
    slug: 'amsterdam',
    tag: 'stad: amsterdam',
    label: 'Amsterdam Whisky Festival',
  },
  gent: {
    slug: 'gent',
    tag: 'stad: gent',
    label: 'Gents Whisky Festival',
  },
};

export async function registerNewsletterRoutes(server: FastifyInstance): Promise<void> {
  server.post(
    '/api/newsletter/subscribe',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const body = (request.body || {}) as Record<string, unknown>;

      // Stille honeypot tegen spambots
      if (typeof body.website === 'string' && body.website.trim().length > 0) {
        return reply.status(200).send({
          ok: true,
          message: 'Hartelijk dank! U bent ingeschreven voor onze nieuwsbrief.',
        });
      }

      const rawEmail = String(body.email || '').trim().toLowerCase();
      const firstName = String(body.firstName || body.first_name || '').trim();
      const rawCity = String(body.city || 'denhaag').trim().toLowerCase();
      const cityMeta = CITY_META[rawCity] || CITY_META.denhaag;

      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
        return reply.status(400).send({
          ok: false,
          error: 'Vul een geldig e-mailadres in.',
        });
      }

      const apiKey = process.env.GHL_API_KEY || GHL_DEFAULT_API_KEY;
      const locationId = process.env.GHL_LOCATION_ID || GHL_DEFAULT_LOCATION_ID;

      const headers = {
        Authorization: `Bearer ${apiKey}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json',
      };

      try {
        // 1. Upsert contact zonder tags mee te sturen zodat bestaande klant-tags behouden blijven
        const optinDateIso = new Date().toISOString().slice(0, 10);
        const upsertPayload: Record<string, unknown> = {
          locationId,
          email: rawEmail,
          source: `Nieuwsbrief Website (${cityMeta.label})`,
          customFields: [
            { id: GHL_FIELD_OPTIN, field_value: 'Ja' },
            { id: GHL_FIELD_OPTIN_DATUM, field_value: optinDateIso },
          ],
        };
        if (firstName) {
          upsertPayload.firstName = firstName;
        }

        const upsertRes = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
          method: 'POST',
          headers,
          body: JSON.stringify(upsertPayload),
        });

        if (!upsertRes.ok) {
          const errTxt = await upsertRes.text();
          server.log.error(
            { status: upsertRes.status, errTxt },
            'CRM upsert mislukt voor /api/newsletter/subscribe'
          );
          return reply.status(502).send({
            ok: false,
            error: 'Inschrijving kon tijdelijk niet worden verwerkt. Probeer het later opnieuw.',
          });
        }

        const upsertData = (await upsertRes.json()) as { contact?: { id?: string } };
        const contactId = upsertData.contact?.id;

        // 2. Voeg nieuwsbrief-tags additief toe (overschrijft bestaande klant- en sessietags niet)
        if (contactId) {
          const tagsToAdd = ['nieuwsbrief', 'nieuwsbrief-website', cityMeta.tag];
          const tagRes = await fetch(`${GHL_API_BASE}/contacts/${contactId}/tags`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ tags: tagsToAdd }),
          });
          if (!tagRes.ok) {
            const tagErr = await tagRes.text().catch(() => '');
            server.log.warn(
              { status: tagRes.status, tagErr, contactId },
              'Kon nieuwsbrief-tags niet toevoegen aan CRM-contact'
            );
          }
        }

        return reply.status(200).send({
          ok: true,
          city: cityMeta.slug,
          contactId: contactId || null,
          message: `Hartelijk dank! U bent ingeschreven voor de nieuwsbrief van ${cityMeta.label}.`,
        });
      } catch (err: any) {
        server.log.error({ err }, 'Netwerkfout bij /api/newsletter/subscribe');
        return reply.status(502).send({
          ok: false,
          error: 'Verbinding met het inschrijfsysteem mislukt. Probeer het later opnieuw.',
        });
      }
    }
  );
}
