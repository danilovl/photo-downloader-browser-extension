function photoDownloaderMerge(found, item) {
  const previous = found.get(item.url);

  if (!previous) {
    found.set(item.url, { ...item });
    return;
  }

  if (item.width * item.height > previous.width * previous.height) {
    previous.width = item.width;
    previous.height = item.height;
  }
  if (!previous.preview && item.preview) {
    previous.preview = item.preview;
  }
  if (!previous.alt && item.alt) {
    previous.alt = item.alt;
  }
  if (item.kind === 'video') {
    previous.kind = 'video';
  }
  if (!previous.thumb && item.thumb) {
    previous.thumb = item.thumb;
  }
  if (!previous.shortcode && item.shortcode) {
    previous.shortcode = item.shortcode;
  }
}

function photoDownloaderCaptureFrame(video) {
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
}

function photoDownloaderFinish(found) {
  const previews = new Set();
  for (const item of found.values()) {
    if (item.preview) {
      previews.add(item.preview);
    }
  }

  return [...found.values()].filter((item) => item.preview || !previews.has(item.url));
}

function collectPageImages(captureFrames = true) {
  const found = new Map();
  const imageLinkPattern = /\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i;
  const hiResAttributes = ['data-full', 'data-zoom-image', 'data-large', 'data-hires', 'data-original-src'];
  const lazyAttributes = ['data-src', 'data-lazy-src', 'data-original'];

  const toAbsolute = (raw) => {
    if (!raw || typeof raw !== 'string') {
      return null;
    }

    let url;
    try {
      url = new URL(raw.trim(), document.baseURI).href;
    } catch {
      return null;
    }

    return /^(https?:|data:image\/)/i.test(url) ? url : null;
  };

  const parseSrcset = (srcset) => {
    if (!srcset) {
      return [];
    }

    return srcset
      .split(/,\s+/)
      .map((candidate) => {
        const [candidateUrl, descriptor = '1x'] = candidate.trim().split(/\s+/);
        const value = parseFloat(descriptor) || 1;
        return {
          url: toAbsolute(candidateUrl),
          width: descriptor.endsWith('w') ? value : 0,
          score: descriptor.endsWith('w') ? value : value * 1000
        };
      })
      .filter((candidate) => candidate.url)
      .sort((first, second) => first.score - second.score);
  };

  const pageIsVideo = /\/(reel|reels|tv)\//.test(location.pathname);

  const isVideoCover = (img) => {
    if (img.closest('a[href*="/reel/"], a[href*="/tv/"]')) {
      return true;
    }
    let container = img.parentElement;
    for (let depth = 0; container && depth < 4; depth++) {
      if (container.querySelector('video')) {
        return true;
      }
      container = container.parentElement;
    }
    return false;
  };

  const postSelector = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';
  const isInstagram = /(^|\.)instagram\.com$/.test(location.hostname);

  const shortcodeFrom = (value) => {
    const match = String(value ?? '').match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
    return match ? match[1] : null;
  };

  const pageShortcode = isInstagram ? shortcodeFrom(location.pathname) : null;

  const shortcodeFor = (element) => {
    if (!isInstagram) {
      return null;
    }
    const link = element.closest(postSelector) ?? element.closest('article')?.querySelector(postSelector);

    return link ? shortcodeFrom(link.href) : pageShortcode;
  };

  const add = (original, preview = null, width = 0, height = 0, alt = '', kind = 'photo', shortcode = null) => {
    const url = toAbsolute(original);
    if (!url) {
      return;
    }

    let previewUrl = toAbsolute(preview);
    if (previewUrl === url) {
      previewUrl = null;
    }

    photoDownloaderMerge(found, { url, preview: previewUrl, width, height, alt, kind, shortcode });
  };

  document.querySelectorAll('img').forEach((img) => {
    let current = toAbsolute(img.currentSrc || img.src);
    if (!current || current.startsWith('data:')) {
      const lazy = lazyAttributes.map((attribute) => img.getAttribute(attribute)).find(Boolean);
      current = toAbsolute(lazy) ?? current;
    }

    const candidates = parseSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
    img.closest('picture')?.querySelectorAll('source[srcset]').forEach((source) => {
      candidates.push(...parseSrcset(source.getAttribute('srcset')));
    });
    candidates.sort((first, second) => first.score - second.score);

    const best = candidates[candidates.length - 1];
    const smallest = candidates[0];
    const ratio = img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0;

    let original = best?.url ?? current;
    let width = best?.width ?? 0;
    let height = width && ratio ? Math.round(width * ratio) : 0;

    if (!width && original === current) {
      width = img.naturalWidth;
      height = img.naturalHeight;
    }

    let preview = smallest && smallest.url !== original ? smallest.url : (current !== original ? current : null);

    const hiRes = toAbsolute(hiResAttributes.map((attribute) => img.getAttribute(attribute)).find(Boolean));
    if (hiRes && hiRes !== original) {
      preview = preview ?? original;
      original = hiRes;
      width = 0;
      height = 0;
    }

    const link = img.closest('a[href]');
    const linkUrl = link && imageLinkPattern.test(link.href) ? toAbsolute(link.href) : null;
    if (linkUrl && linkUrl !== original) {
      preview = preview ?? original;
      original = linkUrl;
      width = 0;
      height = 0;
    }

    add(original, preview, width, height, img.alt, isVideoCover(img) ? 'video' : 'photo', shortcodeFor(img));
  });

  document.querySelectorAll('a[href]').forEach((link) => {
    if (imageLinkPattern.test(link.href) && !link.querySelector('img')) {
      add(link.href);
    }
  });

  document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]').forEach((meta) => {
    add(meta.content, null, 0, 0, document.title, pageIsVideo ? 'video' : 'photo', pageShortcode);
  });

  document.querySelectorAll('video[poster]').forEach((video) => {
    add(video.poster, null, 0, 0, 'Video cover', 'video', shortcodeFor(video));
  });

  const coverNear = (video) => {
    if (video.poster) {
      return toAbsolute(video.poster);
    }
    let container = video.parentElement;
    for (let depth = 0; container && depth < 4; depth++) {
      const img = [...container.querySelectorAll('img')].find((candidate) => candidate.getBoundingClientRect().width >= 150);
      if (img) {
        return toAbsolute(img.currentSrc || img.src);
      }
      container = container.parentElement;
    }
    return null;
  };

  const addVideo = (url, thumb, width, height, alt, shortcode) => {
    photoDownloaderMerge(found, { url, preview: null, thumb, width, height, alt, kind: 'videofile', shortcode });
  };

  document.querySelectorAll('video').forEach((video) => {
    const sources = [video.currentSrc, video.src, video.querySelector('source[src]')?.src];
    const direct = sources.map(toAbsolute).find((value) => value && /^https?:/i.test(value));
    const shortcode = shortcodeFor(video);

    if (direct) {
      addVideo(direct, coverNear(video), video.videoWidth, video.videoHeight, 'Video', null);
    } else if (shortcode) {
      addVideo(`ig-video:${shortcode}`, coverNear(video), video.videoWidth, video.videoHeight, 'Instagram video', shortcode);
    }
  });

  for (const item of window.__photoDownloaderHoverMedia?.values() ?? []) {
    photoDownloaderMerge(found, { ...item });
  }

  if (isInstagram) {
    document.querySelectorAll('a[href*="/reel/"], a[href*="/tv/"]').forEach((link) => {
      const shortcode = shortcodeFrom(link.href);
      if (!shortcode) {
        return;
      }
      const img = link.querySelector('img');
      addVideo(`ig-video:${shortcode}`, img ? toAbsolute(img.currentSrc || img.src) : null, 0, 0, 'Instagram reel', shortcode);
    });
  }

  if (captureFrames) {
    document.querySelectorAll('video').forEach((video) => {
      const frame = photoDownloaderCaptureFrame(video);
      if (frame) {
        found.set(frame, { url: frame, preview: null, width: video.videoWidth, height: video.videoHeight, alt: 'Current video frame', kind: 'frame' });
      }
    });
  }

  const elements = document.querySelectorAll('body *');
  const limit = Math.min(elements.length, 6000);
  for (let index = 0; index < limit; index++) {
    const background = getComputedStyle(elements[index]).backgroundImage;
    if (background && background !== 'none') {
      for (const match of background.matchAll(/url\(["']?(.*?)["']?\)/g)) {
        add(match[1]);
      }
    }
  }

  return { pageUrl: location.href, title: document.title, images: photoDownloaderFinish(found) };
}

async function autoScanPage(maxSteps = 100) {
  const runtime = (globalThis.browser ?? globalThis.chrome).runtime;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const found = new Map();
  const startY = window.scrollY;
  let stillSteps = 0;

  window.__photoDownloaderStop = false;

  const collect = () => {
    for (const item of collectPageImages(false).images) {
      photoDownloaderMerge(found, item);
    }
  };

  for (let step = 1; step <= maxSteps && !window.__photoDownloaderStop; step++) {
    collect();

    try {
      await runtime.sendMessage({ type: 'scan-progress', step, count: found.size });
    } catch {
    }

    const before = window.scrollY;
    window.scrollBy(0, Math.round(window.innerHeight * 0.85));
    await sleep(900);
    collect();

    if (window.scrollY === before) {
      stillSteps++;
      if (stillSteps >= 3) {
        break;
      }
    } else {
      stillSteps = 0;
    }
  }

  window.scrollTo(0, startY);
  await sleep(300);

  for (const item of collectPageImages(true).images) {
    photoDownloaderMerge(found, item);
  }

  return { pageUrl: location.href, title: document.title, images: photoDownloaderFinish(found) };
}

function photoDownloaderPoll() {
  if (!window.__photoDownloaderObserver) {
    const markDirty = () => {
      window.__photoDownloaderDirty = true;
    };

    window.__photoDownloaderObserver = new MutationObserver(markDirty);
    window.__photoDownloaderObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'style', 'poster', 'href']
    });
    window.addEventListener('scroll', markDirty, { passive: true, capture: true });
    window.__photoDownloaderDirty = false;
  }

  if (!window.__photoDownloaderDirty) {
    return null;
  }

  window.__photoDownloaderDirty = false;

  const result = collectPageImages(false);
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  result.scrollRatio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;

  return result;
}
