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

  const resolvePostItems = async (shortcode, onlyVideos) => {
    const post = await photoDownloaderResolveInstagram(shortcode);
    const media = onlyVideos ? post.media.filter((item) => item.type === 'video') : post.media;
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

  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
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
      button.primary { background: linear-gradient(135deg, #7c3aed, #db2777); border-color: transparent; }
      button.done { background: #16a34a; border-color: #16a34a; }
      button.error { background: #dc2626; border-color: #dc2626; }
      button.busy { pointer-events: none; opacity: .85; }
      button[hidden] { display: none; }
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

  shadow.append(style, bar, toast);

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
    toastProgress.style.width = `${Math.round(ratio * 100)}%`;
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
      await sendDownload([{ url, preview: false, name: videoName(url) }]);
      setButtonState(button, 'done');
      return;
    }

    if (action === 'video' || action === 'post') {
      setButtonState(button, 'busy');
      try {
        const items = await resolvePostItems(target.shortcode, action === 'video');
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
    bar.classList.remove('visible');
  };

  // The part of the element that is actually on screen: the element rect clipped by
  // every ancestor with overflow other than "visible" (Instagram videos are often larger
  // than their clipping container) and by the viewport.
  const visibleRect = (element) => {
    const rect = element.getBoundingClientRect();
    let top = Math.max(rect.top, 0);
    let left = Math.max(rect.left, 0);
    let bottom = Math.min(rect.bottom, window.innerHeight);
    let right = Math.min(rect.right, window.innerWidth);

    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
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

    return { top, left, bottom, right, width: right - left, height: bottom - top };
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
      const canVideo = isVideo ? Boolean(directVideoUrl(target.element) || target.shortcode) : target.kind === 'reel-cover' && Boolean(target.shortcode);
      buttons.video.hidden = !canVideo;
      buttons.photo.hidden = target.kind !== 'photo';
      buttons.post.hidden = !target.shortcode || target.kind !== 'photo';
      buttons.cover.hidden = !(target.kind === 'reel-cover' || (isVideo && findCover(target.element)));
      buttons.frame.hidden = !isVideo;
    }

    const rect = visibleRect(target.element);
    if (rect.width <= 0 || rect.height <= 0) {
      hide();
      return;
    }
    bar.classList.add('visible');
    const left = Math.max(rect.left + 12, rect.right - bar.offsetWidth - 12);
    bar.style.top = `${rect.top + 12}px`;
    bar.style.left = `${Math.max(0, Math.min(left, window.innerWidth - bar.offsetWidth - 4))}px`;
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

  document.addEventListener('mouseleave', () => reportHover(null));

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

  runtime.onMessage.addListener((message) => {
    if (message?.type === 'download-posts' && Array.isArray(message.shortcodes)) {
      downloadPosts(message.shortcodes, Boolean(message.onlyVideos));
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

  document.documentElement.append(host);
})();
