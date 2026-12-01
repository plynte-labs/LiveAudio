// SPDX-License-Identifier: MIT

/**
 * LiveAudio Tauri Desktop Frontend Application Logic
 */

import { setupLogLine, statusLogLine, adoptSavedStyle, audioStateKey, bindProfileSelection, bindTabNavigation, externalConfigUpdate, generalFields, hardwareStatusLabel, hardwareStatusParts, mergeSavedConfigIntoForm, monitorBannerText, opencohostStatusText, persistAndApplyRuntimeConfig, sessionFailureLabel, STYLE_CONFIG_KEYS, styleFields, isParakeetModel, nvidiaInstallConfig, TAB_VIEWS, TAB_RESETS } from './runtime-settings.js';
import { initLanguage, setLanguage, getLanguage, t, applyTranslations, getProfilePresetData, PROFILE_I18N } from './i18n.js';
import { isTauri, invoke, listen } from './modules/ipc.js';
import { showToast, showConfirmModal, setupAboutModal } from './modules/modals.js';
import { createLogger } from './modules/logger.js';
import { createConnections } from './modules/connections.js';
import { createUpdater } from './modules/updater.js';
import { createStylePanel } from './modules/style-panel.js';
import { createNvidiaPanel } from './modules/nvidia-panel.js';
import { createSubtitleFeed } from './modules/subtitle-feed.js';

// Global App State
let currentConfig = null;
let savedConfig = null;
let profilePresets = [];
let currentStatus = {
  is_running: false,
  asr_state: 'stopped',
  vad_onset: false,
  ws_port: 8765,
  ws_clients: 0,
};
let drafts = {
  prompts: {
    es: '',
    en: '',
  },
  blacklists: {
    es: 'amara.org, subtítulos por, suscríbete, dale like, gracias por ver, activar la campanita', // i18n-allow: blacklist preset data
    en: 'amara.org, subtitles by, subscribe, thank you for watching, thanks for watching, please subscribe',
  },
};
let currentAsrLang = 'es';

// Helper to handle tactile processing state on buttons
async function withProcessing(btn, asyncFn) {
  if (!btn) return await asyncFn();
  btn.classList.add('is-processing');
  try {
    return await asyncFn();
  } finally {
    btn.classList.remove('is-processing');
  }
}

