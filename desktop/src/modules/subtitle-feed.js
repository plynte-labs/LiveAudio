// SPDX-License-Identifier: MIT

/**
 * Live subtitles feed (stream-chat style): the capped list of cues, the provisional partial line, the per-item
 * action menu, and the read-only WebSocket feed used while another process owns the service (Monitor Mode).
 * Cue text only ever reaches the DOM through textContent. Actions that edit the vocabulary (blacklist, prompt)
 * touch form state, so they are injected by the orchestrator.
 */

import { monitorFeedAction, monitorFeedText } from '../runtime-settings.js';
import { t } from '../i18n.js';
import { copyTextToClipboard, showConfirmModal, showToast } from './modals.js';

const MAX_FEED_ITEMS = 120;

export function createSubtitleFeed({ elements, getStatus, onBlacklistPhrase, onAddPromptTerm }) {
  let lastRenderedCue = { text: '', utterance_id: null, timestamp: 0 };
  let activeFeedMenuContext = null;
  let monitorFeed = null; // { socket, port }

  function startFeedPreview(port) {
    if (monitorFeed && monitorFeed.port === port) return;
    if (monitorFeed) {
      try { monitorFeed.socket.close(); } catch (_) {}
      monitorFeed = null;
    }
    try {
      const feed = { socket: new WebSocket(`ws://127.0.0.1:${port}`), port };
      feed.socket.onmessage = (event) => addSubtitleToFeed(monitorFeedText(event.data));
      feed.socket.onclose = () => {
        if (monitorFeed === feed) {
          monitorFeed = null;
        }
      };
      monitorFeed = feed;
    } catch (err) {
      console.warn('Could not start feed preview WebSocket:', err);
    }
  }

  function stopFeedPreview() {
    if (monitorFeed) {
      try { monitorFeed.socket.close(); } catch (_) {}
      monitorFeed = null;
    }
  }

  function syncMonitorFeed(status) {
    const action = monitorFeedAction(status, monitorFeed ? monitorFeed.port : null);
    if (action === 'keep') return;
    if (monitorFeed) {
      stopFeedPreview();
    }
    if (action !== 'open') return;
    if (status.ws_port) {
      startFeedPreview(status.ws_port);
    }
  }

  function formatTimestamp(timestampMs) {
    const d = timestampMs ? new Date(timestampMs) : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  // Provisional text for the phrase being spoken; lives outside the feed so dedupe never sees it.
  function showFeedPartial(text) {
    const line = elements.feedPartialLine;
    if (!line) return;
    const clean = (text || '').trim();
    line.textContent = clean;
    line.hidden = !clean;
  }

  function addSubtitleToFeed(text, cue = null) {
    if (!elements.subtitlesFeedContainer) return;
    const cleanText = (text || '').trim();
    if (!cleanText) return;

    const now = Date.now();
    const utteranceId = cue?.utterance_id || null;
    if (utteranceId && utteranceId === lastRenderedCue.utterance_id) {
      return;
    }
    if (cleanText === lastRenderedCue.text && (now - lastRenderedCue.timestamp) < 350) {
      return;
    }
    lastRenderedCue = { text: cleanText, utterance_id: utteranceId, timestamp: now };

    if (elements.feedEmptyState) {
      elements.feedEmptyState.hidden = true;
    }

    const container = elements.subtitlesFeedContainer;
    const isScrolledToBottom = (container.scrollHeight - container.scrollTop - container.clientHeight) <= 40;

    const item = document.createElement('div');
    item.className = 'feed-item';
    const timestampMs = cue?.timestamp_ms || Date.now();
    item.dataset.timestamp = String(timestampMs);
    item.dataset.text = cleanText;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'feed-item-time';
    timeSpan.textContent = formatTimestamp(timestampMs);

    const body = document.createElement('div');
    body.className = 'feed-item-body';

    const textSpan = document.createElement('span');
    textSpan.className = 'feed-item-text';
    textSpan.textContent = cleanText;
    body.appendChild(textSpan);

    const menuBtn = document.createElement('button');
    menuBtn.className = 'btn-feed-item-menu';
    menuBtn.type = 'button';
    menuBtn.setAttribute('aria-haspopup', 'true');
    menuBtn.setAttribute('aria-expanded', 'false');
    const menuLabel = t('feed_item_menu_title');
    menuBtn.setAttribute('aria-label', menuLabel);
    menuBtn.title = menuLabel;
    menuBtn.setAttribute('data-i18n-aria-label', 'feed_item_menu_title');
    menuBtn.setAttribute('data-i18n-title', 'feed_item_menu_title');
    menuBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="1.5"></circle><circle cx="12" cy="5" r="1.5"></circle><circle cx="12" cy="19" r="1.5"></circle></svg>`;

    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openFeedActionMenu(cleanText, item, menuBtn);
    });

    item.appendChild(timeSpan);
    item.appendChild(body);
    item.appendChild(menuBtn);

    container.appendChild(item);

    // Circular buffer guard: maintain at most MAX_FEED_ITEMS elements
    const allItems = container.querySelectorAll('.feed-item');
    if (allItems.length > MAX_FEED_ITEMS) {
      const toRemove = allItems.length - MAX_FEED_ITEMS;
      let prunedHeight = 0;
      for (let i = 0; i < toRemove; i++) {
        if (allItems[i]) {
          if (activeFeedMenuContext && activeFeedMenuContext.item === allItems[i]) {
            closeFeedActionMenu();
          }
          if (!isScrolledToBottom) {
            prunedHeight += allItems[i].offsetHeight || 0;
          }
          allItems[i].remove();
        }
      }
      if (!isScrolledToBottom && prunedHeight > 0) {
        container.scrollTop = Math.max(0, container.scrollTop - prunedHeight);
      }
    }

    if (elements.feedCountBadge) {
      elements.feedCountBadge.textContent = String(container.querySelectorAll('.feed-item').length);
    }

    if (isScrolledToBottom) {
      container.scrollTop = container.scrollHeight;
    }
  }

  function openFeedActionMenu(text, itemElement, buttonElement) {
    if (!elements.feedActionMenu) return;

    if (activeFeedMenuContext && activeFeedMenuContext.button === buttonElement && !elements.feedActionMenu.hidden) {
      closeFeedActionMenu();
      return;
    }

    activeFeedMenuContext = {
      text,
      item: itemElement,
      button: buttonElement,
    };

    buttonElement.setAttribute('aria-expanded', 'true');
    elements.feedActionMenu.hidden = false;

    const rect = buttonElement.getBoundingClientRect();
    const menuWidth = elements.feedActionMenu.offsetWidth || 220;
    const menuHeight = elements.feedActionMenu.offsetHeight || 135;
    const margin = 8;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 800;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 600;

    let left = rect.right - menuWidth;
    if (left + menuWidth > viewportWidth - margin) {
      left = viewportWidth - menuWidth - margin;
    }
    if (left < margin) {
      left = Math.max(margin, rect.left);
    }

    let top = rect.bottom + 4;
    if (top + menuHeight > viewportHeight - margin) {
      top = Math.max(margin, rect.top - menuHeight - 4);
    }
    if (top < margin) {
      top = margin;
    }

    elements.feedActionMenu.style.top = `${top}px`;
    elements.feedActionMenu.style.left = `${left}px`;

    const firstBtn = elements.feedActionMenu.querySelector('.feed-menu-btn');
    if (firstBtn) firstBtn.focus();
  }

  function closeFeedActionMenu() {
    if (!elements.feedActionMenu) return;
    elements.feedActionMenu.hidden = true;
    if (activeFeedMenuContext?.button) {
      activeFeedMenuContext.button.setAttribute('aria-expanded', 'false');
      activeFeedMenuContext.button.focus();
    }
    activeFeedMenuContext = null;
  }

  async function handleFeedAction(action) {
    if (!activeFeedMenuContext) return;
    const { text, item } = activeFeedMenuContext;

    if (action === 'blacklist') {
      closeFeedActionMenu();
      await onBlacklistPhrase(text, item);
    } else if (action === 'prompt') {
      closeFeedActionMenu();
      await onAddPromptTerm(text);
    } else if (action === 'copy') {
      closeFeedActionMenu();
      await copyTextToClipboard(text);
    }
  }

  function markFeedItemsBlocked(phrase) {
    if (!elements.subtitlesFeedContainer) return;
    const lowerPhrase = (phrase || '').trim().toLowerCase();
    if (!lowerPhrase) return;
    const items = elements.subtitlesFeedContainer.querySelectorAll('.feed-item');
    items.forEach((item) => {
      const text = (item.dataset.text || '').toLowerCase();
      if (text.includes(lowerPhrase)) {
        item.classList.add('feed-item-blocked');
        const body = item.querySelector('.feed-item-body');
        if (body && !body.querySelector('.feed-item-badge-blocked')) {
          const badge = document.createElement('span');
          badge.className = 'feed-item-badge-blocked';
          badge.setAttribute('data-i18n', 'badge_blocked');
          badge.textContent = t('badge_blocked');
          body.appendChild(badge);
        }
      }
    });
  }

  function clearSubtitleFeed() {
    if (!elements.subtitlesFeedContainer) return;
    closeFeedActionMenu();
    const items = elements.subtitlesFeedContainer.querySelectorAll('.feed-item');
    items.forEach((item) => item.remove());
    if (elements.feedEmptyState) {
      const isLive = isFeedLive(getStatus());
      elements.feedEmptyState.textContent = isLive
        ? (t('feed_listening_live'))
        : t('feed_empty_hint');
      elements.feedEmptyState.hidden = false;
    }
    if (elements.feedCountBadge) {
      elements.feedCountBadge.textContent = '0';
    }
    showToast(t('toast_feed_cleared'));
  }

  function isFeedLive(status) {
    return Boolean(status?.is_running || status?.monitor_mode || (monitorFeed && monitorFeed.socket));
  }

  // Marks the feed card live and keeps the empty-state hint in step with the service status.
  function syncFeedState(status) {
    const live = isFeedLive(status);
    if (elements.cardSubtitlesFeed) {
      elements.cardSubtitlesFeed.classList.toggle('feed-active', live);
    }
    if (elements.feedEmptyState && elements.subtitlesFeedContainer && !elements.subtitlesFeedContainer.querySelector('.feed-item')) {
      elements.feedEmptyState.textContent = live
        ? (t('feed_listening_live'))
        : t('feed_empty_hint');
      elements.feedEmptyState.hidden = false;
    }
  }

  function bindControls() {
    if (elements.btnClearFeed) {
      elements.btnClearFeed.addEventListener('click', async () => {
        const ok = await showConfirmModal({
          title: t('feed_clear_title'),
          message: t('feed_clear_message'),
          confirmText: t('feed_clear_confirm'),
          isDanger: true,
        });
        if (ok) clearSubtitleFeed();
      });
    }

    if (elements.feedActionMenu) {
      elements.feedActionMenu.addEventListener('click', (e) => {
        const btn = e.target.closest('.feed-menu-btn');
        if (btn) {
          const action = btn.dataset.action;
          handleFeedAction(action);
        }
      });
    }

    // Dismiss feed action menu on click outside, escape key, or container scroll
    document.addEventListener('click', (e) => {
      if (!elements.feedActionMenu || elements.feedActionMenu.hidden) return;
      if (!elements.feedActionMenu.contains(e.target) && !e.target.closest('.btn-feed-item-menu')) {
        closeFeedActionMenu();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && elements.feedActionMenu && !elements.feedActionMenu.hidden) {
        closeFeedActionMenu();
      }
    });

    if (elements.feedActionMenu) {
      elements.feedActionMenu.addEventListener('keydown', (e) => {
        const menuButtons = Array.from(elements.feedActionMenu.querySelectorAll('.feed-menu-btn'));
        if (menuButtons.length === 0) return;
        const currentIndex = menuButtons.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const nextIndex = (currentIndex + 1) % menuButtons.length;
          menuButtons[nextIndex]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prevIndex = (currentIndex - 1 + menuButtons.length) % menuButtons.length;
          menuButtons[prevIndex]?.focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          menuButtons[0]?.focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          menuButtons[menuButtons.length - 1]?.focus();
        } else if (e.key === 'Tab') {
          closeFeedActionMenu();
        }
      });
    }

    if (elements.subtitlesFeedContainer) {
      elements.subtitlesFeedContainer.addEventListener('scroll', () => {
        if (elements.feedActionMenu && !elements.feedActionMenu.hidden) {
          closeFeedActionMenu();
        }
      });
    }

    // Auto-dismiss floating menu when window is resized or outer view is scrolled
    window.addEventListener('resize', () => {
      if (elements.feedActionMenu && !elements.feedActionMenu.hidden) {
        closeFeedActionMenu();
      }
    });
    window.addEventListener('scroll', () => {
      if (elements.feedActionMenu && !elements.feedActionMenu.hidden) {
        closeFeedActionMenu();
      }
    }, true);
  }

  return {
    showFeedPartial, addSubtitleToFeed, markFeedItemsBlocked, syncMonitorFeed, syncFeedState, bindControls,
  };
}
