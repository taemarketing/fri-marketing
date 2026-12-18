import { createHash, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from './_lib/supabase.js';

const DAY = 24 * 60 * 60 * 1000;
const TZ = 'America/Chicago'; // F.R.I. is in Bentonville, AR
const SECTIONS = [
  { key: 'services', label: 'Reached Services' },
  { key: 'why', label: 'Reached Why F.R.I.' },
  { key: 'clients', label: 'Reached Client Logos' },
  { key: 'contact', label: 'Reached Contact Section' },
];

function authorized(req) {
  const expected = process.env.DASHBOARD_KEY;
  if (!expected) return null; // not configured
  const given = String(req.headers['x-dashboard-key'] || '');
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// PostgREST caps a single response (1000 rows by default), so page through.
async function fetchEvents(supabase, sinceIso, untilIso) {
  const rows = [];
  for (let from = 0; from < 50000; from += 1000) {
    let q = supabase.from('events')
      .select('session_id, event_type, label, referrer, utm_source, utm_medium, device_type, country, region, city, duration_ms, created_at')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: true })
      .range(from, from + 999);
    if (untilIso) q = q.lt('created_at', untilIso);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

function channelFor(e) {
  if (e.utm_source) return e.utm_medium ? `${e.utm_source} / ${e.utm_medium}` : e.utm_source;
  if (e.referrer) {
    try { return new URL(e.referrer).hostname.replace(/^www\./, ''); } catch { /* fall through */ }
  }
  return 'Direct';
}

function geoFor(e) {
  if (e.city && e.region) return `${e.city}, ${e.region}`;
  if (e.city) return e.city;
  if (e.region && e.country === 'US') return e.region;
  return e.country || 'Unknown';
}

// Count unique sessions per bucket name, as a ranked list with % of all visitors.
function breakdown(pageViews, nameFn, total, limit = 8) {
  const map = new Map();
  for (const e of pageViews) {
    const n = nameFn(e);
    if (!map.has(n)) map.set(n, new Set());
    if (e.session_id) map.get(n).add(e.session_id);
  }
  return [...map.entries()]
    .map(([name, set]) => ({ name, count: set.size, pct: total ? (set.size / total) * 100 : 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

function summarize(events) {
  const pageViews = events.filter((e) => e.event_type === 'page_view');
  const visitorIds = new Set(pageViews.map((e) => e.session_id).filter(Boolean));
  const clicks = events.filter((e) => e.event_type === 'cta_click');
  const clickSessions = new Set(clicks.map((e) => e.session_id).filter(Boolean));
  return { pageViews, visitorIds, clicks, clickSessions };
}

const pctChange = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : null);

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');

  const ok = authorized(req);
  if (ok === null) return res.status(503).json({ error: 'Dashboard key is not configured' });
  if (!ok) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const supabase = supabaseAdmin();
    const now = Date.now();
    const since30 = new Date(now - 30 * DAY).toISOString();
    const since60 = new Date(now - 60 * DAY).toISOString();

    const [events30, eventsPrev] = await Promise.all([
      fetchEvents(supabase, since30),
      fetchEvents(supabase, since60, since30),
    ]);

    const cur = summarize(events30);
    const prev = summarize(eventsPrev);
    const visitors = cur.visitorIds.size;
    const contactClicks = cur.clicks.length;
    const contactSessions = cur.clickSessions.size;

    // Daily unique visitors, last 30 days (Bentonville local days)
    const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
    const perDay = new Map();
    for (let i = 29; i >= 0; i--) perDay.set(dayFmt.format(new Date(now - i * DAY)), new Set());
    for (const e of cur.pageViews) {
      const d = dayFmt.format(new Date(e.created_at));
      if (perDay.has(d) && e.session_id) perDay.get(d).add(e.session_id);
    }
    const daily = [...perDay.entries()].map(([date, set]) => ({ date, visitors: set.size }));

    // Which sections visitors scrolled to, by unique session
    const sectionSessions = Object.fromEntries(SECTIONS.map((s) => [s.key, new Set()]));
    for (const e of events30) {
      if (e.event_type === 'section_view' && sectionSessions[e.label] && e.session_id) sectionSessions[e.label].add(e.session_id);
    }
    const funnel = [
      { label: 'Visited the site', count: visitors },
      ...SECTIONS.map((s) => ({ label: s.label, count: sectionSessions[s.key].size })),
      { label: 'Clicked a contact button', count: contactSessions },
    ].map((row) => ({ ...row, pct: visitors ? (row.count / visitors) * 100 : 0 }));

    // Contact buttons: which one people actually click
    const byLabel = new Map();
    for (const e of cur.clicks) byLabel.set(e.label || 'Unknown', (byLabel.get(e.label || 'Unknown') || 0) + 1);
    const contactButtons = [...byLabel.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

    // Engagement: a session is "engaged" if it reached the services section or clicked contact
    const engaged = new Set([...sectionSessions.services, ...cur.clickSessions]);
    const bounceRatePct = visitors ? ((visitors - [...cur.visitorIds].filter((id) => engaged.has(id)).length) / visitors) * 100 : null;
    const durations = events30
      .filter((e) => e.event_type === 'time_on_page' && Number.isFinite(e.duration_ms) && e.duration_ms > 0)
      .map((e) => e.duration_ms);
    const avgTimeOnPageSec = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length / 1000 : null;

    res.status(200).json({
      generatedAt: new Date(now).toISOString(),
      kpis: {
        visitors, visitorsChangePct: pctChange(visitors, prev.visitorIds.size),
        pageViews: cur.pageViews.length, pageViewsChangePct: pctChange(cur.pageViews.length, prev.pageViews.length),
        contactClicks, contactClicksChangePct: pctChange(contactClicks, prev.clicks.length),
        contactRatePct: visitors ? (contactSessions / visitors) * 100 : 0,
      },
      daily,
      funnel,
      contactButtons,
      channels: breakdown(cur.pageViews, channelFor, visitors),
      devices: breakdown(cur.pageViews, (e) => e.device_type || 'unknown', visitors),
      geography: breakdown(cur.pageViews, geoFor, visitors),
      engagement: { bounceRatePct, avgTimeOnPageSec },
    });
  } catch (err) {
    console.error('Dashboard data failed:', err);
    res.status(500).json({ error: 'Could not load analytics' });
  }
}
