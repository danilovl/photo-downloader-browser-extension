const api = globalThis.browser ?? globalThis.chrome;

const DEFAULT_OPTIONS = {
  minSize: 300,
  mode: 'originals',
  igMode: 'full',
  folderBySite: true,
  saveAs: false,
  followPage: true,
  openIn: 'popup',
  windowWidth: 1100,
  windowHeight: 820,
  hoverButton: 'all',
  highlightInGrid: true,
  hoverDisabledSites: []
};

const MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp'
};

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg', 'bmp', 'heic', 'tif', 'tiff'];

function sanitizePart(value) {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120);
}

function buildFilename(url, pageUrl, folderBySite, suffix = '', explicitName = '') {
  let name = 'image';
  let extension = '';

  if (url.startsWith('data:')) {
    const mime = url.slice(5, url.indexOf(';'));
    extension = MIME_EXTENSIONS[mime] ?? 'png';
    name = `video-frame-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  } else {
    try {
      const parsed = new URL(url);
      const lastSegment = decodeURIComponent(parsed.pathname.split('/').pop() ?? '');
      const match = lastSegment.match(/^(.*?)(?:\.([a-z0-9]{2,5}))?$/i);
      if (match && match[1]) {
        name = match[1];
      }
      if (match && match[2] && IMAGE_EXTENSIONS.includes(match[2].toLowerCase())) {
        extension = match[2].toLowerCase();
      }
      if (!extension) {
        const format = (parsed.searchParams.get('format') ?? parsed.searchParams.get('fm') ?? '').toLowerCase();
        extension = IMAGE_EXTENSIONS.includes(format) ? format : 'jpg';
      }
    } catch {
      extension = 'jpg';
    }
  }

  const fileName = explicitName ? sanitizePart(explicitName) : `${sanitizePart(name) || 'image'}${suffix}.${extension}`;

  if (!folderBySite) {
    return fileName;
  }

  let host = 'page';
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '') || 'page';
  } catch {
  }

  return `Photos/${sanitizePart(host)}/${fileName}`;
}

function videoFileName(url) {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'video');
    return /\.[a-z0-9]{2,5}$/i.test(last) ? last : `${last}.mp4`;
  } catch {
    return 'video.mp4';
  }
}

function svgNode(markup) {
  const source = markup.includes('xmlns=') ? markup : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');

  return document.importNode(parsed.documentElement, true);
}

function setIconLabel(element, icon, label) {
  const text = document.createElement('span');
  text.textContent = label;
  const iconElement = typeof icon === 'string' ? svgNode(icon) : icon;

  element.replaceChildren(iconElement, text);
}

async function loadOptions() {
  const stored = await api.storage.local.get('options');
  return { ...DEFAULT_OPTIONS, ...(stored.options ?? {}) };
}

async function saveOptions(options) {
  await api.storage.local.set({ options });
}
