# GmKing Schematic Editor 1.1.1

**Official patch release.**

1.1.1 is a patch release on top of the verified `1.1.0` tag (`6b9c560`). It keeps the 1.1.0 feature set and focus, and fixes the standalone Web editor's dark-mode toolbar alignment.

## Fixed

- The standalone Web editor now centers the main toolbar in dark mode at desktop widths, matching the existing light-mode layout.
- The centering rule no longer depends on the effective theme. Button order, grouping, hover/active behavior, keyboard focus order, narrow-screen wrapping, and Obsidian plugin layout are unchanged.

## Compatibility

- 1.1.1 uses the same current schematic and project formats as 1.1.0, with no document-format migration or dependency upgrades.
- The compatibility policy remains: pre-1.1.0 beta documents may need components re-placed or wires reconnected, and no automatic migration layer is provided. Current-format save/reload remains supported.
- The full 1.1.0 cumulative release record remains in `RELEASE_NOTES_1.1.0.md`; 1.1.0 lists changes since `1.0.0-beta` (`3f83781`) and includes the intermediate 1.0.1-beta work.

## Release assets

- `GmKing-Schematic-Editor-1.1.1-web.zip` — standalone Web editor, bilingual manual, local resources, license, and third-party notices.
- `GmKing-Schematic-Editor-1.1.1-obsidian.zip` — Obsidian plugin assets (`main.js`, `manifest.json`, `styles.css`, licenses, and version metadata).
- `SHA256SUMS-1.1.1.txt` — SHA-256 checksums for the two archives.

The Web archive is served over HTTP and is not designed to be opened through `file://`. The Obsidian plugin is desktop-only and requires Obsidian 1.13.4+.
