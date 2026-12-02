// HLS (m3u8) downloader: parses master/media playlists, downloads all segments
// (optionally AES-128 encrypted, byte ranges, fMP4 init segment) and joins them into one file.
const photoDownloaderHls = (() => {
  const pageFetch = globalThis.content?.fetch ? globalThis.content.fetch.bind(globalThis.content) : fetch.bind(globalThis);
  const CONCURRENCY = 6;
  const ATTEMPTS = 3;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const attributes = (text) => {
    const result = {};
    for (const match of text.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
      result[match[1]] = match[2].replace(/^"|"$/g, '');
    }

    return result;
  };

  const resolve = (uri, base) => new URL(uri, base).href;

  const request = async (url, type, range = null) => {
    let lastError = null;

    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      try {
        const headers = range ? { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` } : {};
        const response = await pageFetch(url, { headers });
        if (response.status === 403 || response.status === 410) {
          throw Object.assign(new Error('The stream link has expired, reload the page and start the video again'), { fatal: true });
        }
        if (!response.ok) {
          throw new Error(`Server answered ${response.status}`);
        }

        if (type === 'text') {
          return await response.text();
        }

        // In Firefox content.fetch returns a page-compartment ArrayBuffer (Xray wrapper):
        // mux.js then fails with "Permission denied to access property constructor".
        // Copy the bytes into a buffer owned by the content script.
        const data = new Uint8Array(await response.arrayBuffer());
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);

        return copy.buffer;
      } catch (error) {
        lastError = error;
        if (error.fatal) {
          break;
        }
        await sleep(600 * (attempt + 1));
      }
    }

    throw lastError;
  };

  const lines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  const parseMaster = (text, base) => {
    const all = lines(text);
    const audio = {};

    for (const line of all) {
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const media = attributes(line.slice(13));
        if (media.TYPE === 'AUDIO' && media.URI && (!audio[media['GROUP-ID']] || media.DEFAULT === 'YES')) {
          audio[media['GROUP-ID']] = resolve(media.URI, base);
        }
      }
    }

    const variants = [];
    const seen = new Set();
    for (let index = 0; index < all.length; index++) {
      if (!all[index].startsWith('#EXT-X-STREAM-INF:')) {
        continue;
      }
      const info = attributes(all[index].slice(18));
      const uri = all.slice(index + 1).find((line) => !line.startsWith('#'));
      if (!uri) {
        continue;
      }
      const url = resolve(uri, base);
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      const [width, height] = (info.RESOLUTION ?? '').split('x').map(Number);
      variants.push({
        url,
        bandwidth: Number(info.BANDWIDTH) || 0,
        width: width || 0,
        height: height || 0,
        audioUrl: info.AUDIO ? audio[info.AUDIO] ?? null : null
      });
    }

    return variants.sort((first, second) => (second.height - first.height) || (second.bandwidth - first.bandwidth));
  };

  const parseRange = (value, previousEnd) => {
    const [length, offset] = value.split('@').map(Number);

    return { length, offset: Number.isFinite(offset) ? offset : previousEnd };
  };

  const parseMedia = (text, base) => {
    const segments = [];
    let sequence = 0;
    let key = null;
    let map = null;
    let range = null;
    let ended = false;
    let duration = 0;
    const lastEnd = new Map();

    for (const line of lines(text)) {
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        sequence = Number(line.slice(22)) || 0;
      } else if (line.startsWith('#EXT-X-ENDLIST')) {
        ended = true;
      } else if (line.startsWith('#EXT-X-KEY:')) {
        const info = attributes(line.slice(11));
        if (info.METHOD === 'NONE') {
          key = null;
        } else if (info.METHOD === 'AES-128' && info.URI) {
          key = { url: resolve(info.URI, base), iv: info.IV ?? null };
        } else {
          throw new Error(`The video is protected (${info.METHOD}), it cannot be saved`);
        }
      } else if (line.startsWith('#EXT-X-MAP:') && !map) {
        const info = attributes(line.slice(11));
        map = { url: resolve(info.URI, base), range: info.BYTERANGE ? parseRange(info.BYTERANGE, 0) : null };
      } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
        range = line.slice(17);
      } else if (line.startsWith('#EXTINF:')) {
        duration += parseFloat(line.slice(8)) || 0;
      } else if (!line.startsWith('#')) {
        const url = resolve(line, base);
        const segmentRange = range ? parseRange(range, lastEnd.get(url) ?? 0) : null;
        if (segmentRange) {
          lastEnd.set(url, segmentRange.offset + segmentRange.length);
        }
        segments.push({ url, key, range: segmentRange, sequence: sequence + segments.length });
        range = null;
      }
    }

    if (segments.length === 0) {
      throw new Error('The playlist has no segments');
    }

    return { segments, map, ended, duration };
  };

  const hexToBytes = (hex) => {
    const clean = hex.replace(/^0x/i, '').padStart(32, '0');
    const bytes = new Uint8Array(16);
    for (let index = 0; index < 16; index++) {
      bytes[index] = parseInt(clean.slice(index * 2, index * 2 + 2), 16);
    }

    return bytes;
  };

  const sequenceIv = (sequence) => {
    const bytes = new Uint8Array(16);
    let value = BigInt(sequence);
    for (let index = 15; index >= 0 && value > 0n; index--) {
      bytes[index] = Number(value & 0xffn);
      value >>= 8n;
    }

    return bytes;
  };

  const keys = new Map();
  const cryptoKey = (url) => {
    if (!keys.has(url)) {
      keys.set(url, request(url, 'binary').then((raw) => crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt'])));
    }

    return keys.get(url);
  };

  const downloadSegment = async (segment) => {
    const data = await request(segment.url, 'binary', segment.range);
    if (!segment.key) {
      return data;
    }
    const iv = segment.key.iv ? hexToBytes(segment.key.iv) : sequenceIv(segment.sequence);

    return crypto.subtle.decrypt({ name: 'AES-CBC', iv }, await cryptoKey(segment.key.url), data);
  };

  const extensionOf = (playlist, firstSegment) => {
    if (playlist.map) {
      return { extension: 'mp4', mime: 'video/mp4' };
    }
    const bytes = new Uint8Array(firstSegment, 0, Math.min(4, firstSegment.byteLength));
    if (bytes[0] === 0x47) {
      return { extension: 'ts', mime: 'video/mp2t' };
    }
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      return { extension: 'aac', mime: 'audio/aac' };
    }
    const match = playlist.segments[0].url.match(/\.(ts|mp4|m4s|aac|mp3)(\?|$)/i);
    const extension = match ? match[1].toLowerCase().replace('m4s', 'mp4') : 'ts';

    return { extension, mime: extension === 'ts' ? 'video/mp2t' : 'application/octet-stream' };
  };

  // Is this URL a master playlist (several qualities) or one media playlist?
  const inspect = async (url) => {
    const text = await request(url, 'text');
    if (!text.trimStart().startsWith('#EXTM3U')) {
      throw new Error('Not an HLS playlist');
    }
    if (text.includes('#EXT-X-STREAM-INF')) {
      return { master: true, variants: parseMaster(text, url) };
    }

    const playlist = parseMedia(text, url);

    return { master: false, variants: [{ url, bandwidth: 0, width: 0, height: 0, audioUrl: null, duration: playlist.duration }] };
  };

  // Newest playlists first: the first master found wins, otherwise the newest media playlist.
  const findVariants = async (urls) => {
    let fallback = null;
    let lastError = null;

    for (const url of urls.slice(0, 8)) {
      try {
        const result = await inspect(url);
        if (result.master && result.variants.length > 0) {
          return result.variants;
        }
        fallback = fallback ?? result.variants;
      } catch (error) {
        lastError = error;
      }
    }

    if (fallback) {
      return fallback;
    }

    throw lastError ?? new Error('No video stream found, start the video first');
  };

  const downloadTrack = async (url, onSegment) => {
    const playlist = parseMedia(await request(url, 'text'), url);
    const parts = new Array(playlist.segments.length);
    let next = 0;

    const worker = async () => {
      while (next < playlist.segments.length) {
        const index = next++;
        parts[index] = await downloadSegment(playlist.segments[index]);
        onSegment();
      }
    };

    const total = playlist.segments.length;
    onSegment(0, total);
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));

    if (playlist.map) {
      parts.unshift(await request(playlist.map.url, 'binary', playlist.map.range));
    }

    const type = extensionOf(playlist, parts[playlist.map ? 1 : 0]);

    return { parts, extension: type.extension, mime: type.mime, live: !playlist.ended };
  };

  // mux.js (vendor/mux.min.js) is large, so the background injects it only when needed.
  const loadMuxjs = async () => {
    if (!globalThis.muxjs) {
      await (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({ type: 'load-muxjs' });
    }
    if (!globalThis.muxjs?.mp4?.Transmuxer) {
      throw new Error('mux.js is not available');
    }

    return globalThis.muxjs;
  };

  // MPEG-TS segments → one fragmented MP4 (no re-encoding: H.264/AAC are only repackaged).
  // perSegment: flush after every segment (like a player feeding MSE); otherwise one flush at the end.
  const transmux = (muxjs, parts, perSegment) => {
    const transmuxer = new muxjs.mp4.Transmuxer({ remux: true });
    const output = [];
    transmuxer.on('data', (segment) => {
      if (output.length === 0 && segment.initSegment?.byteLength) {
        output.push(segment.initSegment);
      }
      if (output.length > 0 && segment.data?.byteLength) {
        output.push(segment.data);
      }
    });

    for (const part of parts) {
      transmuxer.push(new Uint8Array(part));
      if (perSegment) {
        transmuxer.flush();
      }
    }
    if (!perSegment) {
      transmuxer.flush();
    }

    if (output.length < 2) {
      throw new Error('no audio/video found in the stream');
    }

    return new Blob(output, { type: 'video/mp4' });
  };

  const remuxToMp4 = async (parts) => {
    const muxjs = await loadMuxjs();
    try {
      return transmux(muxjs, parts, true);
    } catch (error) {
      console.warn('Photo Downloader: TS → MP4 per segment failed, trying in one pass', error);
      return transmux(muxjs, parts, false);
    }
  };

  // The final file is never .ts: MPEG-TS is always repackaged to MP4, or the download fails.
  const toFile = async (track, onStage) => {
    if (track.extension === 'ts') {
      onStage('Converting to mp4…');
      try {
        return { blob: await remuxToMp4(track.parts), extension: 'mp4' };
      } catch (error) {
        console.warn('Photo Downloader: TS → MP4 failed', error);
        throw new Error(`Could not convert the video to mp4 (${error?.message ?? error})`);
      }
    }

    return { blob: new Blob(track.parts, { type: track.mime }), extension: track.extension };
  };

  // Downloads the variant (and its separate audio track, if any).
  // onProgress(done, total) for segments, onStage(text) for other steps.
  const download = async (variant, onProgress = () => {}, onStage = () => {}) => {
    let done = 0;
    let total = 0;
    const counter = (start, count) => {
      if (count !== undefined) {
        total += count;
      } else {
        done++;
      }
      onProgress(done, total);
    };

    const raw = [{ kind: 'video', ...(await downloadTrack(variant.url, counter)) }];
    if (variant.audioUrl) {
      raw.push({ kind: 'audio', ...(await downloadTrack(variant.audioUrl, counter)) });
    }

    const tracks = [];
    for (const track of raw) {
      tracks.push({ kind: track.kind, live: track.live, ...(await toFile(track, onStage)) });
      track.parts = null;
    }

    return tracks;
  };

  const label = (variant) => {
    const quality = variant.height ? `${variant.height}p` : 'Video';
    const rate = variant.bandwidth ? ` · ${(variant.bandwidth / 1e6).toFixed(1)} Mbps` : '';

    return `${quality}${rate}`;
  };

  return { findVariants, download, label };
})();
