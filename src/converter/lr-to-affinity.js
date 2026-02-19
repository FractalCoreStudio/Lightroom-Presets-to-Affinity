/**
 * Lightroom → Affinity Adjustment Converter
 *
 * Maps parsed Lightroom CRS parameters to a list of Affinity adjustment
 * layer descriptors ready to be applied via the Affinity plugin API.
 *
 * Lightroom uses a –100 … +100 scale (or –5 … +5 for exposure etc.).
 * Affinity's API accepts normalised values; conversion details are noted
 * inline for each parameter.
 *
 * Output is an ordered array of AffinityAdjustment objects, matching the
 * visual stacking order a human would use in Affinity.
 */

/**
 * @typedef {Object} AffinityAdjustment
 * @property {string}  type        - Affinity adjustment type identifier
 * @property {string}  label       - Display label shown in the Layers panel
 * @property {Object}  params      - Type-specific parameter object
 * @property {boolean} enabled     - Whether the layer is initially enabled
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Clamp a value to [min, max]. */
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Linear map from [inMin, inMax] → [outMin, outMax]. */
const remap = (v, inMin, inMax, outMin, outMax) =>
  outMin + ((v - inMin) / (inMax - inMin)) * (outMax - outMin);

/** Convert a –100…+100 value to 0…1 */
const norm100 = (v) => clamp(remap(v, -100, 100, 0, 1), 0, 1);

/** Convert a –100…+100 value to –1…+1 */
const signed100 = (v) => clamp(remap(v, -100, 100, -1, 1), -1, 1);

/** Is a value non-trivially different from its default? */
const isActive = (v, def = 0, epsilon = 0.5) => Math.abs(v - def) > epsilon;

// ---------------------------------------------------------------------------
// Tone-curve utilities
// ---------------------------------------------------------------------------

/**
 * Build a default linear tone curve control point list (0–255 space).
 * @returns {{x:number,y:number}[]}
 */
function linearCurve() {
  return [{ x: 0, y: 0 }, { x: 255, y: 255 }];
}

/**
 * Convert an array of {x, y} points in 0-255 space to Affinity's 0-1 space.
 * @param {{x:number,y:number}[]} pts
 * @returns {{x:number,y:number}[]}
 */
function normCurve(pts) {
  return pts.map(({ x, y }) => ({ x: x / 255, y: y / 255 }));
}

/**
 * Apply Lightroom's parametric curve adjustments to a set of control points.
 * LR parametric curve adjusts four tonal regions: Shadows, Darks, Lights, Highlights.
 * We translate them into three extra control points in the curve.
 *
 * @param {number} shadows     –100…+100
 * @param {number} darks       –100…+100
 * @param {number} lights      –100…+100
 * @param {number} highlights  –100…+100
 * @returns {{x:number,y:number}[]}  control points (0-255 space)
 */
function buildParametricCurve(shadows, darks, lights, highlights) {
  // Anchor points at approx LR region centres
  const pts = [
    { x: 0,   y: 0 },
    { x: 35,  y: clamp(35  + shadows   * 0.5, 0, 255) },
    { x: 90,  y: clamp(90  + darks     * 0.5, 0, 255) },
    { x: 165, y: clamp(165 + lights    * 0.5, 0, 255) },
    { x: 220, y: clamp(220 + highlights * 0.5, 0, 255) },
    { x: 255, y: 255 },
  ];
  return pts;
}

// ---------------------------------------------------------------------------
// Main conversion entry point
// ---------------------------------------------------------------------------

/**
 * Convert a parsed LR preset into an ordered list of Affinity adjustments.
 *
 * @param {import('../parser/xmp-parser.js').ParsedPreset} preset
 * @returns {AffinityAdjustment[]}
 */
