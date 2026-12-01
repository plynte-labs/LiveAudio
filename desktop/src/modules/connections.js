// SPDX-License-Identifier: MIT

/**
 * Allowed loopback connections (Advanced tab): the allowed-port list, the recently blocked origins
 * and the add-port form. Rows are built with textContent only.
 */

import { t } from '../i18n.js';
import { invoke } from './ipc.js';
import { showToast } from './modals.js';

export function createConnections(elements) {
  let currentAllowedConnections = { allowed_ports: [1420], recent_rejected: [] };

  function renderAllowedConnections(data) {
    if (!data) return;
    currentAllowedConnections = data;

    if (elements.allowedPortsList) {
      elements.allowedPortsList.innerHTML = '';
      if (!data.allowed_ports || data.allowed_ports.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'conn-empty';
        empty.textContent = t('empty_allowed_ports');
        elements.allowedPortsList.appendChild(empty);
      } else {
        for (const port of data.allowed_ports) {
          const row = document.createElement('div');
          row.className = 'conn-row';
          row.setAttribute('role', 'listitem');

          const info = document.createElement('div');
          info.className = 'conn-info';

          const portSpan = document.createElement('span');
          portSpan.className = 'conn-origin';
          portSpan.textContent = t('lbl_port_n').replace('{port}', port);
          info.appendChild(portSpan);

          if (port === 1420) {
            const tag = document.createElement('span');
            tag.className = 'conn-meta';
            tag.textContent = '(LiveAudio Dev)';
            info.appendChild(tag);
          }

          const revokeBtn = document.createElement('button');
          revokeBtn.type = 'button';
          revokeBtn.className = 'btn-secondary btn-sm';
          revokeBtn.textContent = t('btn_revoke_port');
          revokeBtn.setAttribute('aria-label', `${t('btn_revoke_port')} ${t('lbl_port_n').replace('{port}', port)}`);
          revokeBtn.addEventListener('click', async () => {
            revokeBtn.disabled = true;
            try {
              const updated = await invoke('revoke_loopback_port', { port });
              renderAllowedConnections(updated);
            } catch (err) {
              showToast(`${t('status_error')}: ${err}`, true);
              revokeBtn.disabled = false;
            }
          });

          row.appendChild(info);
          row.appendChild(revokeBtn);
          elements.allowedPortsList.appendChild(row);
        }
      }
    }

    if (elements.recentBlockedList) {
      elements.recentBlockedList.innerHTML = '';
      if (!data.recent_rejected || data.recent_rejected.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'conn-empty';
        empty.textContent = t('empty_recent_blocked');
        elements.recentBlockedList.appendChild(empty);
      } else {
        for (const entry of data.recent_rejected) {
          const row = document.createElement('div');
          row.className = 'conn-row';
          row.setAttribute('role', 'listitem');

          const info = document.createElement('div');
          info.className = 'conn-info';

          const originSpan = document.createElement('span');
          originSpan.className = 'conn-origin';
          originSpan.textContent = entry.origin;

          const meta = document.createElement('span');
          meta.className = 'conn-meta';
          const timeStr = entry.last_attempt_timestamp_ms
            ? new Date(entry.last_attempt_timestamp_ms).toLocaleTimeString()
            : '';
          meta.textContent = `${entry.count}x · ${timeStr}`;

          info.appendChild(originSpan);
          info.appendChild(meta);
          row.appendChild(info);

          if (entry.port && !data.allowed_ports.includes(entry.port)) {
            const allowBtn = document.createElement('button');
            allowBtn.type = 'button';
            allowBtn.className = 'btn-secondary btn-sm';
            allowBtn.textContent = t('btn_allow_origin');
            allowBtn.setAttribute('aria-label', `${t('btn_allow_origin')} ${t('lbl_port_n').replace('{port}', entry.port)}`);
            allowBtn.addEventListener('click', async () => {
              allowBtn.disabled = true;
              try {
                const updated = await invoke('allow_loopback_port', { port: entry.port });
                renderAllowedConnections(updated);
              } catch (err) {
                showToast(`${t('status_error')}: ${err}`, true);
                allowBtn.disabled = false;
              }
            });
            row.appendChild(allowBtn);
          }

          elements.recentBlockedList.appendChild(row);
        }
      }
    }
  }

  async function refreshAllowedConnections() {
    try {
      const data = await invoke('get_allowed_connections');
      renderAllowedConnections(data);
    } catch (err) {
      console.error('Error refreshing allowed connections:', err);
    }
  }

  function setupAllowedConnectionsHandlers() {
    if (!elements.btnAddAllowedPort || !elements.inputAddAllowedPort) return;

    const handleAdd = async () => {
      if (elements.errorAddAllowedPort) {
        elements.errorAddAllowedPort.textContent = '';
        elements.errorAddAllowedPort.hidden = true;
      }

      const rawVal = elements.inputAddAllowedPort.value.trim();
      if (!rawVal) {
        if (elements.errorAddAllowedPort) {
          elements.errorAddAllowedPort.textContent = t('err_invalid_port');
          elements.errorAddAllowedPort.hidden = false;
        }
        return;
      }

      const port = parseInt(rawVal, 10);
      if (isNaN(port) || port < 1 || port > 65535) {
        if (elements.errorAddAllowedPort) {
          elements.errorAddAllowedPort.textContent = t('err_invalid_port');
          elements.errorAddAllowedPort.hidden = false;
        }
        return;
      }

      if (currentAllowedConnections.allowed_ports && currentAllowedConnections.allowed_ports.includes(port)) {
        if (elements.errorAddAllowedPort) {
          elements.errorAddAllowedPort.textContent = t('err_port_already_allowed');
          elements.errorAddAllowedPort.hidden = false;
        }
        return;
      }

      elements.btnAddAllowedPort.disabled = true;
      try {
        const updated = await invoke('allow_loopback_port', { port });
        elements.inputAddAllowedPort.value = '';
        renderAllowedConnections(updated);
      } catch (err) {
        if (elements.errorAddAllowedPort) {
          elements.errorAddAllowedPort.textContent = String(err);
          elements.errorAddAllowedPort.hidden = false;
        }
      } finally {
        elements.btnAddAllowedPort.disabled = false;
      }
    };

    elements.btnAddAllowedPort.addEventListener('click', handleAdd);
    elements.inputAddAllowedPort.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAdd();
      }
    });
  }

  return { refreshAllowedConnections, setupAllowedConnectionsHandlers };
}
