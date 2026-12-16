# GmKing Schematic Editor 1.1.0

**Official release.**

1.1.0 is the stable release after the `1.0.0-beta` tag (`3f83781`). The repository has no final `1.0.0` tag, so the cumulative comparison uses the verified `1.0.0-beta` tag. This release includes the intermediate 1.0.1-beta work and all changes through the 1.1.0 candidate.

## Highlights

### Schematic editing and workspace

- Expanded component library and symbol set: center-tapped and mutually coupled inductors, planar inductor views, thick-gate and circled transistor views, op-amp/OTA/differential amplifiers, comparators, ADC/DAC converters, DFF, switches, transmission gates, and additional signal-processing blocks.
- Improved property editing and ordering, short-pin placement, explicit source/instance editing, layer objects, per-object visibility, multi-tab workspaces, current-format save/reload, and copy/move/rotate/mirror workflows.
- Standalone Web editor with independent bilingual manual, local assets, blue/white light and graphite/mint dark themes, and current-format JSON/project import/export plus SVG/PNG export.
- Path-based hierarchy, ports, buses, project packages, and observable connectivity/refactor behavior.

### Device models, waveforms, and netlists

- Generic built-in models and SPICE/Spectre export for switches, amplifiers, signal-processing blocks, logic gates, DFF, comparators, ADCs/DACs, and related devices.
- Voltage-source waveform configuration, controlled sources driven by voltage/current probes, diode W/L/M models, and process candidate lists for SKY130, GF180MCU, IHP SG13G2, and Custom.
- Explicit per-device model selection. Generic default names export self-contained generic definitions for 5 V examples; foundry or custom model names are exported by name only and must be supplied by the testbench or PDK.
- Parallel-bus ADC/DAC devices with clock, timing, and optional visible supply pins; comparator and differential comparator timing (`td`, `trise`, `tfall`) with clock-edge sampling; SLC with configurable Levels thresholds and clock sampling.
- Netlist diagnostics for floating pins, duplicate references, model/parameter problems, bus width mismatches, hierarchy errors, and unsupported configurations.

### Symbolic analysis

- Normal, differential, and loop analysis modes: `H(s)`, input/output impedance, differential/common gain, CMRR, and loop return ratio `T(s)` with series or differential current probes.
- Small-signal MOS/BJT models with editable parameters and matching assumptions; DC gain, poles/zeros, expanded expressions, high-frequency behavior, and exact-delay/Padé behavior.
- Frequency sweeps with parameter assignments, magnitude/phase Bode curves, loop crossing/margin tables, diagnostics, cancellation, and timeout handling. The shared **Frequency sweep** section is placed directly below the mode buttons in Normal, Differential, and Loop modes, before each mode's own inputs.
- dB gain entry/display for op-amp and differential amplifier devices (`opAmp` and `diffAmp`), dominant/second-pole options, and validation for supplies, output swing, and model parameters.

### Options, local AI, and documentation

- Options opened with `O`: language, color mode, default text font, process, wire crossings, line ends/corners, junction dot size, and wire angle.
- Versioned local Agent connector with automatic download/checksum instructions, pairing, revision-checked transactions, current-status display, pause, disconnect, and editing-rights revocation.
- Local lazy MathJax 4.1.3; no external CDN or backend service is required at runtime.
- Complete English/Simplified Chinese manual with quick starts, shortcuts, hierarchy, file handling, analysis/netlists, representative parts, and troubleshooting.

## Compatibility

- 1.1.0 uses the current schematic and project formats. Files from earlier beta builds may fail validation or need components re-placed and wires reconnected; no legacy migration layer is provided. Current-format save/reload is tested.
- A four-terminal controlled source from an earlier beta must be rewired with the corresponding voltage or current probe.
- Historical beta document formats are intentionally not migrated. Keep backups and rebuild affected circuits in a current editor.

## Release assets

- `GmKing-Schematic-Editor-1.1.0-web.zip` — standalone Web editor, bilingual manual, local resources, license, and third-party notices.
- `GmKing-Schematic-Editor-1.1.0-obsidian.zip` — Obsidian plugin assets (`main.js`, `manifest.json`, `styles.css`, licenses, and version metadata).
- `SHA256SUMS-1.1.0.txt` — SHA-256 checksums for the two archives.

The Web archive is served over HTTP and is not designed to be opened through `file://`. The Obsidian plugin is desktop-only and requires Obsidian 1.13.4+.
