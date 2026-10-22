# Bundled application brand marks

These files identify the external applications in the launcher. They are served locally;
no favicon or logo network request is made at runtime. Brand trademarks belong to their owners.

Official website favicons, downloaded 2026-10-11 and visually checked:

- iqiyi.ico — https://www.iqiyi.com/favicon.ico
- youku.ico — https://www.youku.com/favicon.ico
- tencent.ico — https://v.qq.com/favicon.ico
- qqmusic.ico — https://y.qq.com/favicon.ico
- kugou.ico — https://www.kugou.com/favicon.ico

SVG sources:

- bilibili.svg / neteasecloudmusic.svg: Simple Icons commit
  b590c7acdbaa23fd7b4eb6749d414725e590f365, icons/ directory.
  Added the corresponding brand fill colours (#FB7299 / #E60026).
  https://github.com/simple-icons/simple-icons — LICENSE-simple-icons (CC0).
- deepseek-color.svg / openai.svg / kimi-color.svg / doubao-color.svg:
  Lobe Icons commit c385b2b8d1f9e19aa86e628d4e23c91ee1111a47,
  packages/static-svg/icons/ directory; unmodified.
  https://github.com/lobehub/lobe-icons — LICENSE-lobe-icons (MIT).

Kimi's white mark uses a dark local tile; OpenAI's monochrome mark uses a white tile.
Sizes remain 18/19px in the sidebar, with no theme filter applied to brand colours.

Music UI assets added/checked 2026-10-21:

- netease.ico — https://music.163.com/favicon.ico (official 32px mark).
- kugou-logo.png — https://www.kugou.com/common/images/icon_logo_v20.png (unmodified official header asset). MusicPlatformIcon uses CSS object-fit/object-position to display its square mark at the left, avoiding enlargement of the older 16px favicon.
- Music account cards and search headings share MusicPlatformIcon; QQ Music reuses the official qqmusic.ico above. All assets are bundled locally.
