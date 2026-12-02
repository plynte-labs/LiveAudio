// SPDX-License-Identifier: MIT

/**
 * Shared dialogs and notifications: toasts, the accessible confirm modal, clipboard helpers and the About modal.
 * Everything here reads its own DOM nodes by id, so callers pass only data and callbacks.
 */

import { getLanguage, t } from '../i18n.js';
import { invoke, isTauri } from './ipc.js';

// UI notification
export function showToast(message, type = false) {
  const toast = document.createElement('div');
  const typeClass = type === true || type === 'error'
    ? 'toast-error'
    : type === 'warning'
    ? 'toast-warning'
    : '';
  toast.className = `toast ${typeClass}`.trim();
  toast.textContent = message;
  document.getElementById('toast-container').appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3500);
}

function copyTextFallback(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  const successful = document.execCommand('copy');
  ta.remove();
  if (!successful) throw new Error('execCommand copy failed');
}

export async function copyTextToClipboard(text, toastKey = 'toast_text_copied') {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(trimmed);
    } else {
      copyTextFallback(trimmed);
    }
    showToast(t(toastKey));
  } catch (err) {
    try {
      copyTextFallback(trimmed);
      showToast(t(toastKey));
    } catch (fallbackErr) {
      showToast(`${t('err_copy_failed')}: ${err}`, true);
    }
  }
}

async function openLicenseLink(event) {
  if (!isTauri) return;
  event.preventDefault();
  const url = event.currentTarget.href;
  try {
    await invoke('open_nvidia_license_url', { url });
  } catch (err) {
    showToast(`${t('toast_author_profile_open_failed')}${err}`, true);
  }
}

function licenseLinkLabel(url) {
  if (url.includes('libcublas')) return t('nvidia_license_cublas');
  if (url.includes('cudnn')) return t('nvidia_license_cudnn');
  try { return new URL(url).hostname; } catch (_) { return url; }
}

// About modal: local usage stats and fixed-destination support links
function formatAudioDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return seconds > 0 ? t('about_lt_minute') : '0 min';
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

async function openSupportLink(id) {
  try {
    await invoke('open_support_link', { id });
  } catch (err) {
    showToast(`${t('toast_support_open_failed')}${err}`, true);
  }
}

async function reportProblem() {
  try {
    const environment = await invoke('get_support_environment');
    await copyTextToClipboard(environment, 'about_report_copied');
  } catch (_) { /* the report page still opens without the copied details */ }
  await openSupportLink('issues');
}

/** Wires the About modal (usage stats, focus trap, Escape) and its fixed-destination support links. */
export function setupAboutModal(elements) {
  let returnFocus = null;

  function close() {
    elements.aboutModal.hidden = true;
    document.removeEventListener('keydown', onKeyDown);
    returnFocus?.focus();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const items = [...elements.aboutModal.querySelectorAll('button')];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  async function open() {
    let stats = { audio_seconds: 0, subtitles: 0, sessions: 0, first_used: 0 };
    try {
      stats = await invoke('get_usage_stats') || stats;
    } catch (_) { /* show the empty state */ }
    elements.aboutStatTime.textContent = formatAudioDuration(stats.audio_seconds);
    elements.aboutStatSubtitles.textContent = String(stats.subtitles);
    elements.aboutStatSessions.textContent = String(stats.sessions);
    const used = stats.subtitles > 0 || stats.sessions > 0 || stats.audio_seconds > 0;
    elements.aboutEmpty.hidden = used;
    elements.aboutSince.textContent = used && stats.first_used
      ? t('about_since').replace('{date}', new Date(stats.first_used * 1000).toLocaleDateString(getLanguage()))
      : '';
    returnFocus = document.activeElement;
    elements.aboutModal.hidden = false;
    document.addEventListener('keydown', onKeyDown);
    elements.btnAboutClose.focus();
  }

  elements.btnAbout.addEventListener('click', open);
  elements.btnAboutClose.addEventListener('click', close);
  elements.aboutModal.addEventListener('click', (e) => { if (e.target === elements.aboutModal) close(); });
  elements.btnAboutReport.addEventListener('click', reportProblem);
  elements.btnAboutStar.addEventListener('click', () => openSupportLink('repo'));
  elements.btnAboutSponsor.addEventListener('click', () => openSupportLink('sponsor'));
}

// Confirm-modal icons: whitelisted keys mapped to hardcoded Lucide (ISC) markup. Callers pass keys, never markup.
const MODAL_ICONS = {
  warning: '<svg class="lucide lucide-triangle-alert" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  refresh: '<svg class="lucide lucide-refresh-cw" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
  download: '<svg class="lucide lucide-download" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>',
};

// Accessible Modal Dialog System (replaces window.alert and window.confirm)
export function showConfirmModal({
  title = t('modal_title_confirm'),
  message = '',
  detail = '',
  links = [],
  confirmText = t('modal_confirm'),
  cancelText = t('modal_cancel'),
  isDanger = false,
  icon = 'warning',
} = {}) {
  return new Promise((resolve) => {
    const container = document.getElementById('modal-container');
    const titleEl = document.getElementById('modal-title');
    const msgEl = document.getElementById('modal-message');
    const detailEl = document.getElementById('modal-detail');
    const iconEl = document.getElementById('modal-icon');
    const btnConfirm = document.getElementById('modal-btn-confirm');
    const btnCancel = document.getElementById('modal-btn-cancel');
    const btnClose = document.getElementById('modal-btn-close');

    if (!container || !btnConfirm || !btnCancel) {
      resolve(window.confirm(message));
      return;
    }

    titleEl.textContent = title;
    msgEl.textContent = message;
    if (detail) {
      detailEl.textContent = detail;
      detailEl.hidden = false;
    } else {
      detailEl.hidden = true;
    }
    const linksEl = document.getElementById('modal-links');
    if (linksEl) {
      linksEl.replaceChildren(...links.map((url) => {
        const a = document.createElement('a');
        a.href = url;
        a.textContent = licenseLinkLabel(url);
        a.title = url;
        a.className = 'modal-license-link';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.addEventListener('click', openLicenseLink);
        return a;
      }));
      linksEl.hidden = links.length === 0;
    }
    iconEl.innerHTML = MODAL_ICONS[Object.hasOwn(MODAL_ICONS, icon) ? icon : 'warning'];
    btnConfirm.textContent = confirmText;
    btnCancel.textContent = cancelText;

    if (isDanger) {
      btnConfirm.classList.add('btn-danger');
    } else {
      btnConfirm.classList.remove('btn-danger');
    }

    const cleanup = () => {
      container.hidden = true;
      document.removeEventListener('keydown', onKeyDown);
      btnConfirm.removeEventListener('click', onConfirm);
      btnCancel.removeEventListener('click', onCancel);
      if (btnClose) btnClose.removeEventListener('click', onCancel);
      container.removeEventListener('click', onBackdropClick);
    };

    const onConfirm = () => {
      cleanup();
      resolve(true);
    };

    const onCancel = () => {
      cleanup();
      resolve(false);
    };

    const onBackdropClick = (e) => {
      if (e.target === container) {
        onCancel();
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      }
    };

    btnConfirm.addEventListener('click', onConfirm);
    btnCancel.addEventListener('click', onCancel);
    if (btnClose) btnClose.addEventListener('click', onCancel);
    container.addEventListener('click', onBackdropClick);
    document.addEventListener('keydown', onKeyDown);

    container.hidden = false;
    btnConfirm.focus();
  });
}

