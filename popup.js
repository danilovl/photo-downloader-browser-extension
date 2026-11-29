const $ = (selector) => document.querySelector(selector);

const grid = $('#grid');
const loader = $('#loader');
const empty = $('#empty');
const emptyText = $('#empty-text');
const site = $('#site');
const counter = $('#counter');
const selectAll = $('#select-all');
const minSizeSelect = $('#min-size');
const modeButtons = document.querySelectorAll('#mode button');
const kindTabs = document.querySelectorAll('#kind-tabs button');
const folderBySite = $('#folder-by-site');
const saveAs = $('#save-as');
const downloadButton = $('#download');
const downloadLabel = $('#download-label');
const rescanButton = $('#rescan');
const autoScanButton = $('#auto-scan');
const stopScanButton = $('#stop-scan');
const progress = $('#progress');
const scanStatus = $('#scan-status');

const KIND_LABELS = { photo: '', video: 'cover', frame: 'frame', videofile: '▶ video' };
const PLAY = '<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>';
const OPEN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';

const LIVE_INTERVAL = 1000;
// The page video played from an HLS stream: one tile, downloaded inside the tab.
const STREAM_URL = 'hls:page';
const activePost = $('#active-post');
let focusedShortcode = null;
let focusedOnGroup = false;
const toPanelButton = $('#to-panel');
const toPopupButton = $('#to-popup');
const openInSelect = $('#open-in');
const popupViews = api.extension?.getViews ? api.extension.getViews({ type: 'popup' }) : [];
const detachedTabId = Number(new URLSearchParams(location.search).get('tabId')) || null;
const isWindow = detachedTabId !== null;
const isPanel = !popupViews.includes(window);
const toWindowButton = $('#to-window');
let windowId = null;
const USER_SCROLL_PAUSE = 2500;
const gridScroller = $('.content');
const followPage = $('#follow-page');
let lastUserScroll = 0;
let programmaticScrollUntil = 0;
const liveBadge = $('#live');
const toast = $('#toast');

const igRow = $('#ig-row');
const igModeButtons = document.querySelectorAll('#ig-mode button');

const hoverModeSelect = $('#hover-mode');
const hoverSiteSwitch = $('#hover-site');
const hoverSiteName = $('#hover-site-name');
const hoverSiteRow = $('#hover-site-row');
const highlightInGrid = $('#highlight-in-grid');

let isInstagram = false;
let siteHost = '';
let images = [];
const imageByUrl = new Map();
const imageByKey = new Map();
const groups = new Map();
const resolvedShortcodes = new Set();
let liveTimer = null;
let scanning = false;
let toastTimer = null;
let pageUrl = '';
let tabId = null;
let kind = 'all';
let options = DEFAULT_OPTIONS;
const selected = new Set();

function passesSize(image) {
  return image.kind === 'videofile' || !image.measured || Math.max(image.width, image.height) >= options.minSize;
}

function visibleImages() {
  return images.filter((image) => passesSize(image) && (kind === 'all' || image.kind === kind));
}

function downloadItems() {
  const items = [];
  const seen = new Set();
  const push = (url, preview, name = '') => {
    if (!seen.has(url)) {
      seen.add(url);
      items.push({ url, preview, name });
    }
  };

  for (const image of images) {
    if (!selected.has(image.url) || usesFullPost(image)) {
      continue;
    }
    if (image.kind === 'videofile') {
      if (!image.shortcode && !image.url.startsWith(STREAM_URL)) {
        push(image.url, false, image.name ?? videoFileName(image.url));
      }
      continue;
    }
    if (options.mode !== 'previews' || !image.preview) {
      push(image.url, false, image.name ?? '');
    }
    if (options.mode !== 'originals' && image.preview) {
      push(image.preview, true);
    }
  }

  return items;
}

function usesFullPost(image) {
  return isInstagram && options.igMode === 'full' && image.kind !== 'videofile' && Boolean(image.shortcode);
}

function selectedVideoShortcodes() {
  const posts = new Set(selectedShortcodes());
  const shortcodes = new Set();
  for (const image of images) {
    if (selected.has(image.url) && image.kind === 'videofile' && image.shortcode && !posts.has(image.shortcode)) {
      shortcodes.add(image.shortcode);
    }
  }

  return [...shortcodes];
}

function selectedShortcodes() {
  const shortcodes = new Set();
  for (const image of images) {
    if (selected.has(image.url) && usesFullPost(image)) {
      shortcodes.add(image.shortcode);
    }
  }

  return [...shortcodes];
}

function setIgMode(value) {
  options.igMode = value;
  igModeButtons.forEach((button) => button.classList.toggle('active', button.dataset.igMode === value));
}

async function sendPostsToTab(shortcodes, onlyVideos = false) {
  const message = { type: 'download-posts', shortcodes, onlyVideos };

  try {
    await api.tabs.sendMessage(tabId, message);
  } catch {
    await api.scripting.executeScript({ target: { tabId }, files: ['common.js', 'instagram-api.js', 'hls.js', 'hover.js'] });
    await api.tabs.sendMessage(tabId, message);
  }
}

