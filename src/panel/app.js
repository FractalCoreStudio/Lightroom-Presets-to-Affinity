/**
 * LR Preset Importer — Panel Application Controller
 *
 * Handles:
 *  - File drag-and-drop & file-picker input
 *  - Parsing .xmp / .lrtemplate files
 *  - Showing a live preview of which adjustments will be created
 *  - Adaptive theme sync with Affinity's dark/light mode
 *  - Applying the converted adjustments to the active Affinity document
 */

import { parseXmp }         from '../parser/xmp-parser.js';
import { parseLrtemplate }  from '../parser/lrtemplate-parser.js';
import { convertPreset }    from '../converter/lr-to-affinity.js';
import {
  getUITheme,
  onUIThemeChange,
  hasActiveDocument,
  applyAdjustments,
  buildPreviewSummary,
} from '../api/affinity-bridge.js';

// ── State ──────────────────────────────────────────────────────────────────
const state = {
  /** @type {Array<{file: File, preset: import('../parser/xmp-parser.js').ParsedPreset, adjustments: import('../converter/lr-to-affinity.js').AffinityAdjustment[]}>} */
  presets:       [],
  selectedIndex: 0,
  mode:          'stack', // 'stack' | 'macro'
  applying:      false,
};

// ── DOM refs ───────────────────────────────────────────────────────────────
const $ = (sel) => document.querySelector(sel);

const dropZone        = $('#drop-zone');
const fileInput       = $('#file-input');
const fileList        = $('#file-list');
const dropCard        = $('#drop-card');
const fileListCard    = $('#file-list-card');
const previewBody     = $('#preview-body');
const btnApply        = $('#btn-apply');
const progressWrap    = $('#progress-wrap');
const progressBar     = $('#progress-bar');
const progressLabel   = $('#progress-label');
const toast           = $('#toast');
const modeStack       = $('#mode-stack');
const modeMacro       = $('#mode-macro');

// ── Initialise ─────────────────────────────────────────────────────────────
function init() {
  applyTheme(getUITheme());
  onUIThemeChange(applyTheme);

  // Drop zone
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    handleFiles([...e.dataTransfer.files]);
  });
  dropZone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => handleFiles([...e.target.files]));

  // Mode buttons
  modeStack.addEventListener('click', () => setMode('stack'));
  modeMacro.addEventListener('click', () => setMode('macro'));

  // Apply
  btnApply.addEventListener('click', applyToDocument);

  render();
}

// ── Theme ──────────────────────────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

// ── File handling ──────────────────────────────────────────────────────────
async function handleFiles(files) {
  const accepted = files.filter(
    (f) => f.name.endsWith('.xmp') || f.name.endsWith('.lrtemplate')
  );

  if (!accepted.length) {
    showToast('No supported preset files found (.xmp or .lrtemplate)', 'error');
    return;
  }

  for (const file of accepted) {
    try {
      const text   = await file.text();
      const preset = file.name.endsWith('.xmp')
        ? parseXmp(text)
        : parseLrtemplate(text);

      // Use filename as fallback name
      if (!preset.name || preset.name === 'Unnamed Preset') {
        preset.name = file.name.replace(/\.(xmp|lrtemplate)$/i, '');
      }

      const adjustments = convertPreset(preset);

      state.presets.push({ file, preset, adjustments });
    } catch (err) {
      showToast(`Failed to parse "${file.name}": ${err.message}`, 'error');
    }
  }

  if (state.presets.length) {
    state.selectedIndex = state.presets.length - 1;
  }

  render();
}

function removePreset(index) {
  state.presets.splice(index, 1);
  if (state.selectedIndex >= state.presets.length) {
    state.selectedIndex = Math.max(0, state.presets.length - 1);
  }
  render();
}

function selectPreset(index) {
  state.selectedIndex = index;
  render();
}

