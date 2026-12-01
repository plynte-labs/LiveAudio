// SPDX-License-Identifier: MIT

/**
 * Event log console: a bounded list of log lines, collapse toggle, clear (with confirmation) and copy.
 * All text goes through textContent; messages are never parsed as markup.
 */

import { t } from '../i18n.js';
import { invoke } from './ipc.js';
import { showConfirmModal, showToast } from './modals.js';

const MAX_LOG_ENTRIES = 300;

export function createLogger(elements) {
  let isLoggerCollapsed = true;

  function appendLogEntry(level, message, source = '') {
    if (!elements.loggerConsole) return;

    const now = new Date();
    const timeStr = [
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
      String(now.getSeconds()).padStart(2, '0'),
    ].join(':');

    const line = document.createElement('div');
    line.className = `log-line log-${level.toLowerCase()}`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-timestamp';
    timeSpan.textContent = timeStr;

    const tagSpan = document.createElement('span');
    tagSpan.className = `log-tag tag-${level.toLowerCase()}`;
    tagSpan.textContent = source || level.toUpperCase();

    const msgSpan = document.createElement('span');
    msgSpan.className = 'log-msg';
    msgSpan.textContent = message;

    line.appendChild(timeSpan);
    line.appendChild(tagSpan);
    line.appendChild(msgSpan);

    elements.loggerConsole.appendChild(line);

    while (elements.loggerConsole.children.length > MAX_LOG_ENTRIES) {
      elements.loggerConsole.removeChild(elements.loggerConsole.firstChild);
    }

    if (elements.loggerCountBadge) {
      elements.loggerCountBadge.textContent = String(elements.loggerConsole.children.length);
    }

    elements.loggerConsole.scrollTop = elements.loggerConsole.scrollHeight;
  }

  function clearLogs() {
    if (!elements.loggerConsole) return;
    elements.loggerConsole.innerHTML = '';
    if (elements.loggerCountBadge) elements.loggerCountBadge.textContent = '0';
  }

  async function copyLogs() {
    if (!elements.loggerConsole) return;
    const lines = Array.from(elements.loggerConsole.querySelectorAll('.log-line')).map((el) => {
      const time = el.querySelector('.log-timestamp')?.textContent || '';
      const tag = el.querySelector('.log-tag')?.textContent || '';
      const msg = el.querySelector('.log-msg')?.textContent || '';
      return `[${time}] [${tag}] ${msg}`;
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast(t('toast_logs_copied'));
    } catch (err) {
      showToast(`${t('status_error')}: ${err}`, true);
    }
  }


  function syncLoggerToggleTitle() {
    const key = isLoggerCollapsed ? 'title_logger_show' : 'title_logger_hide';
    elements.btnToggleLogger.title = t(key);
    elements.btnToggleLogger.setAttribute('data-i18n-title', key);
  }

  function toggleLoggerCollapse() {
    isLoggerCollapsed = !isLoggerCollapsed;
    if (elements.loggerCard) {
      elements.loggerCard.classList.toggle('collapsed', isLoggerCollapsed);
    }
    if (elements.loggerConsole) {
      elements.loggerConsole.hidden = isLoggerCollapsed;
    }
    if (elements.btnToggleLogger) {
      const key = isLoggerCollapsed ? 'btn_toggle_logger_show' : 'btn_toggle_logger_hide';
      elements.btnToggleLogger.textContent = t(key);
      elements.btnToggleLogger.setAttribute('data-i18n', key);
      syncLoggerToggleTitle();
      elements.btnToggleLogger.setAttribute('aria-expanded', String(!isLoggerCollapsed));
    }
  }

  function bindControls() {
    if (elements.btnToggleLogger) {
      elements.btnToggleLogger.addEventListener('click', toggleLoggerCollapse);
    }
    if (elements.btnClearLogs) {
      elements.btnClearLogs.addEventListener('click', async () => {
        const ok = await showConfirmModal({
          title: t('logs_clear_title'),
          message: t('logs_clear_message'),
          confirmText: t('logs_clear_confirm'),
          isDanger: true,
        });
        if (ok) clearLogs();
      });
    }
    if (elements.btnCopyLogs) {
      elements.btnCopyLogs.addEventListener('click', copyLogs);
    }
  }

  // Seeds the console with the backend's recent ERROR/WARN lines (ANSI colors stripped).
  async function loadRecentLogs() {
    try {
      const recentLogs = await invoke('get_recent_logs', { maxLines: 40 });
      if (elements.loggerConsole) elements.loggerConsole.innerHTML = '';
      appendLogEntry('info', t('log_events_ready'), 'SYSTEM');
      if (Array.isArray(recentLogs)) {
        for (const line of recentLogs) {
          const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
          if (!clean) continue;
          if (/ERROR/i.test(clean)) {
            appendLogEntry('error', clean, 'BOOT');
          } else if (/WARN/i.test(clean)) {
            appendLogEntry('warn', clean, 'BOOT');
          }
        }
      }
    } catch (_) {
      appendLogEntry('info', t('log_events_ready'), 'SYSTEM');
    }
  }

  return { appendLogEntry, syncLoggerToggleTitle, bindControls, loadRecentLogs };
}