// DOM Elements
const elements = {
  appContainer: document.getElementById('app-container'),
  authorProfileLink: document.getElementById('author-profile-link'),
  btnAbout: document.getElementById('btn-about'),
  aboutModal: document.getElementById('about-modal'),
  btnAboutClose: document.getElementById('btn-about-close'),
  btnAboutReport: document.getElementById('btn-about-report'),
  btnAboutStar: document.getElementById('btn-about-star'),
  btnAboutSponsor: document.getElementById('btn-about-sponsor'),
  aboutStatTime: document.getElementById('about-stat-time'),
  aboutStatSubtitles: document.getElementById('about-stat-subtitles'),
  aboutStatSessions: document.getElementById('about-stat-sessions'),
  aboutSince: document.getElementById('about-since'),
  aboutEmpty: document.getElementById('about-empty'),
  selectUiLang: document.getElementById('select-ui-lang'),
  pillVad: document.getElementById('pill-vad'),
  pillVadText: document.getElementById('pill-vad-text'),
  pillWs: document.getElementById('pill-ws'),
  pillWsText: document.getElementById('pill-ws-text'),
  statusModel: document.getElementById('status-model'),
  statusDevice: document.getElementById('status-device'),
  statusInput: document.getElementById('status-input'),
  pillDevice: document.getElementById('pill-device'),
  btnToggleService: document.getElementById('btn-toggle-service'),
  btnToggleServiceText: document.getElementById('btn-toggle-service-text'),
  btnRuntimeRepair: document.getElementById('btn-runtime-repair'),
  btnRuntimeCancel: document.getElementById('btn-runtime-cancel'),
  runtimeSetupProgress: document.getElementById('runtime-setup-progress'),
  runtimeSetupText: document.getElementById('runtime-setup-text'),
  runtimeSetupMeter: document.getElementById('runtime-setup-meter'),
  btnSaveConfig: document.getElementById('btn-save-config'),
  btnResetConfig: document.getElementById('btn-reset-config'),
  btnExportDiag: document.getElementById('btn-export-diag'),
  audioDeviceSelect: document.getElementById('select-audio-device'),
  selectComputeDevice: document.getElementById('select-compute-device'),
  deviceRadioCpu: document.getElementById('device-cpu'),
  deviceRadioCuda: document.getElementById('device-cuda'),
  sliderCpuThreads: document.getElementById('slider-cpu-threads'),
  groupCpuThreads: document.getElementById('group-cpu-threads'),
  valCpuThreads: document.getElementById('val-cpu-threads'),
  checkCpuThreadsAuto: document.getElementById('check-cpu-threads-auto'),
  sliderSilenceTimeout: document.getElementById('slider-silence-timeout'),
  valSilenceTimeout: document.getElementById('val-silence-timeout'),
  sliderMaxChunk: document.getElementById('slider-max-chunk'),
  valMaxChunk: document.getElementById('val-max-chunk'),
  selectModelSize: document.getElementById('select-model-size'),
  hintParakeetEngine: document.getElementById('hint-parakeet-engine'),
  selectAsrLang: document.getElementById('select-asr-lang'),
  promptEs: document.getElementById('prompt-es'),
  btnSuggestPromptEs: document.getElementById('btn-suggest-prompt-es'),
  badgePromptLang: document.getElementById('badge-prompt-lang'),
  hintPrompt: document.getElementById('hint-prompt'),
  selectSubtitleStyle: document.getElementById('select-subtitle-style'),
  selectSubFont: document.getElementById('select-sub-font'),
  inputSubFontSize: document.getElementById('input-sub-font-size'),
  selectSubWeight: document.getElementById('select-sub-weight'),
  selectSubAnimation: document.getElementById('select-sub-animation'),
  inputSubAnimDuration: document.getElementById('input-sub-anim-duration'),
  btnSubPreviewPlay: document.getElementById('btn-sub-preview-play'),
  inputSubLetterSpacing: document.getElementById('input-sub-letter-spacing'),
  valSubLetterSpacing: document.getElementById('val-sub-letter-spacing'),
  inputSubWordSpacing: document.getElementById('input-sub-word-spacing'),
  valSubWordSpacing: document.getElementById('val-sub-word-spacing'),
  inputSubColor: document.getElementById('input-sub-color'),
  inputSubBg: document.getElementById('input-sub-bg'),
  inputSubBgCustom: document.getElementById('check-sub-bg-custom'),
  inputSubBgOpacity: document.getElementById('input-sub-bg-opacity'),
  subStylePreview: document.getElementById('sub-style-preview'),
  subStylePreviewText: document.getElementById('sub-style-preview-text'),
  optgroupSubPresets: document.getElementById('optgroup-sub-presets'),
  inputSubPresetName: document.getElementById('input-sub-preset-name'),
  btnSubPresetSave: document.getElementById('btn-sub-preset-save'),
  btnSubPresetDelete: document.getElementById('btn-sub-preset-delete'),
  btnSubStyleReset: document.getElementById('btn-sub-style-reset'),
  chipSubStyleUnsaved: document.getElementById('chip-sub-style-unsaved'),
  chipAdvUnsaved: document.getElementById('chip-adv-unsaved'),
  chipSetupUnsaved: document.getElementById('chip-setup-unsaved'),
  chipSubtitlesUnsaved: document.getElementById('chip-subtitles-unsaved'),
  subStyleStatus: document.getElementById('sub-style-status'),
  selectDisplayMode: document.getElementById('select-display-mode'),
  selectRibbonOrder: document.getElementById('select-ribbon-order'),
  sliderReadingCps: document.getElementById('slider-reading-cps'),
  valReadingCps: document.getElementById('val-reading-cps'),
  sliderMinDuration: document.getElementById('slider-min-duration'),
  valMinDuration: document.getElementById('val-min-duration'),
  sliderMaxDuration: document.getElementById('slider-max-duration'),
  valMaxDuration: document.getElementById('val-max-duration'),
  groupRibbonOrder: document.getElementById('group-ribbon-order'),
  sliderRibbonLines: document.getElementById('slider-ribbon-lines'),
  valRibbonLines: document.getElementById('val-ribbon-lines'),
  selectBacklogPolicy: document.getElementById('select-backlog-policy'),
  selectAsrBackend: document.getElementById('select-asr-backend'),
  optAsrBackendCt2: document.getElementById('asr-backend-ct2'),
  tabSetupTab: document.getElementById('tab-setup-tab'),
  enginePill: document.getElementById('engine-status-pill'),
  engineStatusText: document.getElementById('engine-status-text'),
  engineStatusReason: document.getElementById('engine-status-reason'),
  btnNvidiaAdvanced: document.getElementById('btn-nvidia-advanced'),
  gpuStatusText: document.getElementById('gpu-status-text'),
  cardNvidiaRuntime: document.getElementById('card-nvidia-runtime'),
  nvidiaOffer: document.getElementById('nvidia-offer'),
  nvidiaGpuName: document.getElementById('nvidia-gpu-name'),
  btnNvidiaEnable: document.getElementById('btn-nvidia-enable'),
  btnNvidiaDismiss: document.getElementById('btn-nvidia-dismiss'),
  nvidiaInstallProgress: document.getElementById('nvidia-install-progress'),
  nvidiaInstallDetail: document.getElementById('nvidia-install-detail'),
  nvidiaInstallMeter: document.getElementById('nvidia-install-meter'),
  btnNvidiaCancel: document.getElementById('btn-nvidia-cancel'),
  nvidiaResult: document.getElementById('nvidia-result'),
  nvidiaResultTitle: document.getElementById('nvidia-result-title'),
  nvidiaResultText: document.getElementById('nvidia-result-text'),
  nvidiaErrorDetails: document.getElementById('nvidia-error-details'),
  nvidiaErrorText: document.getElementById('nvidia-error-text'),
  btnNvidiaRestart: document.getElementById('btn-nvidia-restart'),
  btnNvidiaRetry: document.getElementById('btn-nvidia-retry'),
  sliderMaxLiveDelay: document.getElementById('slider-max-live-delay'),
  sliderCatchupInterval: document.getElementById('slider-catchup-interval'),
  valCatchupInterval: document.getElementById('val-catchup-interval'),
  selectProfile: document.getElementById('select-profile'),
  profileDescription: document.getElementById('profile-description'),
  valMaxLiveDelay: document.getElementById('val-max-live-delay'),
  inputWsPort: document.getElementById('input-ws-port'),
  sliderVadPad: document.getElementById('slider-vad-pad'),
  valVadPad: document.getElementById('val-vad-pad'),
  sliderVadThreshold: document.getElementById('slider-vad-threshold'),
  valVadThreshold: document.getElementById('val-vad-threshold'),
  inputBlacklist: document.getElementById('input-blacklist'),
  badgeBlacklistLang: document.getElementById('badge-blacklist-lang'),
  hintBlacklist: document.getElementById('hint-blacklist'),
  checkContinuous: document.getElementById('check-continuous'),
  checkSaveTranscript: document.getElementById('check-save-transcript'),
  checkSaveVtt: document.getElementById('check-save-vtt'),
  checkRnnoiseEnabled: document.getElementById('check-rnnoise-enabled'),
  checkContextPromptEnabled: document.getElementById('check-context-prompt-enabled'),
  checkBlacklistEnabled: document.getElementById('check-blacklist-enabled'),
  checkFollowOpencohostLanguage: document.getElementById('check-follow-opencohost-language'),
  statusOpencohostLanguage: document.getElementById('status-opencohost-language'),
  checkMcpStyleEnabled: document.getElementById('check-mcp-style-enabled'),
  checkMcpSystemEnabled: document.getElementById('check-mcp-system-enabled'),
  checkAcousticEventsEnabled: document.getElementById('check-acoustic-events-enabled'),
  checkLivePartialSubtitles: document.getElementById('check-live-partial-subtitles-enabled'),
  feedPartialLine: document.getElementById('feed-partial-line'),
  sessionPath: document.getElementById('session-path'),
  sessionError: document.getElementById('session-error'),
  monitorBanner: document.getElementById('monitor-banner'),
  btnOpenSessionFolder: document.getElementById('btn-open-session-folder'),
  cardSubtitlesFeed: document.getElementById('card-subtitles-feed'),
  subtitlesFeedContainer: document.getElementById('subtitles-feed-container'),
  feedEmptyState: document.getElementById('feed-empty-state'),
  feedCountBadge: document.getElementById('feed-count-badge'),
  btnClearFeed: document.getElementById('btn-clear-feed'),
  feedActionMenu: document.getElementById('feed-action-menu'),
  inputObsUrl: document.getElementById('input-obs-url'),
  btnCopyObsUrl: document.getElementById('btn-copy-obs-url'),
  toastContainer: document.getElementById('toast-container'),
  winBtnMinimize: document.getElementById('win-btn-minimize'),
  winBtnMaximize: document.getElementById('win-btn-maximize'),
  winBtnClose: document.getElementById('win-btn-close'),
  winIconRect: document.getElementById('win-icon-rect'),
  loggerCard: document.getElementById('card-logger'),
  loggerConsole: document.getElementById('logger-console'),
  loggerCountBadge: document.getElementById('logger-count-badge'),
  btnToggleLogger: document.getElementById('btn-toggle-logger'),
  btnClearLogs: document.getElementById('btn-clear-logs'),
  btnCopyLogs: document.getElementById('btn-copy-logs'),
  groupUpdates: document.getElementById('group-updates'),
  checkUpdatesEnabled: document.getElementById('check-updates-enabled'),
  btnCheckNow: document.getElementById('btn-check-now'),
  updaterStatus: document.getElementById('updater-status'),
  badgeHeaderUpdate: document.getElementById('badge-header-update'),
  badgeHeaderUpdateText: document.getElementById('badge-header-update-text'),
  cardReleaseNotes: document.getElementById('card-release-notes'),
  updateReleaseNotes: document.getElementById('release-notes-body'),
  updateAvailableTitle: document.getElementById('update-available-title'),
  btnInstallNow: document.getElementById('btn-install-now'),
  btnInstallOnClose: document.getElementById('btn-install-on-close'),
  statusUpdateBusy: document.getElementById('status-update-busy'),
  allowedPortsList: document.getElementById('allowed-ports-list'),
  inputAddAllowedPort: document.getElementById('input-add-allowed-port'),
  btnAddAllowedPort: document.getElementById('btn-add-allowed-port'),
  errorAddAllowedPort: document.getElementById('error-add-allowed-port'),
  recentBlockedList: document.getElementById('recent-blocked-list'),
};
const logger = createLogger(elements);
const { appendLogEntry, syncLoggerToggleTitle } = logger;
const { refreshAllowedConnections, setupAllowedConnectionsHandlers } = createConnections(elements);
const updater = createUpdater({ elements, getStatus: () => currentStatus });
const style = createStylePanel({
  elements,
  getConfig: () => currentConfig,
  setConfig: (config) => { currentConfig = config; },
  getSavedConfig: () => savedConfig,
  setSavedConfig: (config) => { savedConfig = config; },
});
const nvidia = createNvidiaPanel({
  elements,
  getStatus: () => currentStatus,
  onGpuStatus: (status) => {
    autoCpuThreads = status?.default_cpu_threads || null;
    maxCpuThreads = status?.max_cpu_threads || null;
    syncHardwareOptions();
    updateComputeDeviceReactivity();
  },
  onInstalled: () => useNvidiaOnNextStart(),
  onRestarted: (status) => updateStatusUI(status),
});
const feed = createSubtitleFeed({ elements, getStatus: () => currentStatus, onBlacklistPhrase: addPhraseToBlacklist, onAddPromptTerm: addTermToInitialPrompt });

// Ribbon Order only applies in Ribbon mode: keep it visible but disabled, with a tooltip on the control and its row.
function syncRibbonOrderState() {
  const off = elements.selectDisplayMode.value !== 'ribbon';
  elements.selectRibbonOrder.disabled = off;
  for (const el of [elements.selectRibbonOrder, elements.groupRibbonOrder]) {
    if (el) el.title = off ? t('title_ribbon_order_disabled') : '';
  }
}

// Parakeet honors the compute device but always uses the ORT worker: lock the engine choice and say so.
function syncEngineControls() {
  const parakeet = isParakeetModel(elements.selectModelSize.value);
  elements.selectAsrBackend.disabled = parakeet;
  elements.hintParakeetEngine.hidden = !parakeet;
  syncHardwareOptions();
  updateComputeDeviceReactivity();
  nvidia.renderEngineSummary();
}

// Manual CPU threads (the saved value) and the backend's automatic count. The slider shows the automatic
// count while Automatic is on; collectFormData always saves the manual one.
let manualCpuThreads = 1;
let autoCpuThreads = null;
let maxCpuThreads = null;
function clampCpuThreads(value) {
  const num = Number.isFinite(value) ? Math.trunc(value) : 1;
  return maxCpuThreads ? Math.min(maxCpuThreads, Math.max(1, num)) : Math.max(1, num);
}
function syncHardwareOptions() {
  const gpuStatus = nvidia.getGpuStatus();
  if (!gpuStatus) return;
  const adapters = Array.isArray(gpuStatus.adapters) ? gpuStatus.adapters : [];
  const hasGpu = adapters.length > 0;
  const hasNvidia = adapters.some((a) => a.vendor === 'nvidia');
  const ct2Available = hasNvidia && (gpuStatus.worker_published !== false || Boolean(gpuStatus.nvidia_runtime?.installed));

  if (elements.deviceRadioCuda) {
    elements.deviceRadioCuda.disabled = !hasGpu;
  }
  if (!hasGpu && elements.selectComputeDevice && elements.selectComputeDevice.value === 'cuda') {
    elements.selectComputeDevice.value = 'cpu';
  }
  if (elements.optAsrBackendCt2) {
    elements.optAsrBackendCt2.disabled = !ct2Available;
  }
  if (!ct2Available && elements.selectAsrBackend && elements.selectAsrBackend.value === 'ct2_cuda') {
    elements.selectAsrBackend.value = 'auto';
  }
}
function renderCpuThreads() {
  if (maxCpuThreads && elements.sliderCpuThreads) {
    elements.sliderCpuThreads.max = String(maxCpuThreads);
  }
  const shown = clampCpuThreads(elements.checkCpuThreadsAuto.checked && autoCpuThreads ? autoCpuThreads : manualCpuThreads);
  elements.sliderCpuThreads.value = shown;
  elements.valCpuThreads.textContent = shown;
}

