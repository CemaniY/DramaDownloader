const axios = require('axios');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const request = axios.create({
  timeout: 25000,
  headers: { 'User-Agent': UA, Accept: 'application/json, text/html;q=0.9, */*;q=0.8' },
  validateStatus: () => true,
});

let authCookies = {};
let dramaDunyamBrowserAdapter = null;

function setAuthCookies(next) {
  authCookies = { ...(next || {}) };
}

function setDramaDunyamBrowserAdapter(adapter) {
  dramaDunyamBrowserAdapter = adapter || null;
}

function cookieForUrl(url) {
  const value = String(url || '');
  if (/freedrama\.ai/i.test(value)) return authCookies.freedrama || '';
  if (/gcrush\.com/i.test(value)) return authCookies.gcrush || '';
  if (/narto-drama\.com/i.test(value)) return authCookies.narto || '';
  return '';
}

request.interceptors.request.use((config) => {
  if (config.skipAuth) {
    delete config.skipAuth;
    return config;
  }
  const cookie = cookieForUrl(config.url);
  if (cookie && !config.headers?.Cookie) config.headers = { ...(config.headers || {}), Cookie: cookie };
  return config;
});

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)));
}

function cleanError(response, fallback) {
  const status = response && response.status;
  if (status === 403) return `${fallback || '请求被拒绝'}（HTTP 403，站点防护或需要人工验证）`;
  if (status) return `${fallback || '请求失败'}（HTTP ${status}）`;
  return fallback || '请求失败';
}

async function getJson(url, options = {}) {
  const response = await request.get(url, options);
  if (response.status < 200 || response.status >= 300) throw new Error(cleanError(response, url));
  if (!response.data || typeof response.data !== 'object') throw new Error('接口返回空响应');
  return { data: response.data, response };
}

async function getJsonRetry(url, options = {}, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await getJson(url, options);
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw lastError;
}

async function requestRetry(config, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await request.request(config);
      if (response.status >= 500 && attempt + 1 < attempts) throw new Error(`HTTP ${response.status}`);
      return response;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw lastError;
}

async function searchFreeDrama(keyword) {
  let data;
  try {
    ({ data } = await getJson('https://freedrama.ai/api/search', { params: { q: keyword, page: 1 } }));
  } catch (error) {
    const message = String(error?.message || error).toLowerCase();
    if (!message.includes('abort') && !message.includes('timeout') && !message.includes('network')) throw error;
    ({ data } = await getJson('https://freedrama.ai/api/search', { params: { q: keyword, page: 1 }, skipAuth: true }));
  }
  return {
    provider: 'freedrama', providerName: 'FreeDrama.ai', available: true,
    total: Number(data.total) || (Array.isArray(data.results) ? data.results.length : 0),
    results: (data.results || []).map((item) => ({
      provider: 'freedrama', providerName: 'FreeDrama.ai', id: item.id,
      title: item.title || item.originalTitle || '未命名短剧', synopsis: item.synopsis || '',
      cover: item.posters && (item.posters.vertical || item.posters.share),
      episodeCount: Number(item.episodeCount) || 0,
      freeEpisodes: Number(item.freeEpisodes) || 0,
      access: item.isFree ? 'free' : (Number(item.freeEpisodes) > 0 ? 'partial' : 'locked'),
      url: `https://freedrama.ai${item.path || `/show/${item.slug}-${item.id.slice(0, 8)}`}`,
      raw: item,
    })),
  };
}

