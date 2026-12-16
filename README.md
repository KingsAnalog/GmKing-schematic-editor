# GmKing Schematic Editor

[English](README.md) | [简体中文](README.zh-CN.md)

**Version 1.1.1 — official patch release.** GmKing Schematic Editor is a local-first schematic editor with editable symbols, wiring, hierarchy, buses, layers, TeX notes, SPICE and Spectre netlists, and symbolic circuit analysis. It runs as a standalone Web app, an embeddable library, and a desktop Obsidian plugin. The original project is [KingsAnalog/GmKing-schematic-editor](https://github.com/KingsAnalog/GmKing-schematic-editor), created by RarityBrown; this repository is the maintained `analog-life` fork.

## Download

Release assets are published under [GitHub Releases](https://github.com/analog-life/GmKing-schematic-editor/releases):

- [GmKing-Schematic-Editor-1.1.1-web.zip](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/GmKing-Schematic-Editor-1.1.1-web.zip) — standalone Web editor, downloadable manuals, local resources, license, and third-party notices.
- [GmKing-Schematic-Editor-1.1.1-obsidian.zip](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/GmKing-Schematic-Editor-1.1.1-obsidian.zip) — Obsidian plugin (`main.js`, `manifest.json`, `styles.css`, licenses, and version metadata).
- [SHA256SUMS-1.1.1.txt](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/SHA256SUMS-1.1.1.txt) — SHA-256 checksums for the release archives.

Release notes: [English](RELEASE_NOTES_1.1.1.md) · [简体中文](RELEASE_NOTES_1.1.1.zh-CN.md).
Cumulative 1.1.0 release record: [English](RELEASE_NOTES_1.1.0.md) · [简体中文](RELEASE_NOTES_1.1.0.zh-CN.md).
The bilingual manual is [apps/web/manual.html](apps/web/manual.html); the same manual is included in the Web archive and opens from the editor's **Help** button.

## What's new in 1.1.1

1.1.1 is a patch release based on 1.1.0. It fixes the standalone Web editor's main toolbar so that desktop layouts are centered in dark mode just like in light mode. Button order, grouping, interactions, narrow-screen behavior, and the Obsidian layout are unchanged.

## Changes carried from 1.1.0

1.1.0 is the cumulative release after the `1.0.0-beta` tag (`3f83781`); it includes the intermediate 1.0.1-beta work and the changes listed below.

### Schematic editing and workspace

- Expanded component library and symbol geometry, including center-tapped and mutually coupled inductors, planar inductor views, thick-gate and circled transistor views, op-amp/OTA/differential amplifiers, comparators, ADC/DAC, DFF, switches, transmission gates, and additional signal-processing blocks.
- Short-pin support, improved property ordering, explicit source/instance editing, layered objects, object visibility, copy/move/rotate/mirror workflows, multi-tab workspaces, and current-format save/reload.
- Independent Web manual in English and Simplified Chinese, with page navigation, shortcuts, device limits, and troubleshooting.
- Standalone and site editions share the blue/white light and graphite/mint dark themes, local preference storage, and local assets.

### Devices, waveforms, and netlists

- Generic built-in simulation models for switches, amplifiers, signal-processing blocks, logic gates, DFF, comparators, ADCs/DACs, and related devices; SPICE and Spectre export with behavioral subcircuits.
- Voltage-source waveform configuration, controlled sources driven by voltage/current probes, diode W/L/M models, process candidate lists (SKY130, GF180MCU, IHP SG13G2, Custom), and explicit per-device model selection.
- Parallel-bus ADCs/DACs with clock, timing, and visible/hidden supply pins; comparator and differential comparator timing (`td`, `trise`, `tfall`) and clock-edge sampling; SLC with configurable Levels thresholds and clock sampling; hierarchical sheets, ports, buses, and project packages.
- Default generic model names export self-contained generic definitions for 5 V examples. Foundry or custom model names are exported by name only and must be supplied by the testbench or PDK.

### Symbolic analysis

- Normal, differential, and loop analyses; `H(s)`, `Zin(s)`, `Zout(s)`, differential/common gain, CMRR, and loop return ratio `T(s)` with series or differential current probes.
- Small-signal MOS/BJT models with editable parameters and matching assumptions; DC gain, poles/zeros, expanded expressions, high-frequency asymptotes, and exact-delay / Padé options.
- Frequency sweeps with parameter assignments, magnitude/phase Bode curves, loop crossings and margins, diagnostics, cancellation, and measured-timeout handling. In all three modes, the shared **Frequency sweep** section sits directly below the mode buttons and before mode-specific inputs.
- dB gain entry/display for op-amp and differential amplifier devices (`opAmp` and `diffAmp`), dominant/second-pole modes, output-impedance/load options, and explicit model/parameter validation.

### Options, local AI, and documentation

- Options opened with `O`, with language, color mode, default text font, process, wire crossings, line-end/corner style, junction-dot size, and wire angle.
- Versioned local Agent connector with automatic download/checksum instructions, pairing, revision-checked transactions, current-status display, pause, disconnect, and editing-rights revocation.
- Local lazy MathJax 4.1.3 for Web formulas; no external CDN or backend service is required at runtime.
- Current-format JSON/project import/export, SVG/PNG image export, and bilingual manuals shipped with the Web release.

## Web editor

### Use the release archive

1. Extract `GmKing-Schematic-Editor-1.1.1-web.zip` into a folder.
2. Serve that folder through any local static HTTP server, for example:

   ```sh
   python -m http.server 8001
   ```

3. Open <http://127.0.0.1:8001/>. Open `manual.html` directly or use **Help** in the editor toolbar.
4. Save important circuits with **Export → Schematic JSON** or **Project JSON**. The browser workspace itself is stored only in that browser's localStorage.

Opening `index.html` through `file://` is not supported; use an HTTP server. The Web archive contains no server-side code and uses relative resource paths.

### Source development

Node.js 22.13+ and npm 10+:

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:8001>. After library changes, run `npm run build:lib` and reload. `npm run build` builds all three packages; `npm run typecheck`, `npm test`, and `npm run test:browser` verify them. The browser checks need Chrome, Chromium, or Edge.

`npm run lint` runs the official Obsidian ESLint rules across the workspace; findings are reported as an advisory CI step.

## Obsidian plugin

The plugin is desktop-only and requires Obsidian 1.13.4 or newer.

1. Extract `GmKing-Schematic-Editor-1.1.1-obsidian.zip` into `<vault>/.obsidian/plugins/schematic-editor/` (or extract it and move the files to that folder). The installed plugin folder must contain `main.js`, `manifest.json`, and `styles.css`.
2. Enable **GmKing** under Community plugins.
3. Run **GmKing: Insert schematic** from the command palette. Edit the inserted JSON block in Live Preview; the circuit stays in the note.

For a source build, run `npm run build:obsidian` and copy `main.js`, `manifest.json`, and `styles.css` from `apps/obsidian/dist` into the plugin folder.

## Compatibility and limits

- 1.1.1 uses the same current schematic and project formats as 1.1.0. Documents produced by earlier beta builds may be rejected or may need components re-placed or wires reconnected; there is no legacy migration layer. Keep a backup, rebuild the affected portions in a current editor, and export a fresh JSON/project copy. Current-format save/reload is tested.
- A four-terminal controlled source from an earlier beta needs to be rewired with the corresponding voltage or current probe.
- Web clipboard access generally requires HTTPS or localhost. The Obsidian plugin uses Obsidian's own storage and rendering APIs.
- Generic built-in models are examples for 5 V studies, not foundry silicon. Process-selected or custom models require the testbench/PDK to provide the named model.
- The editor does not search for a local PDK or upload circuit data to a server. AI collaboration uses only the local loopback connector.

## License and credits

MIT © 2026 RarityBrown. Original project: [KingsAnalog/GmKing-schematic-editor](https://github.com/KingsAnalog/GmKing-schematic-editor). Third-party dependencies retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
