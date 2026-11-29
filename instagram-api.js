function photoDownloaderShortcodeFrom(value) {
  const text = String(value ?? '');
  const highlight = text.match(/\/stories\/highlights\/(\d+)/);
  if (highlight) {
    return `highlight_${highlight[1]}`;
  }
  const story = text.match(/\/stories\/[^/?#]+\/(\d{5,})/);
  if (story) {
    return `story_${story[1]}`;
  }
  const match = text.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);

  return match ? match[1] : null;
}

function photoDownloaderShortcodeToId(shortcode) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;

  for (const char of shortcode.slice(0, 11)) {
    const index = alphabet.indexOf(char);
    if (index < 0) {
      return null;
    }
    id = id * 64n + BigInt(index);
  }

  return id.toString();
}

function photoDownloaderLargest(list) {
  return [...(list ?? [])].sort((first, second) => second.width * second.height - first.width * first.height)[0] ?? null;
}

function photoDownloaderExtension(url, fallback) {
  try {
    const match = new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i);
    return match ? match[1].toLowerCase() : fallback;
  } catch {
    return fallback;
  }
}

async function photoDownloaderInstagramGet(path) {
  const pageFetch = globalThis.content?.fetch ? globalThis.content.fetch.bind(globalThis.content) : fetch;
  const response = await pageFetch(`https://www.instagram.com/api/v1/${path}`, {
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'X-IG-App-ID': '936619743392459',
      'X-Requested-With': 'XMLHttpRequest'
    }
  });

  if (response.status === 429) {
    throw new Error('Instagram limits requests, try again in a few minutes');
  }
  if (!response.ok) {
    throw new Error(`Instagram answered ${response.status}`);
  }

  return response.json();
}

function photoDownloaderMediaFrom(node, baseName) {
  const video = photoDownloaderLargest(node.video_versions);
  const image = photoDownloaderLargest(node.image_versions2?.candidates);
  const source = video ?? image;
  if (!source?.url) {
    return null;
  }

  const extension = photoDownloaderExtension(source.url, video ? 'mp4' : 'jpg');

  return {
    type: video ? 'video' : 'photo',
    cover: image?.url ?? null,
    url: source.url,
    width: source.width,
    height: source.height,
    name: `${baseName}.${extension}`
  };
}

// A highlight has no media id in its URL: load the whole highlight reel.
async function photoDownloaderResolveHighlight(code) {
  const reelId = `highlight:${code.slice('highlight_'.length)}`;
  const data = await photoDownloaderInstagramGet(`feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`);
  const reel = data.reels?.[reelId] ?? data.reels_media?.[0];
  const items = reel?.items ?? [];
  if (items.length === 0) {
    throw new Error('Highlight not found or not available');
  }

  const username = reel.user?.username ?? items[0].user?.username ?? 'instagram';
  const media = items
    .map((item) => photoDownloaderMediaFrom(item, `${username}_story_${item.pk ?? item.id}`))
    .filter(Boolean);

  return { shortcode: code, username, media };
}

async function photoDownloaderResolveInstagram(shortcode) {
  if (shortcode.startsWith('highlight_')) {
    return photoDownloaderResolveHighlight(shortcode);
  }

  const id = shortcode.startsWith('story_') ? shortcode.slice('story_'.length) : photoDownloaderShortcodeToId(shortcode);
  if (!id) {
    throw new Error(`Unknown post code ${shortcode}`);
  }

  const data = await photoDownloaderInstagramGet(`media/${id}/info/`);
  const item = data.items?.[0];
  if (!item) {
    throw new Error('Post not found or not available');
  }

  const username = item.user?.username ?? 'instagram';
  const nodes = item.carousel_media?.length ? item.carousel_media : [item];
  const multiple = nodes.length > 1;

  const media = nodes
    .map((node, index) => photoDownloaderMediaFrom(node, `${username}_${shortcode}${multiple ? `_${index + 1}` : ''}`))
    .filter(Boolean);

  return { shortcode, username, media };
}

async function photoDownloaderResolveInstagramMany(shortcodes, onProgress = () => {}) {
  const results = [];

  for (let index = 0; index < shortcodes.length; index++) {
    try {
      results.push(await photoDownloaderResolveInstagram(shortcodes[index]));
    } catch (error) {
      results.push({ shortcode: shortcodes[index], error: String(error?.message ?? error), media: [] });
    }

    onProgress(index + 1, shortcodes.length);

    if (index < shortcodes.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  return results;
}