function updateCounts() {
  const counts = { all: 0, photo: 0, video: 0, frame: 0, videofile: 0 };
  for (const image of images) {
    if (passesSize(image)) {
      counts.all++;
      counts[image.kind]++;
    }
  }

  kindTabs.forEach((tab) => {
    const tabKind = tab.dataset.kind;
    tab.querySelector('span').textContent = counts[tabKind];
    tab.disabled = tabKind !== 'all' && counts[tabKind] === 0;
  });

  if (kind !== 'all' && counts[kind] === 0) {
    setKind('all');
  }
}

function updateState() {
  updateCounts();

  const visible = visibleImages();
  const visibleUrls = new Set(visible.map((image) => image.url));

  for (const url of [...selected]) {
    if (!visibleUrls.has(url)) {
      selected.delete(url);
    }
  }

  document.querySelectorAll('.tile[data-url]').forEach((tile) => {
    tile.hidden = !visibleUrls.has(tile.dataset.url);
    tile.classList.toggle('selected', selected.has(tile.dataset.url));
  });

  for (const group of groups.values()) {
    const groupVisible = visible.filter((image) => image.group === group.shortcode);
    const groupSelected = groupVisible.filter((image) => selected.has(image.url)).length;
    const allSelected = groupVisible.length > 0 && groupSelected === groupVisible.length;
    group.element.hidden = groupVisible.length === 0;
    group.stack.hidden = groupVisible.length === 0;
    group.stack.classList.toggle('selected', allSelected);
    group.stack.classList.toggle('partial', groupSelected > 0 && !allSelected);
    group.checkbox.checked = allSelected;
    group.checkbox.indeterminate = groupSelected > 0 && !allSelected;
  }

  const fileCount = downloadItems().length;
  const postCount = selectedShortcodes().length;
  const videoCount = selectedVideoShortcodes().length + (selected.has(STREAM_URL) ? 1 : 0);
  counter.textContent = selected.size > 0 ? `${selected.size} of ${visible.length} selected` : `${visible.length} found`;
  selectAll.checked = visible.length > 0 && selected.size === visible.length;
  selectAll.indeterminate = selected.size > 0 && selected.size < visible.length;
  downloadButton.disabled = fileCount + postCount + videoCount === 0;
  if (!downloadButton.classList.contains('done')) {
    const parts = [];
    if (postCount > 0) {
      parts.push(`${postCount} ${postCount === 1 ? 'post' : 'posts'}`);
    }
    if (videoCount > 0) {
      parts.push(`${videoCount} ${videoCount === 1 ? 'video' : 'videos'}`);
    }
    if (fileCount > 0) {
      parts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
    }
    downloadLabel.textContent = parts.length > 0 ? `Download ${parts.join(' + ')}` : 'Select photos';
  }

  empty.hidden = !loader.hidden || visible.length > 0;
}

function setSize(image, sizeLabel) {
  image.measured = true;
  sizeLabel.textContent = image.width ? `${image.width}×${image.height}` : '';
  updateState();
}

function measureOriginal(image, sizeLabel) {
  const probe = new Image();
  probe.referrerPolicy = 'no-referrer';
  probe.addEventListener('load', () => {
    image.width = probe.naturalWidth;
    image.height = probe.naturalHeight;
    setSize(image, sizeLabel);
  }, { once: true });
  probe.addEventListener('error', () => setSize(image, sizeLabel), { once: true });
  probe.src = image.url;
}

function createTile(image) {
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.dataset.url = image.url;
  tile.title = [image.alt, image.preview ? 'Original + preview available' : ''].filter(Boolean).join('\n');

  const img = document.createElement('img');
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.alt = image.alt ?? '';
  img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
  const thumbnail = image.kind === 'videofile' ? image.thumb : (image.thumb ?? image.preview ?? image.url);
  if (thumbnail) {
    img.src = thumbnail;
  } else {
    img.hidden = true;
  }

  const tick = document.createElement('span');
  tick.className = 'tick';
  tick.replaceChildren(svgNode(TICK));

  const open = document.createElement('button');
  open.className = 'open';
  open.title = 'Open original in a new tab';
  open.replaceChildren(svgNode(OPEN));
  open.addEventListener('click', (event) => {
    event.stopPropagation();
    if (image.url === STREAM_URL) {
      return;
    } else if (image.url.startsWith('ig-video:')) {
      const code = image.shortcode;
      api.tabs.create({ url: /^(story|highlight)_/.test(code) ? (instagramCodeUrl(code) ?? pageUrl) : `https://www.instagram.com/reel/${code}/` });
    } else if (!image.url.startsWith('data:')) {
      api.tabs.create({ url: image.url });
    }
  });

  const meta = document.createElement('div');
  meta.className = 'meta';

  const sizeLabel = document.createElement('span');
  meta.append(sizeLabel);

  if (image.slideIndex && image.slideTotal > 1) {
    const slide = document.createElement('span');
    slide.className = 'badge slide';
    slide.textContent = `${image.slideIndex}/${image.slideTotal}`;
    sizeLabel.before(slide, ' ');
  }

  const badges = document.createElement('span');
  if (KIND_LABELS[image.kind]) {
    const badge = document.createElement('span');
    badge.className = `badge ${image.kind}`;
    badge.textContent = KIND_LABELS[image.kind];
    badges.append(badge);
  }
  if (image.preview) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = '+ preview';
    badges.append(' ', badge);
  }
  meta.append(badges);

  open.hidden = image.url === STREAM_URL;
  tile.append(img, tick, open, meta);

  if (image.kind === 'videofile') {
    const play = document.createElement('span');
    play.className = 'play';
    play.replaceChildren(svgNode(PLAY));
    tile.append(play);
    image.measured = true;
    sizeLabel.textContent = image.width > 0 ? `${image.width}×${image.height}` : (image.shortcode ? 'mp4 + sound' : (image.url === STREAM_URL ? 'HLS stream' : ''));
  } else if (image.width > 0) {
    image.measured = true;
    sizeLabel.textContent = `${image.width}×${image.height}`;
  } else {
    measureOriginal(image, sizeLabel);
  }

  tile.addEventListener('click', () => {
    if (selected.has(image.url)) {
      selected.delete(image.url);
    } else {
      selected.add(image.url);
    }
    updateState();
  });

  return tile;
}

