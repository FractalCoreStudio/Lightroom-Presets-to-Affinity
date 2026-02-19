/**
 * Affinity Plugin API Bridge
 *
 * Wraps the Affinity unified app's JavaScript plugin API (window.affinity)
 * with a clean Promise-based interface and typed helpers.
 *
 * The Affinity add-on API is accessed through the global `affinity` object
 * injected by the host application into the panel's web view.
 *
 * Apply modes
 * ───────────
 *  'stack'  – Create each adjustment as a separate named layer, grouped under
 *             a single folder named after the preset. Best for editing.
 *  'macro'  – Record all adjustments as a single Macro / non-destructive layer.
 *             (Falls back to 'stack' if the Macro API is unavailable.)
 */

/** @returns {typeof window.affinity} */
function api() {
  if (typeof affinity === 'undefined') {
    throw new Error('Affinity plugin API is not available. Run this inside an Affinity add-on panel.');
  }
  return affinity; // eslint-disable-line no-undef
}

// ---------------------------------------------------------------------------
// UI Theme
// ---------------------------------------------------------------------------

/**
 * Returns the current UI colour scheme as reported by Affinity.
 * @returns {'dark'|'light'}
 */
export function getUITheme() {
  try {
    return api().app.uiTheme ?? 'dark';
  } catch {
    return 'dark';
  }
}

/**
 * Subscribe to Affinity UI theme changes.
 * @param {(theme: 'dark'|'light') => void} callback
 * @returns {() => void} unsubscribe function
 */
export function onUIThemeChange(callback) {
  try {
    const handler = (e) => callback(e.theme ?? e.detail?.theme ?? 'dark');
    api().app.addEventListener('uiThemeChanged', handler);
    return () => api().app.removeEventListener('uiThemeChanged', handler);
  } catch {
    return () => {};
  }
}

// ---------------------------------------------------------------------------
// Document helpers
// ---------------------------------------------------------------------------

/**
 * @returns {Promise<boolean>} true if a document is open and active
 */
export async function hasActiveDocument() {
  try {
    const doc = await api().document.current;
    return !!doc;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Applying adjustments
// ---------------------------------------------------------------------------

/**
 * Apply a list of Affinity adjustment descriptors to the current document.
 *
 * @param {import('../converter/lr-to-affinity.js').AffinityAdjustment[]} adjustments
 * @param {object} options
 * @param {string}            options.groupName  Name for the wrapping group/folder
 * @param {'stack'|'macro'}   options.mode       Apply mode
 * @param {(n:number,total:number,label:string)=>void} [options.onProgress]
 * @returns {Promise<void>}
 */
export async function applyAdjustments(adjustments, { groupName, mode, onProgress }) {
  const a = api();
  const doc = await a.document.current;

  if (!doc) {
    throw new Error('No active document. Please open a document in Affinity first.');
  }

  if (mode === 'macro') {
    await applyAsMacro(a, doc, adjustments, groupName, onProgress);
  } else {
    await applyAsStack(a, doc, adjustments, groupName, onProgress);
  }
}

// ---------------------------------------------------------------------------
// Stack mode
// ---------------------------------------------------------------------------

async function applyAsStack(a, doc, adjustments, groupName, onProgress) {
  const total = adjustments.length;

  // Create a group / folder to keep the layers organised
  const group = await doc.addLayer({
    type: 'group',
    name: groupName,
  });

  for (let i = 0; i < adjustments.length; i++) {
    const adj = adjustments[i];
    onProgress?.(i + 1, total, adj.label);

    await group.addLayer({
      type: 'adjustment',
      adjustmentType: adj.type,
      name: adj.label,
      visible: adj.enabled,
      params: adj.params,
    });
  }
}

// ---------------------------------------------------------------------------
// Macro mode
// ---------------------------------------------------------------------------

async function applyAsMacro(a, doc, adjustments, groupName, onProgress) {
  const total = adjustments.length;

  // Try to use the Macro recording API; fall back to stack on failure
  let macro;
  try {
    macro = await doc.beginMacro({ name: groupName });
  } catch {
    // Macro API not available – fall back to stack
    await applyAsStack(a, doc, adjustments, groupName, onProgress);
    return;
  }

  try {
    for (let i = 0; i < adjustments.length; i++) {
      const adj = adjustments[i];
      onProgress?.(i + 1, total, adj.label);

      await macro.addAdjustment({
        type: adj.type,
        name: adj.label,
        enabled: adj.enabled,
        params: adj.params,
      });
    }
    await macro.commit();
  } catch (err) {
    await macro.cancel?.();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Preview / dry-run helper
// ---------------------------------------------------------------------------

/**
 * Build a human-readable summary of what will be applied.
 * Used to populate the UI preview section.
 *
 * @param {import('../converter/lr-to-affinity.js').AffinityAdjustment[]} adjustments
 * @returns {{ type: string; label: string; params: Record<string, string> }[]}
 */
export function buildPreviewSummary(adjustments) {
  return adjustments.map((adj) => ({
    type: adj.type,
    label: adj.label,
    params: Object.fromEntries(
      Object.entries(adj.params).map(([k, v]) => [
        k,
        typeof v === 'number'
          ? v.toFixed(3)
          : typeof v === 'object'
          ? JSON.stringify(v).slice(0, 60)
          : String(v),
      ])
    ),
  }));
}
