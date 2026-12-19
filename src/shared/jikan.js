// Jikan API client for looking up MyAnimeList IDs by manga title.
// Jikan is a free, no-auth REST API: https://jikan.moe
// Rate limit: 3 req/sec, 60 req/min.

const JIKAN_BASE = 'https://api.jikan.moe/v4';

async function requestJson(url, fetchFn) {
  const fetchRef = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchRef) return null;

  let resp;
  try {
    resp = await fetchRef(url);
  } catch (e) {
    return null;
  }

  if (resp.status === 429) return { retry: true };
  if (!resp.ok) return null;

  try {
    return { json: await resp.json() };
  } catch (e) {
    return null;
  }
}

function mapManga(m, fallbackMalId) {
  const malId = m.mal_id || fallbackMalId;
  return {
    malId,
    malUrl: m.url || ('https://myanimelist.net/manga/' + malId),
    poster: (m.images && m.images.jpg && m.images.jpg.image_url) || null,
    title: m.title_english || m.title || null,
  };
}

export async function lookupByTitle(title, fetchFn) {
  if (!title) return null;

  const url = `${JIKAN_BASE}/manga?q=${encodeURIComponent(title)}&limit=1&sfw=true`;
  const res = await requestJson(url, fetchFn);
  if (!res) return null;
  if (res.retry) return { retry: true };

  const json = res.json;
  if (!json || !json.data || !json.data.length) return null;
  return mapManga(json.data[0]);
}

export async function lookupById(malId, fetchFn) {
  const id = parseInt(malId, 10);
  if (!Number.isInteger(id) || id <= 0) return null;

  const url = `${JIKAN_BASE}/manga/${id}`;
  const res = await requestJson(url, fetchFn);
  if (!res) return null;
  if (res.retry) return { retry: true };

  const json = res.json;
  const m = json && json.data;
  if (!m) return null;
  return mapManga(m, id);
}
