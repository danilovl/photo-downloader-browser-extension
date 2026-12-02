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

// Waits until a download really receives data (or ends): downloads.download resolves as soon
// as the download is created, even when the server then refuses it.
async function watchDownload(id, timeout = 30000) {
  const started = Date.now();

  for (;;) {
    const [item] = await api.downloads.search({ id });
    if (!item) {
      return { ok: false, error: 'The download disappeared' };
    }
    if (item.state === 'interrupted' || item.error) {
      return { ok: false, error: `The download failed: ${item.error ?? 'interrupted'}` };
    }
    if (item.state === 'complete') {
      return item.fileSize === 0 && item.bytesReceived === 0 ? { ok: false, error: 'The server sent an empty file' } : { ok: true };
    }
    if (item.bytesReceived > 0) {
      return { ok: true };
    }
    if (Date.now() - started > timeout) {
      return { ok: false, error: 'The server does not send the file' };
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

let headerRuleId = 1000;

const sameUrl = (a, b) => {
  try {
    return new URL(a).href.split('#')[0] === new URL(b).href.split('#')[0];
  } catch {
    return a === b;
  }
};

// Protected video links check the Referer, and often redirect to a CDN that checks it too:
// every request of the download (the redirects included) gets the page Referer.
// Chrome: declarativeNetRequest session rule for non-tab requests while the download starts;
// Firefox: blocking webRequest on the requests of this download (same requestId on redirects).
async function withPageReferer(url, pageUrl, run) {
  const cleanups = [];
  const requestIds = new Set();
  const redirects = [];

  if (api.webRequest?.onBeforeRequest) {
    const track = (details) => {
      if (sameUrl(details.url, url)) {
        requestIds.add(details.requestId);
      }
    };
    const redirected = (details) => {
      if (requestIds.has(details.requestId)) {
        redirects.push(details.redirectUrl);
      }
    };
    api.webRequest.onBeforeRequest.addListener(track, { urls: ['<all_urls>'] });
    api.webRequest.onBeforeRedirect.addListener(redirected, { urls: ['<all_urls>'] });
    cleanups.push(() => {
      api.webRequest.onBeforeRequest.removeListener(track);
      api.webRequest.onBeforeRedirect.removeListener(redirected);
    });
  }

  if (pageUrl && api.declarativeNetRequest?.updateSessionRules) {
    const id = headerRuleId++;
    try {
      await api.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id],
        addRules: [{
          id,
          priority: 1,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: pageUrl }] },
          condition: { tabIds: [-1], resourceTypes: ['other', 'media', 'xmlhttprequest'] }
        }]
      });
      cleanups.push(() => api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {}));
    } catch (error) {
      console.warn('Referer rule failed', error);
    }
  }

  if (pageUrl && api.webRequest?.onBeforeSendHeaders) {
    const listener = (details) => {
      if (!requestIds.has(details.requestId) && !sameUrl(details.url, url)) {
        return {};
      }
      requestIds.add(details.requestId);
      const headers = details.requestHeaders.filter((header) => !/^referer$/i.test(header.name));
      headers.push({ name: 'Referer', value: pageUrl });

      return { requestHeaders: headers };
    };
    try {
      api.webRequest.onBeforeSendHeaders.addListener(listener, { urls: ['<all_urls>'] }, ['blocking', 'requestHeaders']);
      cleanups.push(() => api.webRequest.onBeforeSendHeaders.removeListener(listener));
    } catch {
      // Chrome MV3 has no blocking webRequest: the session rule above does the job.
    }
  }

  try {
    const result = await run();
    if (!result.ok && redirects.length > 0) {
      let host = redirects.at(-1);
      try {
        host = new URL(host).host;
      } catch {
      }
      result.error += ` (redirected to ${host})`;
    }

    return result;
  } finally {
    cleanups.forEach((cleanup) => cleanup());
  }
}

// One video file through the downloads API, checked until the server really sends it.
async function downloadVideo(url, name, pageUrl, target = null) {
  const options = await loadOptions();

  return withPageReferer(url, pageUrl, async () => {
    let id;
    try {
      id = await api.downloads.download({
        url,
        filename: buildFilename(url, pageUrl, options.folderBySite, '', name ?? ''),
        saveAs: options.saveAs,
        conflictAction: 'uniquify'
      });
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
    const result = await watchDownload(id);
    if (!result.ok) {
      api.downloads.erase({ id }).catch(() => {});
    } else if (target) {
      followDownload(id, target);
    }

    return result;
  });
}

// Sends the progress of a started download to the page until it ends. Without
// Content-Length the total stays unknown (totalBytes -1 or 0): then only the size grows.
async function followDownload(id, { tabId, frameId }) {
  const send = (progress) => api.tabs.sendMessage(tabId, { type: 'video-progress', ...progress }, { frameId }).catch(() => {});

  for (;;) {
    const [item] = await api.downloads.search({ id }).catch(() => []);
    if (!item) {
      send({ state: 'interrupted', error: 'The download was removed' });
      return;
    }
    const total = item.totalBytes > 0 ? item.totalBytes : (item.fileSize > 0 ? item.fileSize : 0);
    send({ state: item.state, error: item.error ?? null, received: item.bytesReceived, total });
    if (item.state !== 'in_progress') {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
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

  if (message?.type === 'download-video') {
    downloadVideo(message.url, message.name, message.pageUrl ?? sender.tab?.url ?? '', sender.tab ? { tabId: sender.tab.id, frameId: sender.frameId ?? 0 } : null)
      .then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }));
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
