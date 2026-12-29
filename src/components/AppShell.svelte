<script lang="ts">
  import { onMount } from 'svelte';
  import {
    deleteFavorite,
    deleteResultHistory,
    clearAllSyncableData,
    importBackupData,
    listFavorites,
    listResultHistory,
    recordResultAction,
    saveFavorite,
    type FavoriteItem,
    type ResultHistoryItem,
  } from '../lib/storage';
  import Icon from './Icon.svelte';
  import ChiNumber from './ChiNumber.svelte';
  import { syncWithCloud } from '../lib/sync';
  import {
    beginChiAuthLogin,
    clearStoredToken,
    finishChiAuthLoginIfCallback,
    getStoredToken,
    isChiAuthConfigured,
  } from '../lib/auth';
  import { buildConversionResults, converterSources, sourceForUrl } from '../lib/converter-sources';
  import { validateBackupData } from '../lib/backup';

  type Section = 'converter' | 'history' | 'favorites' | 'settings';
  type Theme = 'dark' | 'light' | 'system';
  const navigation: { id: Section; label: string; icon: string; color: string }[] = [
    { id: 'converter', label: '編號轉換', icon: 'arrow-up-right', color: '#D633C5' },
    { id: 'history', label: '歷史紀錄', icon: 'history', color: '#4A88FC' },
    { id: 'favorites', label: '我的收藏', icon: 'star', color: '#D99A00' },
    { id: 'settings', label: '設定', icon: 'settings', color: '#35BDD8' },
  ];

  let activeSection: Section = 'converter';
  let theme: Theme = 'system';
  let resultHistory: ResultHistoryItem[] = [];
  let favorites: FavoriteItem[] = [];
  let favoriteTitle = '';
  let favoriteUrl = '';
  let favoriteNotes = '';
  let favoriteQuery = '';
  let favoriteSort: 'newest' | 'oldest' | 'title' | 'updated' = 'newest';
  let editingFavoriteId: string | null = null;
  let storageError = '';
  let notice = '';
  let resultQuery = '';
  let resultSort: 'newest' | 'oldest' = 'newest';
  let converterInput = '';
  let converterSite = 'AUTO';
  let converterOutput = '';
  let converterUrl = '';
  let converterUrls: string[] = [];
  let converterResults: { key: string; label: string; url: string }[] = [];

  function updateConverterOutput() {
    converterResults = buildConversionResults(converterInput, converterSite);
    converterUrls = converterResults.map((result) => result.url);
    converterUrl = converterUrls[0] ?? '';
    converterOutput = converterUrls.join('\n');
  }
  function clearConverter() {
    converterInput = '';
    converterOutput = '';
    converterUrl = '';
    converterUrls = [];
    converterResults = [];
    notice = '';
  }

  async function pasteConverterInput() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        notice = '剪貼簿目前沒有文字。';
        return;
      }
      converterInput = text.trim().toLowerCase();
      updateConverterOutput();
      notice = '已貼上剪貼簿內容。';
    } catch {
      notice = '無法讀取剪貼簿，請確認瀏覽器權限後再試。';
    }
  }

  function randomConverter() {
    converterInput = String(Math.floor(Math.random() * 900000) + 100000);
    updateConverterOutput();
  }

  async function copyConverterOutput() {
    if (!converterOutput) return;
    try {
      await navigator.clipboard.writeText(converterOutput);
    } catch {
      notice = '無法存取剪貼簿，請手動複製結果。';
      return;
    }
    try {
      for (const result of converterResults) await logResultAction(result, 'copy');
      notice = '已複製並記錄轉換結果。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '無法保存轉換歷史紀錄。';
      notice = '已複製結果，但無法保存完整歷史紀錄。';
    }
  }

  async function shareConverterOutput() {
    if (!converterOutput) return;
    const shareText = converterOutput;
    const usedNativeShare = typeof navigator.share === 'function';
    try {
      if (usedNativeShare) await navigator.share({ text: shareText });
      else await navigator.clipboard.writeText(shareText);
    } catch {
      notice = usedNativeShare ? '分享已取消或目前瀏覽器不支援。' : '無法存取剪貼簿，請手動複製結果。';
      return;
    }
    try {
      for (const result of converterResults) await logResultAction(result, usedNativeShare ? 'share' : 'copy');
      notice = usedNativeShare ? '已分享並記錄轉換結果。' : '瀏覽器不支援分享，已複製並記錄轉換結果。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '無法保存轉換歷史紀錄。';
      notice = usedNativeShare ? '已分享結果，但無法保存完整歷史紀錄。' : '已複製結果，但無法保存完整歷史紀錄。';
    }
  }

  $: normalizedResultQuery = resultQuery.toLocaleLowerCase();
  $: filteredResultHistory = resultHistory
    .filter((item) =>
      [item.url, item.sourceLabel].some((value) =>
        value.toLocaleLowerCase().includes(normalizedResultQuery),
      ),
    )
    .sort((a, b) =>
      resultSort === 'oldest' ? a.lastActionAt - b.lastActionAt : b.lastActionAt - a.lastActionAt,
    );
  $: normalizedFavoriteQuery = favoriteQuery.toLocaleLowerCase();
  $: filteredFavorites = favorites
    .filter((item) =>
      [item.title, item.url, item.notes ?? '', favoriteSourceLabel(item)].some((value) =>
        value.toLocaleLowerCase().includes(normalizedFavoriteQuery),
      ),
    )
    .sort((a, b) =>
      favoriteSort === 'oldest' ? a.createdAt - b.createdAt
        : favoriteSort === 'title' ? a.title.localeCompare(b.title, 'zh-TW')
        : favoriteSort === 'updated' ? b.updatedAt - a.updatedAt
        : b.createdAt - a.createdAt,
    );
  $: favoriteGroups = groupFavorites(filteredFavorites);

  function favoriteSourceLabel(item: FavoriteItem): string {
    return item.source && converterSources[item.source] ? converterSources[item.source].label : sourceForUrl(item.url).label;
  }

  function groupFavorites(items: FavoriteItem[]): { label: string; items: FavoriteItem[] }[] {
    const groups = new Map<string, FavoriteItem[]>();
    for (const item of items) {
      const label = favoriteSourceLabel(item);
      const group = groups.get(label);
      if (group) group.push(item);
      else groups.set(label, [item]);
    }
    return Array.from(groups, ([label, groupedItems]) => ({ label, items: groupedItems }));
  }
  async function logResultAction(result: {key:string;label:string;url:string}, action: 'open'|'copy'|'share') {
    const timestamp = Date.now();
    await recordResultAction({ id: crypto.randomUUID(), url: result.url, source: result.key, sourceLabel: result.label, lastAction: action, lastActionAt: timestamp, createdAt: timestamp });
    resultHistory = await listResultHistory();
  }
  async function openResult(result: {key:string;label:string;url:string}) {
    window.open(result.url, '_blank', 'noopener,noreferrer');
    try { await logResultAction(result, 'open'); notice = '已記錄開啟的' + result.label + '網址。'; }
    catch (error) { storageError = error instanceof Error ? error.message : '無法保存歷史紀錄。'; }
  }
  async function copyResult(result: {key:string;label:string;url:string}) {
    try {
      await navigator.clipboard.writeText(result.url);
    } catch {
      notice = '無法存取剪貼簿，請確認瀏覽器權限或手動複製網址。';
      return;
    }
    try {
      await logResultAction(result, 'copy');
      notice = '已複製並記錄' + result.label + '網址。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '無法保存歷史紀錄。';
      notice = '已複製網址，但無法保存歷史紀錄。';
    }
  }
  async function shareResult(result: {key:string;label:string;url:string}) {
    const usedNativeShare = typeof navigator.share === 'function';
    try {
      if (usedNativeShare) await navigator.share({ text: result.url });
      else await navigator.clipboard.writeText(result.url);
    } catch {
      notice = usedNativeShare ? '分享已取消或目前瀏覽器不支援。' : '無法存取剪貼簿，請手動複製網址。';
      return;
    }
    try {
      await logResultAction(result, usedNativeShare ? 'share' : 'copy');
      notice = usedNativeShare
        ? '已分享並記錄' + result.label + '網址。'
        : '瀏覽器不支援分享，已複製並記錄' + result.label + '網址。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '無法保存歷史紀錄。';
      notice = usedNativeShare
        ? '已分享網址，但無法保存歷史紀錄。'
        : '已複製網址，但無法保存歷史紀錄。';
    }
  }
  async function toggleHistoryFavorite(item: ResultHistoryItem) {
    const existing = favorites.find((favorite) => favorite.url === item.url);
    try {
      if (existing) { await deleteFavorite(existing.id); notice = '已從收藏移除。'; }
      else { const timestamp = Date.now(); await saveFavorite({ id: crypto.randomUUID(), url: item.url, source: item.source, title: item.sourceLabel + ' · ' + item.url, createdAt: timestamp, updatedAt: timestamp }); notice = '已加入收藏。'; }
      favorites = await listFavorites();
    } catch (error) { storageError = error instanceof Error ? error.message : '更新收藏失敗。'; }
  }
  async function removeHistoryItem(id: string) {
    try { await deleteResultHistory(id); resultHistory = await listResultHistory(); notice = '已刪除這筆歷史紀錄。'; }
    catch (error) { storageError = error instanceof Error ? error.message : '刪除歷史紀錄失敗。'; }
  }
  function actionLabel(action: ResultHistoryItem['lastAction']): string { return action === 'open' ? '開啟' : action === 'copy' ? '複製' : '分享'; }

  async function addFavorite() {
    storageError = '';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(favoriteUrl.trim());
      if ((parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') || !parsedUrl.hostname || parsedUrl.username || parsedUrl.password) throw new Error('Only safe HTTP(S) URLs are supported.');
    } catch {
      storageError = '請輸入有效的 http 或 https 網址。';
      return;
    }
    const timestamp = Date.now();
    const normalizedUrl = parsedUrl.href;
    const conflictingFavorite = favorites.find((item) => item.url === normalizedUrl && item.id !== editingFavoriteId);
    if (editingFavoriteId && conflictingFavorite) {
      storageError = '這個網址已存在於另一筆收藏，請先取消另一筆收藏或改用不同網址。';
      return;
    }
    const existing = favorites.find((item) => item.id === editingFavoriteId) ?? favorites.find((item) => item.url === normalizedUrl);
    const item: FavoriteItem = {
      id: existing?.id ?? crypto.randomUUID(),
      url: normalizedUrl,
      source: existing?.source ?? sourceForUrl(normalizedUrl).key,
      title: favoriteTitle.trim() || parsedUrl.hostname,
      notes: favoriteNotes.trim() || undefined,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    try {
      await saveFavorite(item);
      favorites = await listFavorites();
      favoriteTitle = '';
      favoriteUrl = '';
      favoriteNotes = '';
      editingFavoriteId = null;
      notice = existing ? '已更新這個收藏。' : '已加入收藏。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '保存收藏失敗。';
    }
  }

  function editFavorite(item: FavoriteItem) {
    editingFavoriteId = item.id;
    favoriteTitle = item.title;
    favoriteUrl = item.url;
    favoriteNotes = item.notes ?? '';
    storageError = '';
    notice = '';
    document.querySelector('.favorite-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cancelFavoriteEdit() {
    editingFavoriteId = null;
    favoriteTitle = '';
    favoriteUrl = '';
    favoriteNotes = '';
    storageError = '';
  }

  async function removeFavorite(id: string) {
    try {
      await deleteFavorite(id);
      favorites = await listFavorites();
      notice = '已取消收藏。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '刪除收藏失敗。';
    }
  }

  // chi-system v2.2.0：主題邏輯唯一來源是 public/chi-system/theme.js（window.ChiTheme，
  // key chi-theme-mode，三態 system/light/dark，預設跟隨系統）。這裡只是薄包裝：讀取／
  // 寫入都走 ChiTheme，不再讀寫舊 key h-tools-theme，也不再自己算系統主題。
  // 備份／同步存的 settings.theme 值（'system'|'light'|'dark'）語意不變。
  type ChiThemeApi = { getMode: () => Theme; setMode: (mode: Theme) => void };
  function chiTheme(): ChiThemeApi | undefined {
    return (window as unknown as { ChiTheme?: ChiThemeApi }).ChiTheme;
  }

  function syncThemeFromChi() {
    const api = chiTheme();
    if (api) theme = api.getMode();
  }

  function applyTheme(value: Theme) {
    chiTheme()?.setMode(value);
    theme = value;
  }

  let importFileInput: HTMLInputElement | undefined;
  let dataBusy = false;
  let syncBusy = false;
  let syncError = '';
  let lastSyncedAt = '';
  const syncWorkerUrl = (import.meta.env.PUBLIC_SYNC_WORKER_URL ?? '').trim();
  const chiAuthConfigured = isChiAuthConfigured();
  let authToken = '';
  let authBusy = false;
  const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

  async function loginForSync() {
    if (authBusy) return;
    authBusy = true;
    syncError = '';
    try {
      await beginChiAuthLogin();
    } catch (error) {
      syncError = error instanceof Error ? error.message : '登入失敗，請稍後再試。';
      authBusy = false;
    }
  }

  function logoutSync() {
    clearStoredToken();
    authToken = '';
    notice = '已登出，同步需要重新登入。';
  }

  async function runCloudSync() {
    if (!syncWorkerUrl || syncBusy) return;
    if (!authToken) {
      await loginForSync();
      return;
    }
    syncBusy = true;
    syncError = '';
    notice = '';
    try {
      const result = await syncWithCloud(syncWorkerUrl, theme, authToken);
      lastSyncedAt = result.syncedAt;
      try { localStorage.setItem('h-tools-last-synced-at', result.syncedAt); } catch { /* Status remains available for this session. */ }
      const [savedHistory, savedFavorites] = await Promise.all([
        listResultHistory(), listFavorites(),
      ]);
      resultHistory = savedHistory;
      favorites = savedFavorites;
      const remoteTheme = result.document.settings?.theme;
      if (remoteTheme === 'system' || remoteTheme === 'light' || remoteTheme === 'dark') applyTheme(remoteTheme);
      notice = '同步完成。';
    } catch (error) {
      syncError = error instanceof Error ? error.message : '同步失敗，請稍後再試。';
      if (syncError.includes('重新登入')) {
        clearStoredToken();
        authToken = '';
      }
    } finally {
      syncBusy = false;
    }
  }

  async function exportBackup() {
    dataBusy = true;
    storageError = '';
    try {
      const [savedHistory, savedFavorites] = await Promise.all([
        listResultHistory(), listFavorites(),
      ]);
      resultHistory = savedHistory;
      favorites = savedFavorites;
      const backup = {
        format: 'h-tools-backup',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        settings: { theme },
        resultHistory: savedHistory,
        favorites: savedFavorites,
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'h-tools-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice = '備份已匯出，請妥善保存 JSON 檔案。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '匯出備份失敗。';
    } finally {
      dataBusy = false;
    }
  }

  async function importBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    dataBusy = true;
    storageError = '';
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('備份檔超過 10 MB，無法匯入。');
      const parsed: unknown = JSON.parse(await file.text());
      const backup = validateBackupData(parsed);
      const { resultHistory: importedHistory, favorites: importedFavorites } = backup;
      if (!window.confirm(`即將合併備份資料：${importedHistory.length} 筆歷史、${importedFavorites.length} 筆收藏。現有資料不會整批清除，同 ID 或同網址的項目可能更新。要繼續嗎？`)) return;

      await importBackupData(
        importedHistory as ResultHistoryItem[],
        importedFavorites as FavoriteItem[],
      );
      resultHistory = await listResultHistory();
      favorites = await listFavorites();
      const importedTheme = (backup.settings as { theme?: unknown } | undefined)?.theme;
      if (importedTheme === 'system' || importedTheme === 'light' || importedTheme === 'dark') applyTheme(importedTheme);
      notice = '備份匯入完成，現有資料已與備份合併。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '匯入備份失敗。';
    } finally {
      dataBusy = false;
      input.value = '';
    }
  }

  async function clearAllLocalData() {
    if (!window.confirm('確定刪除此裝置上的所有歷史紀錄與收藏？此操作無法復原，請先匯出備份。')) return;
    dataBusy = true;
    storageError = '';
    try {
      await clearAllSyncableData();
      resultHistory = [];
      favorites = [];
      notice = '已清除本機資料，介面主題設定仍保留。';
    } catch (error) {
      storageError = error instanceof Error ? error.message : '清除資料失敗，請重新載入後檢查資料狀態。';
      resultHistory = await listResultHistory().catch(() => resultHistory);
      favorites = await listFavorites().catch(() => favorites);
    } finally {
      dataBusy = false;
    }
  }


  onMount(() => {
    try {
      syncThemeFromChi();
    } catch {
      storageError = '讀取本機設定失敗，部分狀態可能已重設。';
    }
    try { lastSyncedAt = localStorage.getItem('h-tools-last-synced-at') ?? ''; } catch { /* Sync status is optional. */ }
    authToken = getStoredToken();
    finishChiAuthLoginIfCallback()
      .then((token) => {
        if (token) {
          authToken = token;
          activeSection = 'settings';
          notice = 'Chi Auth 已登入，可以同步了。';
        }
      })
      .catch((error) => {
        activeSection = 'settings';
        syncError = error instanceof Error ? error.message : '登入失敗，請稍後再試。';
      });
    // 系統主題改變時由 theme.js 即時跟著變（system 模式），這裡只同步設定頁顯示的 mode。
    const onChiThemeChange = (event: Event) => {
      const mode = (event as CustomEvent<{ mode: Theme }>).detail?.mode;
      if (mode === 'dark' || mode === 'light' || mode === 'system') theme = mode;
    };
    window.addEventListener('chi-theme-change', onChiThemeChange);
    listFavorites().then((value) => { favorites = value; })
      .catch((error) => { storageError = error instanceof Error ? error.message : '讀取收藏失敗。'; });
    listResultHistory().then((value) => { resultHistory = value; })
      .catch((error) => { storageError = error instanceof Error ? error.message : '讀取歷史紀錄失敗。'; });
    return () => {
      window.removeEventListener('chi-theme-change', onChiThemeChange);
    };
  });
</script>

<svelte:head>
  <title>{(navigation.find((item) => item.id === activeSection)?.label ?? 'Chi Tools') + ' · Chi Tools'}</title>
</svelte:head>

<div class="app-frame">
  <aside class="sidebar">
    <a class="brand" href="/" aria-label="Chi Tools 首頁"><span class="brand-mark"><img class="brand-logo-light" src="https://raw.githubusercontent.com/47tsai/chi-system/7d7b85fa5e504d237d1d1494e3cac1387b2246f6/logo/h-b.png" alt=""><img class="brand-logo-dark" src="https://raw.githubusercontent.com/47tsai/chi-system/7d7b85fa5e504d237d1d1494e3cac1387b2246f6/logo/h-w.png" alt=""></span><span><strong>Chi Tools</strong></span></a>
    <nav aria-label="主要導覽">
      {#each navigation as item}
        <button class:active={activeSection === item.id} aria-current={activeSection === item.id ? 'page' : undefined} class="nav-item" onclick={() => { activeSection = item.id; notice = ''; }}>
          <span class="nav-icon" style="color:{item.color}" aria-hidden="true"><Icon name={item.icon} size={19} /></span><span class="nav-text">{item.label}</span>
          {#if item.id === 'history'}<span class="nav-count"><ChiNumber value={resultHistory.length} label={resultHistory.length + ' 筆歷史紀錄'} /></span>{:else if item.id === 'favorites'}<span class="nav-count"><ChiNumber value={favorites.length} label={favorites.length + ' 筆收藏'} /></span>{/if}
        </button>
      {/each}
    </nav>
    <div class="sidebar-bottom">
      <div class="local-status"><span class="status-dot"></span><span><strong>本機模式</strong></span></div>
      <div class="sidebar-foot">Chi Tools 0.1.2</div>
    </div>
  </aside>

  <main class="main-area">
    <header class="topbar">
      <a class="topbar-brand" href="/" aria-label="Chi Tools 首頁"><span class="brand-mark"><img class="brand-logo-light" src="https://raw.githubusercontent.com/47tsai/chi-system/7d7b85fa5e504d237d1d1494e3cac1387b2246f6/logo/h-b.png" alt=""><img class="brand-logo-dark" src="https://raw.githubusercontent.com/47tsai/chi-system/7d7b85fa5e504d237d1d1494e3cac1387b2246f6/logo/h-w.png" alt=""></span><strong>Chi Tools</strong></a>
      <div class="topbar-actions"><span class="sync-label"><span class="status-dot"></span></span></div>
    </header>

    <div class="content">
      {#if activeSection === 'settings'}
        <section class="page-heading"><div><h1>設定</h1></div></section>
        <section class="settings-card">
          <div class="settings-section-heading"><h2>外觀</h2></div>
          <div class="setting-row"><div><strong>介面主題</strong></div><div class="theme-options">{#each [{id:'system',label:'系統'},{id:'light',label:'淺色'},{id:'dark',label:'深色'}] as option}<button class:selected={theme === option.id} class="theme-option" aria-pressed={theme === option.id} onclick={() => applyTheme(option.id as Theme)}>{option.label}</button>{/each}</div></div>
        </section>
        <section class="settings-card settings-data-card">
          <div class="settings-section-heading"><h2>資料管理</h2></div>
          <div class="settings-data-stats"><div><strong><ChiNumber value={resultHistory.length} label={resultHistory.length + ' 筆歷史紀錄'} /></strong><span>歷史紀錄</span></div><div><strong><ChiNumber value={favorites.length} label={favorites.length + ' 筆收藏'} /></strong><span>收藏</span></div></div>
          <div class="setting-row"><div><strong>匯出備份</strong></div><button class="secondary-button" disabled={dataBusy} onclick={() => void exportBackup()}><Icon name="external-link" size={15} /> 匯出 JSON</button></div>
          <div class="setting-row"><div><strong>匯入備份</strong></div><div class="setting-action"><input bind:this={importFileInput} class="visually-hidden-file" type="file" accept="application/json,.json" aria-label="選擇 Chi Tools 備份檔" onchange={importBackup} /><button class="secondary-button" disabled={dataBusy} onclick={() => importFileInput?.click()}><Icon name="paste" size={15} /> 選擇備份檔</button></div></div>
          <div class="setting-row"><div><strong>清除本機資料</strong></div><button class="danger-button" disabled={dataBusy} onclick={() => void clearAllLocalData()}><Icon name="trash" size={15} /> 清除資料</button></div>
        </section>
        <section class="settings-card settings-sync-card">
          <div class="settings-section-heading"><h2>雲端同步</h2><span class="setting-badge muted">{!syncWorkerUrl || !chiAuthConfigured ? '未設定' : authToken ? '已登入' : '待登入'}</span></div>
          {#if syncWorkerUrl && chiAuthConfigured}
            <div class="sync-controls">
              {#if authToken}
                <button class="primary-button" type="button" onclick={() => void runCloudSync()} disabled={syncBusy}>{syncBusy ? '同步中…' : '立即同步'}</button>
                <button class="secondary-button" type="button" onclick={logoutSync} disabled={syncBusy}>登出</button>
              {:else}
                <button class="primary-button" type="button" onclick={() => void loginForSync()} disabled={authBusy}>{authBusy ? '前往登入…' : '使用 Chi Auth 登入'}</button>
              {/if}
            </div>
            {#if !authToken}<p class="sync-last-success">同步寫入需要登入 Chi Auth；未登入時本機工具照常可用。</p>{/if}
          {:else if syncWorkerUrl}
            <div class="setting-row"><div><strong>同步授權尚未設定</strong></div><button class="secondary-button" disabled>立即同步</button></div>
            <p class="sync-last-success">Chi Auth 尚未登記此站，同步暫時停用；本機工具照常可用。</p>
          {:else}
            <div class="setting-row"><div><strong>尚未設定同步服務</strong></div><button class="secondary-button" disabled>立即同步</button></div>
          {/if}
          {#if lastSyncedAt}<p class="sync-last-success">上次同步：{new Date(lastSyncedAt).toLocaleString('zh-TW', { hour12: false })}</p>{/if}
          {#if syncError}<p class="sync-error" role="alert">{syncError}</p>{/if}
        </section>
      {:else if activeSection === 'history'}
        <section class="page-heading"><div><h1>歷史紀錄</h1></div><span class="count-pill"><ChiNumber value={resultHistory.length} label={resultHistory.length + ' 筆'} /> 筆</span></section>
        <section class="records-section full-records"><div class="history-toolbar"><label class="search-field"><span><Icon name="search" size={17} /></span><input bind:value={resultQuery} placeholder="搜尋網址或來源站…" aria-label="搜尋結果歷史紀錄" /></label><label class="sort-field">排序<select bind:value={resultSort} aria-label="歷史紀錄排序"><option value="newest">最近操作</option><option value="oldest">最早操作</option></select></label></div>
          {#if filteredResultHistory.length === 0}<div class="record-list empty-state"><div class="empty-icon"><Icon name="history" size={24} /></div><strong>{resultHistory.length ? '沒有符合的紀錄' : '目前沒有歷史紀錄'}</strong><span>{resultHistory.length ? '試試其他關鍵字' : '開啟、複製或分享轉換結果後，就會自動記錄在這裡'}</span></div>
          {:else}<div class="favorite-list">{#each filteredResultHistory as item (item.id)}<article class="favorite-row"><div class="record-symbol"><Icon name="external-link" size={20} /></div><div class="record-info"><strong>{item.sourceLabel}<span class="record-tag">{actionLabel(item.lastAction)}</span></strong><a href={item.url} target="_blank" rel="noopener noreferrer" onclick={() => void logResultAction({key:item.source,label:item.sourceLabel,url:item.url}, 'open')}>{item.url}</a><small>{new Date(item.lastActionAt).toLocaleString('zh-TW', { hour12: false })}</small></div><button class="edit-favorite" aria-label={favorites.some((favorite) => favorite.url === item.url) ? '取消收藏' : '加入收藏'} title={favorites.some((favorite) => favorite.url === item.url) ? '取消收藏' : '加入收藏'} onclick={() => toggleHistoryFavorite(item)}>{#if favorites.some((favorite) => favorite.url === item.url)}<Icon name="star-filled" size={17} />{:else}<Icon name="star" size={17} />{/if}</button><button class="open-favorite" aria-label="複製網址" title="複製網址" onclick={() => void copyResult({key:item.source,label:item.sourceLabel,url:item.url})}><Icon name="copy" size={16} /></button><button class="delete-button" aria-label="刪除歷史紀錄" title="刪除紀錄" onclick={() => removeHistoryItem(item.id)}><Icon name="trash" size={16} /></button></article>{/each}</div>{/if}
        </section>
      {:else if activeSection === 'converter'}
        <section class="page-heading"><h1>編號轉換</h1></section>
        <section class="converter-layout">
          <div class="converter-source-card">
            <label class="converter-source-label" for="converter-site">來源</label>
            <select id="converter-site" class="converter-site-select" bind:value={converterSite} onchange={() => { converterInput = converterInput.toLowerCase(); updateConverterOutput(); }}>
              <option value="AUTO">自動識別</option>
              <option value="N">N 站（nhentai）</option>
              <option value="W">紳士漫畫</option>
              <option value="JM">禁漫天堂</option>
              <option value="P">Pixiv</option>
              <option value="M">MissAV</option>
              <option value="J">Jable</option>
            </select>
            <div class="converter-input-wrap">
              <input id="converter-id" class="converter-id-input" bind:value={converterInput} oninput={() => { converterInput = converterInput.toLowerCase(); updateConverterOutput(); }} placeholder="輸入編號或文字" aria-label="作品編號或文字" />
              <div class="converter-input-actions">
                <button class="converter-icon-button" aria-label="貼上編號" title="貼上" onclick={pasteConverterInput}><Icon name="paste" size={18} /></button>
                <button class="converter-icon-button" aria-label="清除" title="清除" onclick={clearConverter}><Icon name="x" size={18} /></button>
                {#if converterSite !== 'M' && converterSite !== 'J'}<button class="converter-icon-button" aria-label="隨機編號" title="隨機編號" onclick={randomConverter}><Icon name="shuffle" size={18} /></button>{/if}
              </div>
            </div>
          </div>
          <div class="converter-output-card">
            <div class="converter-output-label">轉換結果</div>
            {#if converterResults.length > 0}
              {#if converterResults.length > 1}
                <div class="converter-bulk-actions"><span class="count-pill"><ChiNumber value={converterResults.length} label={converterResults.length + ' 個結果'} /> 個結果</span><button class="secondary-button" onclick={copyConverterOutput}><Icon name="copy" size={15} /> 複製全部網址</button></div>
              {/if}
              <div class="converter-multi-results" class:single={converterResults.length === 1}>
                {#each converterResults as result (result.key)}
                  <div class="converter-multi-result">
                    <div class="converter-multi-heading">{result.label}</div>
                    <div class="converter-multi-url">{result.url}</div>
                    <div class="converter-multi-actions">
                      <button class="secondary-button" onclick={() => void openResult(result)}><Icon name="external-link" size={15} /> 開啟</button>
                      <button class="secondary-button" onclick={() => void copyResult(result)}><Icon name="copy" size={15} /> 複製</button>
                      <button class="secondary-button" onclick={() => void shareResult(result)}><Icon name="share" size={15} /> 分享</button>
                    </div>
                  </div>
                {/each}
              </div>
            {:else}
              <div class="converter-output-row">
                <div class="converter-output-text" aria-live="polite">轉換結果</div>
              </div>
            {/if}
          </div>
        </section>
      {:else}
        <section class="page-heading"><div><h1>我的收藏</h1></div><span class="count-pill"><ChiNumber value={favorites.length} label={favorites.length + ' 筆'} /> 筆</span></section>
        <section class="favorite-editor">
          <div class="editor-heading"><div class="placeholder-icon"><Icon name="star" size={22} /></div><div><h2>{editingFavoriteId ? '編輯收藏' : '新增收藏'}</h2></div></div>
          <form class="favorite-form" onsubmit={(event) => { event.preventDefault(); void addFavorite(); }}>
            <label>網址 <input bind:value={favoriteUrl} type="url" required placeholder="https://example.com/page" /></label>
            <label>標題 <input bind:value={favoriteTitle} placeholder="留空時使用網站網域" /></label>
            <label>備註 <input bind:value={favoriteNotes} placeholder="選填，例如用途或關鍵字" /></label>
            <div class="favorite-form-actions"><button class="primary-button" type="submit">{editingFavoriteId ? '儲存變更' : '＋ 儲存收藏'}</button>{#if editingFavoriteId}<button class="secondary-button" type="button" onclick={cancelFavoriteEdit}>取消編輯</button>{/if}</div>
          </form>
        </section>
        <section class="records-section full-records">
          <div class="history-toolbar"><label class="search-field"><span><Icon name="search" size={17} /></span><input bind:value={favoriteQuery} placeholder="搜尋標題、網址或備註…" aria-label="搜尋收藏" /></label><label class="sort-field">排序<select bind:value={favoriteSort} aria-label="收藏排序"><option value="newest">最近加入</option><option value="oldest">最早加入</option><option value="updated">最近更新</option><option value="title">標題 A 到 Z</option></select></label></div>
          {#if filteredFavorites.length === 0}
            <div class="record-list empty-state"><div class="empty-icon"><Icon name="star" size={24} /></div><strong>{favorites.length ? '沒有符合的收藏' : '收藏清單是空的'}</strong><span>{favorites.length ? '試試其他關鍵字' : '新增網址即可收藏'}</span></div>
          {:else}
            {#each favoriteGroups as group (group.label)}<section class="favorite-group"><div class="section-heading"><h2>{group.label}</h2><span class="count-pill"><ChiNumber value={group.items.length} label={group.items.length + ' 筆'} /> 筆</span></div><div class="favorite-list">{#each group.items as item (item.id)}<article class="favorite-row"><div class="record-symbol"><Icon name="star-filled" size={20} /></div><div class="record-info"><strong>{item.title}</strong><a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a>{#if item.notes}<small>{item.notes}</small>{/if}<small>更新於 {new Date(item.updatedAt).toLocaleString('zh-TW', { hour12: false })}</small></div><button class="edit-favorite" aria-label={'編輯 ' + item.title} title="編輯收藏" onclick={() => editFavorite(item)}><Icon name="pencil" size={16} /></button><a class="open-favorite" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={'開啟 ' + item.title} title="在新分頁開啟"><Icon name="external-link" size={16} /></a><button class="delete-button" aria-label={'取消收藏 ' + item.title} title="取消收藏" onclick={() => removeFavorite(item.id)}><Icon name="trash" size={16} /></button></article>{/each}</div></section>{/each}
          {/if}
        </section>
      {/if}

      {#if storageError}<div class="toast error" role="alert">{storageError}<button aria-label="關閉錯誤訊息" onclick={() => storageError = ''}><Icon name="x" size={16} /></button></div>{/if}
      {#if notice}<div class="toast" role="status">{notice}<button aria-label="關閉通知" onclick={() => notice = ''}><Icon name="x" size={16} /></button></div>{/if}
    </div>
  </main>
</div>

<style>
  /* chi-system v2.2.0：以下 --bg/--panel/--text 等只是本站內部別名，一律指向 chi token；
   * 淺／深由 tokens.css 的 [data-chi-theme="dark"] 切換，本檔不再寫死主題色。 */
  .app-frame { --line-strong:var(--chi-color-border-strong); --card-shadow:0 1px 2px rgb(23 32 42 / 0.05); --gold:var(--chi-color-gold); --tech:var(--chi-color-accent-tech); --bg:var(--chi-color-canvas); --panel:var(--chi-color-surface); --panel-2:var(--chi-color-surface-sunken); --line:var(--chi-color-border-subtle); --text:var(--chi-color-text-primary); --muted:var(--chi-color-text-muted); --accent:var(--chi-color-accent); --accent-strong:var(--chi-color-focus-ring); display:flex; min-height:100vh; background-color:var(--bg); background-image:linear-gradient(var(--chi-color-grid-line) 1px,transparent 1px),linear-gradient(90deg,var(--chi-color-grid-line) 1px,transparent 1px); background-size:40px 40px; color:var(--text); font-variant-numeric:tabular-nums; }
  :global([data-chi-theme="dark"]) .app-frame { --card-shadow:0 1px 2px rgb(0 0 0 / 0.3); }
  .sidebar { width:228px; flex:0 0 228px; border-right:1px solid var(--line); padding:20px 12px 16px; display:flex; flex-direction:column; background:color-mix(in srgb, var(--bg) 88%, transparent); }
  .brand { display:flex; align-items:center; gap:10px; text-decoration:none; color:var(--text); padding:0 8px 20px; }
  .brand-mark { width:38px; height:38px; flex:0 0 38px; border-radius:0; display:grid; place-items:center; overflow:hidden; background:transparent; }
  .brand-mark img { display:block; width:100%; height:100%; object-fit:contain; }
  .brand-mark img.brand-logo-light { display:block; }
  .brand-mark img.brand-logo-dark { display:none; }
  :global([data-chi-theme="dark"]) .brand-mark img.brand-logo-light { display:none; }
  :global([data-chi-theme="dark"]) .brand-mark img.brand-logo-dark { display:block; }
  .brand strong { display:block; font-size:15px; font-weight:800; }
  @media (min-width:768px) { .topbar-brand { visibility:hidden; } }
  .topbar-brand { display:flex; align-items:center; gap:10px; min-width:0; text-decoration:none; color:var(--text); line-height:1; }
  .topbar-brand strong { display:block; margin:0; font-size:15px; line-height:1.2; font-weight:700; letter-spacing:.02em; }
  nav { display:grid; gap:3px; }.nav-item { display:flex; align-items:center; gap:10px; width:100%; border:0; color:var(--muted); background:transparent; border-radius:6px; padding:9px 10px; text-align:left; cursor:pointer; font-size:13px; }
  .nav-item:hover { background:var(--panel); color:var(--text); }.nav-item.active { color:var(--text); font-weight:700; background:color-mix(in srgb, var(--accent) 7%, transparent); box-shadow:inset 3px 0 0 var(--accent); }
  .nav-icon { display:grid; place-items:center; width:20px; line-height:1; }.nav-text { flex:1; min-width:0; }.nav-count { min-width:22px; padding:1px 7px; border-radius:999px; background:var(--panel-2); color:var(--muted); font-size:11px; line-height:18px; text-align:center; font-variant-numeric:tabular-nums; }.nav-item.active .nav-count { background:color-mix(in srgb, var(--accent) 14%, transparent); color:var(--accent); font-weight:700; }
  .sidebar-bottom { margin-top:auto; }.local-status { display:flex; align-items:center; gap:9px; border:1px solid var(--line); background:var(--panel); padding:10px 12px; border-radius:10px; box-shadow:var(--card-shadow); }
  .status-dot { width:7px; height:7px; flex:0 0 7px; background:var(--chi-color-success); border-radius:50%; box-shadow:0 0 0 4px color-mix(in srgb, var(--chi-color-success) 8%, transparent); }
  .local-status strong { display:block; font-size:11px; font-weight:600; }.local-status small { display:block; margin-top:3px; font-size:10px; color:var(--muted); }
  .sidebar-foot { color:var(--muted); font-size:11px; padding:14px 10px 0; }
  .main-area { min-width:0; flex:1; overflow-x:clip; }.topbar { box-sizing:border-box; min-height:56px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; padding:0 clamp(20px,4vw,54px); }
  .breadcrumb { display:flex; align-items:center; gap:11px; font-size:11px; color:var(--muted); }.breadcrumb .slash { color:var(--line); }.breadcrumb strong { color:var(--text); font-weight:500; }
  .topbar-actions { display:flex; align-items:center; gap:17px; }.sync-label { display:flex; align-items:center; gap:8px; color:var(--muted); font-size:10px; }.sync-label .status-dot { width:6px; height:6px; flex-basis:6px; }
  .content { position:relative; width:min(100%,1050px); margin:0 auto; padding:24px clamp(20px,4vw,44px) 22px; }
  .content::before { content:"C"; position:absolute; top:2px; right:8px; font-size:110px; font-weight:900; font-style:italic; line-height:1; color:transparent; -webkit-text-stroke:1.5px var(--chi-color-watermark); transform:rotate(-14deg); pointer-events:none; z-index:0; }
  .content > * { position:relative; z-index:1; }.page-heading { display:flex; justify-content:space-between; align-items:center; gap:16px; margin-bottom:18px; }
  h1 { font-size:26px; margin:0; line-height:1.25; font-weight:800; }
  .page-heading p { color:var(--muted); font-size:12px; margin:10px 0 0; line-height:1.7; }.heading-chip { display:flex; align-items:center; gap:8px; padding:8px 11px; border:1px solid var(--line); border-radius:999px; color:var(--muted); font-size:10px; white-space:nowrap; }.pulse { width:6px; height:6px; background:var(--chi-color-success); border-radius:50%; }
  .primary-button,.secondary-button { border-radius:6px; padding:9px 14px; border:1px solid transparent; cursor:pointer; font-size:12px; font-weight:700; transition:filter .2s; }.primary-button:hover,.secondary-button:hover { filter:brightness(1.08); }
  .primary-button { background:var(--chi-button-primary-background); color:var(--chi-button-primary-text); }.secondary-button { background:var(--chi-button-secondary-background); border-color:var(--chi-color-border-strong); color:var(--chi-button-secondary-text); }
  .records-section { margin-top:32px; }.section-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; }.section-heading h2 { font-size:15px; margin:0; }.section-heading p { font-size:10px; color:var(--muted); margin:6px 0 0; }.count-pill { border:1px solid var(--line); border-radius:999px; padding:2px 9px; font-size:11px; line-height:18px; color:var(--muted); background:var(--panel); white-space:nowrap; font-variant-numeric:tabular-nums; }
  .record-list { border:1px solid var(--line-strong); border-radius:10px; overflow:hidden; background:var(--panel); box-shadow:var(--card-shadow); }.record-row { display:flex; align-items:center; gap:13px; min-height:70px; padding:12px 16px; border-bottom:1px solid var(--line); }.record-row:last-child { border-bottom:0; }
  .record-symbol { display:grid; place-items:center; width:32px; height:32px; flex:0 0 32px; border-radius:8px; color:var(--accent); background:color-mix(in srgb, var(--accent) 9%, transparent); font-size:17px; }.record-tag { display:inline-block; margin-left:8px; padding:0 7px; border-radius:999px; background:var(--panel-2); color:var(--muted); font-size:10px; font-weight:600; line-height:18px; vertical-align:1px; }.record-info { min-width:0; flex:1; }.record-info strong { display:block; font-size:11px; font-weight:600; overflow-wrap:anywhere; }.record-info small { display:block; margin-top:5px; font-size:9px; color:var(--muted); }
  .record-duration { font-size:12px; font-variant-numeric:tabular-nums; letter-spacing:.03em; }.delete-button { width:27px; height:27px; border:1px solid transparent; background:transparent; color:var(--muted); border-radius:6px; font-size:19px; cursor:pointer; }.delete-button:hover { color:var(--chi-color-danger); border-color:color-mix(in srgb, var(--chi-color-danger) 35%, transparent); }
  .empty-state { min-height:124px; display:flex; flex-direction:column; justify-content:center; align-items:center; gap:8px; text-align:center; padding:25px 15px; }.empty-icon { display:grid; place-items:center; color:var(--accent); font-size:20px; margin-bottom:3px; }.empty-state strong { font-size:11px; font-weight:600; }.empty-state span { font-size:10px; color:var(--muted); line-height:1.6; }
  .text-button { display:block; width:100%; padding:13px; border:0; background:transparent; color:var(--accent); cursor:pointer; font-size:10px; } .favorite-editor { border:1px solid var(--line-strong); border-radius:10px; background:var(--panel); padding:16px; box-shadow:var(--card-shadow); }.editor-heading { display:flex; align-items:center; gap:12px; }.editor-heading .placeholder-icon { display:grid; place-items:center; width:24px; height:24px; margin:0; color:#D99A00; }.editor-heading h2 { margin:0; font-size:13px; }.editor-heading p { margin:6px 0 0; color:var(--muted); font-size:10px; line-height:1.6; }.favorite-form { display:grid; grid-template-columns:1.4fr 1fr 1fr auto; gap:10px; align-items:end; margin-top:14px; }.favorite-form label { display:grid; gap:7px; color:var(--muted); font-size:10px; }.favorite-form input { min-width:0; width:100%; border:1px solid var(--line-strong); border-radius:10px; padding:9px 10px; background:var(--bg); color:var(--text); font-size:10px; outline:none; }.favorite-form input:focus { border-color:var(--accent-strong); }.favorite-form .primary-button { white-space:nowrap; padding:10px 12px; }.favorite-group { margin-bottom:22px; }.favorite-group .section-heading { margin:18px 0 10px; }.favorite-list { border:1px solid var(--line-strong); border-radius:10px; overflow:hidden; background:var(--panel); box-shadow:var(--card-shadow); }.favorite-row { display:flex; align-items:center; gap:11px; padding:11px 12px; border-bottom:1px solid var(--line); }.favorite-row:last-child { border-bottom:0; }.favorite-row .record-info { overflow:hidden; }.favorite-row .record-info a { display:block; margin-top:5px; font-size:10px; color:var(--accent); text-decoration:none; overflow-wrap:anywhere; }.favorite-row .record-info a:hover { text-decoration:underline; }.favorite-row .record-info small { overflow-wrap:anywhere; }.edit-favorite { display:grid; place-items:center; width:29px; height:29px; flex:0 0 29px; border:1px solid var(--line); border-radius:6px; background:transparent; color:var(--accent); cursor:pointer; }.favorite-group .record-symbol { color:#D99A00; background:color-mix(in srgb, #D99A00 12%, transparent); }.open-favorite { display:grid; place-items:center; width:29px; height:29px; flex:0 0 29px; border:1px solid var(--line); border-radius:6px; color:var(--accent); text-decoration:none; }.settings-card { border:1px solid var(--line-strong); border-radius:10px; background:var(--panel); padding:0 18px; margin-bottom:12px; box-shadow:var(--card-shadow); }
  .settings-section-heading { display:flex; align-items:center; gap:12px; padding:14px 0 12px; border-bottom:1px solid var(--line); }.settings-section-heading > div:nth-child(2) { flex:1; min-width:0; }.settings-section-heading h2 { margin:0; font-size:13px; font-weight:650; }.settings-section-heading p { margin:6px 0 0; color:var(--muted); font-size:10px; line-height:1.7; }.settings-section-icon { display:grid; place-items:center; width:36px; height:36px; flex:0 0 36px; border:1px solid var(--line); border-radius:11px; background:var(--panel-2); color:var(--accent); }
  .settings-data-stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; padding:16px 0 4px; }.settings-data-stats > div { display:flex; flex-direction:column; gap:5px; padding:12px; border:1px solid var(--line); border-radius:10px; background:var(--bg); }.settings-data-stats strong { font-size:22px; font-weight:800; color:var(--text); font-variant-numeric:tabular-nums; }.settings-data-stats span { color:var(--muted); font-size:10px; }
  .setting-action { display:flex; align-items:center; gap:8px; }.visually-hidden-file { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }.danger-button { display:inline-flex; align-items:center; justify-content:center; gap:7px; padding:10px 12px; border:1px solid color-mix(in srgb, var(--chi-color-danger) 55%, transparent); border-radius:6px; color:var(--chi-color-danger); background:color-mix(in srgb, var(--chi-color-danger) 8%, transparent); font-size:10px; cursor:pointer; white-space:nowrap; }.danger-button:hover:not(:disabled) { background:color-mix(in srgb, var(--chi-color-danger) 18%, transparent); border-color:color-mix(in srgb, var(--chi-color-danger) 88%, transparent); }.danger-button:disabled { opacity:.45; cursor:not-allowed; }.setting-row .secondary-button { display:inline-flex; align-items:center; justify-content:center; gap:7px; white-space:nowrap; }
  .sync-explainer { display:flex; gap:12px; align-items:flex-start; padding:18px 0 4px; }.sync-status-icon { display:grid; place-items:center; width:36px; height:36px; flex:0 0 36px; border:1px solid var(--line); border-radius:11px; background:var(--panel-2); color:var(--muted); }.sync-explainer strong { font-size:11px; }.sync-explainer p { margin:6px 0 0; max-width:640px; color:var(--muted); font-size:10px; line-height:1.8; }
  .settings-sync-card .settings-section-heading { border-bottom:0; }.settings-sync-card .setting-row { margin-top:8px; }
  .sync-controls { display:flex; align-items:center; gap:10px; padding:14px 0 6px; }.sync-controls input { min-width:0; flex:1; padding:10px 12px; border:1px solid var(--line); border-radius:9px; background:var(--bg); color:var(--text); font:inherit; font-size:11px; outline:none; }.sync-controls input:focus { border-color:var(--accent); }.sync-last-success,.sync-error { margin:8px 0 14px; font-size:10px; line-height:1.6; }.sync-last-success { color:var(--muted); }.sync-error { color:var(--chi-color-danger); }

  .setting-row { display:flex; justify-content:space-between; align-items:center; gap:20px; padding:13px 0; border-bottom:1px solid var(--line); }.setting-row:last-child { border-bottom:0; }.setting-row strong { font-size:12px; }.setting-row p { margin:7px 0 0; max-width:470px; font-size:10px; color:var(--muted); line-height:1.7; }
  .theme-options { display:flex; padding:3px; gap:2px; border:1px solid var(--line); border-radius:10px; background:var(--panel-2); flex-shrink:0; }.theme-option { padding:6px 12px; border:0; background:transparent; color:var(--muted); border-radius:6px; cursor:pointer; font-size:11px; }.theme-option.selected { background:var(--panel); color:var(--text); font-weight:700; box-shadow:var(--card-shadow); }
  .setting-badge { border:1px solid color-mix(in srgb, var(--chi-color-success) 32%, transparent); color:var(--chi-color-success); background:color-mix(in srgb, var(--chi-color-success) 8%, transparent); border-radius:999px; padding:2px 9px; white-space:nowrap; font-size:11px; line-height:18px; }.setting-badge.muted { color:var(--muted); border-color:var(--line); background:transparent; letter-spacing:0; }
  .history-toolbar { display:flex; align-items:center; gap:12px; margin-bottom:13px; }
  .history-toolbar .search-field { flex:1; margin:0; }
  .sort-field { display:flex; align-items:center; gap:8px; color:var(--muted); font-size:10px; white-space:nowrap; }
  .sort-field select { border:1px solid var(--line-strong); border-radius:10px; padding:9px 10px; background:var(--panel); color:var(--text); font-size:10px; outline:none; }
  .sort-field select:focus { border-color:var(--accent-strong); }
  .full-records { margin-top:0; }.search-field { display:flex; align-items:center; gap:9px; border:1px solid var(--line-strong); border-radius:10px; padding:0 12px; height:40px; box-shadow:var(--card-shadow); margin-bottom:13px; background:var(--panel); color:var(--muted); }.search-field span { font-size:21px; }.search-field input { flex:1; min-width:0; border:0; outline:0; background:transparent; color:var(--text); font-size:11px; }
  .placeholder-card { border:1px solid var(--line); border-radius:10px; padding:clamp(24px,5vw,44px); background:var(--panel); display:flex; align-items:flex-start; flex-direction:column; }.placeholder-icon { display:grid; place-items:center; color:var(--accent); font-size:22px; margin-bottom:14px; }.placeholder-card h2 { font-size:16px; margin:0; }.placeholder-card p { font-size:11px; line-height:1.8; color:var(--muted); max-width:480px; margin:11px 0 24px; }.placeholder-card label { font-size:10px; color:var(--muted); margin-bottom:8px; }.converter-input { width:100%; max-width:460px; border:1px solid var(--line); background:var(--bg); color:var(--text); border-radius:9px; padding:12px; font-size:11px; outline:none; margin-bottom:12px; }.converter-input:focus,.search-field:focus-within { border-color:var(--accent-strong); }.placeholder-card > small { margin-top:14px; color:var(--muted); font-size:9px; line-height:1.6; }
  .toast { position:sticky; bottom:14px; margin:16px auto 0; width:fit-content; max-width:100%; padding:11px 15px; border:1px solid color-mix(in srgb, var(--chi-color-success) 27%, transparent); background:var(--panel); border-radius:10px; box-shadow:var(--chi-shadow-raised); color:var(--text); font-size:10px; z-index:2; }.toast.error { border-color:color-mix(in srgb, var(--chi-color-danger) 55%, transparent); color:var(--chi-color-danger); }.toast button { margin-left:15px; background:transparent; border:0; color:var(--muted); cursor:pointer; font-size:15px; }
  .page-footer { display:flex; justify-content:space-between; gap:15px; color:var(--chi-color-text-muted); font-size:8px; letter-spacing:.07em; margin-top:39px; }
  @media (max-width:767px) {
    .delete-button,.edit-favorite,.open-favorite,.converter-icon-button { min-width:40px; min-height:40px; }
    .app-frame { box-sizing:border-box; display:block; min-height:100vh; min-height:100dvh; padding-bottom:calc(75px + env(safe-area-inset-bottom)); }.sidebar { position:fixed; z-index:5; bottom:0; left:0; right:0; width:auto; height:calc(66px + env(safe-area-inset-bottom)); padding:5px 7px max(5px,env(safe-area-inset-bottom)); border-right:0; border-top:1px solid var(--line); background:var(--panel); }.brand,.sidebar-bottom,.nav-count { display:none; }
    nav { height:100%; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:3px; }.nav-item { position:relative; justify-content:center; align-items:center; flex-direction:column; gap:4px; padding:6px 1px; font-size:9px; border-radius:8px; }.nav-icon { font-size:17px; }
    .topbar { box-sizing:border-box; height:auto; min-height:calc(55px + env(safe-area-inset-top, 0px)); padding:env(safe-area-inset-top, 0px) 18px 0; }.topbar-brand { display:flex; align-items:center; min-height:55px; }.topbar-actions { align-self:center; gap:11px; }.sync-label { font-size:0; gap:0; }.sync-label .status-dot { width:7px; height:7px; }.content { padding:18px 16px 20px; }.content::before { font-size:96px; } input,select,textarea { font-size:16px !important; } .converter-id-input { font-size:clamp(32px,9vw,44px) !important; } .nav-item.active { box-shadow:inset 0 2px 0 var(--accent); }.page-heading { margin-bottom:16px; }.heading-chip { font-size:9px; padding:7px 9px; }
    .primary-button,.secondary-button { padding:11px 13px; }
    .records-section { margin-top:26px; }.history-toolbar { align-items:stretch; flex-direction:column; }.sort-field { justify-content:space-between; }.record-row { gap:9px; padding:11px; }.record-symbol { width:30px; height:30px; flex-basis:30px; }.record-duration { font-size:10px; }.setting-row { align-items:flex-start; flex-direction:column; gap:13px; }.settings-card { padding:0 16px; }.settings-data-stats { gap:6px; }.settings-data-stats > div { padding:9px 7px; }.settings-data-stats strong { font-size:17px; }.settings-section-heading { align-items:flex-start; flex-wrap:wrap; }.settings-section-heading > .setting-badge { margin-left:48px; }.setting-action,.setting-row .secondary-button,.danger-button { max-width:100%; }.sync-explainer { gap:9px; }.favorite-form { grid-template-columns:1fr; }.favorite-form .primary-button { width:100%; }.favorite-editor { padding:15px; }.favorite-row { gap:8px; padding:11px; }.favorite-row .record-info { min-width:0; }.page-footer { margin-top:28px; font-size:7px; }
  }
  :global(button:focus-visible), :global(a:focus-visible), :global(input:focus-visible), :global(select:focus-visible), :global(textarea:focus-visible) { outline:2px solid var(--accent-strong); outline-offset:3px; }
  @media (prefers-reduced-motion: reduce) { *,*::before,*::after { scroll-behavior:auto !important; transition:none !important; animation:none !important; } }

  .converter-layout { display:grid; gap:12px; max-width:840px; }
  .converter-source-card,.converter-output-card { border:1px solid var(--line-strong); border-radius:10px; padding:16px; background:var(--panel); box-shadow:var(--card-shadow); }
  .converter-source-label,.converter-output-label { display:block; margin-bottom:10px; color:var(--muted); font-size:11px; font-weight:600; }
  .converter-site-select { width:100%; border:1px solid var(--line-strong); border-radius:10px; padding:11px 12px; background:var(--panel-2); color:var(--text); font-size:13px; }
  .converter-input-wrap { display:flex; align-items:center; gap:8px; margin-top:12px; border:1px solid var(--line-strong); border-radius:10px; padding:4px 6px 4px 14px; background:var(--bg); }
  .converter-id-input { min-width:0; width:100%; border:0; outline:0; background:transparent; color:var(--text); text-align:center; font-size:clamp(32px,6vw,44px); letter-spacing:.03em; padding:6px 0; font-variant-numeric:tabular-nums; }
  .converter-id-input::placeholder { color:var(--muted); opacity:.7; font-size:clamp(20px,4vw,26px); letter-spacing:0; }
  .converter-input-actions,.converter-output-actions { display:flex; flex-direction:column; gap:5px; }
  .converter-icon-button { width:34px; height:34px; flex:0 0 34px; display:grid; place-items:center; border:1px solid var(--line); border-radius:6px; background:var(--panel-2); color:var(--muted); cursor:pointer; font-size:17px; }
  .converter-icon-button:hover:not(:disabled) { color:var(--text); border-color:var(--accent); }
  .converter-icon-button:disabled { opacity:.35; cursor:not-allowed; }
  .converter-hint { margin:10px 2px 0; color:var(--muted); font-size:10px; }
  .converter-output-row { display:flex; align-items:center; gap:12px; min-height:64px; border:1px dashed var(--line-strong); border-radius:10px; padding:12px; background:var(--bg); }
  .converter-bulk-actions { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:0 0 12px; color:var(--muted); font-size:11px; }
  .converter-multi-results { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }.converter-multi-results.single { grid-template-columns:minmax(0,1fr); }
  .converter-multi-result { min-width:0; display:flex; flex-direction:column; gap:9px; border:1px solid var(--line); border-radius:10px; padding:12px; background:var(--bg); }
  .converter-multi-heading { align-self:flex-start; padding:1px 8px; border-radius:999px; background:color-mix(in srgb, var(--accent) 10%, transparent); font-size:11px; font-weight:700; line-height:19px; color:var(--accent); }
  .converter-multi-url { min-width:0; flex:1; overflow-wrap:anywhere; font-size:11px; line-height:1.7; }
  .converter-multi-actions { display:flex; align-items:center; gap:8px; }
  .converter-multi-actions .secondary-button { flex:1; min-width:0; display:flex; align-items:center; justify-content:center; gap:5px; white-space:nowrap; padding:9px 8px; font-size:10px; }
  @media (max-width:520px) { .converter-multi-results { grid-template-columns:1fr; } }
  .converter-output-text { min-width:0; flex:1; text-align:center; white-space:pre-line; overflow-wrap:anywhere; font-size:13px; line-height:1.7; }
  .converter-result-actions { display:flex; gap:12px; margin-top:14px; }
  .converter-result-actions button { flex:1; }
  .converter-result-actions button:disabled { opacity:.4; cursor:not-allowed; transform:none; }
  .converter-preview-note { display:flex; gap:8px; align-items:flex-start; margin-top:16px; padding-top:13px; border-top:1px solid var(--line); color:var(--muted); font-size:10px; line-height:1.7; }
  .converter-preview-note span { color:var(--accent); }
  .converter-footer-actions { display:flex; align-items:center; justify-content:space-between; color:var(--muted); font-size:9px; letter-spacing:.12em; padding:0 4px; }
  .converter-footer-actions .text-button { width:auto; padding:8px; font-size:10px; letter-spacing:0; }
  .footer-separator { color:var(--line); padding:0 4px; }

  /* 動效（2026-12-29，chi-system v2.2.0 SPEC §6C）：側欄寬度改變時主內容
   * 平滑讓位（本站側欄無收合鈕，桌面寬度固定、手機改底部列且不做寬度
   * 動畫）；按鈕／主題分段／導覽項按下以 ease-spring 回彈，disabled 無
   * 回彈；reduced-motion 已由上方全域規則全關。 */
  .sidebar { transition:width var(--chi-motion-duration-layout) var(--chi-motion-ease-spring),flex-basis var(--chi-motion-duration-layout) var(--chi-motion-ease-spring); overflow:hidden; }
  .primary-button,.secondary-button,.danger-button,.theme-option,.nav-item,.converter-icon-button { transition:background-color var(--chi-motion-duration-base) var(--chi-motion-ease-out),color var(--chi-motion-duration-base) var(--chi-motion-ease-out),filter var(--chi-motion-duration-base) var(--chi-motion-ease-out),transform var(--chi-motion-duration-fast) var(--chi-motion-ease-spring); }
  .primary-button:active:not(:disabled),.secondary-button:active:not(:disabled),.danger-button:active:not(:disabled),.theme-option:active:not(:disabled),.converter-icon-button:active:not(:disabled) { transform:scale(0.97); }
  .nav-item:active { transform:scale(0.98); }
  @media (max-width:767px) { .sidebar { transition:none; } }
</style>
