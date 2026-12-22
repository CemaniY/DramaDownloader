import React, { useEffect, useMemo, useState } from 'react';
import './PlatformDownload.css';
import { Download, ExternalLink, Film, RefreshCw, Search, CheckSquare, Square, AlertCircle, X, Shield } from './icons';

const SOURCE_LABELS = {
  freedrama: 'FreeDrama.ai', gcrush: 'Gcrush', souju5: '久久看剧', narto: 'Narto Drama', dramadunyam: 'DramaDunyam',
};

function normalizeTitle(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .toLocaleLowerCase()
    .replace(/[\s"“”‘’'《》【】[\]]/g, '')
    .replace(/[（(]\s*\d+\s*集(?:合)?\s*[）)]$/u, '')
    .replace(/(?:第)?\d+\s*集(?:合)?$/u, '');
}

function sortResultsByExactTitle(items, keyword) {
  const query = normalizeTitle(keyword);
  return items
    .map((item, index) => ({ item, index, exact: query && normalizeTitle(item.title) === query }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.index - b.index)
    .map(({ item }) => item);
}

function PlatformDownload({ onNavigate }) {
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [searchData, setSearchData] = useState(null);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [series, setSeries] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [authStatus, setAuthStatus] = useState({});
  const [authBusy, setAuthBusy] = useState('');

  const refreshAuthStatus = async () => {
    try {
      const result = await window.electronAPI.platformAuthStatus();
      if (result?.success) setAuthStatus(result.status || {});
    } catch (_) {}
  };

  useEffect(() => {
    refreshAuthStatus();
    if (!window.electronAPI.onPlatformAuthUpdated) return undefined;
    return window.electronAPI.onPlatformAuthUpdated(refreshAuthStatus);
  }, []);

  const visibleResults = useMemo(() => {
    const all = searchData?.results || [];
    const filtered = sourceFilter === 'all' ? all : all.filter((item) => item.provider === sourceFilter);
    return sortResultsByExactTitle(filtered, searchData?.keyword || keyword);
  }, [searchData, sourceFilter, keyword]);

  const search = async () => {
    const q = keyword.trim();
    if (!q) { setError('请输入剧名关键词'); return; }
    setLoading(true); setError(''); setMessage(''); setSearchData(null); setSeries(null); setDetailOpen(false);
    try {
      const result = await window.electronAPI.platformSearch(q);
      if (!result?.success) throw new Error(result?.error || '搜索失败');
      setSearchData(result); setSourceFilter('all');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const resolve = async (item) => {
    setResolving(true); setError(''); setMessage('');
    try {
      const result = await window.electronAPI.platformResolve(item);
      if (!result?.success) throw new Error(result?.error || '拉取详情失败');
      const data = result.data;
      setSeries(data);
      setDetailOpen(true);
      setSelected(new Set((data.episodes || []).filter((ep) => ep.downloadable).map((ep) => ep.id)));
    } catch (e) { setError(e.message); }
    finally { setResolving(false); }
  };

  const toggle = (id) => {
    setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  const download = async () => {
    if (!series) return;
    const episodes = (series.episodes || []).filter((ep) => selected.has(ep.id));
    if (!episodes.length) { setError('没有选中可直接下载的分集'); return; }
    setError(''); setMessage('');
    try {
      const result = await window.electronAPI.platformDownloadBatch({ provider: series.provider, seriesId: series.id, seriesTitle: series.title, cover: series.cover, episodes });
      if (!result?.success) throw new Error(result?.error || '提交下载失败');
      setMessage(`已提交 ${result.count} 集到下载队列`);
    } catch (e) { setError(e.message); }
  };

  const openAuth = async (provider) => {
    setAuthBusy(provider);
    setError('');
    try {
      const result = await window.electronAPI.platformAuthOpen(provider);
      if (!result?.success) throw new Error(result?.error || '无法打开登录窗口');
      setMessage('请在登录窗口中完成授权，成功后关闭窗口，客户端会自动保存会话。');
    } catch (e) { setError(e.message); }
    finally { setAuthBusy(''); }
  };

  const openManualVerify = async () => {
    setAuthBusy('dramadunyam');
    setError('');
    try {
      const result = await window.electronAPI.platformManualVerifyOpen('dramadunyam');
      if (!result?.success) throw new Error(result?.error || '无法打开人工验证窗口');
      setMessage('已打开 DramaDunyam 人工验证窗口，请在窗口中完成 Cloudflare 验证。完成后回到这里重新搜索。');
    } catch (e) { setError(e.message); }
    finally { setAuthBusy(''); }
  };

  const logout = async (provider) => {
    setAuthBusy(provider);
    try { await window.electronAPI.platformAuthLogout(provider); await refreshAuthStatus(); }
    finally { setAuthBusy(''); }
  };

  const allDownloadable = (series?.episodes || []).filter((ep) => ep.downloadable);
  const selectedCount = selected.size;

  return (
    <div className="platform-container">
      <div className="platform-hero">
        <div className="platform-hero-icon"><Film size={30} /></div>
        <div><h2>全平台短剧搜索</h2><p>搜索多个公开来源。可直接取得媒体直链的分集支持下载，网盘和受限内容会标明来源状态。</p></div>
      </div>

      <div className="platform-card search-card-panel">
        <div className="platform-search-row">
          <input className="platform-search-input" value={keyword} onChange={(e) => setKeyword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="输入剧名关键词，例如：qiong、霸总、逆袭" />
          <button className="btn btn-primary" onClick={search} disabled={loading}>{loading ? <><RefreshCw size={16} className="spin" /> 搜索中</> : <><Search size={16} /> 搜索全部来源</>}</button>
        </div>
        <div className="auth-row">
          <div className="auth-copy"><span className="auth-title"><Shield size={15} /> 受限内容授权</span><span className="auth-hint">在站点自己的窗口中登录，客户端会自动刷新状态</span></div>
          <div className="auth-actions"><button className="auth-refresh" onClick={refreshAuthStatus} disabled={authBusy !== ''}>刷新状态</button>
            {['freedrama', 'gcrush'].map((provider) => {
              const loggedIn = !!authStatus[provider]?.loggedIn;
              return <div className="auth-provider" key={provider}><span className={`auth-state ${loggedIn ? 'logged-in' : ''}`}>{loggedIn ? '已授权' : '未登录'}</span><button className="auth-button" onClick={() => openAuth(provider)} disabled={authBusy !== ''}>{authBusy === provider ? '打开中…' : `${SOURCE_LABELS[provider]} 登录`}</button>{loggedIn && <button className="auth-logout" onClick={() => logout(provider)} disabled={authBusy !== ''}>退出</button>}</div>;
            })}
          </div>
        </div>
        <div className="platform-source-status">
          {(searchData?.sources || Object.keys(SOURCE_LABELS).map((provider) => ({ provider, providerName: SOURCE_LABELS[provider], available: null }))).map((source) => (
            <span key={source.provider} className={`source-status ${source.available === false ? 'offline' : source.available === true ? 'online' : ''}`}>
              <i /> {source.providerName || SOURCE_LABELS[source.provider]} {source.available === false ? '不可用' : source.available === true ? `· ${source.total || 0}` : ''}
            </span>
          ))}
        </div>
        {searchData && <div className="filter-row"><button className={sourceFilter === 'all' ? 'filter active' : 'filter'} onClick={() => setSourceFilter('all')}>全部 ({searchData.results.length})</button>{searchData.sources.filter((s) => s.available).map((s) => <button key={s.provider} className={sourceFilter === s.provider ? 'filter active' : 'filter'} onClick={() => setSourceFilter(s.provider)}>{s.providerName}</button>)}</div>}
        {searchData?.sources.some((s) => s.available === false) && <div className="platform-notice"><AlertCircle size={15} /><span>{searchData.sources.filter((s) => s.available === false).map((s) => `${s.providerName}：${s.error}`).join('；')}</span>{searchData.sources.some((s) => s.provider === 'dramadunyam' && s.available === false) && <button className="auth-button" onClick={openManualVerify} disabled={authBusy !== ''}>{authBusy === 'dramadunyam' ? '打开中…' : '打开人工验证窗口'}</button>}</div>}
      </div>

      {error && <div className="platform-alert error">{error}</div>}
      {message && <div className="platform-alert success">{message} {onNavigate && <button className="inline-link" onClick={() => onNavigate('manager')}>查看下载管理</button>}</div>}

      {series && detailOpen && <aside className="detail-drawer" aria-label="剧集详情侧边栏">
        <div className="drawer-topbar"><span>剧集详情</span><button className="drawer-close" onClick={() => setDetailOpen(false)} title="隐藏侧边栏"><X size={18} /> 隐藏</button></div>
        <div className="detail-info">{series.cover ? <img className="detail-cover" src={series.cover} alt="" /> : <div className="detail-cover placeholder"><Film size={24} /></div>}<div><h3>《{series.title}》</h3><div className="detail-meta"><span>{SOURCE_LABELS[series.provider]}</span><span>全剧 {series.total || series.episodes?.length || 0} 集</span></div>{series.accessNote && <p className="detail-note">{series.accessNote}</p>}</div></div>
        <div className="detail-actions">{series.episodes?.some((ep) => ep.downloadable) && <button className="btn btn-primary" onClick={download}><Download size={16} /> 下载选中 ({selectedCount}/{allDownloadable.length})</button>}<button className="btn btn-outline" onClick={() => window.electronAPI.openExternalUrl(series.url)}><ExternalLink size={15} /> 打开来源</button></div>
        {series.externalLinks?.length > 0 && <div className="external-links">{series.externalLinks.map((link) => <button key={link.url} className="external-link" onClick={() => window.electronAPI.openExternalUrl(link.url)}><ExternalLink size={15} /> {link.label} <span>{link.url}</span></button>)}</div>}
        {series.episodes?.length > 0 ? <div className="episode-list">{series.episodes.map((ep) => { const can = !!ep.downloadable; const checked = selected.has(ep.id); return <button key={ep.id} className={`episode-row ${checked ? 'checked' : ''} ${!can ? 'locked' : ''}`} onClick={() => can && toggle(ep.id)} disabled={!can}><span className="episode-check">{checked ? <CheckSquare size={17} /> : <Square size={17} />}</span><span className="episode-number">第 {ep.index} 集</span><span className="episode-title">{ep.title}</span><span className="episode-state">{can ? '可下载' : '需要授权'}</span></button>; })}</div> : <div className="platform-empty detail-empty">该来源没有可由客户端直接下载的媒体分集，请使用上方外链。</div>}
      </aside>}
      {visibleResults.length > 0 && <div className="platform-results"><div className="result-heading">找到 {visibleResults.length} 部资源</div><div className="result-grid">{visibleResults.map((item) => <button className="result-item" key={`${item.provider}-${item.id}`} onClick={() => resolve(item)} disabled={resolving}><div className="result-cover">{item.cover ? <img src={item.cover} alt="" /> : <Film size={24} />}</div><div className="result-body"><div className="result-title">{item.title}</div><div className="result-provider">{SOURCE_LABELS[item.provider]} · {item.episodeCount ? `${item.episodeCount} 集` : '详情可查'}</div><div className={`result-access ${item.access}`}>{item.access === 'cloud' ? '网盘外链' : item.access === 'locked' ? '受限内容' : item.access === 'partial' ? `部分可用 · ${item.freeEpisodes || 0} 集` : '可解析'}</div></div></button>)}</div></div>}
      {searchData && visibleResults.length === 0 && <div className="platform-empty">当前来源没有匹配资源</div>}
    </div>
  );
}

export default PlatformDownload;
