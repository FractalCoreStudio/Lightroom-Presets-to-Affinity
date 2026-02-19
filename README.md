# Lightroom Preset Importer — Affinity Add-on

An add-on for the **Affinity unified app** (2025+) that imports Adobe Lightroom `.xmp` and `.lrtemplate` preset files and converts them into native, fully editable **Affinity adjustment layers**.

The panel UI automatically syncs with Affinity's dark / light mode, matching the host app's colour scheme at all times.

---

## Features

| Lightroom Parameter Group | Affinity Adjustment Layer |
|---|---|
| White Balance (Temperature, Tint) | White Balance |
| Exposure | Exposure |
| Contrast | Brightness/Contrast |
| Highlights / Shadows / Whites / Blacks | Shadows & Highlights |
| Clarity / Texture | Clarity |
| Vibrance / Saturation | Vibrance |
| Tone Curve (point + parametric, per-channel R/G/B) | Curves |
| HSL (Hue, Saturation, Luminance per colour) | HSL Shift |
| Color Grading (LR 10+) | Color Balance |
| Split Toning (legacy) | Split Toning |
| Dehaze | Dehaze |
| Sharpening | Unsharp Mask |
| Noise Reduction | DeNoise |

**Apply modes**

- **Stacked Layers** — each adjustment becomes a named layer inside a group/folder labelled with the preset name; every layer is individually editable.
- **Macro** — all adjustments are recorded as a single non-destructive Macro layer.

**Supported formats**

- `.xmp` — Lightroom Classic, Adobe Camera Raw, Lightroom (cloud)
- `.lrtemplate` — Lightroom 6 and earlier legacy format

---

## Project structure

```
manifest.json               ← Affinity add-on manifest
package.json                ← Build tooling (esbuild)
src/
  panel/
    index.html              ← Add-on panel UI
    styles.css              ← Adaptive dark/light design system
    app.js                  ← Panel controller (entry point)
    bundle.js               ← Production build output
  parser/
    xmp-parser.js           ← Parses .xmp (XML / Camera Raw)
    lrtemplate-parser.js    ← Parses .lrtemplate (Lua table format)
  converter/
    lr-to-affinity.js       ← Maps LR parameters → Affinity adjustments
  api/
    affinity-bridge.js      ← Wraps window.affinity plugin API
```

---

## Development

```bash
npm install       # install esbuild
npm run dev       # watch mode — rebuilds bundle.js on save
npm run build     # production minified build
```

---

## Installing in Affinity

1. Run `npm run build` to produce `src/panel/bundle.js`.
2. In the Affinity unified app open **Edit → Add-ons → Install Add-on…**
3. Select the root folder of this project (the folder containing `manifest.json`).
4. The **LR Preset Importer** panel will appear in the Add-ons panel list.

---

## Usage

1. Open a document in Affinity.
2. Open the **LR Preset Importer** panel from the Add-ons menu.
3. Drag one or more `.xmp` / `.lrtemplate` files onto the drop zone (or click to browse).
4. Select a preset from the list to preview the adjustments that will be created.
5. Choose **Stacked Layers** or **Macro** as the apply mode.
6. Click **Apply to Document**.

---

## Parameter mapping notes

- LR's `–100 … +100` sliders and `–5 … +5` EV exposure range are remapped to Affinity's normalised API ranges automatically.
- Tone curves are converted from LR's 0–255 point space to Affinity's 0–1 normalised space.
- Parametric curve adjustments (Shadows/Darks/Lights/Highlights) are baked into standard curve control points.
- Only parameters that differ from their Lightroom defaults produce adjustment layers, keeping the layer stack clean.
- Both modern **Color Grading** (LR 10+) and legacy **Split Toning** are handled; Color Grading takes priority when both are present.