function updateComputeDeviceReactivity(device) {
  const currentDevice = device || (elements.selectComputeDevice ? elements.selectComputeDevice.value : 'cpu');
  // On a GPU the threads control is off for every model; Parakeet's small CPU-side sessions keep the saved value.
  const disableCpuThreads = currentDevice === 'cuda';
  const group = elements.groupCpuThreads || elements.sliderCpuThreads?.closest('.form-group');

  if (elements.sliderCpuThreads) {
    elements.sliderCpuThreads.disabled = disableCpuThreads || elements.checkCpuThreadsAuto.checked;
  }
  elements.checkCpuThreadsAuto.disabled = disableCpuThreads;
  renderCpuThreads();

  if (group) {
    group.classList.toggle('device-dimmed', disableCpuThreads);
    const hint = group.querySelector('.form-hint');
    if (hint) {
      const hintKey = disableCpuThreads ? 'hint_cpu_threads_cuda' : 'hint_cpu_threads';
      hint.setAttribute('data-i18n', hintKey);
      hint.textContent = t(hintKey);
    }
  }
}

// Asks before closing while this window owns a running session. Monitor Mode and idle windows
// close without a prompt. Confirm re-enters close, so the ExitRequested stop runs exactly once.
let closeConfirmed = false;
let closePromptOpen = false;
let saveGeneralConfig = async () => {};
const TAB_FIELD_IDS = { 'tab-setup': ['select-audio-device', 'select-asr-lang', 'check-follow-opencohost-language', 'select-profile'],
  'tab-subtitles': ['select-display-mode', 'slider-ribbon-lines', 'select-ribbon-order', 'slider-reading-cps', 'slider-min-duration', 'slider-max-duration'],
  'tab-advanced': ['select-model-size', 'select-compute-device', 'slider-cpu-threads', 'check-cpu-threads-auto', 'select-asr-backend', 'slider-silence-timeout', 'slider-max-chunk',
  'slider-vad-pad', 'slider-vad-threshold', 'check-rnnoise-enabled', 'check-live-partial-subtitles-enabled', 'select-backlog-policy', 'slider-max-live-delay',
  'slider-catchup-interval', 'check-context-prompt-enabled', 'prompt-es', 'check-blacklist-enabled', 'input-blacklist', 'input-ws-port', 'check-acoustic-events-enabled', 'check-mcp-style-enabled', 'check-mcp-system-enabled', 'check-updates-enabled'] };
function setupCloseGuard(appWindow) {
  if (!appWindow || typeof appWindow.onCloseRequested !== 'function') return;
  appWindow.onCloseRequested(async (event) => {
    if (closeConfirmed) return;
    const asksToStop = currentStatus.is_running && !currentStatus.monitor_mode;
    const asksToSave = Object.keys(TAB_CHIPS).some(tabChangesUnsaved);
    if (!asksToStop && !asksToSave && !nvidia.isInstalling()) return;
    event.preventDefault();
    if (closePromptOpen) return;
    closePromptOpen = true;
    try {
      // One Save or Discard prompt for every tab with unsaved changes; the stop prompt below can still cancel the close.
      if (asksToSave && !(await confirmLeaveTab(Object.keys(TAB_CHIPS)))) return; // the save did not go through: stay
      // Exit also cancels an NVIDIA install.
      const warn = asksToStop ? 'confirm' : nvidia.isInstalling() ? 'install' : null;
      const ok = !warn || await showConfirmModal({
        title: t('close_confirm_title'),
        message: t(`close_${warn}_message`),
        detail: t(`close_${warn}_detail`),
        confirmText: t(`close_${warn}_action`),
        isDanger: true,
      });
      if (ok) {
        closeConfirmed = true;
        await appWindow.close();
      }
    } catch (err) {
      closeConfirmed = false;
      console.warn('Close error:', err);
    } finally {
      closePromptOpen = false;
    }
  });
}

// Custom Frameless Window Controls Integration
function setupWindowControls() {
  const getAppWindow = () => {
    try {
      if (window.__TAURI__ && window.__TAURI__.window) {
        return window.__TAURI__.window.getCurrentWindow();
      }
    } catch (_) {}
    return null;
  };

  const appWindow = getAppWindow();
  setupCloseGuard(appWindow);

  if (elements.winBtnMinimize) {
    elements.winBtnMinimize.addEventListener('click', async () => {
      try {
        if (appWindow) await appWindow.minimize();
      } catch (e) {
        console.warn('Minimize error:', e);
      }
    });
  }

  if (elements.winBtnMaximize) {
    elements.winBtnMaximize.addEventListener('click', async () => {
      try {
        if (appWindow) await appWindow.toggleMaximize();
      } catch (e) {
        console.warn('Toggle maximize error:', e);
      }
    });
  }

  if (elements.winBtnClose) {
    elements.winBtnClose.addEventListener('click', async () => {
      try {
        if (appWindow) await appWindow.close();
      } catch (e) {
        console.warn('Close error:', e);
      }
    });
  }

  if (appWindow && appWindow.onResized) {
    try {
      appWindow.onResized(async () => {
        try {
          const isMax = await appWindow.isMaximized();
          if (elements.winBtnMaximize) {
            const label = isMax ? t('btn_restore') : t('btn_maximize');
            elements.winBtnMaximize.title = label;
            elements.winBtnMaximize.setAttribute('aria-label', label);
          }
        } catch (_) {}
      });
    } catch (_) {}
  }
}

// Hardware fallback tracking
let hasNotifiedHardwareFallback = false;

// Master button transition state tracking to prevent race conditions and enforce idempotency
let isServiceActionPending = false;
let serviceActionPendingMode = null; // 'starting' | 'stopping'

// Update Status Pills and Control Bar
function updateStatusUI(status) {
  currentStatus = status;
  nvidia.renderGpuStatus();

  if (status.asr_progress) {
    setRuntimeSetupProgress({
      phase: 'downloading',
      text: status.asr_progress.text,
      percent: status.asr_progress.percent,
    });
  } else if (['ready', 'listening', 'stopped'].includes(status.asr_state)) {
    setRuntimeSetupProgress({ phase: 'ready', text: '', percent: null });
  } else if (status.asr_state && status.asr_state.startsWith('error')) {
    setRuntimeSetupProgress({ phase: 'error', text: status.asr_state, percent: null });
  }

  // Master Toggle Button - Real-time state handling & anti-race conditions
  const isTransitioning = isServiceActionPending
    || status.asr_state === 'starting'
    || status.asr_state === 'stopping'
    || status.asr_state === 'downloading'
    || Boolean(status.asr_progress)
    || (status.asr_state && status.asr_state.startsWith('Descargando'));

  if (isTransitioning) {
    const mode = (serviceActionPendingMode === 'stopping' || status.asr_state === 'stopping')
      ? 'stopping'
      : 'starting';
    setServiceButtonLoading(mode);
  } else if (status.monitor_mode) {
    // Another process owns the service: status only, never start/stop it from here.
    elements.btnToggleService.disabled = true;
    elements.btnToggleService.className = 'btn-toggle-service loading';
    elements.btnToggleService.innerHTML = `<span id="btn-toggle-service-text">${t('btn_monitor')}</span>`;
  } else if (status.is_running) {
    elements.btnToggleService.disabled = false;
    elements.btnToggleService.className = 'btn-toggle-service stop';
    elements.btnToggleService.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <rect x="6" y="6" width="12" height="12" rx="2"></rect>
      </svg>
      <span id="btn-toggle-service-text">${t('btn_stop')}</span>
    `;
  } else {
    elements.btnToggleService.disabled = false;
    elements.btnToggleService.className = 'btn-toggle-service start';
    elements.btnToggleService.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <polygon points="5 3 19 12 5 21 5 3"></polygon>
      </svg>
      <span id="btn-toggle-service-text">${t('btn_start')}</span>
    `;
  }

  // VAD Pill
  if (status.vad_onset) {
    elements.pillVad.classList.add('active');
    elements.pillVadText.textContent = t('vad_speech');
  } else {
    elements.pillVad.classList.remove('active');
    elements.pillVadText.textContent = t('vad_silence');
  }

  // WebSocket row
  elements.pillWsText.textContent = status.ws_port === 0
    ? t('ws_off')
    : `${status.ws_port} · ${status.ws_clients} ${t('ws_clients_suffix')}`;

  // Model, device and audio input rows
  const hw = hardwareStatusParts(status);
  const audioKey = audioStateKey(status);
  const hwLabel = hardwareStatusLabel(status);
  elements.statusModel.textContent = hw.model;
  elements.statusDevice.textContent = hw.device;
  elements.statusInput.textContent = audioKey ? `${hw.input} (${t(audioKey)})` : hw.input;

  const isFallback = Boolean(status.is_running && status.fallback_occurred);
  elements.pillDevice.classList.toggle('hw-fallback', isFallback);
  elements.pillDevice.title = isFallback
    ? (status.fallback_reason || t('hw_fallback_warning'))
    : hwLabel;

  if (!status.is_running) {
    hasNotifiedHardwareFallback = false;
  } else if (status.fallback_occurred && !hasNotifiedHardwareFallback) {
    hasNotifiedHardwareFallback = true;
    const reason = status.fallback_reason || t('hw_fallback_warning');
    appendLogEntry('warn', t('log_hw_fallback').replace('{reason}', reason), 'ASR');
    showToast(reason, 'warning');
  }

  if (elements.sessionPath) {
    elements.sessionPath.textContent = status.session_path || (currentConfig && currentConfig.output_dir) || t('lbl_no_session');
    elements.btnOpenSessionFolder.disabled = false;
  }
  if (elements.sessionError) {
    elements.sessionError.textContent = sessionFailureLabel(status);
    elements.sessionError.hidden = !sessionFailureLabel(status);
  }
  if (elements.monitorBanner) {
    elements.monitorBanner.textContent = monitorBannerText(status, t);
    elements.monitorBanner.hidden = !status.monitor_mode;
  }

  feed.syncFeedState(status);

  updater.syncUpdaterUI();
  feed.syncMonitorFeed(status);
}

