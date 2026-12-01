// SPDX-License-Identifier: MIT

/**
 * Style tab: style selector and saved styles ("My styles"), the live controls, and the preview. Edits only change the
 * preview; the orchestrator's Save (inside its serialized save queue) sends them through `save_subtitle_style`. The
 * panel compares the controls with the saved config to know what is unsaved; the config it edits is owned by the
 * orchestrator and reached through accessors.
 */

import { t } from '../i18n.js';
import { adoptSavedStyle } from '../runtime-settings.js';
import {
  controlsFromTheme, deletePreset, fontChoices, fontFamiliesForPlatform, loadPresetTheme, presetNameFromOption,
  presetOptionValue, PREVIEW_HOLD_MS, previewProperties, previewWordDelays, savePreset, themeFromControls,
} from '../subtitle-style.js';
import { invoke } from './ipc.js';
import { showConfirmModal, showToast } from './modals.js';

export function createStylePanel({ elements, getConfig, setConfig, getSavedConfig, setSavedConfig }) {
  let previewAppliedProps = [];
  // Installed font families from the backend; empty keeps the curated platform list.
  let systemFonts = [];
  // Name of the saved style chosen in the style selector, '' when a built-in style is chosen.
  let activePresetName = '';
  let previewPlayTimer = null;
  let subStyleStatusIsError = false;

  // The style fields are owned by save_subtitle_style, so an external change to them is adopted on its
  // own: general form edits that are still unsaved stay in the form. An unsaved Style edit wins over the
  // file; only the saved baseline takes the external value, and the next Save replaces the file.
  function refreshStyleTab(config) {
    const unsaved = styleChangesUnsaved();
    if (getSavedConfig()) setSavedConfig(adoptSavedStyle(getSavedConfig(), config));
    if (unsaved) {
      syncUnsavedStyleChip();
      return;
    }
    setConfig(adoptSavedStyle(getConfig(), config));
    renderStyleTab(config);
  }

  /**
   * Renders the style controls and presets from a config. Unless `force` is set, a style edit the user
   * has not yet saved keeps its value on screen: the next Save sends it.
   */
  function renderStyleTab(config, { force = false } = {}) {
    if (!force && styleChangesUnsaved()) return;
    renderStyleSelector(config);
    populateStyleControls(controlsFromTheme(config.subtitle_theme || {}));
  }

  /** Built-in styles plus the saved ones under "My styles"; a saved style stays selected while it exists. */
  function renderStyleSelector(config) {
    const presets = config.subtitle_presets || [];
    elements.optgroupSubPresets.label = t('lbl_sub_my_styles');
    elements.optgroupSubPresets.hidden = presets.length === 0;
    elements.optgroupSubPresets.replaceChildren(...presets.map((preset) => new Option(preset.name, presetOptionValue(preset.name))));
    if (!presets.some((preset) => preset.name === activePresetName)) activePresetName = '';
    elements.selectSubtitleStyle.value = activePresetName ? presetOptionValue(activePresetName) : (config.subtitle_style || 'default');
  }

  /** Applies the style selector's choice; a saved style brings its base style (if any) and its tokens. */
  function applyStyleChoice() {
    const name = presetNameFromOption(elements.selectSubtitleStyle.value);
    const preset = name === null ? null : (getConfig().subtitle_presets || []).find((item) => item.name === name);
    if (name !== null && !preset) return false;
    activePresetName = preset ? preset.name : '';
    if (preset) {
      const loaded = loadPresetTheme(preset);
      setConfig({ ...getConfig(), subtitle_theme: { ...loaded.theme }, subtitle_style: loaded.style ?? getConfig().subtitle_style });
      populateStyleControls(loaded.controls);
      elements.inputSubPresetName.value = preset.name;
      showSubStyleStatus(t('sub_preset_loaded'));
    } else {
      setConfig({ ...getConfig(), subtitle_style: elements.selectSubtitleStyle.value, subtitle_theme: {} });
      populateStyleControls(controlsFromTheme({}));
      elements.inputSubPresetName.value = '';
      renderSubtitlePreview();
    }
    return true;
  }

  /** The built-in style behind the selector: a saved style carries its own in the config. */
  function baseStyle() {
    const value = elements.selectSubtitleStyle.value;
    return presetNameFromOption(value) === null ? value : (getConfig()?.subtitle_style || 'default');
  }

  /** Fills the font picker: installed families, else the platform list; a saved font from elsewhere stays selectable. */
  function renderFontOptions(selected) {
    const platformFonts = fontFamiliesForPlatform(navigator.userAgent || navigator.platform || '');
    const fonts = fontChoices(systemFonts, platformFonts, selected);
    elements.selectSubFont.replaceChildren(...fonts.map((family) => new Option(family, family)));
    elements.selectSubFont.value = selected;
  }

  function populateStyleControls(values) {
    renderFontOptions(values.fontFamily);
    elements.inputSubFontSize.value = values.fontSize;
    elements.selectSubWeight.value = values.fontWeight;
    elements.selectSubAnimation.value = values.animation;
    elements.inputSubAnimDuration.value = values.animationDuration;
    elements.inputSubLetterSpacing.value = values.letterSpacing;
    syncLetterSpacingReadout();
    elements.inputSubWordSpacing.value = values.wordSpacing;
    syncWordSpacingReadout();
    elements.inputSubColor.value = values.color;
    elements.inputSubBgCustom.checked = values.background !== null;
    elements.inputSubBg.value = values.background ?? '#000000';
    elements.inputSubBgOpacity.value = Math.round(values.backgroundOpacity * 100);
    syncBackgroundControls();
    renderSubtitlePreview();
  }

  /** The background picker and opacity are only usable when a custom background is on. */
  function syncBackgroundControls() {
    const custom = elements.inputSubBgCustom.checked;
    elements.inputSubBg.disabled = !custom;
    elements.inputSubBgOpacity.disabled = !custom;
  }

  function currentSubtitleTheme() {
    return themeFromControls({
      fontFamily: elements.selectSubFont.value,
      fontSize: Number(elements.inputSubFontSize.value),
      fontWeight: elements.selectSubWeight.value,
      color: elements.inputSubColor.value,
      background: elements.inputSubBgCustom.checked ? elements.inputSubBg.value : null,
      backgroundOpacity: Number(elements.inputSubBgOpacity.value) / 100,
      animation: elements.selectSubAnimation.value,
      animationDuration: Number(elements.inputSubAnimDuration.value),
      letterSpacing: Number(elements.inputSubLetterSpacing.value),
      wordSpacing: Number(elements.inputSubWordSpacing.value),
    }, getConfig()?.subtitle_theme ?? {});
  }

  function syncLetterSpacingReadout() {
    elements.valSubLetterSpacing.textContent = `${elements.inputSubLetterSpacing.value}px`;
  }

  function syncWordSpacingReadout() {
    elements.valSubWordSpacing.textContent = `${elements.inputSubWordSpacing.value}px`;
  }

  const stable = (value) => JSON.stringify(value, (_key, item) => (item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item));

  /**
   * Style edits are manual: they only change the preview until Save. True while the style selection, the controls
   * or the saved styles differ from the last saved config.
   */
  function styleChangesUnsaved() {
    const saved = getSavedConfig();
    const config = getConfig();
    if (!saved || !config) return false;
    const savedTheme = saved.subtitle_theme || {};
    const view = (theme, presets, style) => stable({ theme, presets: presets || [], style: style || 'default' });
    return view(currentSubtitleTheme(), config.subtitle_presets, config.subtitle_style)
      !== view(themeFromControls(controlsFromTheme(savedTheme), savedTheme), saved.subtitle_presets, saved.subtitle_style);
  }

  function syncUnsavedStyleChip() {
    if (elements.chipSubStyleUnsaved) elements.chipSubStyleUnsaved.hidden = !styleChangesUnsaved();
  }

  /** Puts the Style tab back to the last saved config (Discard). */
  function discardStyleChanges() {
    const saved = getSavedConfig();
    if (!saved) return;
    activePresetName = '';
    setConfig(adoptSavedStyle(getConfig(), saved));
    renderStyleTab(saved, { force: true });
  }

  /** Writes the current controls into the saved style `name` and selects it. Returns false on a name or limit error. */
  function applyPresetSave(name) {
    const result = savePreset(getConfig().subtitle_presets || [], name, currentSubtitleTheme(), getConfig().subtitle_style);
    if (result.error) {
      showSubStyleStatus(t(`sub_preset_err_${result.error}`), true);
      return false;
    }
    setConfig({ ...getConfig(), subtitle_presets: result.presets });
    activePresetName = name;
    renderStyleSelector(getConfig());
    syncUnsavedStyleChip();
    showSubStyleStatus(t('sub_preset_saved'));
    return true;
  }

  /** Back to the built-in defaults of the selected style: clears the theme tokens, keeps the style choice. */
  async function resetSubtitleStyle() {
    const ok = await showConfirmModal({
      title: t('sub_reset_title'),
      message: t('sub_reset_message'),
      confirmText: t('sub_reset_confirm'),
      icon: 'refresh',
    });
    if (!ok) return;
    setConfig({ ...getConfig(), subtitle_theme: {} });
    populateStyleControls(controlsFromTheme({}));
    showSubStyleStatus(t('sub_style_reset_done'));
  }

  function renderSubtitlePreview() {
    clearTimeout(previewPlayTimer); // an edit ends a Play in progress
    syncUnsavedStyleChip();
    // Same rules as the overlay: shared CSS (overlay-preview.css) plus the properties applyTheme sets.
    elements.subStylePreviewText.className = `sub-box visible style-${baseStyle()}`;
    const { props, anim, font } = previewProperties(currentSubtitleTheme());
    for (const name of previewAppliedProps) elements.subStylePreview.style.removeProperty(name);
    for (const [name, value] of Object.entries(props)) elements.subStylePreview.style.setProperty(name, value);
    previewAppliedProps = Object.keys(props);
    elements.subStylePreview.dataset.anim = anim;
    elements.subStylePreview.dataset.font = font;

    const style = baseStyle();
    const rawText = t('sub_style_preview_text');
    const cleanText = String(rawText).replace(/\s+/g, ' ').trim();
    if (style === 'karaoke' || style === 'rgb' || style === 'typewriter') {
      elements.subStylePreviewText.textContent = '';
      const words = cleanText.split(' ').filter(Boolean);
      words.forEach((word, index) => {
        const span = document.createElement('span');
        span.className = 'word';
        span.textContent = word;
        if (style === 'rgb') {
          const hue = Math.floor((index / Math.max(words.length, 1)) * 360);
          span.style.color = `hsl(${hue}, 85%, 60%)`;
        }
        elements.subStylePreviewText.appendChild(span);
        if (index < words.length - 1) {
          elements.subStylePreviewText.appendChild(document.createTextNode(' '));
        }
      });
    } else {
      elements.subStylePreviewText.textContent = cleanText;
    }
  }

  /**
   * Replays the overlay's life of a line on the preview: enter, word reveal, hold, exit, then the static
   * preview again. The hold is the time on screen, capped at 3 s. Reduced motion keeps the preview static.
   */
  function playSubtitlePreview() {
    renderSubtitlePreview();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    const line = elements.subStylePreviewText;
    const theme = currentSubtitleTheme();
    const { animationDuration } = controlsFromTheme(theme);
    const enterMs = theme['--sub-animation'] === 'none' ? 0 : animationDuration * 1000;
    const words = line.querySelectorAll('.word');
    previewWordDelays(baseStyle(), words.length).forEach((delay, index) => { words[index].style.animationDelay = `${delay}ms`; });
    line.classList.remove('visible');
    void line.offsetHeight; // flush the hidden state so the enter transition runs
    previewPlayTimer = setTimeout(() => {
      line.classList.add('visible');
      previewPlayTimer = setTimeout(() => {
        line.classList.remove('visible');
        line.classList.add('hiding');
        previewPlayTimer = setTimeout(renderSubtitlePreview, Math.max(650, enterMs + 100));
      }, enterMs + PREVIEW_HOLD_MS);
    }, 20);
  }

  function showSubStyleStatus(message, isError = false) {
    subStyleStatusIsError = isError;
    elements.subStyleStatus.textContent = message;
    elements.subStyleStatus.classList.toggle('error-text', isError);
  }

  /** Sends the Style fields when they differ from the saved config. Runs inside the orchestrator's save queue. */
  async function saveStyle() {
    if (!styleChangesUnsaved()) return;
    const theme = currentSubtitleTheme();
    const presets = getConfig().subtitle_presets || [];
    try {
      const updated = await invoke('save_subtitle_style', { theme, presets, subtitleStyle: getConfig().subtitle_style });
      setConfig(adoptSavedStyle(getConfig(), updated));
      if (getSavedConfig()) setSavedConfig(adoptSavedStyle(getSavedConfig(), updated));
      renderStyleTab(updated);
      syncUnsavedStyleChip();
      // Clears only an earlier error: a preset message ("saved", "loaded", "deleted") stays visible.
      if (subStyleStatusIsError) showSubStyleStatus('');
    } catch (error) {
      showSubStyleStatus(t('sub_style_save_failed'), true); // the edits stay on screen and unsaved; the next Save retries
      showToast(`${t('sub_style_save_failed')}: ${error}`, true);
    }
  }

  /** Style tab wiring: live controls, saved styles, and the installed-font list. */
  function bindControls() {
    // Installed fonts for the Style tab; any failure keeps the curated list.
    invoke('list_system_fonts').then((names) => {
      if (!Array.isArray(names) || names.length === 0) return;
      systemFonts = names;
      renderFontOptions(elements.selectSubFont.value);
    }).catch(() => {});
    // Style tab: live controls and presets (nothing is saved until Save)
    for (const control of [elements.selectSubFont, elements.inputSubFontSize, elements.selectSubWeight,
      elements.selectSubAnimation, elements.inputSubAnimDuration, elements.inputSubLetterSpacing,
      elements.inputSubWordSpacing, elements.inputSubColor,
      elements.inputSubBg, elements.inputSubBgOpacity]) {
      control.addEventListener('input', () => {
        syncLetterSpacingReadout();
        syncWordSpacingReadout();
        renderSubtitlePreview();
      });
    }
    elements.inputSubBgCustom.addEventListener('change', () => {
      syncBackgroundControls();
      renderSubtitlePreview();
    });
    elements.btnSubPresetSave.addEventListener('click', async () => {
      const name = elements.inputSubPresetName.value.trim();
      const check = savePreset(getConfig().subtitle_presets || [], name, currentSubtitleTheme(), getConfig().subtitle_style);
      if (check.error) {
        showSubStyleStatus(t(`sub_preset_err_${check.error}`), true);
        return;
      }
      const ok = await showConfirmModal({
        title: t('sub_save_title'),
        message: t('sub_save_message').replace('{name}', name),
        confirmText: t('sub_save_confirm'),
      });
      if (ok) applyPresetSave(name);
    });
    elements.btnSubPresetDelete.addEventListener('click', async () => {
      const name = presetNameFromOption(elements.selectSubtitleStyle.value);
      if (!name) return;
      const ok = await showConfirmModal({
        title: t('sub_delete_title'),
        message: t('sub_delete_message').replace('{name}', name),
        confirmText: t('sub_delete_confirm'),
        isDanger: true,
      });
      if (!ok) return;
      setConfig({ ...getConfig(), subtitle_presets: deletePreset(getConfig().subtitle_presets || [], name) });
      renderStyleSelector(getConfig());
      syncUnsavedStyleChip();
      showSubStyleStatus(t('sub_preset_deleted'));
    });
    elements.btnSubStyleReset.addEventListener('click', resetSubtitleStyle);

    elements.btnSubPreviewPlay.addEventListener('click', playSubtitlePreview);

    // Style selector: a built-in style or a saved one; it shows in the preview and goes out with Save.
    elements.selectSubtitleStyle.addEventListener('change', () => {
      if (applyStyleChoice()) syncUnsavedStyleChip();
    });
  }

  return {
    renderStyleTab, renderStyleSelector, refreshStyleTab, styleChangesUnsaved, discardStyleChanges, saveStyle, bindControls,
  };
}
