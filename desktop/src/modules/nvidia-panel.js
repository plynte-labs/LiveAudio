// SPDX-License-Identifier: MIT

/**
 * GPU and engine status, and the NVIDIA runtime opt-in card (confirm, install progress, result).
 * The panel owns the GPU status and the install state; the live service status, the hardware-dependent form
 * controls and the post-install config save belong to the orchestrator and are injected.
 */

import { t } from '../i18n.js';
import { engineKind, gpuReasonKey, isParakeetModel, nvidiaCardView, nvidiaOfferVisible } from '../runtime-settings.js';
import { invoke } from './ipc.js';
import { showConfirmModal, showToast } from './modals.js';

const NVIDIA_DISMISS_KEY = 'liveaudio.nvidiaOfferDismissed';
const NVIDIA_RESULT_TITLE = { success: 'nvidia_card_success_title', cancelled: 'nvidia_install_cancelled', error: 'nvidia_card_error_title' };

/**
 * `onGpuStatus(status)` runs after each successful refresh (the orchestrator adapts CPU-thread and device controls),
 * `onInstalled()` after a runtime install succeeds (saves the config for the next start) and `onRestarted(status)`
 * after the service restarted to use the runtime.
 */
export function createNvidiaPanel({ elements, getStatus, onGpuStatus, onInstalled, onRestarted }) {
  let gpuStatus = null;
  let nvidiaCardState = 'idle'; // idle | installing | success | cancelled | error
  let nvidiaCancelRequested = false;
  let nvidiaErrorMessage = '';

  function nvidiaOfferDismissed() {
    try { return localStorage.getItem(NVIDIA_DISMISS_KEY) === '1'; } catch (_) { return false; }
  }

  function backendLabel(kind) {
    return t(kind === 'ct2_cuda' ? 'opt_asr_backend_ct2' : 'opt_asr_backend_ort');
  }

  function renderGpuStatus() {
    renderEngineSummary();
    renderNvidiaCard();
    renderEngineDetails();
  }

  function renderEngineSummary() {
    const live = getStatus();
    const running = Boolean(live?.is_running);
    const parakeet = isParakeetModel(elements.selectModelSize.value);
    const kind = !running && elements.selectComputeDevice?.value === 'cpu' ? 'cpu' : engineKind(gpuStatus, live);
    const reason = running && live.backend_reason ? live.backend_reason : gpuStatus?.reason;
    elements.enginePill.className = running ? 'pill state-listening' : 'pill state-stopped';
    elements.engineStatusText.textContent = kind ? `${t(running ? 'engine_using' : 'engine_will_use')}${t(`engine_name_${kind}`)}` : '';
    elements.engineStatusReason.textContent = reason && !parakeet ? t(gpuReasonKey(reason)) : '';
    elements.btnNvidiaAdvanced.hidden = parakeet || !nvidiaOfferVisible(gpuStatus, false);
  }

  function renderEngineDetails() {
    const status = gpuStatus;
    const lines = [];
    if (status) {
      const names = status.adapters.map((a) => `${a.name} (${a.dedicated_vram_mb} MB VRAM)`).join(', ');
      lines.push(status.adapters.length ? `${t('gpu_status_adapters')}${names}` : t('gpu_status_none'));
      const v = status.cuda_driver_version;
      lines.push(v ? `${t('gpu_status_driver')}${Math.floor(v / 1000)}.${Math.floor((v % 1000) / 10)}` : t('gpu_status_driver_none'));
      lines.push(t(status.nvidia_runtime.installed ? 'gpu_status_runtime_installed' : 'gpu_status_runtime_missing'));
      if (!status.nvidia_runtime.installed && status.nvidia_runtime.missing.length) {
        lines.push(`${t('gpu_status_missing_files')}${status.nvidia_runtime.missing.join(', ')}`);
      }
      lines.push(`${t('gpu_status_selected')}${backendLabel(status.selected_backend)}`);
    }
    if (getStatus()?.is_running && getStatus().active_backend) {
      lines.push(`${t('gpu_status_active')}${backendLabel(getStatus().active_backend)}`);
    }
    elements.gpuStatusText.textContent = lines.join('\n');
  }

  function renderNvidiaCard() {
    const state = nvidiaCardView(gpuStatus, getStatus(), nvidiaCardState);
    const offer = nvidiaOfferVisible(gpuStatus, nvidiaOfferDismissed());
    const running = Boolean(getStatus()?.is_running);
    const finished = state === 'success' || state === 'cancelled' || state === 'error';
    elements.cardNvidiaRuntime.hidden = state === 'idle' && !offer;
    elements.nvidiaOffer.hidden = state !== 'idle' || !offer;
    elements.nvidiaGpuName.textContent = gpuStatus?.adapters?.find((a) => a.vendor === 'nvidia')?.name || '';
    elements.nvidiaInstallProgress.hidden = state !== 'installing';
    elements.nvidiaResult.hidden = !finished;
    elements.nvidiaResultTitle.textContent = finished ? t(NVIDIA_RESULT_TITLE[state]) : '';
    elements.nvidiaResultText.textContent = nvidiaResultText(state, running);
    elements.nvidiaErrorDetails.hidden = state !== 'error';
    elements.nvidiaErrorText.textContent = nvidiaErrorMessage;
    elements.btnNvidiaRestart.hidden = !(state === 'success' && running);
    elements.btnNvidiaRetry.hidden = state !== 'error' && state !== 'cancelled';
  }

  function nvidiaResultText(state, running) {
    if (state === 'success') return t(running ? 'nvidia_card_success_restart' : 'nvidia_card_success_next');
    if (state !== 'error') return '';
    return t(nvidiaErrorMessage.includes('worker_not_published') ? 'nvidia_card_unavailable' : 'nvidia_card_error_hint');
  }

  function nvidiaProgressText(p) {
    if (p.phase !== 'downloading' || !p.total_bytes) return t('nvidia_card_installing');
    const mb = (bytes) => Math.round((bytes || 0) / 1048576);
    return t('nvidia_progress_detail')
      .replace('{percent}', Math.round(p.percent || 0))
      .replace('{done}', mb(p.downloaded_bytes))
      .replace('{total}', mb(p.total_bytes));
  }

  async function refreshGpuStatus() {
    try {
      gpuStatus = await invoke('get_gpu_backend_status');
      onGpuStatus(gpuStatus);
    } catch (_) {
      gpuStatus = null;
    }
    renderGpuStatus();
  }

  async function startNvidiaInstall() {
    if (nvidiaCardState === 'installing' || !gpuStatus) return;
    const accepted = await showConfirmModal({
      title: t('nvidia_confirm_title'),
      message: t('nvidia_confirm_message'),
      detail: gpuStatus.license_urls.length ? t('nvidia_licenses_label') : '',
      links: gpuStatus.license_urls,
      confirmText: t('nvidia_confirm_accept'),
      icon: 'download',
    });
    if (!accepted) return;
    nvidiaCardState = 'installing';
    nvidiaCancelRequested = false;
    elements.nvidiaInstallMeter.value = 0;
    elements.nvidiaInstallDetail.textContent = t('nvidia_card_installing');
    renderGpuStatus();
    try {
      await invoke('install_nvidia_runtime');
      nvidiaCardState = 'success';
      await onInstalled();
    } catch (err) {
      nvidiaErrorMessage = String(err);
      nvidiaCardState = nvidiaCancelRequested ? 'cancelled' : 'error';
    } finally {
      await refreshGpuStatus();
    }
  }

  async function restartServiceAfterNvidia() {
    try {
      const status = await invoke('restart_service');
      nvidiaCardState = 'idle';
      onRestarted(status);
    } catch (err) {
      showToast(`${t('status_error')}: ${err}`, true);
    }
  }

  // The backend's `nvidia_runtime_progress` event: text and meter of the install card.
  function handleProgress(p) {
    elements.nvidiaInstallDetail.textContent = nvidiaProgressText(p);
    if (Number.isFinite(p.percent)) elements.nvidiaInstallMeter.value = Math.max(0, Math.min(100, p.percent));
    else elements.nvidiaInstallMeter.removeAttribute('value');
  }

  function bindControls() {
    elements.btnNvidiaEnable.addEventListener('click', startNvidiaInstall);
    elements.btnNvidiaRetry.addEventListener('click', startNvidiaInstall);
    elements.btnNvidiaRestart.addEventListener('click', restartServiceAfterNvidia);
    elements.btnNvidiaAdvanced.addEventListener('click', () => {
      elements.tabSetupTab.click();
      startNvidiaInstall();
    });
    elements.btnNvidiaDismiss.addEventListener('click', () => {
      try { localStorage.setItem(NVIDIA_DISMISS_KEY, '1'); } catch (_) { /* storage unavailable */ }
      renderGpuStatus();
    });
    elements.btnNvidiaCancel.addEventListener('click', async () => {
      nvidiaCancelRequested = true;
      try { await invoke('cancel_nvidia_runtime_install'); } catch (_) { /* install already finished */ }
    });
  }

  return {
    renderGpuStatus, renderEngineSummary, refreshGpuStatus, handleProgress, bindControls,
    getGpuStatus: () => gpuStatus,
    isInstalling: () => nvidiaCardState === 'installing',
  };
}