// ── Mode ───────────────────────────────────────────────────────────────────
function setMode(mode) {
  state.mode = mode;
  modeStack.classList.toggle('active', mode === 'stack');
  modeMacro.classList.toggle('active', mode === 'macro');
}

// ── Render ─────────────────────────────────────────────────────────────────
function render() {
  const hasPresets = state.presets.length > 0;

  // Show/hide sections
  dropCard.hidden      = hasPresets;
  fileListCard.hidden  = !hasPresets;
  btnApply.disabled    = !hasPresets || state.applying;

  if (!hasPresets) {
    previewBody.innerHTML = `<p class="preview-empty">Load a preset to see what adjustments will be applied.</p>`;
    return;
  }

  // ── File list ────────────────────────────────────────────────────────────
  fileList.innerHTML = state.presets
    .map(({ preset, file }, i) => `
      <div class="file-item ${i === state.selectedIndex ? 'selected' : ''}"
           role="button" tabindex="0"
           data-index="${i}">
        <span class="file-item__icon">${file.name.endsWith('.xmp') ? '🎨' : '📄'}</span>
        <span class="file-item__info">
          <span class="file-item__name">${escHtml(preset.name)}</span>
          <span class="file-item__meta">${escHtml(file.name)}</span>
        </span>
        <span class="file-item__badge">${file.name.endsWith('.xmp') ? 'XMP' : 'LRT'}</span>
        <button class="file-item__remove" data-remove="${i}" title="Remove" aria-label="Remove preset">✕</button>
      </div>
    `)
    .join('');

  // File list events
  fileList.querySelectorAll('[data-index]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-remove]')) return;
      selectPreset(Number(el.dataset.index));
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') selectPreset(Number(el.dataset.index));
    });
  });
  fileList.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removePreset(Number(btn.dataset.remove));
    });
  });

  // ── Preview ──────────────────────────────────────────────────────────────
  const { adjustments } = state.presets[state.selectedIndex] ?? {};

  if (!adjustments?.length) {
    previewBody.innerHTML = `<p class="preview-empty">No adjustments detected for this preset.</p>`;
    return;
  }

  const summary = buildPreviewSummary(adjustments);

  previewBody.innerHTML = `
    <div class="adjustment-list">
      ${summary.map((adj) => `
        <div class="adj-item">
          <span class="adj-item__dot"></span>
          <span class="adj-item__label">${escHtml(adj.label)}</span>
          <span class="adj-item__type">${escHtml(adj.type)}</span>
        </div>
      `).join('')}
    </div>
  `;
}

// ── Apply ──────────────────────────────────────────────────────────────────
async function applyToDocument() {
  if (state.applying) return;

  const entry = state.presets[state.selectedIndex];
  if (!entry) return;

  const docReady = await hasActiveDocument().catch(() => false);
  if (!docReady) {
    showToast('No active document open in Affinity.', 'error');
    return;
  }

  state.applying = true;
  btnApply.disabled = true;
  showProgress(0, `Preparing…`);

  try {
    await applyAdjustments(entry.adjustments, {
      groupName: entry.preset.name,
      mode: state.mode,
      onProgress(n, total, label) {
        showProgress(n / total, label);
      },
    });

    hideProgress();
    showToast(`✓ "${entry.preset.name}" applied successfully.`, 'success');
  } catch (err) {
    hideProgress();
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    state.applying = false;
    btnApply.disabled = false;
  }
}

// ── Progress helpers ───────────────────────────────────────────────────────
function showProgress(fraction, label) {
  progressWrap.classList.add('visible');
  progressBar.style.width = `${Math.round(fraction * 100)}%`;
  progressLabel.textContent = label;
}

function hideProgress() {
  progressWrap.classList.remove('visible');
  progressBar.style.width = '0';
}

// ── Toast helpers ──────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg, type = 'info') {
  toast.textContent = msg;
  toast.className = `toast visible toast--${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4500);
}

// ── Utils ──────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Boot ───────────────────────────────────────────────────────────────────
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