function addImages(list) {
  const visible = visibleImages();
  const selectNew = visible.length > 0 && selected.size === visible.length;
  let added = 0;
  // New tiles go right after the previous already known photo of the page list,
  // so the grid keeps the order of the page instead of appending at the end.
  let anchor = null;

  for (const item of list) {
    const key = dedupeKey(item.url);
    const existing = imageByUrl.get(item.url) ?? imageByKey.get(key);
    if (existing) {
      const existingTile = existing.tile?.isConnected ? existing.tile : tileFor(existing.url);
      if (existingTile?.parentElement === grid) {
        anchor = existingTile;
      }
      existing.name = existing.name ?? item.name;
      existing.preview = existing.preview ?? item.preview;
      existing.thumb = existing.thumb ?? item.thumb;
      if (item.kind === 'video') {
        existing.kind = 'video';
      }
      continue;
    }

    const image = { kind: 'photo', ...item, measured: false };
    images.push(image);
    imageByUrl.set(image.url, image);
    imageByKey.set(key, image);
    const tile = createTile(image);
    image.tile = tile;
    if (anchor) {
      anchor.after(tile);
    } else {
      grid.append(tile);
    }
    anchor = tile;
    if (selectNew) {
      selected.add(image.url);
    }
    added++;
  }

  updateState();

  return added;
}

function dedupeKey(url) {
  if (!isInstagram || !/^https?:/.test(url)) {
    return url;
  }
  try {
    return new URL(url).pathname.split('/').pop() || url;
  } catch {
    return url;
  }
}

async function resolveInstagramPost(shortcode) {
  const [injection] = await api.scripting.executeScript({
    target: { tabId },
    args: [shortcode],
    func: async (code) => {
      if (typeof photoDownloaderResolveInstagram !== 'function') {
        return { missing: true };
      }
      try {
        return await photoDownloaderResolveInstagram(code);
      } catch (error) {
        return { error: String(error?.message ?? error) };
      }
    }
  });

  return injection.result;
}

let streamCheck = 0;

async function loadPageStream() {
  if (imageByUrl.has(STREAM_URL) || Date.now() - streamCheck < 3000) {
    return;
  }
  streamCheck = Date.now();
  try {
    const response = await api.tabs.sendMessage(tabId, { type: 'count-streams' });
    if (response?.count > 0 && !imageByUrl.has(STREAM_URL)) {
      addImages([{ url: STREAM_URL, preview: null, thumb: null, width: 0, height: 0, alt: 'Page video (HLS stream)', kind: 'videofile', shortcode: null }]);
    }
  } catch {
  }
}

async function loadInstagramPost(url) {
  const shortcode = isInstagram ? instagramCodeFrom(url) : null;
  if (!shortcode || resolvedShortcodes.has(shortcode)) {
    return;
  }
  resolvedShortcodes.add(shortcode);

  try {
    let post = await resolveInstagramPost(shortcode);
    if (post?.missing) {
      await api.scripting.executeScript({ target: { tabId }, files: ['instagram-api.js'] });
      post = await resolveInstagramPost(shortcode);
    }
    if (!post || post.error || !Array.isArray(post.media)) {
      resolvedShortcodes.delete(shortcode);
      showToast(`Post: ${post?.error ?? 'not available'}`);
      return;
    }

    const total = post.media.length;
    const list = post.media.map((media, index) => ({
      url: media.url,
      preview: null,
      thumb: media.type === 'video' ? media.cover : null,
      width: media.width ?? 0,
      height: media.height ?? 0,
      alt: total > 1 ? `${post.username} · slide ${index + 1} of ${total}` : post.username,
      kind: media.type === 'video' ? 'videofile' : 'photo',
      name: media.name,
      shortcode: null,
      group: shortcode,
      slideIndex: index + 1,
      slideTotal: total
    }));

    const added = addPostGroup(shortcode, post, list);
    const slides = total > 1 ? `${total} slides` : '1 file';
    showToast(added > 0 ? `Post loaded: ${slides}, +${added} new` : `Post loaded: ${slides}`);
  } catch {
    resolvedShortcodes.delete(shortcode);
  }
}

