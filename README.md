# PhotoDownloader

A browser extension for Chrome, Edge and Firefox (Manifest V3) that finds every photo on a page — originals and previews — and downloads them in one click.
It has dedicated Instagram support: full-size photos, whole carousel posts, reel covers, video frames and videos as mp4 with sound.

## Features

- **Instant Scan**: Opening the popup lists every image on the page: `img` (the largest `srcset` candidate), lazy-load attributes (`data-src`, `data-full`, `data-zoom-image`, …), `<picture>` sources, links to images, `og:image`, video posters and CSS background images.
- **Original & Preview**: Each photo is grouped with its preview (smallest `srcset` variant, thumbnail inside a link to the full image). Download originals, previews (`_preview` suffix) or both.
- **Auto Scan**: Scrolls the whole page by itself, collects photos while scrolling (Instagram removes posts that leave the screen), restores the scroll position and selects everything found. Progress bar and Stop button.
- **Live Updates**: While the popup is open, new photos that appear on the page (infinite scroll, lazy loading) are added automatically — the selection is kept, a `+N new photos` toast and a `Live` indicator show what is happening.
- **Separate Window**: The button in the popup header opens the interface in a separate resizable window (maximize it for a big grid). It stays attached to the tab it was opened from, follows tab switches in that browser window and remembers its size.
- **Side Panel**: A browser popup closes as soon as you click on the page. Open the same interface in the side panel (Chrome Side Panel / Firefox Sidebar) with the button in the popup header, or set *Open in → Side panel* in settings to open it by the toolbar icon. The panel stays open while you click, scroll and switch tabs, adapts the grid to its width and rescans the page when you switch tabs or navigate.
- **Follow Page Scroll**: The popup grid scrolls together with the page (proportionally) and moves to newly loaded photos at the bottom; scrolling the grid yourself pauses it for a moment. Can be turned off in settings.
- **Type Tabs**: All / Photos / Videos / Covers / Frames with counters.
- **Videos**: The *Videos* tab lists the videos themselves — direct `http(s)` video files are saved as is, Instagram videos and reels (also from a profile grid) are saved as mp4 with sound.
- **Size Filter**: Hide icons and avatars by minimum size (300 px by default).
- **Download Button on Photos**: Hover any photo (`img`, CSS background image) or video on any site to get buttons in its top right corner:
  - photo — **Save** (full size: hi-res attribute, link to the image or the largest `srcset` candidate);
  - video — **Video** (direct file if the video is not a `blob:` stream), **Cover** and **Frame** (the current frame in the video's full resolution);
  - on Instagram additionally **Post** (all slides of a carousel and its videos) and **Video** for reels (mp4 with sound).
- **Hover Settings**: In the popup settings choose where the button appears — *Everywhere*, *Instagram only* or *Off* — and turn it off for the current site. Changes apply immediately to open tabs. The popup keeps finding and downloading photos and videos when the buttons are off.
- **Instagram Carousels**: When a post is open (`/p/<code>/`, also `?img_index=N` or a post dialog over a profile), the popup loads the whole post through Instagram's API — every carousel slide in full size and videos as mp4 — even slides that are not loaded on the page yet. Navigating to another post adds its slides automatically. Slides of a post are shown as one group: while the post is open it is pinned in a separate block above the grid (*Viewing now*), so the grid keeps its scroll position; after closing it collapses into a stack tile in place of the photo you opened — click the stack to expand all related photos, the tick selects the whole post.
- **Streaming Videos (HLS)**: Many sites play video as a `blob:` MediaSource stream fed from an `.m3u8` playlist. The extension notices these playlists, and the hover **Video** button on such a video offers the available qualities, downloads all segments (also AES-128 encrypted ones) and saves them as one `.mp4`: fMP4 streams are joined as is, MPEG-TS streams are repackaged to MP4 in the browser with [mux.js](https://github.com/videojs/mux.js) (no re-encoding). A `.ts` file is never saved: if the conversion fails, the download stops with an error. In the popup such a video appears as *Page video (HLS stream)* and is saved in the best quality. A separate audio track is saved as a second file. DRM-protected videos (Widevine, SAMPLE-AES) cannot be saved.
- **Instagram Stories**: On `/stories/<user>/<id>/` the hover **Video** / **Post** buttons and the popup save the current story as a full-size photo or mp4 with sound (`<username>_story_<id>.<ext>`). On a highlight (`/stories/highlights/<id>/`) the whole highlight is loaded.
- **Instagram Full Post Mode**: In the popup, selected posts and reels from a feed or profile grid are expanded into all their original photos and mp4 videos. Downloading runs inside the Instagram tab with a progress toast, so the popup can be closed.
- **Context Menu**: Right click on an image → *Download photo*; when a transparent layer covers the photo (Instagram, galleries) → *Download photo under cursor*.
- **Smart File Names**: `Downloads/Photos/<site>/<name>`, Instagram files as `<username>_<shortcode>[_<slide>].<ext>`, duplicates are renamed automatically.
- **Keyboard Shortcuts**: `Alt+Shift+P` opens the popup, `Ctrl+A` selects all, `Enter` downloads.
- **Dark & Light Modes**: Follows the system theme.

## Screenshots

![Popup](/readme/popup.png?raw=true "Popup")

![Instagram hover button](/readme/instagram-hover-button.png?raw=true "Instagram hover button")

## Requirements

- Chrome / Edge 121+ or Firefox 121+
- Instagram features require being logged in to Instagram in the same browser.

## Installation

Build browser-specific packages first (each gets a manifest without the other browser's keys, so there are no warnings):

```bash
python3 build.py
```

It creates `dist/chrome`, `dist/firefox` and zip archives `dist/photo-downloader-<browser>-<version>.zip`.
Run it again after every change.

### Chrome / Edge

1. Open `chrome://extensions` (`edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `dist/chrome`.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json`.

A temporary add-on is removed after Firefox restarts. For a permanent installation sign `dist/photo-downloader-firefox-<version>.zip` on [addons.mozilla.org](https://addons.mozilla.org/developers/) (an unlisted add-on is enough) or use Firefox Developer Edition with `xpinstall.signatures.required = false`.

If the hover buttons do not appear, open `about:addons` → *Photo Downloader* → *Permissions* and allow access to all websites.

The root folder can also be loaded directly in both browsers; it contains keys for both, so each browser shows a harmless warning about the other's keys (`side_panel`, `sidebar_action`, `background.scripts`).

## Usage

1. Open a page and click the extension icon (or press `Alt+Shift+P`).
2. Select photos by clicking tiles, or use **Auto scan** to collect the whole page.
3. Choose **Original / Preview / Both** and, on Instagram, **Full post + video** or **Shown image**.
4. Click **Download**.

You can also hover a photo or video on the page and use the buttons in its top right corner. To hide them, open the popup settings (gear icon) → *Download button on photos* → *Instagram only* / *Off*, or switch on *Off on this site*.

## How Instagram videos are downloaded

The `<video>` element on Instagram plays a `blob:` stream assembled from separate video and audio chunks, so it cannot be saved directly.
The extension reads the post code (`/p/<code>/`, `/reel/<code>/`, the story id from `/stories/<user>/<id>/`) and requests the post info from Instagram's web API (`/api/v1/media/<id>/info/`, for highlights `/api/v1/feed/reels_media/`) with your session, then downloads the largest `video_versions` / `image_versions2` file — a single mp4 with sound.

This is an internal Instagram API, it may change. Requests are made one by one with a short pause; if Instagram answers `429`, wait a few minutes.

Download only content you have the right to save; republishing other people's content without permission infringes their copyright.

## Project structure

| File | Purpose |
|---|---|
| `manifest.json` | Universal extension manifest (MV3, keys for Chrome and Firefox) |
| `build.py` | Builds `dist/chrome` and `dist/firefox` with browser-specific manifests and zip archives |
| `background.js` | Downloads, context menu |
| `common.js` | Options, file names |
| `collect.js` | Page scanning, auto scan, live watcher (injected into the page) |
| `instagram-api.js` | Instagram post resolver (shortcode → media URLs) |
| `hls.js` | HLS downloader (m3u8 playlists → one video file) |
| `vendor/mux.min.js` | mux.js 7.1.0 (Apache-2.0), MPEG-TS → MP4, injected only when needed |
| `hover.js` | Download buttons on photos and videos (all sites), Instagram bulk post download |
| `popup.html`, `popup.css`, `popup.js` | Popup UI |
| `icons/` | Extension icons |

## License

The PhotoDownloader is open-sourced software licensed under the [MIT license](https://opensource.org/licenses/MIT).
