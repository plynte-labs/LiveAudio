// SPDX-License-Identifier: MIT

/**
 * In-app updater: update badge and release notes, manual check, install now / on close.
 * The pending update and the install-on-close flag live here; the live service status is injected.
 */

import { t } from '../i18n.js';
import { invoke } from './ipc.js';
import { showToast } from './modals.js';

export function createUpdater({ elements, getStatus }) {
  let availableUpdate = null;
  let installOnCloseArmed = false;
  let updateStatusClearTimer = null;

  function isStreamBusy(status = getStatus()) {
    if (!status) return false;
    return Boolean(
      status.is_running
      || (status.ws_clients && status.ws_clients > 0)
      || status.monitor_mode
      || status.foreign_service_pid
      || (status.asr_state && status.asr_state !== 'stopped')
    );
  }

  function syncUpdaterUI() {
    const busy = isStreamBusy(getStatus());
    const hasUpdate = Boolean(availableUpdate && availableUpdate.version);

    if (elements.badgeHeaderUpdate) {
      if (hasUpdate && !busy) {
        elements.badgeHeaderUpdate.hidden = false;
        if (elements.badgeHeaderUpdateText) {
          elements.badgeHeaderUpdateText.textContent = t('update_pill').replace('{version}', availableUpdate.version);
        }
      } else {
        elements.badgeHeaderUpdate.hidden = true;
      }
    }

    if (elements.cardReleaseNotes) {
      elements.cardReleaseNotes.hidden = !hasUpdate;
    }

    if (elements.btnInstallNow) {
      elements.btnInstallNow.disabled = busy || !hasUpdate;
    }
    if (elements.statusUpdateBusy) {
      elements.statusUpdateBusy.hidden = !hasUpdate || !busy;
    }

    if (elements.btnInstallOnClose) {
      elements.btnInstallOnClose.setAttribute('aria-pressed', String(installOnCloseArmed));
      elements.btnInstallOnClose.classList.toggle('active', installOnCloseArmed);
    }
  }

  function renderReleaseNotes(update) {
    if (!elements.cardReleaseNotes) return;
    if (!update || !update.version) {
      elements.cardReleaseNotes.hidden = true;
      return;
    }

    if (elements.updateAvailableTitle) {
      elements.updateAvailableTitle.textContent = t('status_update_available').replace('{version}', update.version);
    }

    if (elements.updateReleaseNotes) {
      const notes = (update.notes || '').trim();
      elements.updateReleaseNotes.textContent = notes || t('update_no_release_notes');
    }

    syncUpdaterUI();
  }

  async function checkForUpdatesManual() {
    if (elements.btnCheckNow) elements.btnCheckNow.disabled = true;
    if (elements.updaterStatus) {
      elements.updaterStatus.textContent = t('status_checking_updates');
      elements.updaterStatus.className = 'updater-status-text status-checking';
    }
    clearTimeout(updateStatusClearTimer);

    try {
      const update = await invoke('check_for_updates', { force: true });
      if (update && update.version) {
        availableUpdate = update;
        if (elements.updaterStatus) {
          elements.updaterStatus.textContent = t('status_update_available').replace('{version}', update.version);
          elements.updaterStatus.className = 'updater-status-text status-available';
        }
        renderReleaseNotes(update);
      } else {
        availableUpdate = null;
        if (elements.updaterStatus) {
          elements.updaterStatus.textContent = t('status_up_to_date');
          elements.updaterStatus.className = 'updater-status-text status-uptodate';
        }
        if (elements.cardReleaseNotes) elements.cardReleaseNotes.hidden = true;
      }
    } catch (err) {
      console.error('Update check failed:', err);
      if (elements.updaterStatus) {
        const errMsg = String(err?.message ?? err ?? '');
        const isLinuxDebNotice = /AppImage|\.deb/i.test(errMsg);
        elements.updaterStatus.textContent = t(isLinuxDebNotice ? 'err_update_linux_deb' : 'err_update_offline');
        elements.updaterStatus.className = 'updater-status-text status-error';
      }
    } finally {
      if (elements.btnCheckNow) elements.btnCheckNow.disabled = false;
      syncUpdaterUI();
      updateStatusClearTimer = setTimeout(() => {
        if (elements.updaterStatus && !availableUpdate) {
          elements.updaterStatus.textContent = '';
          elements.updaterStatus.className = 'updater-status-text';
        }
      }, 8000);
    }
  }

  async function installUpdateNow() {
    if (isStreamBusy(getStatus())) {
      showToast(t('status_update_deferred_busy'), true);
      return;
    }
    if (elements.btnInstallNow) elements.btnInstallNow.disabled = true;
    if (elements.btnCheckNow) elements.btnCheckNow.disabled = true;
    try {
      await invoke('install_update_now');
    } catch (err) {
      console.error('Failed to install update:', err);
      showToast(`${t('status_error')}: ${err}`, true);
    } finally {
      syncUpdaterUI();
    }
  }

  async function toggleInstallOnClose() {
    const nextState = !installOnCloseArmed;
    try {
      await invoke('set_install_on_close', { enabled: nextState });
      installOnCloseArmed = nextState;
      if (elements.btnInstallOnClose) {
        elements.btnInstallOnClose.setAttribute('aria-pressed', String(installOnCloseArmed));
        elements.btnInstallOnClose.classList.toggle('active', installOnCloseArmed);
      }
    } catch (err) {
      console.error('Failed to set install on close:', err);
      showToast(`${t('status_error')}: ${err}`, true);
    }
  }

  // Shows "update available" in the status line unless it already says something.
  function announceAvailableUpdate() {
    if (elements.updaterStatus && !elements.updaterStatus.textContent) {
      elements.updaterStatus.textContent = t('status_update_available').replace('{version}', availableUpdate.version);
      elements.updaterStatus.className = 'updater-status-text status-available';
    }
  }

  // The backend announced an update (the `update-available` event).
  function onUpdateAvailable(update) {
    availableUpdate = update;
    renderReleaseNotes(availableUpdate);
    announceAvailableUpdate();
    syncUpdaterUI();
  }

  // Reads the backend's updater state at startup: the install-on-close flag and any pending update.
  async function loadInitialStatus() {
    try {
      const updaterStatus = await invoke('get_updater_status');
      if (updaterStatus) {
        installOnCloseArmed = Boolean(updaterStatus.install_on_close);
        if (elements.btnInstallOnClose) {
          elements.btnInstallOnClose.setAttribute('aria-pressed', String(installOnCloseArmed));
          elements.btnInstallOnClose.classList.toggle('active', installOnCloseArmed);
        }
        if (updaterStatus.available_update) {
          availableUpdate = updaterStatus.available_update;
          renderReleaseNotes(availableUpdate);
          announceAvailableUpdate();
        }
        syncUpdaterUI();
      }
    } catch (err) {
      console.warn('Could not query updater status on init:', err);
    }
  }

  function bindControls() {
    if (elements.btnCheckNow) {
      elements.btnCheckNow.addEventListener('click', checkForUpdatesManual);
    }
    if (elements.btnInstallNow) {
      elements.btnInstallNow.addEventListener('click', installUpdateNow);
    }
    if (elements.btnInstallOnClose) {
      elements.btnInstallOnClose.addEventListener('click', toggleInstallOnClose);
    }
    if (elements.badgeHeaderUpdate) {
      elements.badgeHeaderUpdate.addEventListener('click', () => {
        const advTabBtn = document.getElementById('tab-advanced-tab');
        if (advTabBtn) {
          advTabBtn.click();
          if (elements.groupUpdates) {
            elements.groupUpdates.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
      });
    }
  }

  return { syncUpdaterUI, onUpdateAvailable, loadInitialStatus, bindControls };
}