function tileFor(url) {
  return grid.querySelector(`.tile[data-url="${CSS.escape(url)}"]`);
}

function removeImage(image) {
  images = images.filter((candidate) => candidate !== image);
  imageByUrl.delete(image.url);
  const key = dedupeKey(image.url);
  if (imageByKey.get(key) === image) {
    imageByKey.delete(key);
  }
  selected.delete(image.url);
  tileFor(image.url)?.remove();
}

const CHEVRON_UP = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';
const STACK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="13" height="13" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg>';

function currentShortcode() {
  return isInstagram ? instagramCodeFrom(pageUrl) : null;
}

function setGroupSelection(shortcode, value) {
  for (const image of visibleImages()) {
    if (image.group !== shortcode) {
      continue;
    }
    if (value) {
      selected.add(image.url);
    } else {
      selected.delete(image.url);
    }
  }
  updateState();
}

function createStack(group, post) {
  const stack = document.createElement('div');
  stack.className = 'tile post-stack';
  stack.title = 'Show all photos of this post';

  const img = document.createElement('img');
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('load', () => img.classList.add('loaded'), { once: true });

  const tick = document.createElement('span');
  tick.className = 'tick';
  tick.title = 'Select the whole post';
  tick.replaceChildren(svgNode(TICK));
  tick.addEventListener('click', (event) => {
    event.stopPropagation();
    setGroupSelection(group.shortcode, !stack.classList.contains('selected'));
  });

  const count = document.createElement('span');
  count.className = 'stack-count';

  const meta = document.createElement('div');
  meta.className = 'meta';
  const user = document.createElement('span');
  user.textContent = `@${post.username}`;
  meta.append(user);

  stack.append(img, tick, count, meta);

  stack.addEventListener('click', () => {
    if (group.active) {
      activePost.classList.remove('flash');
      void activePost.offsetWidth;
      activePost.classList.add('flash');
      return;
    }
    group.expanded = true;
    layoutGroups();
    updateState();
    scrollGridTo(group.element, 'start');
  });

  return { stack, img, count };
}

function createGroup(shortcode, post) {
  const element = document.createElement('section');
  element.className = 'post-group';

  const header = document.createElement('header');
  header.className = 'post-group-header';

  const checkLabel = document.createElement('label');
  checkLabel.className = 'post-group-check';
  checkLabel.title = 'Select the whole post';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkLabel.append(checkbox);

  const avatar = document.createElement('span');
  avatar.className = 'post-group-avatar';
  const avatarLetter = document.createElement('span');
  avatarLetter.textContent = (post.username || '?').charAt(0).toUpperCase();
  avatar.append(avatarLetter);

  const titles = document.createElement('div');
  titles.className = 'post-group-titles';
  const title = document.createElement('strong');
  title.textContent = `@${post.username}`;
  const viewing = document.createElement('em');
  viewing.className = 'post-group-viewing';
  viewing.textContent = 'Viewing now';
  title.append(' ', viewing);
  const info = document.createElement('span');
  titles.append(title, info);

  const count = document.createElement('span');
  count.className = 'post-group-count';

  const open = document.createElement('button');
  open.className = 'icon-button small';
  open.title = 'Open the post';
  open.replaceChildren(svgNode(OPEN));
  open.addEventListener('click', () => api.tabs.create({ url: instagramCodeUrl(shortcode) ?? pageUrl }));

  const collapse = document.createElement('button');
  collapse.className = 'icon-button small';
  collapse.title = 'Collapse back to the photo';
  collapse.replaceChildren(svgNode(CHEVRON_UP));

  header.append(checkLabel, avatar, titles, count, open, collapse);

  const slides = document.createElement('div');
  slides.className = 'post-group-grid';

  element.append(header, slides);

  const marker = document.createElement('span');
  marker.className = 'group-marker';

  const group = { shortcode, element, slides, checkbox, info, count, collapse, marker, expanded: false, active: false };
  Object.assign(group, createStack(group, post));

  checkbox.addEventListener('change', () => setGroupSelection(shortcode, checkbox.checked));

  collapse.addEventListener('click', () => {
    group.expanded = false;
    layoutGroups();
    updateState();
    scrollGridTo(group.stack);
  });

  return group;
}

function layoutGroups() {
  const active = currentShortcode();
  let hasActive = false;

  for (const group of groups.values()) {
    const isActive = group.shortcode === active;
    if (group.active && !isActive) {
      group.expanded = false;
    }
    group.active = isActive;
    group.element.classList.toggle('active', isActive);
    group.collapse.hidden = isActive;

    group.stack.classList.toggle('viewing', isActive);

    if (isActive) {
      hasActive = true;
      if (group.element.parentElement !== activePost) {
        activePost.replaceChildren(group.element);
        activePost.scrollTop = 0;
      }
      if (group.marker.nextElementSibling !== group.stack) {
        group.marker.after(group.stack);
      }
    } else if (group.expanded) {
      group.stack.remove();
      if (group.marker.nextElementSibling !== group.element) {
        group.marker.after(group.element);
      }
    } else {
      group.element.remove();
      if (group.marker.nextElementSibling !== group.stack) {
        group.marker.after(group.stack);
      }
    }
  }

  activePost.hidden = !hasActive;
  if (!hasActive && activePost.firstChild) {
    activePost.replaceChildren();
  }
}