async function resolveFreeDrama(item) {
  const { data } = await getJson(`https://freedrama.ai/api/series/${encodeURIComponent(item.id)}`);
  const series = data.series || {};
  const episodes = (data.episodes || []).map((ep) => ({
    id: ep.id, episodeId: ep.id, index: Number(ep.ordinal) || 0,
    title: ep.title || `第${ep.ordinal}集`, duration: Number(ep.durationS) || 0,
    downloadable: ep.lock === 'free', requiresLogin: ep.lock !== 'free',
    access: ep.lock === 'free' ? 'free' : 'locked', cover: ep.still || series.posters?.vertical || '',
  }));
  return {
    provider: 'freedrama', providerName: 'FreeDrama.ai', id: series.id || item.id,
    title: series.title || item.title, cover: series.posters?.vertical || item.cover || '',
    total: Number(series.episodeCount) || episodes.length, episodes,
    url: `https://freedrama.ai${series.path || ''}`,
    accessNote: data.unlock && data.unlock.lockedEpisodes ? `有 ${data.unlock.lockedEpisodes} 集受限，未登录或未授权时不能下载` : '',
  };
}

async function playbackFreeDrama(ep) {
  const { data } = await getJsonRetry(`https://freedrama.ai/api/episode/${encodeURIComponent(ep.episodeId || ep.id)}/playback`, {
    params: { subtitles: 'on' },
    headers: { Referer: 'https://freedrama.ai/' },
  });
  const renditions = Array.isArray(data.renditions) ? data.renditions.slice().sort((a, b) => (b.height || 0) - (a.height || 0)) : [];
  const selected = renditions.find((r) => r.mp4Url) || renditions.find((r) => r.url);
  if (!selected) throw new Error('FreeDrama 未返回可下载直链');
  return { kind: selected.mp4Url ? 'direct' : 'hls', url: selected.mp4Url || selected.url, duration: Number(data.durationS) || 0, headers: { Referer: 'https://freedrama.ai/' } };
}

async function searchGcrush(keyword) {
  const { data } = await getJson('https://api.gcrush.com/v1/works', {
    params: { q: keyword, limit: 60, offset: 0 },
    headers: { 'X-Client': 'h5', Referer: 'https://www.gcrush.com/zh-CN/' },
  });
  const payload = data.data || {};
  return {
    provider: 'gcrush', providerName: 'Gcrush', available: true, total: Number(payload.total) || 0,
    results: (payload.items || []).map((item) => ({
      provider: 'gcrush', providerName: 'Gcrush', id: String(item.id), title: item.title || '未命名短剧',
      synopsis: item.synopsis || '', cover: item.cover_url || '', episodeCount: Number(item.total_episodes) || 0,
      freeEpisodes: Number(item.free_episodes) || 0,
      access: Number(item.free_episodes) > 0 ? 'partial' : (item.access_mode === 'free' ? 'free' : 'locked'),
      url: `https://www.gcrush.com/zh-CN/work/${encodeURIComponent(item.id)}`, raw: item,
    })),
  };
}

async function resolveGcrush(item) {
  const headers = { 'X-Client': 'h5', Referer: 'https://www.gcrush.com/zh-CN/' };
  const detail = await getJson(`https://api.gcrush.com/v1/works/${encodeURIComponent(item.id)}`, { headers });
  const work = (detail.data.data || detail.data).data || detail.data.data || detail.data;
  const epsRes = await getJson(`https://api.gcrush.com/v1/works/${encodeURIComponent(item.id)}/episodes`, { headers });
  const payload = epsRes.data.data || {};
  const episodes = (payload.items || []).map((ep) => ({
    id: String(ep.id), episodeId: String(ep.id), workId: String(item.id), index: Number(ep.no) || 0,
    title: ep.title || `第${ep.no}集`, duration: Number(ep.duration_sec) || 0,
    downloadable: ep.is_free === true, requiresLogin: ep.is_free !== true,
    access: ep.is_free === true ? 'free' : 'locked', cover: ep.cover_url || work.cover_url || item.cover || '',
  }));
  return {
    provider: 'gcrush', providerName: 'Gcrush', id: String(item.id), title: work.title || item.title,
    cover: work.cover_url || item.cover || '', total: Number(work.total_episodes) || episodes.length,
    episodes, url: item.url, accessNote: Number(work.free_episodes) ? `前 ${work.free_episodes} 集标记为免费` : '该剧没有标记为免费分集',
  };
}