export function convertPreset(preset) {
  const s = preset.settings;
  const adjustments = [];

  // ── 1. White Balance ─────────────────────────────────────────────────────
  if (isActive(s.Temperature, 6500, 50) || isActive(s.Tint, 0, 1)) {
    adjustments.push({
      type: 'WhiteBalance',
      label: 'LR – White Balance',
      enabled: true,
      params: {
        // Affinity WhiteBalance: temperature in Kelvin (1000–40000), tint –1…+1
        temperature: clamp(Number(s.Temperature), 1000, 40000),
        tint: clamp(s.Tint / 150, -1, 1), // LR tint ±150 → ±1
      },
    });
  }

  // ── 2. Exposure ───────────────────────────────────────────────────────────
  if (isActive(s.Exposure2012, 0, 0.01)) {
    adjustments.push({
      type: 'Exposure',
      label: 'LR – Exposure',
      enabled: true,
      params: {
        // LR Exposure2012 is in stops (–5…+5); Affinity Exposure is –4…+4 EV
        exposure: clamp(s.Exposure2012, -4, 4),
        offset: 0,
        gamma: 1,
      },
    });
  }

  // ── 3. Brightness & Contrast ──────────────────────────────────────────────
  if (isActive(s.Contrast2012, 0)) {
    adjustments.push({
      type: 'BrightnessContrast',
      label: 'LR – Contrast',
      enabled: true,
      params: {
        // –100…+100 → –1…+1
        brightness: 0,
        contrast: signed100(s.Contrast2012),
      },
    });
  }

  // ── 4. Shadows & Highlights ───────────────────────────────────────────────
  const hasHL = isActive(s.Highlights2012, 0) || isActive(s.Shadows2012, 0);
  const hasWB = isActive(s.Whites2012, 0)    || isActive(s.Blacks2012, 0);

  if (hasHL || hasWB) {
    adjustments.push({
      type: 'ShadowsHighlights',
      label: 'LR – Tone (Shadows / Highlights / Whites / Blacks)',
      enabled: true,
      params: {
        // All values –1…+1
        shadows:    signed100(s.Shadows2012),
        highlights: signed100(s.Highlights2012),
        blacks:     signed100(s.Blacks2012),
        whites:     signed100(s.Whites2012),
      },
    });
  }

  // ── 5. Levels (Whites / Blacks as output clipping) ───────────────────────
  // Covered above; we use ShadowsHighlights which maps more cleanly.

  // ── 6. Clarity / Texture ─────────────────────────────────────────────────
  if (isActive(s.Clarity2012, 0) || isActive(s.Texture, 0)) {
    adjustments.push({
      type: 'Clarity',
      label: 'LR – Clarity / Texture',
      enabled: true,
      params: {
        // –100…+100 → –1…+1
        clarity: signed100(s.Clarity2012),
        texture: signed100(s.Texture),
      },
    });
  }

  // ── 7. Vibrance / Saturation ──────────────────────────────────────────────
  if (isActive(s.Vibrance, 0) || isActive(s.Saturation, 0)) {
    adjustments.push({
      type: 'Vibrance',
      label: 'LR – Vibrance / Saturation',
      enabled: true,
      params: {
        vibrance:   signed100(s.Vibrance),
        saturation: signed100(s.Saturation),
      },
    });
  }

  // ── 8. Tone Curve ─────────────────────────────────────────────────────────
  const hasCurve =
    preset.toneCurveMaster ||
    preset.toneCurveRed ||
    preset.toneCurveGreen ||
    preset.toneCurveBlue ||
    isActive(s.ParametricShadows, 0) ||
    isActive(s.ParametricDarks, 0) ||
    isActive(s.ParametricLights, 0) ||
    isActive(s.ParametricHighlights, 0);

  if (hasCurve) {
    let masterPts = preset.toneCurveMaster ?? linearCurve();

    // Apply parametric adjustments on top of point curve
    if (
      isActive(s.ParametricShadows, 0) ||
      isActive(s.ParametricDarks, 0) ||
      isActive(s.ParametricLights, 0) ||
      isActive(s.ParametricHighlights, 0)
    ) {
      masterPts = buildParametricCurve(
        s.ParametricShadows,
        s.ParametricDarks,
        s.ParametricLights,
        s.ParametricHighlights
      );
    }

    adjustments.push({
      type: 'Curves',
      label: 'LR – Tone Curve',
      enabled: true,
      params: {
        master: normCurve(masterPts),
        red:    normCurve(preset.toneCurveRed   ?? linearCurve()),
        green:  normCurve(preset.toneCurveGreen ?? linearCurve()),
        blue:   normCurve(preset.toneCurveBlue  ?? linearCurve()),
      },
    });
  }

  // ── 9. HSL ────────────────────────────────────────────────────────────────
  const HUE_CHANNELS = ['Red','Orange','Yellow','Green','Aqua','Blue','Purple','Magenta'];
  const hslActive = HUE_CHANNELS.some(
    (c) =>
      isActive(s[`HueAdjustmentRed`.replace('Red', c)], 0) ||
      isActive(s[`SaturationAdjustmentRed`.replace('Red', c)], 0) ||
      isActive(s[`LuminanceAdjustmentRed`.replace('Red', c)], 0)
  );

  if (hslActive) {
    const hslParams = {};
    for (const ch of HUE_CHANNELS) {
      hslParams[`hue${ch}`] = signed100(s[`HueAdjustment${ch}`] ?? 0);
      hslParams[`sat${ch}`] = signed100(s[`SaturationAdjustment${ch}`] ?? 0);
      hslParams[`lum${ch}`] = signed100(s[`LuminanceAdjustment${ch}`] ?? 0);
    }
    adjustments.push({
      type: 'HSLShift',
      label: 'LR – HSL / Color',
      enabled: true,
      params: hslParams,
    });
  }

  // ── 10. Color Grading (modern) / Split Toning (legacy) ───────────────────
  const hasColorGrading =
    isActive(s.ColorGradingShadowSat, 0) ||
    isActive(s.ColorGradingMidtoneSat, 0) ||
    isActive(s.ColorGradingHighlightSat, 0) ||
    isActive(s.ColorGradingGlobalSat, 0);

  const hasSplitToning =
    isActive(s.SplitToningShadowSaturation, 0) ||
    isActive(s.SplitToningHighlightSaturation, 0);

  if (hasColorGrading || hasSplitToning) {
    if (hasColorGrading) {
      adjustments.push(buildColorGradingAdjustment(s));
    } else {
      adjustments.push(buildSplitToningAdjustment(s));
    }
  }

  // ── 11. Dehaze ────────────────────────────────────────────────────────────
  if (isActive(s.Dehaze, 0)) {
    adjustments.push({
      type: 'Dehaze',
      label: 'LR – Dehaze',
      enabled: true,
      params: {
        amount: signed100(s.Dehaze),
      },
    });
  }

  // ── 12. Sharpening ────────────────────────────────────────────────────────
  if (isActive(s.Sharpness, 40, 2)) {
    adjustments.push({
      type: 'UnsharpMask',
      label: 'LR – Sharpening',
      enabled: true,
      params: {
        // Affinity UnsharpMask: radius 0…100, amount 0…2, threshold 0…255
        amount:    clamp(s.Sharpness / 100, 0, 1),
        radius:    clamp(s.SharpeningRadius * 10, 0, 100),
        threshold: clamp(s.SharpeningDetail, 0, 255),
      },
    });
  }

  // ── 13. Noise Reduction ───────────────────────────────────────────────────
  if (isActive(s.LuminanceSmoothing, 0, 2) || isActive(s.ColorNoiseReduction, 25, 5)) {
    adjustments.push({
      type: 'DeNoise',
      label: 'LR – Noise Reduction',
      enabled: true,
      params: {
        luminance: norm100(s.LuminanceSmoothing),
        color:     norm100(s.ColorNoiseReduction),
      },
    });
  }

  return adjustments;
}