function addPostGroup(shortcode, post, list) {
  const visible = visibleImages();
  const selectNew = visible.length > 0 && selected.size === visible.length;
  const matches = list.map((item) => imageByUrl.get(item.url) ?? imageByKey.get(dedupeKey(item.url)) ?? null);

  let group = groups.get(shortcode);
  if (!group) {
    group = createGroup(shortcode, post);
    groups.set(shortcode, group);

    const postThumbnails = images.filter((image) => image.shortcode === shortcode && !image.group && image.kind !== 'videofile');
    const anchor = postThumbnails[0] ?? matches.find((image) => image && !image.group);
    const anchorTile = anchor ? tileFor(anchor.url) : null;
    if (anchorTile) {
      anchorTile.before(group.marker);
    } else {
      grid.prepend(group.marker);
    }

    for (const thumbnail of postThumbnails) {
      if (!matches.includes(thumbnail)) {
        removeImage(thumbnail);
      }
    }
  }

  let added = 0;
  let photos = 0;
  let videos = 0;

  list.forEach((item, index) => {
    let image = matches[index];

    if (image) {
      tileFor(image.url)?.remove();
      Object.assign(image, {
        name: item.name,
        alt: item.alt,
        group: shortcode,
        slideIndex: item.slideIndex,
        slideTotal: item.slideTotal,
        shortcode: null,
        kind: item.kind === 'videofile' ? image.kind : 'photo'
      });
    } else {
      image = { ...item, measured: false };
      images.push(image);
      imageByUrl.set(image.url, image);
      imageByKey.set(dedupeKey(image.url), image);
      if (selectNew) {
        selected.add(image.url);
      }
      added++;
    }

    if (item.kind === 'videofile' && item.thumb) {
      const cover = imageByUrl.get(item.thumb) ?? imageByKey.get(dedupeKey(item.thumb));
      if (cover && cover !== image && !cover.group) {
        removeImage(cover);
      }
      videos++;
    } else {
      photos++;
    }

    group.slides.append(createTile(image));
  });

  const first = list[0];
  const stackThumb = first ? (first.kind === 'videofile' ? first.thumb : first.url) : null;
  if (stackThumb) {
    group.img.src = stackThumb;
  }

  const parts = [];
  if (photos > 0) {
    parts.push(`${photos} ${photos === 1 ? 'photo' : 'photos'}`);
  }
  if (videos > 0) {
    parts.push(`${videos} ${videos === 1 ? 'video' : 'videos'}`);
  }
  parts.push(`post ${shortcode}`);
  group.info.textContent = parts.join(' · ');
  group.count.textContent = list.length > 1 ? `${list.length} slides` : '1 file';
  group.stackCount = list.length;
  setIconLabel(group.stack.querySelector('.stack-count'), STACK, String(list.length));

  layoutGroups();
  updateState();
  focusCurrentPost();

  return added;
}

function resetImages() {
  groups.clear();
  focusedShortcode = null;
  focusedOnGroup = false;
  images = [];
  imageByUrl.clear();
  imageByKey.clear();
  resolvedShortcodes.clear();
  selected.clear();
  grid.textContent = '';
}

function showToast(text) {
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 1800);
}

async function pollPage() {
  if (scanning || tabId === null) {
    return;
  }

  try {
    const [injection] = await api.scripting.executeScript({
      target: { tabId },
      func: () => (typeof photoDownloaderPoll === 'function' ? photoDownloaderPoll() : 'missing')
    });

    if (injection.result === 'missing') {
      await api.scripting.executeScript({ target: { tabId }, files: ['collect.js'] });
      return;
    }

    if (!injection.result || scanning) {
      return;
    }

    pageUrl = injection.result.pageUrl;
    const added = addImages(injection.result.images);
    if (added > 0) {
      showToast(`+${added} new ${added === 1 ? 'photo' : 'photos'}`);
    }
    layoutGroups();
    focusCurrentPost();
    followPageScroll(injection.result.scrollRatio, added, injection.result.viewUrls);
    loadInstagramPost(pageUrl);
    loadPageStream();
    liveBadge.classList.remove('off');
  } catch {
    liveBadge.classList.add('off');
  }
}

function scrollGridTo(element, position = 'center') {
  if (!element?.isConnected || !gridScroller.contains(element)) {
    return false;
  }

  const scrollerRect = gridScroller.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const offset = position === 'start' ? 8 : (scrollerRect.height - elementRect.height) / 2;
  const top = gridScroller.scrollTop + elementRect.top - scrollerRect.top - Math.max(offset, 8);

  programmaticScrollUntil = Date.now() + 900;
  gridScroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });

  return true;
}