let configSaveQueue = Promise.resolve();

function queueConfigSave(saveTask) {
  const next = configSaveQueue.then(saveTask, saveTask);
  configSaveQueue = next.catch(() => {});
  return next;
}

async function addPhraseToBlacklist(text, itemElement) {
  const trimmed = text.trim();
  if (!trimmed) return;

  const langKey = currentAsrLang === 'en' ? 'en' : 'es';
  if (elements.inputBlacklist) {
    drafts.blacklists[langKey] = elements.inputBlacklist.value;
  }
  const currentBL = (drafts.blacklists[langKey] || '').trim();
  const entries = currentBL
    .split(/[,;\n\r]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (!entries.includes(trimmed.toLowerCase())) {
    const updatedBL = currentBL ? `${currentBL}, ${trimmed}` : trimmed;
    drafts.blacklists[langKey] = updatedBL;
    if (elements.inputBlacklist) {
      elements.inputBlacklist.value = updatedBL;
    }
  }

  feed.markFeedItemsBlocked(trimmed);
  if (itemElement) {
    itemElement.classList.add('feed-item-blocked');
  }

  await queueConfigSave(async () => {
    const newConfig = collectFormData();
    try {
      const saved = await invoke('save_config', { config: newConfig, base: savedConfig });
      adoptSavedConfig(newConfig, saved);
      appendLogEntry('info', t('log_blacklist_added').replace('{text}', trimmed), 'BLACKLIST');
      showToast(t('toast_added_to_blacklist'));
    } catch (err) {
      appendLogEntry('error', t('log_blacklist_error').replace('{error}', err), 'BLACKLIST');
      showToast(`${t('status_error')}: ${err}`, true);
    }
  });
}

async function addTermToInitialPrompt(text) {
  const trimmed = text.trim();
  if (!trimmed) return;

  const langKey = currentAsrLang === 'en' ? 'en' : 'es';
  if (elements.promptEs) {
    drafts.prompts[langKey] = elements.promptEs.value;
  }
  const currentPrompt = (drafts.prompts[langKey] || '').trim();
  const entries = currentPrompt
    .split(/[,;\n\r]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (!entries.includes(trimmed.toLowerCase())) {
    const updatedPrompt = currentPrompt ? `${currentPrompt}, ${trimmed}` : trimmed;
    drafts.prompts[langKey] = updatedPrompt;
    if (elements.promptEs) {
      elements.promptEs.value = updatedPrompt;
    }
  }

  await queueConfigSave(async () => {
    const newConfig = collectFormData();
    try {
      const saved = await invoke('save_config', { config: newConfig, base: savedConfig });
      adoptSavedConfig(newConfig, saved);
      appendLogEntry('info', t('log_prompt_added').replace('{text}', trimmed), 'PROMPT');
      showToast(t('toast_added_to_prompt'));
    } catch (err) {
      appendLogEntry('error', t('log_prompt_error').replace('{error}', err), 'PROMPT');
      showToast(`${t('status_error')}: ${err}`, true);
    }
  });
}

// 3rd Loading State for Master Start/Stop Toggle Button
function setServiceButtonLoading(mode) {
  elements.btnToggleService.className = 'btn-toggle-service loading';
  elements.btnToggleService.disabled = true;
  const label = mode === 'starting' ? t('btn_starting') : t('btn_stopping');
  elements.btnToggleService.innerHTML = `
    <svg class="spinner" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle>
      <path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"></path>
    </svg>
    <span id="btn-toggle-service-text">${label}</span>
  `;
}

// Adopt a config changed outside this window (for example by the MCP server). Unsaved form edits
// are kept; the save merges them with the file, so external values survive either way.
function handleExternalConfigChange({ config, changed_keys: changedKeys = [], restart_required: restartRequired }) {
  const hasUnsavedEdits = savedConfig !== null && JSON.stringify(generalFields(collectFormData())) !== JSON.stringify(generalFields(savedConfig));
  const update = externalConfigUpdate({ hasUnsavedEdits, restartRequired, isRunning: currentStatus.is_running });
  if (update.refreshForm) {
    // While the Style tab has an unsent edit, the form keeps the user's style; its save sends that edit.
    populateForm(style.styleChangesUnsaved() ? { ...config, ...styleFields(currentConfig) } : config);
    if (savedConfig) savedConfig = adoptSavedStyle(savedConfig, config);
    style.renderStyleTab(currentConfig);
  } else if (changedKeys.some((key) => STYLE_CONFIG_KEYS.includes(key))) {
    style.refreshStyleTab(config);
  }
  showToast(t(update.messageKey));
}

// Adopts the config the backend saved. Only fields the user has not changed since the save was sent
// take the backend value; the rest of the form (typed during the save) is left as the user left it.
// Style fields are never merged here (see mergeSavedConfigIntoForm).
function adoptSavedConfig(sent, saved) {
  populateForm(mergeSavedConfigIntoForm(sent, collectFormData(), saved), false);
  savedConfig = structuredClone(saved);
  syncUnsavedChips();
}

// Every editable tab (Home, Subtitles, Style, Advanced) shows an "Unsaved changes" chip while its own fields differ from the
// last saved config. The footer Save writes all of them; leaving a tab or closing the app asks Save or Discard.
const TAB_CHIPS = { 'tab-setup': 'chipSetupUnsaved', 'tab-subtitles': 'chipSubtitlesUnsaved', 'tab-style': 'chipSubStyleUnsaved', 'tab-advanced': 'chipAdvUnsaved' };

/** True while the tab's controls differ from the last saved config; each tab compares only its own fields. */
function tabChangesUnsaved(tabId) {
  if (!savedConfig) return false;
  if (tabId === 'tab-style') return style.styleChangesUnsaved();
  const view = TAB_VIEWS[tabId];
  return Boolean(view) && JSON.stringify(view(collectFormData(), savedConfig)) !== JSON.stringify(view(savedConfig, savedConfig));
}

function syncUnsavedChips() {
  for (const [tabId, key] of Object.entries(TAB_CHIPS)) {
    if (elements[key]) elements[key].hidden = !tabChangesUnsaved(tabId);
  }
}

/** Puts one tab's controls back to the saved config (Discard). */
function discardTabChanges(tabId) {
  if (tabId === 'tab-style') style.discardStyleChanges();
  else if (tabId === 'tab-advanced') populateAdvancedControls(savedConfig);
  else if (tabId === 'tab-subtitles') populateSubtitlesControls(savedConfig);
  else populateSetupControls(savedConfig);
}

/**
 * Asks Save or Discard when leaving a tab (a tab id, or a list of them when closing) with unsaved changes. One prompt covers
 * every listed tab. False keeps the user here: the Save did not go through.
 */
async function confirmLeaveTab(tabIds) {
  const dirty = [tabIds].flat().filter(tabChangesUnsaved);
  if (dirty.length === 0) return true;
  const save = await showConfirmModal({
    title: t('unsaved_title'),
    message: t('unsaved_message'),
    confirmText: t('btn_unsaved_save'),
    cancelText: t('btn_unsaved_discard'),
  });
  if (save) {
    await saveGeneralConfig();
    syncUnsavedChips();
    return !dirty.some(tabChangesUnsaved);
  }
  dirty.forEach(discardTabChanges);
  syncUnsavedChips();
  return true;
}

let activeTabId = 'tab-setup';

/** The footer Reset belongs to the active tab; tabs with nothing to reset (Home, Style) hide it. */
function setActiveTab(id) {
  activeTabId = id;
  if (elements.btnResetConfig) elements.btnResetConfig.hidden = !TAB_RESETS[id];
}

/** Puts only the active tab's controls back to their defaults, in the form. Nothing is saved until the user presses Save. */
async function resetActiveTab() {
  const tab = TAB_RESETS[activeTabId];
  if (!tab) return;
  const ok = await showConfirmModal({
    title: t('tab_reset_title').replace('{tab}', t(tab.title)),
    message: t('tab_reset_message').replace('{list}', tab.labels.map((key) => t(key)).join(', ')),
    confirmText: t('tab_reset_confirm'),
    isDanger: true,
    icon: 'refresh',
  });
  if (!ok) return;
  const d = tab.defaults(maxCpuThreads || navigator.hardwareConcurrency || 8);
  if (activeTabId === 'tab-advanced' && autoCpuThreads) {
    d.cpu_threads = autoCpuThreads;
  }
  if (activeTabId === 'tab-advanced') {
    populateAdvancedControls({ ...currentConfig, ...d });
  } else if (activeTabId === 'tab-subtitles') {
    elements.selectDisplayMode.value = d.subtitle_display_mode;
    elements.sliderRibbonLines.value = d.subtitle_ribbon_max_lines;
    elements.valRibbonLines.textContent = d.subtitle_ribbon_max_lines;
    elements.selectRibbonOrder.value = d.subtitle_ribbon_order;
    syncRibbonOrderState();
    setReadingControls(d);
  } else {
    elements.checkContinuous.checked = d.continuous_session;
    elements.checkSaveTranscript.checked = d.save_transcript_enabled;
    elements.checkSaveVtt.checked = d.save_vtt_enabled;
  }
  syncUnsavedChips();
  showToast(t('tab_reset_done'));
}

/** Fills the Advanced tab controls from a config (also used to discard or reset them). */
function populateAdvancedControls(config) {
  // Audio & Hardware compute device
  if (elements.selectComputeDevice) {
    elements.selectComputeDevice.value = config.device || 'cpu';
  } else if (config.device === 'cuda') {
    if (elements.deviceRadioCuda) elements.deviceRadioCuda.checked = true;
  } else {
    if (elements.deviceRadioCpu) elements.deviceRadioCpu.checked = true;
  }
  elements.checkCpuThreadsAuto.checked = config.cpu_threads_auto !== false;
  manualCpuThreads = config.cpu_threads;
  updateComputeDeviceReactivity(config.device || 'cpu');


  elements.sliderSilenceTimeout.value = config.silence_timeout;
  elements.valSilenceTimeout.textContent = `${config.silence_timeout}s`;

  elements.sliderMaxChunk.value = config.max_chunk_duration;
  elements.valMaxChunk.textContent = `${config.max_chunk_duration}s`;

  // Model size
  for (let opt of elements.selectModelSize.options) {
    if (opt.value.startsWith(config.model_size.split(' ')[0])) {
      opt.selected = true;
      break;
    }
  }

  elements.selectBacklogPolicy.value = config.subtitle_backlog_policy || 'auto';
  elements.selectAsrBackend.value = config.asr_backend || 'auto';
  syncEngineControls();

  const maxLiveDelay = config.subtitle_max_live_delay_sec ?? 10.0;
  elements.sliderMaxLiveDelay.value = maxLiveDelay;
  elements.valMaxLiveDelay.textContent = `${maxLiveDelay}s`;

  elements.inputWsPort.value = config.ws_port || 8765;
  const vadPad = config.vad_speech_pad_ms ?? 200;
  elements.sliderVadPad.value = vadPad;
  elements.valVadPad.textContent = `${vadPad}ms`;

  const vadThreshold = config.vad_threshold ?? 0.5;
  elements.sliderVadThreshold.value = vadThreshold;
  elements.valVadThreshold.textContent = `${vadThreshold}`;

  elements.checkRnnoiseEnabled.checked = Boolean(config.rnnoise_enabled);
  elements.checkContextPromptEnabled.checked = config.context_prompt_enabled !== false;
  elements.checkBlacklistEnabled.checked = config.blacklist_enabled !== false;
  dimVocabularyEditors();
  elements.checkFollowOpencohostLanguage.checked = Boolean(config.follow_opencohost_language);
  refreshOpencohostStatus();
  if (elements.checkMcpStyleEnabled) elements.checkMcpStyleEnabled.checked = config.mcp_style_enabled === true;
  if (elements.checkMcpSystemEnabled) elements.checkMcpSystemEnabled.checked = config.mcp_system_enabled === true;
  if (elements.checkUpdatesEnabled) elements.checkUpdatesEnabled.checked = config.check_updates_enabled !== false;
  elements.checkAcousticEventsEnabled.checked = Boolean(config.acoustic_events_enabled);
  if (elements.checkLivePartialSubtitles) elements.checkLivePartialSubtitles.checked = Boolean(config.live_partial_subtitles_enabled);
  const catchupInterval = config.subtitle_catchup_interval_sec ?? 1.5;
  elements.sliderCatchupInterval.value = catchupInterval;
  elements.valCatchupInterval.textContent = `${catchupInterval}s`;
}

// Populate Settings Form from Config
function populateForm(config, updateSavedBaseline = true) {
  currentConfig = config;
  if (updateSavedBaseline) savedConfig = structuredClone(config);

  // Sync UI Language
  if (config.language && (config.language === 'es' || config.language === 'en')) {
    setLanguage(config.language);
    if (elements.selectUiLang) {
      elements.selectUiLang.value = config.language;
    }
  }

  drafts.prompts.es = config.whisper_context_prompt_es || '';
  drafts.prompts.en = config.whisper_context_prompt_en || '';
  drafts.blacklists.es = config.blacklist || drafts.blacklists.es;
  drafts.blacklists.en = (config.extra && (config.extra.blacklist_en || config.extra.blacklist)) || drafts.blacklists.en;
  currentAsrLang = config.asr_language || 'es';
  populateSetupControls(config);

  style.renderStyleSelector(config);
  populateSubtitlesControls(config);
  populateAdvancedControls(config);

  // Files tab
  elements.checkContinuous.checked = Boolean(config.continuous_session);
  elements.checkSaveTranscript.checked = Boolean(config.save_transcript_enabled);
  elements.checkSaveVtt.checked = Boolean(config.save_vtt_enabled);
  syncUnsavedChips();
}

/** Reading-speed sliders and their readouts, from a config or its defaults. */
function setReadingControls(c) {
  elements.sliderReadingCps.value = c.subtitle_reading_cps || 15;
  elements.valReadingCps.textContent = c.subtitle_reading_cps || 15;
  elements.sliderMinDuration.value = c.subtitle_min_duration_sec || 5;
  elements.valMinDuration.textContent = `${c.subtitle_min_duration_sec || 5}s`;
  elements.sliderMaxDuration.value = c.subtitle_max_duration_sec || 15;
  elements.valMaxDuration.textContent = `${c.subtitle_max_duration_sec || 15}s`;
}

/** Fills the Subtitles tab controls from a config (also used to discard them). */
function populateSubtitlesControls(config) {
  elements.selectDisplayMode.value = config.subtitle_display_mode || 'adaptive';
  elements.sliderRibbonLines.value = config.subtitle_ribbon_max_lines || 3;
  elements.valRibbonLines.textContent = config.subtitle_ribbon_max_lines || 3;
  elements.selectRibbonOrder.value = config.subtitle_ribbon_order || 'newest_top';
  syncRibbonOrderState();
  setReadingControls(config);
}

/** Fills the Home tab controls (spoken language, profile) from a config (also used to discard them). */
function populateSetupControls(config) {
  syncAsrLanguageUi(config.asr_language || 'es');
  elements.selectAsrLang.value = currentAsrLang;
  elements.selectProfile.value = config.profile_mode === 'custom' ? 'custom' : (config.selected_profile_id || 'parakeet_recommended');
  elements.checkFollowOpencohostLanguage.checked = Boolean(config.follow_opencohost_language);
  if (config.audio_device?.id) elements.audioDeviceSelect.value = config.audio_device.id;
  updateProfileDescription();
}

// The editors stay editable while their switch is off, but look dimmed.
function dimVocabularyEditors() {
  elements.promptEs?.classList.toggle('is-dimmed', !elements.checkContextPromptEnabled.checked);
  elements.inputBlacklist?.classList.toggle('is-dimmed', !elements.checkBlacklistEnabled.checked);
}

// Synchronize dynamic prompt and blacklist content based on active spoken language
function syncAsrLanguageUi(newLang) {
  if (newLang !== currentAsrLang) {
    if (elements.promptEs) {
      drafts.prompts[currentAsrLang] = elements.promptEs.value;
    }
    if (elements.inputBlacklist) {
      drafts.blacklists[currentAsrLang] = elements.inputBlacklist.value;
    }
    currentAsrLang = newLang;
  }

  if (elements.badgePromptLang) {
    elements.badgePromptLang.textContent = newLang === 'en' ? '🇺🇸 EN' : '🇪🇸 ES';
  }
  if (elements.badgeBlacklistLang) {
    elements.badgeBlacklistLang.textContent = newLang === 'en' ? '🇺🇸 EN' : '🇪🇸 ES';
  }

  if (elements.promptEs) {
    elements.promptEs.value = drafts.prompts[newLang] || '';
    elements.promptEs.placeholder = t(newLang === 'en' ? 'ph_prompt_en' : 'ph_prompt_es');
  }
  if (elements.hintPrompt) {
    elements.hintPrompt.textContent = t(newLang === 'en' ? 'hint_prompt_en' : 'hint_prompt_es');
  }

  if (elements.inputBlacklist) {
    elements.inputBlacklist.value = drafts.blacklists[newLang] || '';
  }
  if (elements.hintBlacklist) {
    elements.hintBlacklist.textContent = t('hint_blacklist');
  }
}

// Collect Modified Form Data into Config
function collectFormData() {
  const cfg = { ...currentConfig };

  // Save active inputs into current language draft
  if (elements.promptEs) {
    drafts.prompts[currentAsrLang] = elements.promptEs.value;
  }
  if (elements.inputBlacklist) {
    drafts.blacklists[currentAsrLang] = elements.inputBlacklist.value;
  }

  cfg.language = getLanguage();
  cfg.device = elements.selectComputeDevice
    ? elements.selectComputeDevice.value
    : (elements.deviceRadioCuda && elements.deviceRadioCuda.checked ? 'cuda' : 'cpu');
  cfg.cpu_threads = clampCpuThreads(manualCpuThreads);
  cfg.cpu_threads_auto = elements.checkCpuThreadsAuto.checked;
  cfg.silence_timeout = parseFloat(elements.sliderSilenceTimeout.value);
  cfg.max_chunk_duration = parseFloat(elements.sliderMaxChunk.value);
  if (cfg.max_chunk_duration > 15.0) {
    cfg.transcription_purpose = 'transcription';
  } else if (cfg.transcription_purpose === 'transcription') {
    cfg.transcription_purpose = 'subtitles';
  }

  cfg.model_size = elements.selectModelSize.value;
  cfg.asr_language = currentAsrLang;
  cfg.follow_opencohost_language = elements.checkFollowOpencohostLanguage.checked;
  cfg.whisper_context_prompt_es = drafts.prompts.es.trim();
  cfg.whisper_context_prompt_en = drafts.prompts.en.trim();
  cfg.blacklist = drafts.blacklists[currentAsrLang].trim();
  if (!cfg.extra) cfg.extra = {};
  cfg.extra.blacklist_es = drafts.blacklists.es.trim();
  cfg.extra.blacklist_en = drafts.blacklists.en.trim();

  // Style fields go out only with Save (style.saveStyle), so every other save carries the saved ones.
  const styleSource = savedConfig || currentConfig;
  cfg.subtitle_style = styleSource?.subtitle_style || 'default';
  cfg.subtitle_theme = styleSource?.subtitle_theme || {};
  cfg.subtitle_presets = styleSource?.subtitle_presets || [];
  cfg.subtitle_display_mode = elements.selectDisplayMode.value;
  cfg.subtitle_ribbon_max_lines = parseInt(elements.sliderRibbonLines.value, 10);
  cfg.subtitle_ribbon_order = elements.selectRibbonOrder.value;
  cfg.subtitle_reading_cps = parseInt(elements.sliderReadingCps.value, 10);
  cfg.subtitle_min_duration_sec = parseFloat(elements.sliderMinDuration.value);
  cfg.subtitle_max_duration_sec = parseFloat(elements.sliderMaxDuration.value);
  cfg.subtitle_backlog_policy = elements.selectBacklogPolicy.value;
  cfg.asr_backend = elements.selectAsrBackend.value;
  cfg.subtitle_max_live_delay_sec = parseFloat(elements.sliderMaxLiveDelay.value);
  cfg.subtitle_catchup_interval_sec = parseFloat(elements.sliderCatchupInterval.value);

  const rawWsPort = parseInt(elements.inputWsPort.value, 10);
  cfg.ws_port = Number.isFinite(rawWsPort) ? Math.min(65535, Math.max(1024, rawWsPort)) : 8765;
  cfg.vad_speech_pad_ms = parseInt(elements.sliderVadPad.value, 10);
  cfg.vad_threshold = parseFloat(elements.sliderVadThreshold.value);
  cfg.continuous_session = elements.checkContinuous.checked;
  cfg.save_transcript_enabled = elements.checkSaveTranscript.checked;
  cfg.save_vtt_enabled = elements.checkSaveVtt.checked;
  cfg.rnnoise_enabled = elements.checkRnnoiseEnabled.checked;
  cfg.context_prompt_enabled = elements.checkContextPromptEnabled.checked;
  cfg.blacklist_enabled = elements.checkBlacklistEnabled.checked;
  if (elements.checkMcpStyleEnabled) cfg.mcp_style_enabled = elements.checkMcpStyleEnabled.checked;
  if (elements.checkMcpSystemEnabled) cfg.mcp_system_enabled = elements.checkMcpSystemEnabled.checked;
  if (elements.checkUpdatesEnabled) cfg.check_updates_enabled = elements.checkUpdatesEnabled.checked;
  cfg.acoustic_events_enabled = elements.checkAcousticEventsEnabled.checked;
  if (elements.checkLivePartialSubtitles) cfg.live_partial_subtitles_enabled = elements.checkLivePartialSubtitles.checked;
  cfg.selected_profile_id = elements.selectProfile.value;
  cfg.profile_mode = elements.selectProfile.value === 'custom' ? 'custom' : 'preset';
  const selectedPreset = profilePresets.find((profile) => profile.id === elements.selectProfile.value);
  if (selectedPreset && (
    cfg.device !== selectedPreset.device
    || cfg.model_size !== selectedPreset.model_size
    || cfg.silence_timeout !== selectedPreset.silence_timeout
    || cfg.subtitle_backlog_policy !== selectedPreset.subtitle_backlog_policy
    || cfg.subtitle_max_live_delay_sec !== selectedPreset.subtitle_max_live_delay_sec
    || cfg.subtitle_catchup_interval_sec !== selectedPreset.subtitle_catchup_interval_sec
  )) {
    cfg.selected_profile_id = 'custom';
    cfg.profile_mode = 'custom';
  }

  const selectedDeviceOption = elements.audioDeviceSelect.options[elements.audioDeviceSelect.selectedIndex];
  if (selectedDeviceOption && selectedDeviceOption.value) {
    cfg.audio_device = {
      id: selectedDeviceOption.value,
      name: selectedDeviceOption.text,
    };
  }

  return cfg;
}

// Populate Devices Dropdown
async function loadAudioDevices() {
  try {
    const devices = await invoke('get_audio_devices');
    elements.audioDeviceSelect.innerHTML = '';

    devices.forEach((dev) => {
      const opt = document.createElement('option');
      opt.value = dev.id;
      const displayName = dev.id === 'default_microphone'
        ? t('opt_default_mic')
        : dev.id === 'default_loopback'
          ? t('opt_loopback')
          : dev.name;
      const defaultSuffix = dev.is_default ? ` (${t('opt_default_suffix')})` : '';
      opt.textContent = `${displayName}${defaultSuffix}`;
      if (currentConfig && currentConfig.audio_device && currentConfig.audio_device.id === dev.id) {
        opt.selected = true;
      }
      elements.audioDeviceSelect.appendChild(opt);
    });
  } catch (err) {
    console.error('Error loading devices:', err);
  }
}

async function loadProfilePresets() {
  try {
    profilePresets = await invoke('get_profile_presets');
  } catch (err) {
    console.warn('Error fetching profile presets:', err);
  }
  updateProfileOptions();
  updateProfileDescription();
}

function updateProfileOptions() {
  const lang = getLanguage();
  for (const opt of elements.selectProfile.options) {
    const data = getProfilePresetData(opt.value, lang);
    if (data && data.label) {
      opt.textContent = data.label;
    }
  }
}

function updateProfileDescription() {
  const profileId = elements.selectProfile.value;
  const data = getProfilePresetData(profileId, getLanguage());
  elements.profileDescription.textContent = data.description || t('profile_desc_custom');
}

// Load OBS Overlay Information
async function loadObsOverlayInfo() {
  try {
    const obs = await invoke('get_obs_overlay_info');
    elements.inputObsUrl.value = obs.url;
    elements.inputObsUrl.title = obs.url;
  } catch (err) {
    console.error('Error loading OBS overlay info:', err);
  }
}

// Status line under the OpenCohost slider: visible only while it is on; any failure just hides it.
async function refreshOpencohostStatus() {
  const el = elements.statusOpencohostLanguage;
  el.hidden = true;
  if (!elements.checkFollowOpencohostLanguage.checked) return;
  try {
    el.textContent = opencohostStatusText(await invoke('opencohost_language_status'), t);
    el.hidden = !el.textContent;
  } catch (err) {
    console.error('Error reading the OpenCohost language status:', err);
  }
}

async function initApp() {
  // Initialize bilingual i18n
  initLanguage();
  if (elements.selectUiLang) {
    elements.selectUiLang.value = getLanguage();
    elements.selectUiLang.addEventListener('change', (e) => {
      const newLang = e.target.value;
      setLanguage(newLang);
      if (currentConfig) {
        currentConfig.language = newLang;
      }
      updateProfileOptions();
      updateProfileDescription();
      updateStatusUI(currentStatus);
      applyTranslations(newLang);
      syncRibbonOrderState();
      syncLoggerToggleTitle();
      // applyTranslations resets the vocabulary hints; keep typed text and re-localize them for the selected vocabulary language.
      if (elements.promptEs) drafts.prompts[currentAsrLang] = elements.promptEs.value;
      if (elements.inputBlacklist) drafts.blacklists[currentAsrLang] = elements.inputBlacklist.value;
      syncAsrLanguageUi(currentAsrLang);
      updateComputeDeviceReactivity();
      nvidia.renderEngineSummary();
      refreshOpencohostStatus();
    });
  }

  elements.selectModelSize.addEventListener('change', syncEngineControls);
  elements.checkFollowOpencohostLanguage.addEventListener('change', refreshOpencohostStatus);
  if (elements.selectComputeDevice) {
    elements.selectComputeDevice.addEventListener('change', (e) => {
      updateComputeDeviceReactivity(e.target.value);
      nvidia.renderEngineSummary();
    });
  }

  // Editable tabs: each chip follows its own fields' edits; Reset asks first and only edits the form.
  for (const el of [elements.checkContextPromptEnabled, elements.checkBlacklistEnabled]) el.addEventListener('change', dimVocabularyEditors);
  bindTabNavigation(document.querySelector('.tab-nav'), { canLeave: (from) => confirmLeaveTab(from?.dataset.tab), onActivate: (tab) => {
    setActiveTab(tab.dataset.tab);
    if (tab.dataset.tab === 'tab-advanced') refreshAllowedConnections();
    if (tab.dataset.tab === 'tab-setup') refreshOpencohostStatus();
  } });
  nvidia.bindControls();
  nvidia.refreshGpuStatus();

  elements.authorProfileLink.addEventListener('click', async (event) => {
    if (!isTauri) return;
    event.preventDefault();
    try {
      await invoke('open_author_profile');
    } catch (err) {
      showToast(`${t('toast_author_profile_open_failed')}${err}`, true);
    }
  });

  setupAboutModal(elements);

  // Slider bindings
  elements.checkCpuThreadsAuto.addEventListener('change', () => updateComputeDeviceReactivity());
  elements.sliderCpuThreads.addEventListener('input', (e) => {
    manualCpuThreads = parseInt(e.target.value, 10);
    renderCpuThreads();
  });
  elements.sliderSilenceTimeout.addEventListener('input', (e) => {
    elements.valSilenceTimeout.textContent = `${e.target.value}s`;
  });
  elements.sliderMaxChunk.addEventListener('input', (e) => {
    elements.valMaxChunk.textContent = `${e.target.value}s`;
  });
  elements.selectDisplayMode.addEventListener('change', syncRibbonOrderState);
  elements.sliderRibbonLines.addEventListener('input', (e) => {
    elements.valRibbonLines.textContent = e.target.value;
  });
  elements.sliderReadingCps.addEventListener('input', (e) => {
    elements.valReadingCps.textContent = e.target.value;
  });
  elements.sliderMinDuration.addEventListener('input', (e) => {
    elements.valMinDuration.textContent = `${e.target.value}s`;
  });
  elements.sliderMaxDuration.addEventListener('input', (e) => {
    elements.valMaxDuration.textContent = `${e.target.value}s`;
  });
  elements.sliderMaxLiveDelay.addEventListener('input', (e) => {
    elements.valMaxLiveDelay.textContent = `${e.target.value}s`;
  });
  elements.sliderCatchupInterval.addEventListener('input', (e) => {
    elements.valCatchupInterval.textContent = `${e.target.value}s`;
  });
  elements.sliderVadPad.addEventListener('input', (e) => {
    elements.valVadPad.textContent = `${e.target.value}ms`;
  });
  elements.sliderVadThreshold.addEventListener('input', (e) => {
    elements.valVadThreshold.textContent = `${e.target.value}`;
  });

  style.bindControls();

  // ASR language change
  elements.selectAsrLang.addEventListener('change', (e) => {
    syncAsrLanguageUi(e.target.value);
  });

  // Prompt suggestion button (loads suggestion based on active spoken language)
  if (elements.btnSuggestPromptEs) {
    elements.btnSuggestPromptEs.addEventListener('click', () => {
      const profileId = elements.selectProfile.value;
      const data = getProfilePresetData(profileId, currentAsrLang);
      if (data.samplePrompt) {
        drafts.prompts[currentAsrLang] = data.samplePrompt;
        elements.promptEs.value = data.samplePrompt;
        showToast(t('toast_suggestion_loaded').replace('{lang}', currentAsrLang.toUpperCase()));
      }
    });
  }

  bindProfileSelection(elements.selectProfile, {
    getDraft: () => collectFormData(),
    setDraft: (draft) => {
      currentConfig = draft;
      populateForm(currentConfig, false);
    },
    getPresets: () => profilePresets,
    onChange: updateProfileDescription,
  });
  // After the handlers above, so a chip reads the value they have just applied.
  for (const id of Object.values(TAB_FIELD_IDS).flat()) {
    for (const type of ['input', 'change']) document.getElementById(id)?.addEventListener(type, syncUnsavedChips);
  }

  elements.btnOpenSessionFolder.addEventListener('click', async () => {
    await withProcessing(elements.btnOpenSessionFolder, async () => {
      try {
        const path = await invoke('open_session_folder');
        showToast(`${t('toast_session_opened')}${path}`);
      } catch (err) {
        showToast(`${t('toast_session_open_failed')}${err}`, true);
      }
    });
  });

  // Copy OBS URL
  elements.btnCopyObsUrl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(elements.inputObsUrl.value);
      elements.btnCopyObsUrl.textContent = t('btn_copied');
      setTimeout(() => {
        elements.btnCopyObsUrl.textContent = t('btn_copy_url');
      }, 2000);
      showToast(t('toast_obs_copied'));
    } catch (err) {
      showToast(t('toast_obs_copy_failed'), true);
    }
  });

  // Toggle Service Button
  elements.btnToggleService.addEventListener('click', async () => {
    if (isServiceActionPending || currentStatus.monitor_mode) {
      return;
    }
    const targetAction = currentStatus.is_running ? 'stopping' : 'starting';
    isServiceActionPending = true;
    serviceActionPendingMode = targetAction;
    setServiceButtonLoading(targetAction);

    try {
      if (targetAction === 'stopping') {
        appendLogEntry('info', t('log_service_stopping'), 'SERVICE');
        const newStatus = await invoke('stop_service');
        currentStatus = newStatus;
        appendLogEntry('info', t('log_service_stopped'), 'SERVICE');
      } else {
        appendLogEntry('info', t('log_service_starting'), 'SERVICE');
        const newStatus = await invoke('start_service');
        currentStatus = newStatus;
        appendLogEntry('info', t('log_service_started'), 'SERVICE');
      }
    } catch (err) {
      appendLogEntry('error', t('log_service_error').replace('{error}', err), 'ERROR');
      showToast(`${t('status_error')}: ${err}`, true);
    } finally {
      isServiceActionPending = false;
      serviceActionPendingMode = null;
      try {
        const finalStatus = await invoke('get_service_status');
        updateStatusUI(finalStatus);
      } catch (_) {
        updateStatusUI(currentStatus);
      }
    }
  });

  elements.btnRuntimeRepair.addEventListener('click', async () => {
    try {
      appendLogEntry('info', t('log_setup_repair_start'), 'SETUP');
      setRuntimeSetupProgress({ phase: 'starting', text: t('runtime_setup_starting'), percent: null });
      await invoke('prepare_asr_runtime');
      setRuntimeSetupProgress({ phase: 'ready', text: t('runtime_setup_ready'), percent: 100 });
      appendLogEntry('info', t('log_setup_repair_done'), 'SETUP');
    } catch (error) {
      appendLogEntry('error', t('log_setup_repair_error').replace('{error}', error), 'SETUP');
      setRuntimeSetupProgress({ phase: 'error', text: String(error), percent: null });
      showToast(`${t('status_error')}: ${error}`, true);
    }
  });

  elements.btnRuntimeCancel.addEventListener('click', async () => {
    try {
      await invoke('cancel_runtime_setup');
    } catch (error) {
      showToast(`${t('status_error')}: ${error}`, true);
    }
  });

  // Save Config Button
  saveGeneralConfig = () => queueConfigSave(async () => {
    await withProcessing(elements.btnSaveConfig, async () => {
      try {
        await style.saveStyle(); // Style edits are manual: they go out with Save, before the general fields
        const updatedConfig = collectFormData();
        let backendConfig = null;
        const result = await persistAndApplyRuntimeConfig({
          before: savedConfig,
          after: updatedConfig,
          isRunning: currentStatus.is_running,
          monitorMode: Boolean(currentStatus.monitor_mode),
          confirmRestart: () => showConfirmModal({
            title: t('modal_title_confirm'),
            message: t('confirm_restart'),
            icon: 'refresh',
          }),
          save: async (config) => {
            backendConfig = await invoke('save_config', { config, base: savedConfig });
          },
          restart: async () => {
            isServiceActionPending = true;
            serviceActionPendingMode = 'starting';
            setServiceButtonLoading('starting');
            try {
              return await invoke('restart_service');
            } finally {
              isServiceActionPending = false;
              serviceActionPendingMode = null;
            }
          },
        });
        if (!result.saved) {
          return;
        }
        adoptSavedConfig(updatedConfig, backendConfig);
        if (result.restarted) {
          updateStatusUI(result.status);
          showToast(t('toast_config_saved_restarted'));
        } else if (result.restartError) {
          updateStatusUI(await invoke('get_service_status'));
          showToast(`${t('toast_config_saved_restart_err')}${result.restartError}`, true);
        } else if (result.deferred) {
          showToast(t('toast_config_saved_deferred'));
        } else {
          showToast(t('toast_config_saved'));
        }
        loadObsOverlayInfo();
        nvidia.refreshGpuStatus();
        updateStatusUI(currentStatus);
      } catch (err) {
        showToast(`${t('status_error')}: ${err}`, true);
      }
    });
  });
  elements.btnSaveConfig.addEventListener('click', () => saveGeneralConfig());

  // Footer Reset: only the active tab, after a confirmation (the whole-config reset_config_defaults is no longer called from the UI)
  elements.btnResetConfig.addEventListener('click', () => resetActiveTab());

  // Export Diagnostics Button
  elements.btnExportDiag.addEventListener('click', async () => {
    await withProcessing(elements.btnExportDiag, async () => {
      try {
        const result = await invoke('export_diagnostics', {});
        showToast(`${t('toast_diag_exported')}${result.path}`);
      } catch (err) {
        showToast(`${t('toast_diag_failed')}${err}`, true);
      }
    });
  });

  // Initialize Custom Titlebar Window Controls
  setupWindowControls();

  // Load initial data
  try {
    const config = await invoke('get_config');
    populateForm(config);
    style.renderStyleTab(config, { force: true });
    await loadProfilePresets();
    await loadAudioDevices();
    await loadObsOverlayInfo();
    setupAllowedConnectionsHandlers();
    await refreshAllowedConnections();

    const status = await invoke('get_service_status');
    updateStatusUI(status);
  } catch (err) {
    console.error('Initialization error:', err);
  }
  logger.bindControls();

  // Wire up Subtitles Stream Feed Controls
  feed.bindControls();

  await logger.loadRecentLogs();

  // Subscribe to Tauri events safely
  try {
    await listen('nvidia_runtime_progress', (event) => {
      const p = event && event.payload;
      if (p) nvidia.handleProgress(p);
    });
    let lastLoggedSetup = { phase: null, text: null, milestone: null };
    await listen('runtime_setup_progress', (event) => {
      if (event && event.payload) {
        setRuntimeSetupProgress(event.payload);
        const { phase, text } = event.payload;
        const cleanText = (text || '').trim(); if (!cleanText) return;
        const percent = event.payload.percent != null && Number.isFinite(event.payload.percent)
          ? Math.max(0, Math.min(100, event.payload.percent))
          : null;
        const isErr = phase === 'error';

        if (phase === 'downloading') {
          const milestone = percent != null ? Math.floor(percent / 25) * 25 : null;
          const phaseChanged = phase !== lastLoggedSetup.phase;
          const textChanged = cleanText !== lastLoggedSetup.text;
          const milestoneCrossed = milestone != null && milestone !== lastLoggedSetup.milestone;

          if (phaseChanged || textChanged || milestoneCrossed) {
            lastLoggedSetup = { phase, text: cleanText, milestone };
            appendLogEntry(isErr ? 'error' : 'info', setupLogLine(phase, cleanText, percent, t), 'SETUP');
          }
        } else {
          if (phase !== lastLoggedSetup.phase || cleanText !== lastLoggedSetup.text) {
            lastLoggedSetup = { phase, text: cleanText, milestone: null };
            appendLogEntry(isErr ? 'error' : 'info', setupLogLine(phase, cleanText, percent, t), 'SETUP');
          }
        }
      }
    });

    let lastLoggedStatus = { is_running: null, asr_state: null, audio_state: null };
    await listen('service_status_changed', (event) => {
      if (event && event.payload) {
        updateStatusUI(event.payload);
        const { is_running, asr_state, audio_state } = event.payload;
        if (!is_running) feed.showFeedPartial('');
        if (
          is_running !== lastLoggedStatus.is_running ||
          asr_state !== lastLoggedStatus.asr_state ||
          audio_state !== lastLoggedStatus.audio_state
        ) {
          lastLoggedStatus = { is_running, asr_state, audio_state };
          const logMsg = statusLogLine(event.payload, t);
          appendLogEntry('info', logMsg, 'STATUS');
        }
      }
    });

    await listen('config_changed', (event) => {
      if (event && event.payload) {
        handleExternalConfigChange(event.payload);
      }
    });

    await listen('update-available', (event) => {
      if (event && event.payload) updater.onUpdateAvailable(event.payload);
    });

    await listen('subtitle_cue', (event) => {
      if (event && event.payload) {
        feed.showFeedPartial('');
        feed.addSubtitleToFeed(event.payload.text, event.payload);
      }
    });
    await listen('subtitle_partial', (event) => {
      if (event && event.payload) feed.showFeedPartial(event.payload.text);
    });
  } catch (err) {
    console.warn('Could not register Tauri event listeners:', err);
  }

  // Wire up In-App Updater controls
  updater.bindControls();
  if (elements.checkUpdatesEnabled) {
    elements.checkUpdatesEnabled.addEventListener('change', async () => {
      await queueConfigSave(async () => {
        const newConfig = collectFormData();
        try {
          const saved = await invoke('save_config', { config: newConfig, base: savedConfig });
          adoptSavedConfig(newConfig, saved);
        } catch (err) {
          console.error('Failed to save update toggle state:', err);
        }
      });
    });
  }

  try {
    const backup = await invoke('take_startup_warning');
    if (backup) showToast(t('toast_config_corrupt_backup').replace('{name}', backup), true);
  } catch (err) {
    console.warn('Could not query startup warning:', err);
  }

  await updater.loadInitialStatus();

  // Heartbeat status poll every 1000ms to guarantee fresh UI status synchronization
  setInterval(async () => {
    try {
      const status = await invoke('get_service_status');
      updateStatusUI(status);
    } catch (_) {}
  }, 1000);
}