async function playbackGcrush(ep) {
  const workId = ep.workId || ep.seriesId;
  if (!workId) throw new Error('Gcrush 缺少 work_id');
  const response = await requestRetry({ method: 'GET', url: `https://api.gcrush.com/v1/works/${encodeURIComponent(workId)}/episodes/${encodeURIComponent(ep.episodeId || ep.id)}/playback`,
    headers: { 'X-Client': 'h5', Referer: 'https://www.gcrush.com/zh-CN/' },
  });
  if (response.status < 200 || response.status >= 300) throw new Error(cleanError(response, 'Gcrush 播放接口失败'));
  const data = response.data && response.data.data;
  if (!data || !data.play_url) throw new Error((data && data.access_reason) || 'Gcrush 未返回播放地址');
  const cookies = (response.headers['set-cookie'] || []).map((line) => line.split(';', 1)[0]).join('; ');
  return {
    kind: String(data.source?.kind || '').toLowerCase() === 'hls' ? 'hls' : 'direct', url: data.play_url,
    duration: Number(ep.duration) || 0,
    headers: { Referer: 'https://www.gcrush.com/zh-CN/', ...(cookies ? { Cookie: cookies } : {}) },
  };
}

function parseSoujuPage(html, pageUrl) {
  const out = [];
  const re = /(\d+)、《([\s\S]*?)》<br>\s*夸克链接：<a href="([^"]+)"/g;
  let match;
  while ((match = re.exec(html))) {
    const title = decodeHtml(match[2].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    const href = decodeHtml(match[3]);
    const episodeMatch = title.match(/[（(](\d+)集/);
    out.push({ provider: 'souju5', providerName: '久久看剧', id: href, title, cover: '', episodeCount: episodeMatch ? Number(episodeMatch[1]) : 0, access: 'cloud', url: href, raw: { pageUrl, href } });
  }
  return out;
}

async function searchSouju5(keyword) {
  const first = await request.get('https://souju5.top/so/search.php', { params: { act: 'search', q: keyword } });
  if (first.status < 200 || first.status >= 300) throw new Error(cleanError(first, 'Souju5 搜索失败'));
  const html = String(first.data || '');
  const total = Number((html.match(/共\s*(\d+)条/) || [])[1]) || 0;
  const pageCount = Math.min(12, Math.max(1, Math.ceil(total / 5)));
  const pages = [html];
  for (let page = 2; page <= pageCount; page += 1) {
    const r = await request.get('https://souju5.top/so/search.php', { params: { q: keyword, page } });
    if (r.status >= 200 && r.status < 300) pages.push(String(r.data || ''));
  }
  const seen = new Set(); const results = [];
  for (const body of pages) {
    for (const item of parseSoujuPage(body, 'https://souju5.top/so/search.php')) {
      const key = `${item.title}|${item.url}`; if (seen.has(key)) continue; seen.add(key); results.push(item);
    }
  }
  return { provider: 'souju5', providerName: '久久看剧', available: true, total: total || results.length, results };
}

async function resolveSouju5(item) {
  const url = item.url;
  if (/^https?:\/\/pan\.(?:quark\.cn|baidu\.com)\//i.test(url)) {
    return { provider: 'souju5', providerName: '久久看剧', id: url, title: item.title, cover: '', total: item.episodeCount || 0, episodes: [], externalLinks: [{ label: /baidu/i.test(url) ? '百度网盘' : '夸克网盘', url }], accessNote: '该来源只提供网盘分享链接，需要在网盘中转存后观看，客户端不能把网盘链接当作直链下载。', url };
  }
  const response = await request.get(url);
  if (response.status < 200 || response.status >= 300) throw new Error(cleanError(response, 'Souju5 详情页失败'));
  const html = String(response.data || '');
  const title = decodeHtml((html.match(/<div class="full-title">([\s\S]*?)<\/div>/i) || [])[1] || item.title).replace(/<[^>]+>/g, '').trim();
  const cover = decodeHtml((html.match(/<img[^>]+src="([^"]+)"[^>]+alt="/i) || [])[1] || '');
  const links = []; const re = /<a[^>]+href="(https?:\/\/pan\.(?:quark\.cn|baidu\.com)\/[^"]+)"/gi; let m;
  while ((m = re.exec(html))) { if (!links.some((x) => x.url === m[1])) links.push({ label: /baidu/i.test(m[1]) ? '百度网盘' : '夸克网盘', url: m[1] }); }
  return { provider: 'souju5', providerName: '久久看剧', id: url, title, cover, total: item.episodeCount || 0, episodes: [], externalLinks: links, accessNote: '该来源只提供网盘分享链接，需要在网盘中转存后观看，客户端不能把网盘链接当作直链下载。', url };
}