// ---------------------------------------------------------------------------
// Private builders
// ---------------------------------------------------------------------------

function buildColorGradingAdjustment(s) {
  const hslToRgbShift = (hue, sat) => ({
    hue: hue / 360,
    saturation: sat / 100,
  });
  return {
    type: 'ColorBalance',
    label: 'LR – Color Grading',
    enabled: true,
    params: {
      shadows:    hslToRgbShift(s.ColorGradingShadowHue,    s.ColorGradingShadowSat),
      midtones:   hslToRgbShift(s.ColorGradingMidtoneHue,   s.ColorGradingMidtoneSat),
      highlights: hslToRgbShift(s.ColorGradingHighlightHue, s.ColorGradingHighlightSat),
      blending:   clamp(s.ColorGradingBlending / 100, 0, 1),
      balance:    clamp(s.ColorGradingBalance  / 100, -1, 1),
    },
  };
}

function buildSplitToningAdjustment(s) {
  return {
    type: 'SplitToning',
    label: 'LR – Split Toning',
    enabled: true,
    params: {
      shadowHue:        s.SplitToningShadowHue    / 360,
      shadowSaturation: s.SplitToningShadowSaturation / 100,
      highlightHue:     s.SplitToningHighlightHue    / 360,
      highlightSaturation: s.SplitToningHighlightSaturation / 100,
      balance:          s.SplitToningBalance / 100,
    },
  };
}
