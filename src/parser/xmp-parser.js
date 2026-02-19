/**
 * XMP Preset Parser
 * Parses Adobe Lightroom / Camera Raw .xmp preset files.
 *
 * XMP files are XML documents containing Adobe's Camera Raw Settings (crs:*)
 * namespace attributes on an rdf:Description element.
 */

// All Camera Raw parameter keys we handle, with their default values
const CRS_DEFAULTS = {
  // White Balance
  WhiteBalance: 'As Shot',
  Temperature: 6500,
  Tint: 0,
  // Basic Tone
  Exposure2012: 0,
  Contrast2012: 0,
  Highlights2012: 0,
  Shadows2012: 0,
  Whites2012: 0,
  Blacks2012: 0,
  // Presence
  Clarity2012: 0,
  Texture: 0,
  Dehaze: 0,
  Vibrance: 0,
  Saturation: 0,
  // Tone Curve (Parametric)
  ParametricShadows: 0,
  ParametricDarks: 0,
  ParametricLights: 0,
  ParametricHighlights: 0,
  ParametricShadowSplit: 25,
  ParametricMidtoneSplit: 50,
  ParametricHighlightSplit: 75,
  // HSL
  HueAdjustmentRed: 0,
  HueAdjustmentOrange: 0,
  HueAdjustmentYellow: 0,
  HueAdjustmentGreen: 0,
  HueAdjustmentAqua: 0,
  HueAdjustmentBlue: 0,
  HueAdjustmentPurple: 0,
  HueAdjustmentMagenta: 0,
  SaturationAdjustmentRed: 0,
  SaturationAdjustmentOrange: 0,
  SaturationAdjustmentYellow: 0,
  SaturationAdjustmentGreen: 0,
  SaturationAdjustmentAqua: 0,
  SaturationAdjustmentBlue: 0,
  SaturationAdjustmentPurple: 0,
  SaturationAdjustmentMagenta: 0,
  LuminanceAdjustmentRed: 0,
  LuminanceAdjustmentOrange: 0,
  LuminanceAdjustmentYellow: 0,
  LuminanceAdjustmentGreen: 0,
  LuminanceAdjustmentAqua: 0,
  LuminanceAdjustmentBlue: 0,
  LuminanceAdjustmentPurple: 0,
  LuminanceAdjustmentMagenta: 0,
  // Split Toning (legacy)
  SplitToningShadowHue: 0,
  SplitToningShadowSaturation: 0,
  SplitToningHighlightHue: 0,
  SplitToningHighlightSaturation: 0,
  SplitToningBalance: 0,
  // Color Grading (modern, LR 10+)
  ColorGradingBlending: 50,
  ColorGradingBalance: 0,
  ColorGradingShadowHue: 0,
  ColorGradingShadowSat: 0,
  ColorGradingShadowLum: 0,
  ColorGradingMidtoneHue: 0,
  ColorGradingMidtoneSat: 0,
  ColorGradingMidtoneLum: 0,
  ColorGradingHighlightHue: 0,
  ColorGradingHighlightSat: 0,
  ColorGradingHighlightLum: 0,
  ColorGradingGlobalHue: 0,
  ColorGradingGlobalSat: 0,
  ColorGradingGlobalLum: 0,
  // Sharpening
  Sharpness: 40,
  SharpeningRadius: 1.0,
  SharpeningDetail: 25,
  SharpeningEdgeMasking: 0,
  // Noise Reduction
  LuminanceSmoothing: 0,
  LuminanceNoiseReductionDetail: 50,
  LuminanceNoiseReductionContrast: 0,
  ColorNoiseReduction: 25,
  ColorNoiseReductionDetail: 50,
  ColorNoiseReductionSmoothness: 50,
};

/**
 * @typedef {Object} ParsedPreset
 * @property {string} name       - Human-readable preset name
 * @property {'xmp'|'lrtemplate'} format
 * @property {Record<string, string|number>} settings - Raw CRS settings map
 * @property {Point[][]|null} toneCurveMaster
 * @property {Point[][]|null} toneCurveRed
 * @property {Point[][]|null} toneCurveGreen
 * @property {Point[][]|null} toneCurveBlue
 */

/**
 * @param {string} xmlText - Raw .xmp file content
 * @returns {ParsedPreset}
 */
export function parseXmp(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error(`XMP parse error: ${parseError.textContent}`);
  }

  // Find rdf:Description – may be the root or nested
  const desc =
    doc.querySelector('Description') ||
    [...doc.querySelectorAll('*')].find(
      (el) => el.localName === 'Description'
    );

  if (!desc) {
    throw new Error('No rdf:Description element found in XMP');
  }

  const settings = { ...CRS_DEFAULTS };

  // Read crs:* attributes from the Description element
  for (const attr of desc.attributes) {
    const { localName, value } = attr;
    if (localName in CRS_DEFAULTS) {
      settings[localName] = isNaN(Number(value)) ? value : Number(value);
    }
  }

  // Fallback: also read crs:* child elements (some XMP variants use elements)
  for (const child of desc.children) {
    if (child.localName in CRS_DEFAULTS) {
      const val = child.textContent.trim();
      settings[child.localName] = isNaN(Number(val)) ? val : Number(val);
    }
  }

  // Extract preset name from dc:title or xmp:Label or filename hint
  const titleEl =
    doc.querySelector('title') ||
    doc.querySelector('Label');
  const name = titleEl
    ? (titleEl.textContent.trim() || titleEl.getAttribute('rdf:li') || 'Unnamed Preset')
    : 'Unnamed Preset';

  // Parse tone curves (they are stored as rdf:Seq items)
  const toneCurveMaster = parseToneCurveSeq(doc, 'ToneCurvePV2012');
  const toneCurveRed    = parseToneCurveSeq(doc, 'ToneCurvePV2012Red');
  const toneCurveGreen  = parseToneCurveSeq(doc, 'ToneCurvePV2012Green');
  const toneCurveBlue   = parseToneCurveSeq(doc, 'ToneCurvePV2012Blue');

  return { name, format: 'xmp', settings, toneCurveMaster, toneCurveRed, toneCurveGreen, toneCurveBlue };
}

/**
 * Finds an rdf:Seq element under a crs:<curveName> element and returns an
 * array of {x, y} control points (values 0-255).
 * @param {Document} doc
 * @param {string} localName
 * @returns {{x:number,y:number}[]|null}
 */
function parseToneCurveSeq(doc, localName) {
  // Find element with matching localName anywhere in document
  const curveEl = [...doc.querySelectorAll('*')].find(
    (el) => el.localName === localName
  );
  if (!curveEl) return null;

  const liEls = curveEl.querySelectorAll('li');
  if (!liEls.length) return null;

  const points = [];
  for (const li of liEls) {
    const pair = li.textContent.trim().split(/[\s,]+/);
    if (pair.length >= 2) {
      points.push({ x: Number(pair[0]), y: Number(pair[1]) });
    }
  }
  return points.length ? points : null;
}
