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

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