function focusCurrentPost() {
  const shortcode = currentShortcode();
  if (!shortcode) {
    focusedShortcode = null;
    return;
  }

  const group = groups.get(shortcode);
  if (focusedShortcode === shortcode && (!group || focusedOnGroup)) {
    return;
  }

  const thumbnail = images.find((image) => image.shortcode === shortcode && !image.group);
  const element = group?.stack.isConnected ? group.stack : (thumbnail ? tileFor(thumbnail.url) : null);
  if (!element) {
    return;
  }

  requestAnimationFrame(() => scrollGridTo(element));
  focusedShortcode = shortcode;
  focusedOnGroup = Boolean(group);
}

function tileOfUrl(url) {
  const image = imageByUrl.get(url) ?? imageByKey.get(dedupeKey(url));
  if (!image) {
    return null;
  }
  const candidates = [image.tile, tileFor(image.url), groups.get(image.group ?? image.shortcode)?.stack];

  return candidates.find((element) => element?.isConnected && !element.hidden && element.getBoundingClientRect().height > 0) ?? null;
}

// Scroll position that puts the middle one of the photos visible on the page screen
// in the center of the grid, or undefined when none of them is in the grid.
function windowScrollTop(tiles) {
  if (tiles.length === 0) {
    return undefined;
  }
  const middle = tiles[Math.floor((tiles.length - 1) / 2)];
  const scrollerRect = gridScroller.getBoundingClientRect();
  const rect = middle.getBoundingClientRect();
  const center = rect.top - scrollerRect.top + gridScroller.scrollTop + rect.height / 2;
  const target = Math.max(0, center - gridScroller.clientHeight / 2);

  // Already centered (within a quarter of a tile): do not move, so the grid does not shake.
  return Math.abs(gridScroller.scrollTop - target) < rect.height / 4 ? null : target;
}

function followPageScroll(ratio, added, viewUrls = []) {
  const tiles = [...new Set((viewUrls ?? []).map(tileOfUrl).filter(Boolean))];
  if (!options.followPage || typeof ratio !== 'number' || currentShortcode()) {
    return;
  }
  if (Date.now() - lastUserScroll < USER_SCROLL_PAUSE) {
    return;
  }

  const scrollable = gridScroller.scrollHeight - gridScroller.clientHeight;
  if (scrollable <= 0) {
    return;
  }

  let target = windowScrollTop(tiles);
  if (target === null) {
    return;
  }
  if (target === undefined) {
    // Nothing of the page screen is known to the grid: fall back to the scroll ratio.
    target = ratio >= 0.98 ? scrollable : Math.round(scrollable * ratio);
  }
  target = Math.min(scrollable, target);
  if (Math.abs(gridScroller.scrollTop - target) < 4) {
    return;
  }

  programmaticScrollUntil = Date.now() + 1200;
  gridScroller.scrollTo({ top: target, behavior: 'smooth' });
}

function startLive() {
  clearInterval(liveTimer);
  liveTimer = setInterval(pollPage, LIVE_INTERVAL);
}

function setKind(value) {
  kind = value;
  kindTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.kind === value));
}

function setMode(value) {
  options.mode = value;
  modeButtons.forEach((button) => button.classList.toggle('active', button.dataset.mode === value));
}

async function runInTab(func) {
  await api.scripting.executeScript({ target: { tabId }, files: ['collect.js'] });
  const [injection] = await api.scripting.executeScript({ target: { tabId }, func });

  return injection.result;
}

async function scan(auto) {
  scanning = true;
  loader.hidden = false;
  empty.hidden = true;
  resetImages();

  try {
    const result = await runInTab(auto ? () => autoScanPage() : () => collectPageImages());
    pageUrl = result.pageUrl;
    loader.hidden = true;
    addImages(result.images);
    loadInstagramPost(pageUrl);
    streamCheck = 0;
    loadPageStream();
  } catch (error) {
    loader.hidden = true;
    emptyText.textContent = `This page cannot be scanned (${error?.message ?? error}).`;
    empty.hidden = false;
    liveBadge.classList.add('off');
    updateState();
    return false;
  } finally {
    scanning = false;
  }

  await api.scripting.executeScript({ target: { tabId }, func: () => photoDownloaderPoll() }).catch(() => {});
  liveBadge.classList.remove('off');

  return true;
}

async function autoScan() {
  autoScanButton.disabled = true;
  rescanButton.disabled = true;
  stopScanButton.hidden = false;
  progress.hidden = false;
  scanStatus.hidden = false;
  scanStatus.textContent = 'Scrolling the page and collecting photos…';

  const ok = await scan(true);

  autoScanButton.disabled = false;
  rescanButton.disabled = false;
  stopScanButton.hidden = true;
  progress.hidden = true;

  if (ok) {
    visibleImages().forEach((image) => selected.add(image.url));
    scanStatus.textContent = `Done — ${images.length} photos found, all selected.`;
    updateState();
  } else {
    scanStatus.hidden = true;
  }
}

let hoveredTile = null;

function clearHoveredTile() {
  hoveredTile?.classList.remove('hovered');
  hoveredTile = null;
}

function isShown(element) {
  if (!element?.isConnected) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    return false;
  }
  const scroller = gridScroller.getBoundingClientRect();

  return rect.bottom > scroller.top && rect.top < scroller.bottom;
}

