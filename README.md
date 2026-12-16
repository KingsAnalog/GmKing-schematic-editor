# GmKing Schematic Editor

The current release baseline is **1.0.1-beta**. Draw circuits with connected wires, editable symbols, hierarchical sheets and buses, layers, and plain-text notes with TeX. The Web editor provides SPICE and Spectre netlists, symbolic analysis, JSON import/export, and SVG/PNG export.

- **Web editor:** `apps/web`; browser-local storage and JSON import/export. See the [Web editor manual](apps/web/manual.html).
- **Embeddable library:** `packages/schematic`; [API and embedding](packages/schematic/README.md).
- **Obsidian plugin:** `apps/obsidian`; desktop only, Obsidian 1.13.4+.

## Run

Node.js 22.13+ and npm 10+:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:8001`. After library changes, run `npm run build:lib` and reload. `npm run build` builds all three packages; `npm run typecheck`, `npm test`, and `npm run test:browser` verify them. The browser check needs Chrome/Chromium or Edge.

`npm run lint` runs the official Obsidian ESLint rules across the workspace. Outstanding findings are reported; lint currently runs as an advisory CI step.

### Diode models

In the property editor or instance browser, select the default PDIODE, switch to NDIODE, pick a diode model from the process selected in Options, or enter a primitive model name with the Custom process. Set W and L in meters using engineering suffixes (both default to `1u`) and the parallel multiplier M (default 1). The read-only Area shows W × L in µm² per diode. PDIODE and NDIODE use a 1 µm² reference junction. PDIODE and NDIODE, together with the default NMOS, PMOS, NPN, and PNP models, export self-contained generic simulation model definitions. These are generic models for 5 V examples, not foundry models. Process-selected and custom models are exported by name and remain supplied by the testbench or PDK. SKY130 export uses area and perimeter in µm² and µm, GF180MCU uses m² and m, and the IHP antenna diode subcircuits take W and L directly.

### Controlled sources and probes

VCVS and VCCS measure V(+) − V(−) at a voltage probe on the same sheet. CCCS and CCVS use the current from p to n through a current probe. A differential current probe supplies the upper-branch current minus the lower-branch current. Enter the probe's reference designator or use Pick in the property editor. Reference changes made in the property editor also update links to that probe. Either symbol view uses the same electrical convention.

The voltage probe measures an open circuit. A current probe is an ideal zero-voltage branch. SPICE and Spectre exports use the measured nodes or branches, and differential current controls export the difference as a behavioral expression. A four-terminal controlled source from a prior beta needs to be rewired with the corresponding probe. The Sallen–Key example uses the updated convention.


In Analysis, set `rd` for the diode at the intended bias point and enable `rs` (series resistance), `Cj` (junction capacitance), or `Cd` (diffusion capacitance) as needed. An enabled field left blank uses a symbolic parameter. The analysis uses `rs + (rd || 1/(s·(Cj + Cd)))` and does not derive these values from the exported model or solve the DC operating point.

## Obsidian

Build with `npm run build`. Copy `main.js`, `styles.css`, and `manifest.json` from `apps/obsidian/dist` into `<vault>/.obsidian/plugins/schematic-editor/`, then enable **GmKing** in Community plugins. Run **GmKing: Insert schematic** in the command palette; edit the inserted block in Live Preview. Circuit data stays in the note's JSON code block.

## Hosting and data

Host `apps/web/dist` on a static server using relative asset paths. Web documents stay in that browser; export JSON for backups or transfer. Web formula rendering loads a bundled MathJax 4.1.3 script from the same origin when first needed. The Obsidian plugin uses Obsidian's rendering APIs. Clipboard features depend on host permissions; Web clipboard access generally needs HTTPS or localhost.

The standalone Web build defaults to English and follows the system color scheme. Press **O** or use the gear to open **Options**, which controls language, color mode, text font, process, wire crossings, line ends and corners, junction dot size, and wire angle. Language and color preferences are stored in the browser and shared with the bundled manual. The Analog Tools site has its own deployment shell and defaults to Simplified Chinese.

Optional AI collaboration uses a local loopback connector launched with `npm run agent:connector`. Pair with the editor's **AI** panel. Its **Current status** line follows manual editing, pairing, connection, suspension, and offline states. The page keeps the schematic and applies revision-checked edits through its existing undo history.

## Web visual design

The [approved Web design](AGENTS.md#web-visual-design) pairs a blue and white light theme with a graphite and mint dark theme. Both use straight grid lines. These are design targets, independent of the release version above.

Keep operation feedback and the log in the editor status bar. On Analog Tools, the site shell supplies the shared lower strip with attribution, privacy, copyright and registration links. Standalone Web and portable builds retain only the editor status bar. The embedded library and Obsidian plugin do not import site assets.

## Development

Read [AGENTS.md](AGENTS.md) for maintenance requirements. In the Analog Tools workspace, start with `docs/schematic-editor/README.md` for the current documentation index, then `handoff.md` for release status, verification commands, and site deployment. The current specs include netlist IR, sheet hierarchy, and the local Agent protocol. Use `npm run test:note` for TeX notes and `npm run test:web-performance` for Web chunking and lazy formula loading.

MIT © 2026 RarityBrown. Dependencies retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).