async function searchNarto(keyword) {
  const response = await request.get('https://narto-drama.com/search', { params: { q: keyword, limit: 50, lang: 'zh-TW' }, headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://narto-drama.com/' } });
  if (response.status < 200 || response.status >= 300 || typeof response.data !== 'object') throw new Error(cleanError(response, 'Narto 搜索失败'));
  const items = response.data.items || [];
  return { provider: 'narto', providerName: 'Narto Drama', available: true, total: items.length, results: items.map((item) => ({ provider: 'narto', providerName: 'Narto Drama', id: item.id || item.url, title: item.title || '未命名短剧', synopsis: item.description || '', cover: item.poster_url || '', episodeCount: 0, access: 'direct', url: item.url && /^https?:/.test(item.url) ? item.url : `https://narto-drama.com${item.url || ''}`, raw: item })) };
}

async function resolveNarto(item) {
  const response = await request.get(item.url, { headers: { Referer: 'https://narto-drama.com/', 'User-Agent': UA, Cookie: `nd_ck=${Math.floor(Date.now() / 1000)}` } });
  if (response.status < 200 || response.status >= 300) throw new Error(cleanError(response, 'Narto 详情页失败'));
  const html = String(response.data || '');
  const title = decodeHtml((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || item.title).replace(/\s*[-|].*$/, '').trim();
  const episodes = [];
  const seriesSlug = ((item.url || '').match(/\/detail\/watch\/([^/?#]+)/) || [])[1] || '';
  const count = Number((html.match(/集數\s*\((\d+)\)/i) || [])[1]) || 0;
  const hrefRe = /href="([^"]*\/detail\/watch\/[^"?#]+\/\d+[^"#]*)"/gi; let m;
  while ((m = hrefRe.exec(html))) {
    const rawHref = decodeHtml(m[1]);
    const href = rawHref.startsWith('http') ? rawHref : `https://narto-drama.com${rawHref}`;
    const no = Number((href.match(/\/(\d+)(?:\?|$)/) || [])[1]) || episodes.length + 1;
    if (!episodes.some((e) => e.index === no)) episodes.push({ id: `${item.id}-${no}`, episodeId: href, episodeNo: no, seriesSlug, index: no, title: `第${no}集`, downloadable: true, requiresLogin: false, access: 'direct' });
  }
  if (!episodes.length && count > 0) for (let no = 1; no <= count; no += 1) episodes.push({ id: `${item.id}-${no}`, episodeId: item.url, episodeNo: no, seriesSlug, index: no, title: `第${no}集`, downloadable: true, requiresLogin: false, access: 'direct' });
  const jsonLdRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = jsonLdRe.exec(html))) {
    try { const data = JSON.parse(m[1]); const nodes = Array.isArray(data) ? data : [data]; for (const node of nodes) { if (node && node.contentUrl && episodes.length) episodes[0].url = node.contentUrl; } } catch (_) {}
  }
  return { provider: 'narto', providerName: 'Narto Drama', id: item.id, title, cover: item.cover || '', total: count || episodes.length, episodes, url: item.url, accessNote: 'Narto 下载接口会在每集开始时重新获取短时有效的媒体地址。' };
}

async function playbackNarto(ep) {
  const slug = ep.seriesSlug || ((ep.episodeId || '').match(/\/detail\/watch\/([^/?#]+)/) || [])[1];
  const no = Number(ep.episodeNo || ep.index || 1);
  if (!slug) throw new Error('Narto 缺少剧集 slug');
  const response = await requestRetry({ method: 'GET', url: `https://nartodrama.com/e/rs/detail/watch/${encodeURIComponent(slug)}/${no}/refresh-source`, params: { lang: 'zh-TW' }, headers: { Accept: 'application/json', Referer: 'https://narto-drama.com/', 'User-Agent': UA } });
  const data = response.data || {};
  if (response.status < 200 || response.status >= 300 || !data.ok || !(data.direct_play_url || data.play_url)) throw new Error(data.message || 'Narto 未返回可下载直链');
  return { kind: data.direct_play_is_hls ? 'hls' : 'direct', url: data.direct_play_url || data.play_url, headers: { Referer: 'https://narto-drama.com/' } };
}

const PROVIDER_LABELS = { freedrama: 'FreeDrama.ai', gcrush: 'Gcrush', souju5: '久久看剧', narto: 'Narto Drama', dramadunyam: 'DramaDunyam' };

async function searchDramaDunyam(keyword) {
  if (!dramaDunyamBrowserAdapter?.search) throw new Error('DramaDunyam 被 Cloudflare Turnstile 拦截，需要人工验证后才能搜索');
  return dramaDunyamBrowserAdapter.search(keyword);
}

async function searchAll(keyword, options = {}) {
  const jobs = [
    ['freedrama', searchFreeDrama], ['gcrush', searchGcrush], ['souju5', searchSouju5],
    ['narto', searchNarto], ['dramadunyam', options.dramadunyam || searchDramaDunyam],
  ];
  const settled = await Promise.allSettled(jobs.map(([, fn]) => fn(keyword)));
  const sources = []; const results = [];
  settled.forEach((result, i) => {
    const provider = jobs[i][0];
    if (result.status === 'fulfilled') { sources.push({ provider, providerName: PROVIDER_LABELS[provider], available: true, total: result.value.total || result.value.results.length }); results.push(...result.value.results); }
    else sources.push({ provider, providerName: PROVIDER_LABELS[provider], available: false, total: 0, error: result.reason?.message || String(result.reason) });
  });
  return { keyword, sources, results };
}

async function resolve(item) {
  if (!item || !item.provider) throw new Error('缺少来源');
  if (item.provider === 'freedrama') return resolveFreeDrama(item);
  if (item.provider === 'gcrush') return resolveGcrush(item);
  if (item.provider === 'souju5') return resolveSouju5(item);
  if (item.provider === 'narto') return resolveNarto(item);
  if (item.provider === 'dramadunyam') {
    if (!dramaDunyamBrowserAdapter?.resolve) throw new Error('DramaDunyam 需要先完成人工验证');
    return dramaDunyamBrowserAdapter.resolve(item);
  }
  throw new Error(`不支持的来源：${item.provider}`);
}

async function playback(ep, provider) {
  if (provider === 'freedrama') return playbackFreeDrama(ep);
  if (provider === 'gcrush') return playbackGcrush(ep);
  if (provider === 'narto') return playbackNarto(ep);
  if (provider === 'dramadunyam') {
    if (!dramaDunyamBrowserAdapter?.playback) throw new Error('DramaDunyam 需要先完成人工验证');
    return dramaDunyamBrowserAdapter.playback(ep);
  }
  throw new Error('该来源没有客户端直链下载接口');
}

module.exports = { PROVIDER_LABELS, searchAll, resolve, playback, setAuthCookies, setDramaDunyamBrowserAdapter };
