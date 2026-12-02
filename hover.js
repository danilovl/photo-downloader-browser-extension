(() => {
  if (window.__photoDownloaderHover) {
    return;
  }
  window.__photoDownloaderHover = true;

  const runtime = api.runtime;
  const MIN_RENDERED_SIZE = 150;
  const isInstagram = /(^|\.)instagram\.com$/.test(location.hostname);
  const siteHost = location.hostname.replace(/^www\./, '');
  const hiResAttributes = ['data-full', 'data-zoom-image', 'data-large', 'data-hires', 'data-original-src'];
  const imageLinkPattern = /\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i;

  const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>';
  const ICON_VIDEO = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  const ICON_POST = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="13" height="13" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>';
  const ICON_ERROR = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>';

  let options = { ...DEFAULT_OPTIONS };

  const hoverEnabled = () => {
    if (options.hoverDisabledSites.includes(siteHost)) {
      return false;
    }
    if (options.hoverButton === 'all') {
      return true;
    }

    return options.hoverButton === 'instagram' && isInstagram;
  };

  const toAbsolute = (value) => {
    if (!value) {
      return null;
    }
    try {
      return new URL(value, document.baseURI).href;
    } catch {
      return null;
    }
  };

  const bestFromSrcset = (srcset) => {
    let best = null;
    let bestScore = -1;

    for (const candidate of srcset.split(/,\s+/)) {
      const [candidateUrl, descriptor = '1x'] = candidate.trim().split(/\s+/);
      const score = parseFloat(descriptor) * (descriptor.endsWith('w') ? 1 : 1000);
      if (candidateUrl && score > bestScore) {
        best = candidateUrl;
        bestScore = score;
      }
    }

    return best;
  };

  const isLarge = (element) => {
    const rect = element.getBoundingClientRect();
    return rect.width >= MIN_RENDERED_SIZE && rect.height >= MIN_RENDERED_SIZE;
  };

  const imageUrl = (img) => {
    const hiRes = hiResAttributes.map((attribute) => img.getAttribute(attribute)).find(Boolean);
    if (hiRes) {
      return toAbsolute(hiRes);
    }

    const link = img.closest('a[href]');
    if (!isInstagram && link && imageLinkPattern.test(link.href)) {
      return toAbsolute(link.href);
    }

    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
    const best = srcset ? bestFromSrcset(srcset) : null;

    return toAbsolute(best || img.currentSrc || img.src);
  };

  const backgroundUrl = (element) => {
    const background = getComputedStyle(element).backgroundImage;
    const match = background && background !== 'none' ? background.match(/url\(["']?(.*?)["']?\)/) : null;

    return match ? toAbsolute(match[1]) : null;
  };

  const shortcodeFor = (element) => {
    if (!isInstagram) {
      return null;
    }

    const selector = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';
    const link = element.closest(selector) ?? element.closest('article')?.querySelector(selector);

    return photoDownloaderShortcodeFrom(link ? link.href : location.pathname);
  };

  const directVideoUrl = (video) => {
    const source = video.currentSrc || video.src || video.querySelector('source[src]')?.src || '';

    return /^https?:/i.test(source) ? source : null;
  };

  const findCover = (video) => {
    if (video.poster) {
      return toAbsolute(video.poster);
    }

    let container = video.parentElement;
    for (let depth = 0; container && depth < 4; depth++) {
      const img = [...container.querySelectorAll('img')].find(isLarge);
      if (img) {
        return imageUrl(img);
      }
      container = container.parentElement;
    }

    return null;
  };

  const captureFrame = (video) => {
    if (video.readyState < 2 || !video.videoWidth) {
      return null;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.92);
    } catch {
      return null;
    }
  };

  const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

  const hasOpaqueBackground = (style) => {
    if (style.backgroundImage && style.backgroundImage !== 'none') {
      return true;
    }
    if (style.backdropFilter && style.backdropFilter !== 'none') {
      return true;
    }
    const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
    if (!match) {
      return false;
    }
    const parts = match[1].split(/[\s,/]+/).filter(Boolean);
    const alpha = parts.length > 3 ? parseFloat(parts[3]) : 1;

    return alpha >= 0.3;
  };

  // A layer that hides everything below it: a lightbox backdrop or a full-screen overlay.
  const isOccluder = (element) => {
    if (element === document.body || element === document.documentElement) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    const coversViewport = rect.width >= window.innerWidth * 0.8 && rect.height >= window.innerHeight * 0.8;
    if (!coversViewport) {
      return false;
    }
    const style = getComputedStyle(element);

    return parseFloat(style.opacity) > 0.05 && hasOpaqueBackground(style);
  };

  const isVisible = (element) => {
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (parseFloat(style.opacity) < 0.05 || style.visibility === 'hidden') {
        return false;
      }
    }

    return true;
  };

  // Only the elements really visible at the point: stop at the first overlay and,
  // when a modal is open on top, ignore everything outside of it.
  const visibleStackAt = (x, y) => {
    const all = document.elementsFromPoint(x, y).filter((element) => !host.contains(element) && element !== host);
    const dialog = all[0]?.closest(DIALOG_SELECTOR) ?? null;
    const stack = [];

    for (const element of all) {
      if (dialog && !dialog.contains(element)) {
        break;
      }
      stack.push(element);
      if (isOccluder(element)) {
        break;
      }
    }

    return stack;
  };

  const targetAt = (x, y) => {
    const elements = visibleStackAt(x, y);

    for (const element of elements) {
      if ((element.tagName === 'VIDEO' || element.tagName === 'IMG') && !isVisible(element)) {
        continue;
      }
      if (element.tagName === 'VIDEO' && isLarge(element)) {
        return { kind: 'video', element, shortcode: shortcodeFor(element) };
      }
      if (element.tagName === 'IMG' && isLarge(element)) {
        const isReel = isInstagram && Boolean(element.closest('a[href*="/reel/"], a[href*="/tv/"]'));
        return { kind: isReel ? 'reel-cover' : 'photo', element, url: imageUrl(element), shortcode: shortcodeFor(element) };
      }
    }

    for (const element of elements.slice(0, 6)) {
      if (element === document.body || element === document.documentElement || !isLarge(element)) {
        continue;
      }
      const url = backgroundUrl(element);
      if (url) {
        return { kind: 'photo', element, url, shortcode: null };
      }
    }

    return null;
  };

  const sendDownload = (items) => runtime.sendMessage({ type: 'download', items, pageUrl: location.href });

  // The file name part of a CDN url: the same image has different query parameters
  // on the page and in the API answer.
  const fileKey = (url) => {
    try {
      return new URL(url, document.baseURI).pathname.split('/').pop() || null;
    } catch {
      return null;
    }
  };

  // Position of the slide in an Instagram carousel: slides are <li> moved with translateX.
  const slideIndex = (element) => {
    const slide = element.closest('li');
    const width = slide?.getBoundingClientRect().width;
    if (!slide || !width || slide.parentElement?.children.length < 2) {
      return -1;
    }
    const transform = getComputedStyle(slide).transform;
    if (!transform || transform === 'none') {
      return -1;
    }

    return Math.round(new DOMMatrixReadOnly(transform).m41 / width);
  };

  const inCarousel = (element) => {
    const slide = element.closest('li');

    return Boolean(slide?.parentElement && slide.parentElement.querySelectorAll(':scope > li').length > 1);
  };

  // The one video of a post the pointer is over, or null when it cannot be told apart.
  const pickHoveredVideo = (media, target) => {
    const videos = media.filter((item) => item.type === 'video');
    if (videos.length <= 1) {
      return videos[0] ?? null;
    }

    const cover = target.kind === 'video' ? findCover(target.element) : target.url;
    const key = cover && fileKey(cover);
    const byCover = key && videos.find((item) => item.cover && fileKey(item.cover) === key);
    if (byCover) {
      return byCover;
    }

    const index = slideIndex(target.element);
    const bySlide = media[index];

    return bySlide?.type === 'video' ? bySlide : null;
  };

  const resolvePostItems = async (shortcode, onlyVideos, target = null) => {
    const post = await photoDownloaderResolveInstagram(shortcode);
    let media = onlyVideos ? post.media.filter((item) => item.type === 'video') : post.media;
    if (onlyVideos && target) {
      const hovered = pickHoveredVideo(post.media, target);
      if (hovered) {
        media = [hovered];
      }
    }
    if (media.length === 0) {
      throw new Error(onlyVideos ? 'This post has no video' : 'Nothing to download');
    }

    return media.map((item) => ({ url: item.url, preview: false, name: item.name }));
  };

  const videoName = (url) => {
    try {
      const last = new URL(url).pathname.split('/').pop() || 'video';
      return /\.[a-z0-9]{2,5}$/i.test(last) ? last : `${last}.mp4`;
    } catch {
      return 'video.mp4';
    }
  };

  // HLS playlists of this page: the ones the background saw in the network plus the ones in
  // the resource timing buffer (also works when the page was loaded before the extension).
  let knownStreams = 0;
  const timingStreams = () => performance.getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => /\.m3u8(\?|#|$)/i.test(name))
    .reverse();

  const pageStreams = async () => {
    let fromNetwork = [];
    try {
      fromNetwork = (await runtime.sendMessage({ type: 'get-streams' }))?.streams ?? [];
    } catch {
    }
    const urls = [...new Set([...fromNetwork, ...timingStreams()])];
    knownStreams = urls.length;

    return urls;
  };

  const hasStreams = () => knownStreams > 0 || timingStreams().length > 0;

  // A <video> that plays a blob: MediaSource stream which we may save from its HLS playlist.
  const isStreamVideo = (target) => target.kind === 'video' && !directVideoUrl(target.element) && !target.shortcode && hasStreams();

  const fileTitle = () => (document.title || siteHost || 'video').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'video';

  const saveBlob = async (blob, name) => {
    // Firefox passes a Blob through messaging, so the file can use the downloads API (and its folder).
    if (globalThis.browser?.runtime) {
      const response = await runtime.sendMessage({ type: 'download-blob', blob, name, pageUrl: location.href }).catch(() => null);
      if (response?.ok) {
        return;
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    shadow.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  };

  const VIDEO_EXTENSIONS = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v' };

  // A readable file name: protected links end with a long token instead of a file name.
  const directVideoName = (url, mime = '') => {
    const name = videoName(url);
    const extension = VIDEO_EXTENSIONS[mime.split(';')[0].trim().toLowerCase()];
    const base = name.replace(/\.[a-z0-9]{2,5}$/i, '');
    const readable = base.length <= 60 && /\.[a-z0-9]{2,5}$/i.test(name) ? base : fileTitle();

    return `${readable}.${extension ?? (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'mp4')}`;
  };

  // Firefox: the content script fetch runs as the extension (no page Referer/Origin);
  // content.fetch runs as the page, like the player itself.
  const pageFetch = globalThis.content?.fetch ? globalThis.content.fetch.bind(globalThis.content) : fetch.bind(globalThis);
  const VIDEO_CHUNK = 8 * 1024 * 1024;

  // Downloads a video file in the page itself, so the requests carry the page cookies and
  // Referer: protected links (tokens checked against the referrer/session) refuse the
  // downloads API. The file is read in Range parts, as the player does, with progress.
  // Returns false when the page may not read the file (cross-origin without CORS).
  const downloadDirectInPage = async (url) => {
    const part = async (from) => {
      const response = await pageFetch(url, { credentials: 'include', headers: { Range: `bytes=${from}-${from + VIDEO_CHUNK - 1}` } });
      if (!response.ok) {
        throw new Error(`The server answered ${response.status}`);
      }
      const mime = response.headers.get('content-type') ?? '';
      if (/^text\/html/i.test(mime)) {
        throw new Error('The server returned a page instead of the video');
      }

      return { response, mime, data: new Uint8Array(await response.arrayBuffer()) };
    };

    let first;
    try {
      first = await part(0);
    } catch (error) {
      // A network/CORS failure (the page realm error is not instanceof TypeError here).
      if (error?.name === 'TypeError') {
        return false;
      }
      throw error;
    }

    const chunks = [first.data];
    let received = first.data.length;
    // 206 with "bytes 0-x/total": fetch the rest part by part; 200: the whole file came at once.
    const total = first.response.status === 206 ? Number((first.response.headers.get('content-range') ?? '').split('/')[1]) || 0 : received;
    const progress = () => {
      const size = `${(received / 1048576).toFixed(1)} MB`;
      showToast('Video', total ? `${size} / ${(total / 1048576).toFixed(1)} MB` : size, total ? received / total : 0);
    };
    progress();

    while (total && received < total) {
      let data = null;
      for (let attempt = 0; attempt < 3 && !data; attempt++) {
        try {
          ({ data } = await part(received));
        } catch (error) {
          if (attempt === 2) {
            throw error;
          }
        }
      }
      if (data.length === 0) {
        break;
      }
      chunks.push(data);
      received += data.length;
      progress();
    }

    const blob = new Blob(chunks, { type: first.mime || 'video/mp4' });
    await saveBlob(blob, directVideoName(first.response.url || url, first.mime));
    showToast('Video saved', `${(blob.size / 1048576).toFixed(1)} MB`, 1, true);

    return true;
  };

  // Progress of a video saved by the downloads API (sent by the background while it lasts).
  let videoProgress = null;
  const megabytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

  const showVideoProgress = ({ state, error, received = 0, total = 0 }) => {
    if (state === 'complete') {
      videoProgress = null;
      showToast('Video saved', megabytes(total || received), 1, true);
      return;
    }
    if (state === 'interrupted') {
      videoProgress = null;
      showToast('Video failed', `The download failed: ${error ?? 'interrupted'}`, 1, true);
      return;
    }
    if (!videoProgress) {
      videoProgress = { bytes: received, time: Date.now(), speed: 0 };
    }
    const now = Date.now();
    if (now - videoProgress.time >= 1000) {
      const speed = (received - videoProgress.bytes) / ((now - videoProgress.time) / 1000);
      videoProgress.speed = videoProgress.speed ? videoProgress.speed * 0.6 + speed * 0.4 : speed;
      videoProgress.bytes = received;
      videoProgress.time = now;
    }
    const speed = videoProgress.speed > 0 ? ` · ${megabytes(videoProgress.speed)}/s` : '';
    if (total > 0) {
      const percent = Math.floor(received / total * 100);
      showToast(`Video ${percent}%`, `${megabytes(received)} / ${megabytes(total)}${speed}`, received / total);
    } else {
      showToast('Video', `${megabytes(received)}${speed}`, null);
    }
  };

  let streamBusy = false;

  const downloadStream = async (variant) => {
    if (streamBusy) {
      showToast('Video', 'Another video is still downloading', 0, true);
      return;
    }
    streamBusy = true;
    const quality = variant.height ? `_${variant.height}p` : '';
    const name = fileTitle();

    try {
      showToast(`Video ${photoDownloaderHls.label(variant)}`, 'Loading the playlist…', 0);
      const tracks = await photoDownloaderHls.download(variant, (done, total) => {
        if (total > 0) {
          showToast(`Video ${photoDownloaderHls.label(variant)}`, `${done} / ${total} parts`, done / total);
        }
      }, (stage) => showToast(`Video ${photoDownloaderHls.label(variant)}`, stage, 1));
      for (const track of tracks) {
        const suffix = track.kind === 'audio' ? '_audio' : '';
        await saveBlob(track.blob, `${name}${quality}${suffix}.${track.extension}`);
      }
      const size = tracks.reduce((sum, track) => sum + track.blob.size, 0);
      const live = tracks.some((track) => track.live) ? ' · live: only the loaded part' : '';
      const audio = tracks.length > 1 ? ' · audio is a separate file' : '';
      showToast('Video saved', `${(size / 1048576).toFixed(1)} MB${audio}${live}`, 1, true);
    } catch (error) {
      showToast('Video failed', String(error?.message ?? error), 1, true);
    } finally {
      streamBusy = false;
    }
  };

  const host = document.createElement('div');
  // Inline !important beats any page stylesheet: a page rule like "div { transform: ... }" or
  // "* { will-change: transform }" on the host would make the fixed bar relative to the host.
  host.style.cssText = [
    'all: initial', 'display: block', 'position: fixed', 'top: 0', 'left: 0', 'width: 0', 'height: 0',
    'margin: 0', 'padding: 0', 'border: 0', 'overflow: visible', 'transform: none', 'translate: none',
    'scale: none', 'rotate: none', 'filter: none', 'backdrop-filter: none', 'perspective: none',
    'contain: none', 'will-change: auto', 'zoom: 1', 'z-index: 2147483647', 'pointer-events: auto'
  ].map((rule) => `${rule} !important`).join('; ');
  const shadow = host.attachShadow({ mode: 'closed' });

  // Frameworks sometimes rebuild the whole document: keep the bar attached.
  const ensureHost = () => {
    if (!host.isConnected) {
      document.documentElement.append(host);
    }
  };
  const style = document.createElement('style');
  style.textContent = `
      :host { all: initial; }
      .bar {
        position: fixed;
        z-index: 2147483647;
        display: none;
        gap: 6px;
        font: 600 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
        animation: appear .15s ease-out;
      }
      .bar.visible { display: flex; }
      button {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 12px;
        border: 1px solid rgba(255, 255, 255, .25);
        border-radius: 999px;
        background: rgba(20, 20, 24, .55);
        backdrop-filter: blur(10px) saturate(1.4);
        color: #fff;
        font: inherit;
        white-space: nowrap;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(0, 0, 0, .25);
        transition: background .15s, transform .15s;
      }
      button:hover { background: rgba(20, 20, 24, .82); transform: translateY(-1px); }
      button:focus { outline: none; }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      /* Opaque buttons: no backdrop blur (Chrome may paint it as a square behind the pill)
         and the gradient spans the border box, so it does not repeat under the border. */
      button.primary, button.done, button.error { backdrop-filter: none; }
      button.primary, button.primary:hover { background: linear-gradient(135deg, #7c3aed, #db2777) border-box; border-color: transparent; }
      button.primary:hover { filter: brightness(1.08); }
      button.done, button.done:hover { background: #16a34a; border-color: #16a34a; }
      button.error, button.error:hover { background: #dc2626; border-color: #dc2626; }
      button.busy { pointer-events: none; opacity: .85; }
      button[hidden] { display: none; }
      .bar.compact { gap: 4px; }
      .bar.compact button { width: 32px; padding: 0; justify-content: center; }
      .bar.compact button > span:not(.spinner) { display: none; }
      .spinner {
        width: 12px;
        height: 12px;
        border: 2px solid rgba(255, 255, 255, .35);
        border-top-color: #fff;
        border-radius: 50%;
        animation: spin .7s linear infinite;
      }
      .toast {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483647;
        display: none;
        align-items: center;
        gap: 10px;
        min-width: 220px;
        padding: 12px 16px;
        border-radius: 14px;
        background: rgba(20, 20, 24, .9);
        backdrop-filter: blur(10px);
        color: #fff;
        font: 600 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
        box-shadow: 0 10px 30px rgba(0, 0, 0, .35);
      }
      .toast.visible { display: flex; animation: appear .2s ease-out; }
      .toast small { display: block; color: rgba(255, 255, 255, .65); font-weight: 400; }
      .toast-bar { height: 3px; margin-top: 6px; border-radius: 3px; background: rgba(255, 255, 255, .15); overflow: hidden; }
      .toast-bar div { height: 100%; width: 0; background: linear-gradient(90deg, #7c3aed, #db2777, #f59e0b); transition: width .3s; }
      .toast-bar.indeterminate div { width: 30% !important; transition: none; animation: toast-slide 1.2s linear infinite; }
      @keyframes toast-slide { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
      .menu {
        position: fixed;
        z-index: 2147483647;
        display: none;
        flex-direction: column;
        gap: 4px;
        padding: 6px;
        border-radius: 14px;
        background: rgba(20, 20, 24, .85);
        backdrop-filter: blur(10px);
        font: 600 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
        box-shadow: 0 10px 30px rgba(0, 0, 0, .35);
      }
      .menu.visible { display: flex; }
      .menu button { justify-content: flex-start; box-shadow: none; }
      .probe { position: fixed; top: 0; left: 0; width: 100px; height: 100px; visibility: hidden; pointer-events: none; }
      @keyframes appear { from { opacity: 0; transform: translateY(-4px); } }
      @keyframes spin { to { transform: rotate(360deg); } }
  `;

  const bar = document.createElement('div');
  bar.className = 'bar';

  const BUTTONS = [
    { action: 'video', className: 'primary', title: 'Download the video', icon: ICON_VIDEO, label: 'Video' },
    { action: 'photo', className: '', title: 'Download this photo in full size', icon: ICON_DOWNLOAD, label: 'Save' },
    { action: 'post', className: '', title: 'Download the whole post: all slides and videos', icon: ICON_POST, label: 'Post' },
    { action: 'cover', className: '', title: 'Download video cover', icon: ICON_DOWNLOAD, label: 'Cover' },
    { action: 'frame', className: '', title: 'Download the current video frame', icon: ICON_DOWNLOAD, label: 'Frame' }
  ];

  const buttons = {};
  const labels = {};
  const titles = {};

  for (const config of BUTTONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = config.action;
    button.title = config.title;
    if (config.className) {
      button.className = config.className;
    }
    setIconLabel(button, config.icon, config.label);
    bar.append(button);
    buttons[config.action] = button;
    labels[config.action] = config;
    titles[config.action] = config.title;
  }

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  const toastSpinner = document.createElement('span');
  toastSpinner.className = 'spinner';
  const toastBody = document.createElement('div');
  toastBody.style.flex = '1';
  const toastTitle = document.createElement('div');
  toastTitle.className = 'toast-title';
  const toastText = document.createElement('small');
  toastText.className = 'toast-text';
  const toastBar = document.createElement('div');
  toastBar.className = 'toast-bar';
  const toastProgress = document.createElement('div');
  toastBar.append(toastProgress);
  toastBody.append(toastTitle, toastText, toastBar);
  toast.append(toastSpinner, toastBody);

  const menu = document.createElement('div');
  menu.className = 'menu';

  const hideMenu = () => {
    menu.classList.remove('visible');
    menu.replaceChildren();
  };

  const showMenu = (variants) => {
    menu.replaceChildren(...variants.map((variant) => {
      const item = document.createElement('button');
      item.type = 'button';
      setIconLabel(item, ICON_VIDEO, photoDownloaderHls.label(variant));
      item.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        hideMenu();
        downloadStream(variant);
      });
      return item;
    }));
    menu.classList.add('visible');
    placeMenu();
  };

  // Our coordinate system can differ from the viewport: "zoom" on <html> or <body>, a scale
  // transform or a containing block on an ancestor. This invisible 100×100 box at (0, 0)
  // shows where our origin really is on screen and how large one of our pixels is.
  const probe = document.createElement('div');
  probe.className = 'probe';

  const frameOfReference = () => {
    const rect = probe.getBoundingClientRect();

    return { x: rect.left, y: rect.top, scaleX: rect.width / 100 || 1, scaleY: rect.height / 100 || 1 };
  };

  // Puts the element's top left corner at viewport point (x, y), then measures it and
  // corrects the rest of the difference (self check).
  const moveTo = (element, x, y) => {
    const frame = frameOfReference();
    let left = (x - frame.x) / frame.scaleX;
    let top = (y - frame.y) / frame.scaleY;
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;

    const actual = element.getBoundingClientRect();
    if (Math.abs(actual.left - x) > 1 || Math.abs(actual.top - y) > 1) {
      left += (x - actual.left) / frame.scaleX;
      top += (y - actual.top) / frame.scaleY;
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
    }
  };

  const placeMenu = () => {
    const barRect = bar.getBoundingClientRect();
    const width = menu.getBoundingClientRect().width;
    moveTo(menu, Math.max(4, Math.min(barRect.right - width, window.innerWidth - width - 4)), barRect.bottom + 6);
  };

  shadow.append(style, probe, bar, menu, toast);

  let current = null;
  let frame = 0;
  let toastTimer = null;

  const setButtonState = (button, state, message = '') => {
    const action = button.dataset.action;
    button.classList.remove('busy', 'done', 'error');

    if (state === 'busy') {
      button.classList.add('busy');
      const spinner = document.createElement('span');
      spinner.className = 'spinner';
      setIconLabel(button, spinner, 'Loading');
      return;
    }
    if (state === 'done') {
      button.classList.add('done');
      setIconLabel(button, ICON_CHECK, message || 'Saved');
    }
    if (state === 'error') {
      button.classList.add('error');
      setIconLabel(button, ICON_ERROR, 'Error');
      button.title = message;
    }

    setTimeout(() => {
      button.classList.remove('done', 'error');
      setIconLabel(button, labels[action].icon, labels[action].label);
      button.title = titles[action];
    }, state === 'error' ? 3000 : 1400);
  };

  const showToast = (title, text, ratio, finished = false) => {
    clearTimeout(toastTimer);
    toast.classList.add('visible');
    toastSpinner.style.display = finished ? 'none' : '';
    toastTitle.textContent = title;
    toastText.textContent = text;
    // ratio null: the size is unknown, the bar only shows that something is going on.
    toastBar.classList.toggle('indeterminate', ratio === null && !finished);
    toastProgress.style.width = `${Math.round((ratio ?? 0) * 100)}%`;
    if (finished) {
      toastTimer = setTimeout(() => toast.classList.remove('visible'), 4000);
    }
  };

  bar.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button || !current) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const action = button.dataset.action;
    const target = current;

    if (action === 'video' && target.kind === 'video' && directVideoUrl(target.element)) {
      const url = directVideoUrl(target.element);
      if (streamBusy) {
        showToast('Video', 'Another video is still downloading', 0, true);
        return;
      }
      streamBusy = true;
      setButtonState(button, 'busy');
      showToast('Video', 'Starting the download…', 0);
      try {
        // 1. The downloads API with the page Referer, checked until the file really comes.
        const direct = await runtime.sendMessage({ type: 'download-video', url, name: directVideoName(url), pageUrl: location.href })
          .catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
        if (direct?.ok) {
          videoProgress = { started: Date.now(), bytes: 0, time: Date.now(), speed: 0 };
          showToast('Video', 'The download has started', null);
          setButtonState(button, 'done', 'Started');
          return;
        }

        // 2. The page itself downloads the file (its cookies, Referer and Origin).
        let inPage = null;
        try {
          inPage = await downloadDirectInPage(url) ? null : 'the page may not read this file';
        } catch (error) {
          inPage = String(error?.message ?? error);
        }
        if (!inPage) {
          setButtonState(button, 'done');
          return;
        }

        const message = `${direct?.error ?? 'The download did not start'}; in page: ${inPage}`;
        showToast('Video failed', message, 1, true);
        setButtonState(button, 'error', message);
      } finally {
        streamBusy = false;
      }
      return;
    }

    if (action === 'video' && isStreamVideo(target)) {
      setButtonState(button, 'busy');
      try {
        const variants = await photoDownloaderHls.findVariants(await pageStreams());
        setButtonState(button, 'done', variants.length > 1 ? 'Quality' : 'Started');
        if (variants.length > 1) {
          showMenu(variants);
        } else {
          downloadStream(variants[0]);
        }
      } catch (error) {
        setButtonState(button, 'error', String(error?.message ?? error));
      }
      return;
    }

    if (action === 'video' || action === 'post') {
      setButtonState(button, 'busy');
      try {
        const items = await resolvePostItems(target.shortcode, action === 'video', action === 'video' ? target : null);
        await sendDownload(items);
        setButtonState(button, 'done', items.length > 1 ? `${items.length} files` : 'Saved');
      } catch (error) {
        setButtonState(button, 'error', String(error?.message ?? error));
      }
      return;
    }

    let url = null;
    if (action === 'photo') {
      url = target.url;
    } else if (action === 'cover') {
      url = target.kind === 'video' ? findCover(target.element) : target.url;
    } else if (action === 'frame') {
      url = captureFrame(target.element);
    }

    if (url) {
      await sendDownload([{ url, preview: false }]);
      setButtonState(button, 'done');
    } else {
      setButtonState(button, 'error', 'Not available yet, start the video first');
    }
  });

  const hoverMedia = window.__photoDownloaderHoverMedia ?? new Map();
  window.__photoDownloaderHoverMedia = hoverMedia;

  const registerVideo = (target) => {
    let item = null;

    if (target.kind === 'video') {
      const direct = directVideoUrl(target.element);
      const thumb = findCover(target.element);
      const { videoWidth: width, videoHeight: height } = target.element;
      if (direct) {
        item = { url: direct, preview: null, thumb, width, height, alt: 'Video', kind: 'videofile', shortcode: null };
      } else if (target.shortcode) {
        item = { url: `ig-video:${target.shortcode}`, preview: null, thumb, width, height, alt: 'Instagram video', kind: 'videofile', shortcode: target.shortcode };
      }
    } else if (target.kind === 'reel-cover' && target.shortcode) {
      item = { url: `ig-video:${target.shortcode}`, preview: null, thumb: target.url, width: 0, height: 0, alt: 'Instagram reel', kind: 'videofile', shortcode: target.shortcode };
    }

    if (item && !hoverMedia.has(item.url)) {
      hoverMedia.set(item.url, item);
      window.__photoDownloaderDirty = true;
    }
  };

  const hide = (force = false) => {
    if (!force && bar.querySelector('.busy')) {
      return;
    }
    current = null;
    overBar = false;
    bar.classList.remove('visible');
    hideMenu();
  };

  // Makes an element the containing block of its absolute and fixed descendants.
  const createsContainingBlock = (style) => style.transform !== 'none'
    || style.perspective !== 'none'
    || style.filter !== 'none'
    || (style.backdropFilter ?? 'none') !== 'none'
    || (style.translate ?? 'none') !== 'none'
    || (style.scale ?? 'none') !== 'none'
    || (style.rotate ?? 'none') !== 'none'
    || /paint|layout|strict|content/.test(style.contain ?? '')
    || /transform|perspective|filter/.test(style.willChange ?? '');

  const containsPoint = (rect, point) => point.x >= rect.left - 2 && point.x <= rect.right + 2
    && point.y >= rect.top - 2 && point.y <= rect.bottom + 2;

  // The part of the element that is actually on screen: the element rect clipped by the
  // viewport and by the ancestors that really clip it (Instagram videos are often larger
  // than their clipping container). Following CSS, an ancestor with overflow clips only when
  // it is in the containing block chain: an absolute element (a trailer laid over a thumbnail)
  // is not clipped by wrappers between it and its positioned ancestor, a fixed one by almost
  // nothing, and overflow does not apply to inline elements at all.
  const visibleRect = (element) => {
    const rect = element.getBoundingClientRect();
    const viewport = {
      top: Math.max(rect.top, 0),
      left: Math.max(rect.left, 0),
      bottom: Math.min(rect.bottom, window.innerHeight),
      right: Math.min(rect.right, window.innerWidth)
    };
    let { top, left, bottom, right } = viewport;
    let position = getComputedStyle(element).position;

    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      const isContainingBlock = position === 'fixed'
        ? createsContainingBlock(style)
        : position === 'absolute' ? style.position !== 'static' || createsContainingBlock(style) : true;
      if (!isContainingBlock) {
        continue;
      }
      position = style.position;

      if (style.display === 'inline' || style.display === 'contents') {
        continue;
      }
      const clipsX = style.overflowX !== 'visible';
      const clipsY = style.overflowY !== 'visible';
      if (!clipsX && !clipsY) {
        continue;
      }
      const clip = node.getBoundingClientRect();
      if (clipsX) {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (clipsY) {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
    }

    let result = { top, left, bottom, right };
    // Self check: the cursor is over this element, so its visible part must contain the cursor.
    // If the clipping says otherwise, the clipping is wrong: use the element itself.
    if (pointer && containsPoint(rect, pointer) && !containsPoint(result, pointer)) {
      result = viewport;
    }

    return { ...result, width: result.right - result.left, height: result.bottom - result.top };
  };

  const place = (x, y) => {
    const target = targetAt(x, y);
    if (!target) {
      hide();
      return;
    }

    if (current?.element !== target.element) {
      if (bar.querySelector('.busy')) {
        return;
      }
      current = target;
      registerVideo(target);
      const isVideo = target.kind === 'video';
      const canVideo = isVideo ? Boolean(directVideoUrl(target.element) || target.shortcode || isStreamVideo(target)) : target.kind === 'reel-cover' && Boolean(target.shortcode);
      hideMenu();
      buttons.video.hidden = !canVideo;
      buttons.photo.hidden = target.kind !== 'photo';
      // A photo may be one slide of a post; a video only offers the whole post inside a carousel.
      buttons.post.hidden = !target.shortcode || !(target.kind === 'photo' || (isVideo && inCarousel(target.element)));
      buttons.cover.hidden = !(target.kind === 'reel-cover' || (isVideo && findCover(target.element)));
      buttons.frame.hidden = !isVideo;
    }

    const rect = visibleRect(target.element);
    if (rect.width <= 0 || rect.height <= 0) {
      hide();
      return;
    }
    ensureHost();
    bar.classList.add('visible');
    positionBar(rect);
    follow();
  };

  // Top right corner of the visible part of the element. When the full bar is wider than
  // the element (small thumbnails, trailers), show icons only so it does not stick out.
  let compactFor = null;
  const CONTROL_SELECTOR = 'button, a[href], [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
  const avoidFor = { element: null, shift: 0 };
  let overBar = false;
  for (const element of [bar, menu]) {
    element.addEventListener('pointerenter', () => {
      overBar = true;
    });
    element.addEventListener('pointerleave', () => {
      overBar = false;
    });
  }

  // Bottom edge of the small clickable page controls under the bar, or null when there are none.
  const controlsBottomUnder = (barRect, media) => {
    let bottom = null;
    const seen = new Set();
    const xs = [];
    for (let x = barRect.left + 4; x < barRect.right; x += 14) {
      xs.push(x);
    }
    xs.push(barRect.right - 4);

    for (const x of xs) {
      for (const y of [barRect.top + 4, barRect.top + barRect.height / 2, barRect.bottom - 4]) {
        for (const element of document.elementsFromPoint(x, y)) {
          if (element === host || host.contains(element)) {
            continue;
          }
          const control = element.closest(CONTROL_SELECTOR);
          if (!control || seen.has(control)) {
            continue;
          }
          seen.add(control);
          // The media itself is often wrapped in a link: only small controls count.
          if (media && control.contains(media)) {
            continue;
          }
          const box = control.getBoundingClientRect();
          if (box.width > 0 && box.width <= 120 && box.height > 0 && box.height <= 80) {
            bottom = Math.max(bottom ?? -Infinity, box.bottom);
          }
        }
      }
    }

    return bottom;
  };

  const positionBar = (rect) => {
    const key = `${Math.round(rect.width)}|${[...bar.children].map((button) => (button.hidden ? 0 : 1)).join('')}`;
    if (compactFor !== key) {
      compactFor = key;
      bar.classList.remove('compact');
      bar.classList.toggle('compact', bar.getBoundingClientRect().width > rect.width - 16);
    }
    const margin = bar.classList.contains('compact') ? 6 : 12;
    // Real size on screen, not CSS pixels: they differ when the page is zoomed.
    const width = bar.getBoundingClientRect().width;
    const left = Math.max(0, Math.min(Math.max(rect.left + margin, rect.right - width - margin), window.innerWidth - width - 4));
    let top = rect.top + margin;
    moveTo(bar, left, top);

    // Instagram only: do not cover the post's own controls in that corner (the "..." menu,
    // mute), move the bar down below them while it still fits on the element. Checked once
    // per element, so the bar never runs away from the cursor. Elsewhere (YouTube shows and
    // hides its hover buttons all the time) the bar stays in the corner.
    if (isInstagram && !overBar && avoidFor.element !== current?.element) {
      avoidFor.element = current?.element;
      avoidFor.shift = 0;
      const below = controlsBottomUnder(bar.getBoundingClientRect(), current?.element);
      if (below !== null) {
        const height = bar.getBoundingClientRect().height;
        if (below + 6 + height <= rect.bottom - margin) {
          avoidFor.shift = below + 6 - top;
        }
      }
    }
    if (!isInstagram) {
      avoidFor.shift = 0;
    }
    if (avoidFor.shift > 0) {
      top += avoidFor.shift;
      moveTo(bar, left, top);
    }
    if (menu.classList.contains('visible')) {
      placeMenu();
    }
  };

  // Media can move without any mouse event: sliders, story transitions, CSS animations.
  // While the bar is shown, check every frame where the element is now and every few frames
  // which element is really under the cursor.
  let pointer = null;
  let following = 0;
  let followFrames = 0;
  const follow = () => {
    if (following) {
      return;
    }
    const step = () => {
      following = 0;
      if (!current || !bar.classList.contains('visible') || !pointer) {
        return;
      }
      followFrames++;
      // While the pointer is on the bar the page may lose its own hover state and swap
      // the media (YouTube preview, controls): keep the bar still until the pointer leaves.
      const busy = Boolean(bar.querySelector('.busy')) || menu.classList.contains('visible') || overBar;
      ensureHost();

      // React / Vue re-rendered the media, a trailer replaced the cover or something slid
      // under the cursor: find the element under the cursor again.
      const lost = !current.element.isConnected;
      if (!busy && (lost || followFrames % 6 === 0)) {
        place(pointer.x, pointer.y);
        if (!bar.classList.contains('visible')) {
          recheck();
        }
        return;
      }

      if (!lost) {
        const rect = visibleRect(current.element);
        if (rect.width > 0 && rect.height > 0) {
          positionBar(rect);
        } else if (!busy) {
          hide();
          recheck();
          return;
        }
      }
      following = requestAnimationFrame(step);
    };
    following = requestAnimationFrame(step);
  };

  // After the bar disappeared because its element was replaced or briefly had no size
  // (framework re-render, transition), look under the cursor again for about half a second.
  let rechecking = 0;
  const recheck = () => {
    if (rechecking) {
      return;
    }
    let frames = 0;
    const tick = () => {
      rechecking = 0;
      if (!pointer || !hoverEnabled() || bar.classList.contains('visible') || ++frames > 30) {
        return;
      }
      if (frames % 3 === 0) {
        place(pointer.x, pointer.y);
      }
      if (!bar.classList.contains('visible')) {
        rechecking = requestAnimationFrame(tick);
      }
    };
    rechecking = requestAnimationFrame(tick);
  };

  // All URLs the popup may know this media by, so it can find the matching tile.
  const candidateUrls = (target) => {
    const urls = new Set();
    const add = (value) => {
      const url = toAbsolute(value);
      if (url && !url.startsWith('data:')) {
        urls.add(url);
      }
    };
    const { element } = target;

    if (target.url) {
      add(target.url);
    }
    if (element.tagName === 'IMG') {
      hiResAttributes.forEach((attribute) => add(element.getAttribute(attribute)));
      add(element.currentSrc);
      add(element.src);
      const srcset = element.getAttribute('srcset') || element.getAttribute('data-srcset') || '';
      srcset.split(/,\s+/).forEach((candidate) => add(candidate.trim().split(/\s+/)[0]));
      const link = element.closest('a[href]');
      if (link && imageLinkPattern.test(link.href)) {
        add(link.href);
      }
    }
    if (element.tagName === 'VIDEO') {
      add(directVideoUrl(element));
      add(element.poster);
    }
    if (target.shortcode && (target.kind === 'video' || target.kind === 'reel-cover')) {
      urls.add(`ig-video:${target.shortcode}`);
    }

    return [...urls];
  };

  let highlighted = null;

  const reportHover = (target) => {
    const element = target?.element ?? null;
    if (!options.highlightInGrid || element === highlighted) {
      return;
    }
    highlighted = element;
    const message = target
      ? { type: 'hover-media', urls: candidateUrls(target), shortcode: target.shortcode ?? null }
      : { type: 'hover-media', urls: [], shortcode: null };
    // Nobody listens when the popup is closed: that is fine.
    runtime.sendMessage(message)?.catch?.(() => {});
  };

  document.addEventListener('mousemove', (event) => {
    if (event.composedPath().includes(host)) {
      return;
    }
    pointer = { x: event.clientX, y: event.clientY };
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (hoverEnabled()) {
        place(event.clientX, event.clientY);
        reportHover(current);
        return;
      }
      const target = targetAt(event.clientX, event.clientY);
      if (target) {
        registerVideo(target);
      }
      reportHover(target);
    });
  }, { passive: true });

  document.addEventListener('mouseleave', () => {
    pointer = null;
    reportHover(null);
  });

  document.addEventListener('scroll', () => hide(), { passive: true, capture: true });

  document.addEventListener('contextmenu', (event) => {
    const target = targetAt(event.clientX, event.clientY);
    let url = null;
    if (target?.kind === 'video') {
      url = findCover(target.element) ?? captureFrame(target.element);
    } else if (target) {
      url = target.url;
    }
    runtime.sendMessage({ type: 'remember', url });
  }, true);

  const downloadPosts = async (shortcodes, onlyVideos = false) => {
    let files = 0;
    let failed = 0;

    showToast('Instagram', `Preparing ${shortcodes.length} posts…`, 0);

    for (let index = 0; index < shortcodes.length; index++) {
      try {
        const items = await resolvePostItems(shortcodes[index], onlyVideos);
        await sendDownload(items);
        files += items.length;
      } catch {
        failed++;
      }

      const failedText = failed > 0 ? `, ${failed} failed` : '';
      showToast(`Instagram: ${index + 1} / ${shortcodes.length} posts`, `${files} files started${failedText}`, (index + 1) / shortcodes.length);

      if (index < shortcodes.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }

    const failedText = failed > 0 ? ` · ${failed} posts failed` : '';
    showToast('Instagram: done', `${files} files saved${failedText}`, 1, true);
  };

  runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'video-progress') {
      showVideoProgress(message);
    }
    if (message?.type === 'download-posts' && Array.isArray(message.shortcodes)) {
      downloadPosts(message.shortcodes, Boolean(message.onlyVideos));
    }
    if (message?.type === 'stream-found') {
      knownStreams++;
      if (current?.kind === 'video' && !bar.querySelector('.busy') && !menu.classList.contains('visible')) {
        current = null;
        if (pointer && hoverEnabled()) {
          place(pointer.x, pointer.y);
        }
      }
    }
    if (message?.type === 'count-streams') {
      pageStreams().then((urls) => sendResponse({ count: urls.length }));
      return true;
    }
    // From the popup: the best quality, progress in the page toast.
    if (message?.type === 'download-stream') {
      pageStreams()
        .then((urls) => photoDownloaderHls.findVariants(urls))
        .then((variants) => downloadStream(variants[0]))
        .catch((error) => showToast('Video failed', String(error?.message ?? error), 1, true));
    }
    return false;
  });

  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.options) {
      options = { ...DEFAULT_OPTIONS, ...(changes.options.newValue ?? {}) };
      if (!hoverEnabled()) {
        hide(true);
      }
    }
  });

  loadOptions().then((loaded) => {
    options = loaded;
  });

  ensureHost();
})();