// Only tiles that are on screen in the grid right now: the grid is never scrolled,
// so a miss simply means no highlight.
function hoveredTileFor(urls) {
  const known = new Set(urls);
  const matches = [];
  for (const url of urls) {
    const image = imageByUrl.get(url) ?? imageByKey.get(dedupeKey(url));
    if (image) {
      matches.push(image);
    }
  }
  for (const image of images) {
    if (known.has(image.preview) || known.has(image.thumb)) {
      matches.push(image);
    }
  }

  for (const image of matches) {
    const tile = tileFor(image.url);
    if (isShown(tile)) {
      return tile;
    }
    const stack = groups.get(image.group ?? image.shortcode)?.stack;
    if (isShown(stack)) {
      return stack;
    }
  }

  return null;
}

function highlightHovered(urls) {
  const tile = options.highlightInGrid && urls?.length ? hoveredTileFor(urls) : null;
  if (tile === hoveredTile) {
    return;
  }
  clearHoveredTile();
  if (tile) {
    hoveredTile = tile;
    tile.classList.add('hovered');
  }
}

api.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'scan-progress') {
    scanStatus.textContent = `Scrolling… step ${message.step}, ${message.count} photos found`;
  }
  if (message?.type === 'hover-media' && sender?.tab?.id === tabId) {
    highlightHovered(message.urls);
  }
});

kindTabs.forEach((tab) => tab.addEventListener('click', () => {
  setKind(tab.dataset.kind);
  updateState();
}));

igModeButtons.forEach((button) => button.addEventListener('click', async () => {
  setIgMode(button.dataset.igMode);
  await saveOptions(options);
  updateState();
}));

modeButtons.forEach((button) => button.addEventListener('click', async () => {
  setMode(button.dataset.mode);
  await saveOptions(options);
  updateState();
}));

rescanButton.addEventListener('click', () => {
  scanStatus.hidden = true;
  scan(false);
});

autoScanButton.addEventListener('click', autoScan);

stopScanButton.addEventListener('click', async () => {
  stopScanButton.disabled = true;
  scanStatus.textContent = 'Stopping…';
  await api.scripting.executeScript({
    target: { tabId },
    func: () => { window.__photoDownloaderStop = true; }
  });
  stopScanButton.disabled = false;
});

selectAll.addEventListener('change', () => {
  if (selectAll.checked) {
    visibleImages().forEach((image) => selected.add(image.url));
  } else {
    selected.clear();
  }
  updateState();
});

minSizeSelect.addEventListener('change', async () => {
  options.minSize = Number(minSizeSelect.value);
  await saveOptions(options);
  updateState();
});

function renderHoverSettings() {
  hoverModeSelect.value = options.hoverButton;
  hoverSiteName.textContent = siteHost || 'this site';
  hoverSiteSwitch.checked = options.hoverDisabledSites.includes(siteHost);
  hoverSiteRow.hidden = !siteHost || options.hoverButton === 'off';
}

hoverModeSelect.addEventListener('change', async () => {
  options.hoverButton = hoverModeSelect.value;
  await saveOptions(options);
  renderHoverSettings();
});

hoverSiteSwitch.addEventListener('change', async () => {
  const sites = new Set(options.hoverDisabledSites);
  if (hoverSiteSwitch.checked) {
    sites.add(siteHost);
  } else {
    sites.delete(siteHost);
  }
  options.hoverDisabledSites = [...sites];
  await saveOptions(options);
});

['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach((type) => {
  gridScroller.addEventListener(type, () => {
    lastUserScroll = Date.now();
  }, { passive: true });
});

gridScroller.addEventListener('scroll', () => {
  if (Date.now() > programmaticScrollUntil) {
    lastUserScroll = Date.now();
  }
}, { passive: true });

highlightInGrid.addEventListener('change', async () => {
  options.highlightInGrid = highlightInGrid.checked;
  await saveOptions(options);
  if (!options.highlightInGrid) {
    clearHoveredTile();
  }
});

followPage.addEventListener('change', async () => {
  options.followPage = followPage.checked;
  await saveOptions(options);
});

folderBySite.addEventListener('change', async () => {
  options.folderBySite = folderBySite.checked;
  await saveOptions(options);
});

saveAs.addEventListener('change', async () => {
  options.saveAs = saveAs.checked;
  await saveOptions(options);
});

downloadButton.addEventListener('click', async () => {
  const items = downloadItems();
  const shortcodes = selectedShortcodes();
  const videoShortcodes = selectedVideoShortcodes();
  downloadButton.disabled = true;
  downloadLabel.textContent = 'Downloading…';

  const results = [];

  if (shortcodes.length > 0) {
    try {
      await sendPostsToTab(shortcodes);
      results.push(`${shortcodes.length} posts → progress on the page`);
    } catch (error) {
      results.push(`posts failed: ${error?.message ?? error}`);
    }
  }

  if (videoShortcodes.length > 0) {
    try {
      await sendPostsToTab(videoShortcodes, true);
      results.push(`${videoShortcodes.length} videos → progress on the page`);
    } catch (error) {
      results.push(`videos failed: ${error?.message ?? error}`);
    }
  }

  if (selected.has(STREAM_URL)) {
    try {
      await api.tabs.sendMessage(tabId, { type: 'download-stream' });
      results.push('page video → progress on the page');
    } catch (error) {
      results.push(`page video failed: ${error?.message ?? error}`);
    }
  }

  if (items.length > 0) {
    const response = await api.runtime.sendMessage({ type: 'download', items, pageUrl });
    results.push(`${response?.started ?? 0} of ${items.length} files saved`);
  }

  downloadButton.classList.add('done');
  downloadLabel.textContent = 'Started';
  scanStatus.hidden = false;
  scanStatus.textContent = results.join(' · ');

  setTimeout(() => {
    downloadButton.classList.remove('done');
    updateState();
  }, 2200);
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selectAll.checked = !selectAll.checked;
    selectAll.dispatchEvent(new Event('change'));
  }
  if (event.key === 'Enter' && !downloadButton.disabled) {
    downloadButton.click();
  }
});

