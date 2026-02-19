/**
 * .lrtemplate Preset Parser
 *
 * Lightroom's legacy .lrtemplate format is a Lua table serialisation.
 * We hand-roll a lightweight parser that handles the subset of Lua syntax
 * used in these files – no need for a full Lua runtime.
 *
 * Typical structure:
 *   s = {
 *     id = "...",
 *     internalName = "...",
 *     title = "...",
 *     settings = {
 *       Temperature = 6500,
 *       Exposure2012 = "+0.30",
 *       ...
 *     },
 *     ...
 *   }
 */

/**
 * @param {string} text - Raw .lrtemplate file content
 * @returns {import('./xmp-parser.js').ParsedPreset}
 */
export function parseLrtemplate(text) {
  // Tokenise and build a JS-object representation of the Lua table
  const root = parseLuaTable(text);

  // The top-level assignment is  s = { ... }
  // Support both  s = { ... }  and bare  { ... }
  const topLevel = root['s'] ?? root;

  const name =
    topLevel['title'] ??
    topLevel['internalName'] ??
    topLevel['name'] ??
    'Unnamed Preset';

  const rawSettings = topLevel['settings'] ?? topLevel ?? {};

  // Normalise: convert string numbers to numbers
  const settings = {};
  for (const [k, v] of Object.entries(rawSettings)) {
    if (typeof v === 'string') {
      const n = Number(v);
      settings[k] = isNaN(n) ? v : n;
    } else {
      settings[k] = v;
    }
  }

  // Extract per-channel tone curves if present
  const toneCurveMaster = extractLrCurve(rawSettings, 'ToneCurvePV2012');
  const toneCurveRed    = extractLrCurve(rawSettings, 'ToneCurvePV2012Red');
  const toneCurveGreen  = extractLrCurve(rawSettings, 'ToneCurvePV2012Green');
  const toneCurveBlue   = extractLrCurve(rawSettings, 'ToneCurvePV2012Blue');

  return { name: String(name), format: 'lrtemplate', settings, toneCurveMaster, toneCurveRed, toneCurveGreen, toneCurveBlue };
}

// ---------------------------------------------------------------------------
// Lightweight Lua Table Parser
// ---------------------------------------------------------------------------

/**
 * Parse a Lua table text into a plain JS object.
 * Handles: string keys & values, number values, nested tables, arrays.
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
function parseLuaTable(text) {
  // Strip comments
  text = text.replace(/--[^\n]*/g, '');
  const tokens = tokenise(text);
  const pos = { i: 0 };
  const result = {};

  while (pos.i < tokens.length) {
    const tok = tokens[pos.i];

    // Assignment:  key = value
    if (isIdent(tok) && tokens[pos.i + 1] === '=') {
      const key = tok;
      pos.i += 2;
      result[key] = parseValue(tokens, pos);
    } else if (tok === '{') {
      // Bare top-level table – treat as 's'
      result['s'] = parseTable(tokens, pos);
    } else {
      pos.i++;
    }
  }

  return result;
}

function parseValue(tokens, pos) {
  const tok = tokens[pos.i];
  if (tok === '{') return parseTable(tokens, pos);
  if (tok === undefined) return null;

  pos.i++;

  // Quoted string
  if ((tok.startsWith('"') && tok.endsWith('"')) ||
      (tok.startsWith("'") && tok.endsWith("'"))) {
    return tok.slice(1, -1);
  }

  // Boolean
  if (tok === 'true') return true;
  if (tok === 'false') return false;
  if (tok === 'nil') return null;

  // Number
  const n = Number(tok);
  if (!isNaN(n)) return n;

  return tok;
}

function parseTable(tokens, pos) {
  // Consume '{'
  if (tokens[pos.i] !== '{') throw new Error(`Expected '{', got '${tokens[pos.i]}'`);
  pos.i++;

  const obj = {};
  let arrayIndex = 1;

  while (pos.i < tokens.length && tokens[pos.i] !== '}') {
    const tok = tokens[pos.i];

    if (isIdent(tok) && tokens[pos.i + 1] === '=') {
      // Named key
      const key = tok;
      pos.i += 2;
      obj[key] = parseValue(tokens, pos);
    } else if (tok === '[') {
      // [key] = value
      pos.i++; // skip '['
      const key = parseValue(tokens, pos);
      if (tokens[pos.i] === ']') pos.i++;
      if (tokens[pos.i] === '=') pos.i++;
      obj[String(key)] = parseValue(tokens, pos);
    } else {
      // Positional / array entry
      obj[String(arrayIndex++)] = parseValue(tokens, pos);
    }

    // Consume optional comma/semicolon
    if (tokens[pos.i] === ',' || tokens[pos.i] === ';') pos.i++;
  }

  // Consume '}'
  if (tokens[pos.i] === '}') pos.i++;

  return obj;
}

/**
 * Very small tokeniser for the Lua subset used in .lrtemplate files.
 */
function tokenise(text) {
  const tokens = [];
  let i = 0;

  while (i < text.length) {
    // Skip whitespace
    if (/\s/.test(text[i])) { i++; continue; }

    // Quoted string (double or single)
    if (text[i] === '"' || text[i] === "'") {
      const q = text[i];
      let j = i + 1;
      while (j < text.length && text[j] !== q) {
        if (text[j] === '\\') j++; // skip escaped char
        j++;
      }
      tokens.push(text.slice(i, j + 1));
      i = j + 1;
      continue;
    }

    // Multi-char symbols
    if (text.slice(i, i + 2) === '--') {
      // Single-line comment (should have been stripped, but just in case)
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }

    // Single-char symbols
    if ('{}[]=,;'.includes(text[i])) {
      tokens.push(text[i]);
      i++;
      continue;
    }

    // Numbers (including leading +/-)
    if (/[\d+\-.]/.test(text[i]) && (text[i] !== '-' || /[\d.]/.test(text[i + 1] ?? ''))) {
      let j = i;
      if (text[j] === '+' || text[j] === '-') j++;
      while (j < text.length && /[\d.eE+\-]/.test(text[j])) j++;
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }

    // Identifier / keyword
    if (/[a-zA-Z_]/.test(text[i])) {
      let j = i;
      while (j < text.length && /[\w]/.test(text[j])) j++;
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }

    i++; // skip unknown char
  }

  return tokens;
}

function isIdent(tok) {
  return typeof tok === 'string' && /^[a-zA-Z_]\w*$/.test(tok);
}

/**
 * Extract a LR tone curve stored as a Lua array of "x y" string pairs.
 * @param {Record<string, unknown>} settings
 * @param {string} key
 * @returns {{x:number,y:number}[]|null}
 */
function extractLrCurve(settings, key) {
  const raw = settings[key];
  if (!raw || typeof raw !== 'object') return null;

  const points = [];
  for (const entry of Object.values(raw)) {
    if (typeof entry === 'string') {
      const pair = entry.trim().split(/[\s,]+/);
      if (pair.length >= 2) {
        points.push({ x: Number(pair[0]), y: Number(pair[1]) });
      }
    }
  }

  return points.length ? points : null;
}
