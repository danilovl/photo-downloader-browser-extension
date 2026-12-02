#!/usr/bin/env python3
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
FILES = [
    'background.js',
    'collect.js',
    'common.js',
    'hls.js',
    'hover.js',
    'instagram-api.js',
    'popup.css',
    'popup.html',
    'popup.js',
    'icons',
    'vendor',
]


def chrome_manifest(manifest: dict) -> dict:
    manifest = dict(manifest)
    manifest.pop('sidebar_action', None)
    manifest.pop('browser_specific_settings', None)
    manifest['background'] = {'service_worker': 'background.js'}
    # Chrome MV3 has no blocking webRequest: the Referer goes through declarativeNetRequest.
    manifest['permissions'] = [permission for permission in manifest['permissions'] if permission != 'webRequestBlocking']

    return manifest


def firefox_manifest(manifest: dict) -> dict:
    manifest = dict(manifest)
    manifest.pop('side_panel', None)
    manifest['permissions'] = [permission for permission in manifest['permissions'] if permission != 'sidePanel']
    manifest['background'] = {'scripts': ['common.js', 'background.js']}

    return manifest


def build(name: str, manifest: dict) -> None:
    target = DIST / name
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)

    for file in FILES:
        source = ROOT / file
        if source.is_dir():
            shutil.copytree(source, target / file)
        else:
            shutil.copy2(source, target / file)

    (target / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')

    archive = DIST / f'photo-downloader-{name}-{manifest["version"]}.zip'
    archive.unlink(missing_ok=True)
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zip_file:
        for path in sorted(target.rglob('*')):
            if path.is_file():
                zip_file.write(path, path.relative_to(target))

    print(f'{name}: {target.relative_to(ROOT)}  {archive.relative_to(ROOT)}')


def main() -> None:
    manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
    build('chrome', chrome_manifest(manifest))
    build('firefox', firefox_manifest(manifest))


if __name__ == '__main__':
    main()