(async () => {
  options = await loadOptions();
  minSizeSelect.value = String(options.minSize);
  setMode(options.mode);
  folderBySite.checked = options.folderBySite;
  followPage.checked = options.followPage;
  highlightInGrid.checked = options.highlightInGrid;
  saveAs.checked = options.saveAs;

  openInSelect.value = options.openIn;
  document.body.classList.toggle('panel', isPanel);
  toPanelButton.hidden = isPanel || !canOpenPanel();
  toPopupButton.hidden = !isPanel || isWindow;
  toWindowButton.hidden = isWindow;
  document.body.classList.toggle('window', isWindow);

  let tab = null;
  if (isWindow) {
    tab = await api.tabs.get(detachedTabId).catch(() => null);
  }
  if (!tab) {
    const query = isWindow ? { active: true, windowType: 'normal' } : { active: true, currentWindow: true };
    [tab] = await api.tabs.query(query);
  }
  windowId = tab.windowId;
  await attachToTab(tab);
  startLive();

  if (isPanel) {
    api.tabs.onActivated.addListener(async (info) => {
      if (info.windowId !== windowId) {
        return;
      }
      const activeTab = await api.tabs.get(info.tabId);
      await attachToTab(activeTab);
    });

    api.tabs.onUpdated.addListener(async (updatedTabId, change, updatedTab) => {
      if (updatedTabId !== tabId || change.status !== 'complete') {
        return;
      }
      let updatedHost = '';
      try {
        updatedHost = new URL(updatedTab.url).hostname.replace(/^www\./, '');
      } catch {
      }
      if (updatedHost && updatedHost === siteHost) {
        pollPage();
        return;
      }
      await attachToTab(updatedTab);
    });
  }
})();

async function attachToTab(tab) {
  tabId = tab.id;
  isInstagram = false;
  siteHost = '';

  try {
    const url = new URL(tab.url);
    siteHost = /^https?:$/.test(url.protocol) ? url.hostname.replace(/^www\./, '') : '';
    site.textContent = url.hostname.replace(/^www\./, '') || tab.title || '';
    isInstagram = /(^|\.)instagram\.com$/.test(url.hostname);
  } catch {
    site.textContent = tab.title ?? '';
  }

  igRow.hidden = !isInstagram;
  renderHoverSettings();
  setIgMode(options.igMode);
  scanStatus.hidden = true;

  await scan(false);
}

toWindowButton.addEventListener('click', async () => {
  const width = Math.max(480, options.windowWidth);
  const height = Math.max(400, options.windowHeight);

  await api.windows.create({
    url: api.runtime.getURL(`popup.html?tabId=${tabId}`),
    type: 'popup',
    width,
    height
  });

  if (isPanel) {
    closePanel();
  } else {
    window.close();
  }
});

if (isWindow) {
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(async () => {
      options.windowWidth = window.outerWidth;
      options.windowHeight = window.outerHeight;
      await saveOptions(options);
    }, 500);
  });
}

function canOpenPanel() {
  return Boolean(api.sidePanel?.open || api.sidebarAction?.open);
}

toPanelButton.addEventListener('click', async () => {
  try {
    if (api.sidePanel?.open) {
      await api.sidePanel.open({ windowId });
    } else {
      await api.sidebarAction.open();
    }
    window.close();
  } catch (error) {
    showToast(`Side panel: ${error?.message ?? error}`);
  }
});

function closePanel() {
  if (api.sidebarAction?.close) {
    api.sidebarAction.close().catch(() => window.close());
  } else {
    window.close();
  }
}

toPopupButton.addEventListener('click', async () => {
  options.openIn = 'popup';
  openInSelect.value = 'popup';
  await saveOptions(options);
  await api.action.setPopup({ popup: 'popup.html' });
  if (api.sidePanel?.setPanelBehavior) {
    await api.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }

  try {
    await api.action.openPopup();
  } catch {
    showToast('Click the extension icon to open the popup');
    setTimeout(closePanel, 1500);
    return;
  }

  closePanel();
});

openInSelect.addEventListener('change', async () => {
  options.openIn = openInSelect.value;
  await saveOptions(options);
});

const settings = document.querySelector('.settings');

document.addEventListener('click', (event) => {
  if (settings.open && !settings.contains(event.target)) {
    settings.open = false;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && settings.open) {
    event.preventDefault();
    settings.open = false;
  }
});
