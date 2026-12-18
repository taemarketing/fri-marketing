import { supabaseAdmin } from './_lib/supabase.js';

const EVENT_TYPES = ['page_view', 'cta_click', 'section_view', 'time_on_page'];
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|vercel-screenshot|preview|monitor|curl|wget|python|node-fetch/i;

function deviceTypeFromUA(ua = '') {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'mobile';
  return 'desktop';
}

const clip = (v, n) => (v ? String(v).slice(0, n) : null);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }

  try {
    const ua = req.headers['user-agent'] || '';
    if (BOT_UA.test(ua)) return res.status(204).end();

    const { type, label, path, session_id, referrer, utm_source, utm_medium, utm_campaign, duration_ms } = req.body || {};
    if (!EVENT_TYPES.includes(type)) return res.status(400).end();

    const duration = Number(duration_ms);
    await supabaseAdmin().from('events').insert({
      event_type: type,
      label: clip(label, 120),
      path: clip(path, 200),
      session_id: clip(session_id, 64),
      referrer: clip(referrer, 300),
      utm_source: clip(utm_source, 100),
      utm_medium: clip(utm_medium, 100),
      utm_campaign: clip(utm_campaign, 100),
      device_type: deviceTypeFromUA(ua),
      country: req.headers['x-vercel-ip-country'] || null,
      region: req.headers['x-vercel-ip-country-region'] || null,
      city: req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : null,
      duration_ms: Number.isFinite(duration) ? Math.max(0, Math.min(1000 * 60 * 60 * 6, Math.round(duration))) : null,
    });
  } catch (err) {
    // Tracking is best-effort and must never break the page.
    console.error('Track insert failed:', err);
  }
  return res.status(204).end();
}
