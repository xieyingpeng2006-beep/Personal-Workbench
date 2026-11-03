# Workbench local Tao patch

Source: crates.io `tao` 0.37.1, checksum
`f37f381f4e048e6cdf038b5705f8cf14ad108279d46eb968140a7b291aba9400`.
Upstream licenses and original package source are retained. Cargo uses this copy
through `[patch.crates-io]`; the registry cache is never modified.

Only runtime change: in Windows `WM_NCCALCSIZE`, apply the maximized `rcWork`
client rectangle only when `!is_fullscreen`. Fullscreen retains its monitor-sized
rectangle even if `WS_MAXIMIZE` is still set. Ordinary maximized windows still
respect the taskbar (including its auto-hide edges).

This removes the frontend unmaximize/fullscreen/maximize workaround, which exposed
the restored window and caused a visible jump. Tao already saves/restores native
window placement around fullscreen; keep that implementation unchanged.

When upgrading Tao, confirm the upstream guard exists, re-run native maximized and
restored fullscreen entry/exit checks, then remove the patch and this vendor copy.
Do not regenerate this source from a different Tao version without revalidating.
