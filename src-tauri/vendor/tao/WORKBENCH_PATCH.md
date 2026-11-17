# Workbench local Tao patch

Source: crates.io `tao` 0.37.1, checksum
`f37f381f4e048e6cdf038b5705f8cf14ad108279d46eb968140a7b291aba9400`.
Upstream licenses and original package source are retained. Cargo uses this copy
through `[patch.crates-io]`; the registry cache is never modified.

In Windows `WM_NCCALCSIZE`, apply the maximized `rcWork`
client rectangle only when `!is_fullscreen`. Fullscreen retains its monitor-sized
rectangle even if `WS_MAXIMIZE` is still set. Ordinary maximized windows still
respect the taskbar (including its auto-hide edges).

Workbench calls the native fullscreen operation directly. For a visible,
undecorated top-level window entering or leaving borderless fullscreen, skip
redundant show/maximize calls. Apply the new frame with the fullscreen bounds
on entry, and refresh it at the saved placement on exit. Explorer receives
the fullscreen notification after the final bounds are applied. Preserve the
original placement across fullscreen monitor changes, and only pump messages
for transitions that can change the display mode (exclusive fullscreen).

When upgrading Tao, compare both patches and re-run native maximized and
restored fullscreen entry/exit checks, including taskbar visibility and
intermediate client sizes, before removing this vendor copy.
Do not regenerate this source from a different Tao version without revalidating.