function setRuntimeSetupProgress(progress) {
  if (!elements.runtimeSetupProgress || !progress) return;
  const phase = String(progress.phase || 'preparing');
  const text = phase === 'starting_worker' ? t('runtime_setup_worker_starting') : String(progress.text || phase);
  const percent = Number.isFinite(progress.percent) ? Math.max(0, Math.min(100, progress.percent)) : null;
  elements.runtimeSetupProgress.hidden = phase === 'ready';
  elements.runtimeSetupText.textContent = text;
  const isPreparing = ['starting', 'sync', 'publishing', 'starting_worker', 'downloading'].includes(phase);
  const startupFailed = phase === 'error' && !currentStatus.is_running;
  elements.btnRuntimeCancel.hidden = !isPreparing && !startupFailed;
  elements.btnRuntimeRepair.disabled = isPreparing;
  if (percent === null) {
    elements.runtimeSetupMeter.removeAttribute('value');
    elements.runtimeSetupMeter.hidden = false;
    elements.runtimeSetupProgress.removeAttribute('aria-valuenow');
    elements.runtimeSetupProgress.setAttribute('aria-valuetext', text);
  } else {
    elements.runtimeSetupMeter.value = percent;
    elements.runtimeSetupMeter.hidden = false;
    elements.runtimeSetupProgress.setAttribute('aria-valuenow', String(percent));
    elements.runtimeSetupProgress.setAttribute('aria-valuetext', `${Math.round(percent)}%`);
  }
}

// Saves device cuda and asr_backend auto (unless the user chose ort) so the next start really uses the runtime.
function useNvidiaOnNextStart() {
  return queueConfigSave(async () => {
    const next = savedConfig && nvidiaInstallConfig(savedConfig);
    if (!next) return;
    try {
      adoptSavedConfig(next, await invoke('save_config', { config: next, base: savedConfig }));
    } catch (err) {
      showToast(`${t('status_error')}: ${err}`, true);
    }
  });
}
// Start application when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
