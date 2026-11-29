if (typeof importScripts === 'function') {
  importScripts('common.js');
}

const MENU_IMAGE = 'photo-downloader-image';
const MENU_INSTAGRAM = 'photo-downloader-under-cursor';
const rememberedByTab = new Map();

async function applyOpenMode() {
  const options = await loadOptions();
  const panel = options.openIn === 'panel';

  await api.action.setPopup({ popup: panel ? '' : 'popup.html' });

  if (api.sidePanel?.setPanelBehavior) {
    await api.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel }).catch(() => {});
  }
}

api.action.onClicked.addListener(() => {
  if (api.sidebarAction?.open) {
    api.sidebarAction.open();
  }
});

api.runtime.onStartup.addListener(applyOpenMode);

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.options) {
    applyOpenMode();
  }
});

api.runtime.onInstalled.addListener(() => {
  applyOpenMode();
  api.contextMenus.create({
    id: MENU_IMAGE,
    title: 'Download photo',
    contexts: ['image']
  });
  api.contextMenus.create({
    id: MENU_INSTAGRAM,
    title: 'Download photo under cursor',
    contexts: ['page', 'link', 'video', 'frame']
  });
});

async function toDownloadUrl(url) {
  if (!url.startsWith('data:') || typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return url;
  }

  const response = await fetch(url);
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);

  return blobUrl;
}

async function downloadImages(items, pageUrl) {
  const options = await loadOptions();
  let started = 0;

  for (const item of items) {
    const { url, preview, name } = typeof item === 'string' ? { url: item, preview: false, name: '' } : item;

    try {
      await api.downloads.download({
        url: await toDownloadUrl(url),
        filename: buildFilename(url, pageUrl, options.folderBySite, preview ? '_preview' : '', name ?? ''),
        saveAs: options.saveAs && items.length === 1,
        conflictAction: 'uniquify'
      });
      started++;
    } catch (error) {
      console.warn('Download failed', url, error);
    }
  }

  return started;
}

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_IMAGE && info.srcUrl) {
    downloadImages([info.srcUrl], info.pageUrl ?? tab?.url ?? '');
  }

  if (info.menuItemId === MENU_INSTAGRAM) {
    const url = rememberedByTab.get(tab?.id) ?? info.srcUrl;
    if (url) {
      downloadImages([url], info.pageUrl ?? tab?.url ?? '');
    }
  }
});

// HLS playlists (.m3u8) requested by each tab, newest first: the page video is usually
// a blob: MediaSource stream fed from these playlists.
const MAX_STREAMS = 30;
const streamsByTab = new Map();
const sessionStore = api.storage.session;

async function streamsOf(tabId) {
  if (!streamsByTab.has(tabId) && sessionStore) {
    const stored = await sessionStore.get(`streams:${tabId}`).catch(() => ({}));
    streamsByTab.set(tabId, stored[`streams:${tabId}`] ?? []);
  }

  return streamsByTab.get(tabId) ?? [];
}

function saveStreams(tabId, list) {
  streamsByTab.set(tabId, list);
  sessionStore?.set({ [`streams:${tabId}`]: list }).catch(() => {});
}

api.webRequest.onBeforeRequest.addListener(async (details) => {
  if (details.tabId < 0) {
    return;
  }
  const list = (await streamsOf(details.tabId)).filter((stream) => stream.url !== details.url);
  list.unshift({ url: details.url, frameId: details.frameId, time: Date.now() });
  saveStreams(details.tabId, list.slice(0, MAX_STREAMS));
  api.tabs.sendMessage(details.tabId, { type: 'stream-found' }, { frameId: 0 }).catch(() => {});
}, { urls: ['*://*/*.m3u8*'] });

// A new page in the tab: the playlists of the previous page are gone.
api.webRequest.onBeforeRequest.addListener((details) => {
  if (details.tabId >= 0) {
    saveStreams(details.tabId, []);
  }
}, { urls: ['<all_urls>'], types: ['main_frame'] });

api.tabs.onRemoved.addListener((tabId) => {
  streamsByTab.delete(tabId);
  sessionStore?.remove(`streams:${tabId}`).catch(() => {});
});

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'load-muxjs' && sender.tab?.id !== undefined) {
    api.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] }, files: ['vendor/mux.min.js'] })
      .then(() => sendResponse({ ok: true }), (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }));
    return true;
  }

  if (message?.type === 'get-streams') {
    streamsOf(message.tabId ?? sender.tab?.id).then((list) => sendResponse({ streams: list.map((stream) => stream.url) }));
    return true;
  }

  // Firefox only: a Blob passes through messaging, so the file goes through the downloads API.
  if (message?.type === 'download-blob' && message.blob instanceof Blob) {
    const blobUrl = URL.createObjectURL(message.blob);
    loadOptions()
      .then((options) => api.downloads.download({
        url: blobUrl,
        filename: buildFilename(blobUrl, message.pageUrl ?? '', options.folderBySite, '', message.name),
        conflictAction: 'uniquify'
      }))
      .then(() => sendResponse({ ok: true }), (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }))
      .finally(() => setTimeout(() => URL.revokeObjectURL(blobUrl), 10 * 60 * 1000));
    return true;
  }

  if (message?.type === 'remember') {
    rememberedByTab.set(sender.tab?.id, message.url);
    return false;
  }

  if (message?.type !== 'download') {
    return false;
  }

  downloadImages(message.items ?? message.urls ?? [], message.pageUrl).then((started) => sendResponse({ started }));

  return true;
});
