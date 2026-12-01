# Ribbon stack order (issue #40)

## Objective
Let the user choose the Ribbon stacking direction: newest line on top (current) or newest line below (book reading order), and make the saved display settings actually reach the OBS overlay.

## Problem / why
- Issue #40: in Ribbon mode new subtitles appear above old ones; reporter wants an option for newest below.
- Pre-existing gap: `subtitle_display_mode` and `subtitle_ribbon_max_lines` are saved in config but never reach the overlay. The overlay only reads `?mode=`/`?lines=` from its URL, and the app-generated URL is `/overlay?port=N` (`desktop/src-tauri/src/commands.rs` `obs_overlay_url`). The config->overlay hint was deferred when Ribbon was designed and never built.

## Decision (user, 2026-11-28)
Wire display settings over WebSocket: a new `display` wire message `{type:"display", mode, ribbon_max_lines, ribbon_order}`, stored server-side and sent to late-joining clients like the theme. URL params stay as explicit overrides.

## Scope
- Config: `subtitle_ribbon_order` = `newest_top` (default, current behavior) | `newest_bottom`; normalize + patch allowlist + docs.
- Network: display wire message, stored + late-join replay, mirroring the theme path.
- Desktop/CLI: broadcast display settings on server start and on config change (mirror theme broadcast / `push_theme_if_changed`).
- Overlay: handle `display` message (mode, lines, order); `?order=` URL override; newest-bottom = `flex-direction: column`.
- UI: radio pair under Subtitles > Display Mode, shown only for ribbon/adaptive; i18n es/en; types.d.ts.

## Constraints
- Default keeps today's behavior (newest on top).
- URL params, when present, win over the WS message (explicit per-source override).
- No commits without user approval (project rule). Never commit `desktop/src-tauri/gen/schemas/*`.
- TDD: strict (global session config). Runners: `cargo test --workspace --locked`, `cargo clippy --workspace --all-targets`, `node --test tests-js/*.mjs`, `node desktop/test_frontend.js`.

## Tasks
- [x] T1 Config field `subtitle_ribbon_order` + normalize + patch + tests + docs/MCP.md
- [x] T2 Network `display` wire message with late-join storage + tests
- [x] T3 Desktop + CLI broadcast on start and on change + tests
- [x] T4 Overlay handles `display` message and `?order=`; CSS direction toggle + JS tests
- [x] T5 Desktop UI radio pair + i18n + types + frontend tests

Route: delegated direct (writer trigger: 2+ non-trivial files across Rust and JS).

## Acceptance criteria
- Choosing "newest below" in the app and saving changes an already-open OBS overlay without changing its URL.
- Changing Display Mode / Ribbon Lines in the app now also affects the overlay.
- A client connecting after the change receives the current display settings.
- Invalid `subtitle_ribbon_order` normalizes to `newest_top`.
- All four test commands pass; clippy clean.

## Progress / evidence
- T1 RED: config tests failed to compile (no `subtitle_ribbon_order`); GREEN: core config tests 78 pass (+ patch test `ribbon_order_is_patchable_and_validated`). Key also added to MCP style keys (like display mode).
- T2 RED: `display_late_join.rs` unresolved `DisplayWireMessage`/`broadcast_display`; GREEN: 3 new network tests pass (wire shape, late-join order hello > theme > display > cues, live).
- T3 RED: 2 config_sync tests failed (no broadcast); GREEN: desktop 124 tests pass. `push_theme_if_changed` now takes previous/current config and also detects display changes; CLI sends display after theme at start.
- T4 RED: 4 new overlay tests failed; GREEN: tests-js 175 pass; preview CSS sync check rc=0. `?mode/?lines/?order` win over the `display` message.
- T5 RED: 5 frontend assertions failed; GREEN: desktop/test_frontend.js 989 pass.
- Verification: cargo test --workspace --locked ok; cargo clippy --workspace --all-targets ok (only pre-existing unused-dependency warnings); node --test tests-js/*.mjs 175/0; node desktop/test_frontend.js 989/0; sync_overlay_preview_css --check rc=0.
- Deviations: order control is a select (matches the display-mode select and test harness), always visible with a hint (no show/hide logic).

- T6 (user request after manual check, 2026-11-28; ribbon order confirmed working in the app): removed the Live Subtitles Feed "Test" button (markup, handler, browser mock, i18n) and added a danger confirmation before "Clear". Route: inline. RED 4 failing frontend assertions; GREEN test_frontend 987/0, tests-js 175/0. Backend `send_test_subtitle` command left in place (now unused by the UI).

- T7 RED: frontend assertion that `send_test_subtitle`/`test_subtitle_wire_message` are gone failed; GREEN: command, registration, 2 Rust tests and the helper removed (SubtitleCueDto kept, still used by the pipeline; unused `SubtitleWireMessage` import dropped); no capabilities/permissions referenced it; clippy clean.
- T8 RED: 5 frontend assertions failed; GREEN: Ribbon Order stays visible, disabled unless Display Mode is Ribbon, tooltip (`title_ribbon_order_disabled` es/en) on the select and its row `#group-ribbon-order`, re-applied on display-mode change, populateForm, reset and language change; value still saved. Hint no longer mentions Adaptive.
- T9/T10 RED: clear-logs confirmation and logger title assertions failed; GREEN: `logs_clear_*` danger confirm; `title_logger_show/hide/clear/copy` keys with `data-i18n-title`; toggle title follows Show/Hide state and language.
- T11 RED: dead-code and key assertions failed; GREEN: `btn_restore` "Restaurar", plain `btn_maximize`; removed `subtitleClearTimeout`, `renderSubtitle`, `escapeHtml`, `feedPreviewAutoStarted`; `opt_default_suffix` and `toast_suggestion_loaded` ({lang}) keys. `startsWith('Descargando')` untouched.
- T14 RED: `fresh_default_matches_the_parakeet_recommended_preset_and_existing_profiles_stay` and `profile_presets_match_expected_values` failed, 8 frontend assertions failed; GREEN: preset first in `profile_presets()`, mock, select option, PROFILE_I18N, populateForm fallback; `default_selected_profile_id` = `parakeet_recommended`, `default_model_size` = Parakeet (VALID_MODELS[4]), advancedDefaults aligned; existing `balanced` config stays `balanced`. asr_backend default `auto` is fine: Parakeet forces ORT. docs/MCP.md lists no profile ids (selected_profile_id is app-managed): no change. One gpu_status test now pins `small` explicitly.
- T7-T14 verification: node test_frontend 1018/0; tests-js 175/0; cargo clippy 0 errors. cargo test: 2 failures NOT from this work, caused by an uncommitted rename of `VALID_MODELS` labels to English in config/mod.rs (`parakeet_model_survives_normalization`, `test_config_normalization_preserves_valid_fields`).

## Pending tasks (user, 2026-11-28; next session)
- [x] T7 Remove the now-unused backend `send_test_subtitle` Tauri command (`desktop/src-tauri/src/commands.rs` ~2973-3020, registration in `lib.rs:99`) and its Rust tests (`desktop/src-tauri/src/tests.rs` `test_subtitle_cue_dto_serialization`, `test_subtitle_cue_broadcasts_as_live_wire_message`; check `SubtitleCueDto` / `test_subtitle_wire_message` for other users before deleting).
- [x] T8 Ribbon Order control stays visible but is disabled unless Display Mode is Ribbon (user decision 2026-12-01: do not hide it, to avoid confusion); when disabled, an i18n tooltip explains how to enable it (select Ribbon in Display Mode).
- [x] T9 Event log "Clear" button (`btn-clear-logs`) asks for confirmation, same danger modal as the feed clear (T6).
- [x] T10 Event log button hover text is not i18n: `btn-toggle-logger`, `btn-clear-logs`, `btn-copy-logs` (`desktop/src/index.html:749-751`) have hardcoded Spanish `title` and no `data-i18n-title`; add keys in es/en, and make sure the toggle's title follows its Show/Hide state.

Note: the Live Subtitles Feed is not affected by `subtitle_ribbon_order`; it is app-only (newest appended at the bottom, chat style) and the setting only reaches the OBS overlay.

- T14 fix (2026-12-01): a manual rename of `VALID_MODELS` (stored config values) broke 2 Rust tests and would have reset existing users' model to the default. Restored the original stored values; the new wording moved to display-only `opt_model_*` i18n labels (es/en). cargo test all ok; test_frontend 1018/0; tests-js 175/0.

## UI follow-ups (user, 2026-12-01, after manual check)
- [x] T15 Engine and performance card: Model and Compute fields sit side by side and overflow horizontally on small windows; stack them in a single column.
- [x] T16 Move the VAD status pill into the header Details menu.
- [x] T17 Redesign the Details menu: no truncated/clipped pill text (e.g. "Configured: parakeet | CPU | System Default" cut off), readable layout, and the "Configurado:" prefix must be i18n (shows Spanish in the English UI).
Route: delegated direct (html + css + js + i18n + tests).

- T15-T17 RED: 16 frontend assertions failed (VAD row in Details, status-model/device/input rows, i18n keys, details width/wrap CSS, engine form-row stack, select max-width); GREEN: test_frontend 992/0, tests-js 161/0. Details menu is now a label/value list: WebSocket ("8765 · N clients"), VAD, Model, Device, Audio input; values wrap (overflow-wrap:anywhere), min-width 240px, max-width calc(100vw - 24px), anchored to the header (right:12px) so it never leaves the window. The "Configurado:/Activo:" prefix is removed (hardcoded Spanish); `hardwareStatusParts` added, `hardwareStatusLabel` kept without prefix (device row title). `#pill-hw` and `title_pill_hw` removed. Engine card: `#card-adv-engine .form-row` single column; `.form-row` uses minmax(0,1fr), `.form-group{min-width:0}`, `select.form-control{width/max-width:100%}`. Headless Edge (CDP, static server, browser mock) at 500/690/1280px: documentElement.scrollWidth == clientWidth, no Advanced element past the right edge, Details menu inside the viewport. Not verified: real Tauri window.

Source notes: `desktop/src/modules/READAGENT.md` (local only, excluded via `.git/info/exclude`, never commit).
- [x] T11 Small cleanups: `btn_restore` es value capitalized ("Restaurar") and `btn_maximize` labels become plain Maximize; remove dead code (`subtitleClearTimeout`, `renderSubtitle`, `escapeHtml`, write-only `feedPreviewAutoStarted`); replace hardcoded `'Predeterminado'/'Default'` and `'Sugerencia cargada'` ternaries with i18n keys.
- [x] T12 Modularize `desktop/src/app.js` (3349 lines) into ES modules under `desktop/src/modules/` (ipc, modals, logger, subtitle-feed, style-panel, nvidia-panel, updater, connections) with light dependency injection; behavior unchanged.
- [x] T13 Adapt/prune `desktop/test_frontend.js` and `tests-js/`: keep contract, pure-logic and behavior tests; drop or rewrite regex assertions coupled to the monolith's source text.
Out of scope unless the user asks: `parakeet_recommended` preset / default profile change (READAGENT Outcome 2, touches Rust defaults).

- [x] T14 Add CPU-first `parakeet_recommended` profile preset (first in list) and make it the default for new installs (user approved 2026-12-01).

## T12-T13 evidence (2026-12-01, route: delegated direct; one writer, trigger: 2+ non-trivial files and mapping of a 3360-line file)
- T12 module map (desktop/src/modules/, light DI via factories; no circular imports; modules import only ipc.js, modals.js, i18n.js, runtime-settings.js, subtitle-style.js): ipc.js 247 (isTauri/invoke/listen/mockInvoke), modals.js 268 (showConfirmModal + MODAL_ICONS whitelist, showToast, clipboard helpers, About modal, reportProblem), logger.js 148, subtitle-feed.js 386 (feed, partial line, item menu keyboard, Monitor Mode WebSocket feed), style-panel.js 386 (Style tab, presets, preview, debounced save, dirty state), nvidia-panel.js 185 (GPU/engine status, install card), updater.js 218, connections.js 195. app.js 3360 -> 1529 lines (orchestrator: elements, form populate/collect, init/event wiring, status UI, close guard, CPU threads, queueConfigSave).
- Kept in app.js on purpose (tight form-state coupling): addPhraseToBlacklist/addTermToInitialPrompt (drafts, currentAsrLang, collectFormData, adoptSavedConfig), the check-updates toggle save, updateStatusUI, setRuntimeSetupProgress, CPU-thread/hardware controls, populate/collect. Placeholder files: none left unused.
- Packaging: index.html loads app.js as type=module; tauri.conf.json frontendDist is ../src and CSP is script-src 'self', so modules/ ships and loads. Note: desktop/src/modules/READAGENT.md (local-only, git-excluded) sits inside frontendDist, so a local tauri build would bundle it; a clean CI checkout does not.
- T13: test_frontend.js harness now evaluates app.js and its ./modules imports (loadSourceModule). Before: test_frontend 1018 assertions, tests-js 175. After: test_frontend 979 (103 source-text assertions removed or replaced, 56 behavior/contract assertions added, 8 extra no-Spanish-literal lint checks for the new files), tests-js 161 (14 trivial or duplicate static pins removed).
- New contract/behavior coverage: every invoke literal is a registered Tauri command (33) and the browser mock only uses real commands; innerHTML only static/whitelisted/i18n; non-default settings round-trip populateForm -> collectFormData; close guard (idle, Monitor Mode, running session cancel/confirm/re-entry, unsaved Advanced, failed style save, NVIDIA install); general save queued behind an in-flight style save; general save adopts backend baseline and keeps unsent style edits; setup/NVIDIA progress, ws off pill, partial/cue events, startup warning, OBS URL tooltip, update-available; blacklist/prompt saves; feed module with fake DOM (120 cap, dedupe, textContent, blocked marking, stick-to-bottom, arrows/Home/End/Escape/Tab, live state). Mutation checks (break then restore) failed the matching new tests for 16 mutated runs.
- Verification: node desktop/test_frontend.js 979/0; node --test tests-js/*.mjs 161/0; cargo test --workspace --locked 574 passed/0 failed; node --check on app.js, 8 modules and test_frontend.js ok; headless Edge against a static server on desktop/src with the browser mock backend: index.html + ES modules loaded, init finished, 0 console errors. Not verified: a real Tauri launch (onCloseRequested, native window controls, updater, NVIDIA install against the real backend).

## Unsaved-changes consistency (user, 2026-12-01)
- [x] T18 Every editable tab (Home, Subtitles, Style, Advanced) shows an "Unsaved changes" chip while its own fields differ from the saved config, and leaving the tab or closing the app asks Save / Discard (one prompt; a failed Save keeps the user there; Discard restores that tab from the saved config). Style is now manual save: no debounced auto-save, edits only update the in-app preview until the footer Save, which sends the Style fields (`save_subtitle_style`) inside the serialized save queue before the general fields. Saved-style prompt merged into the generic prompt. i18n hint in Style explains it. Route: delegated direct (single writer; app.js + style-panel + runtime-settings + html + i18n + tests).

- T18 RED: new behavior tests failed (chips default visible, Subtitles chip isolation, `confirmLeaveTab` undefined). GREEN: test_frontend 1001/0; tests-js 161/0. Generic mechanism: `TAB_VIEWS` (runtime-settings) + `tabChangesUnsaved/syncUnsavedChips/confirmLeaveTab/discardTabChanges` (app.js) replace the Advanced-only copies; Style compares controls vs saved config in style-panel (`styleChangesUnsaved/saveStyle/discardStyleChanges`). `collectFormData` takes style fields from the saved config, so other saves (blacklist add, update toggle, NVIDIA) never leak an unsaved Style edit. Removed tests/keys: Style debounce/auto-save assertions (now press Save), `close_style_*` and old `adv_unsaved_*`/`sub_unsaved_*` keys (replaced by `unsaved_*`), old preset-only unsaved prompt (merged). Harness: failed style save no longer persists before failing (a failed write does not store). Not verified: real Tauri window (close guard, tab clicks).

## Reading-speed time on screen (user, 2026-12-01)
- [x] T19 Time on screen follows reading speed: `dwell_ms = clamp(chars / subtitle_reading_cps * 1000, subtitle_min_duration_sec, subtitle_max_duration_sec)` per line (chars = trimmed visible text). Config (`subtitle_min_duration_sec` 5.0 [1-30], `subtitle_max_duration_sec` 15.0 [2-60, >= min], `subtitle_reading_cps` 15 [5-40]) + patch/MCP style keys + docs; `display` wire message carries `min_duration_sec`/`max_duration_sec`/`reading_cps`; overlay times each line (stacked per-line and single) with `?min=/?max=/?cps=` URL overrides; Subtitles tab sliders in `TAB_VIEWS`/Reset; Style "Time on screen" removed. Route: delegated direct (single writer).
- T19 RED/GREEN per layer. Rust config: `reading_speed_defaults_normalize_and_migrate_from_the_theme_lifetime` and `reading_speed_keys_are_patchable_and_clamped` failed to compile (no fields); GREEN core 186 pass. Migration: a stored config without `subtitle_min_duration_sec` but with theme `--sub-lifetime` ("8s") loads min = 8.0 (in `load_from_path`, like `cpu_threads_auto`); an explicit min wins. Network: `display_late_join.rs` and `DisplayWireMessage::new` 6-arg shape failed to compile; GREEN wire shape + late-join replay carry the 3 fields; `broadcast_display` takes `&DisplayWireMessage` (`from_config` used by desktop and CLI). Desktop: `changing_the_reading_speed_pushes_the_display_settings` (config_sync, `push_theme_if_changed` also compares the 3 fields). Overlay: 7 new tests in `test_ribbon_js.mjs` failed (dwell stayed 5000 ms), GREEN tests-js 168/0; harness shims gained `removeProperty` and `dataset` so a theme message can run. Frontend: 20 assertions failed (controls, i18n, chip/Reset, Style control removal, PREVIEW_HOLD_MS), GREEN test_frontend 1014/0.
- Dwell starts when the line is shown; the word-by-word reveal (max 400 ms, REVEAL_BUDGET_MS) runs inside it and is not added (simpler; min is 1 s at worst). Values priority: URL > `display` message > theme `--sub-lifetime` (fallback minimum only) > defaults. Style tab preview hold is the constant `PREVIEW_HOLD_MS` = 3 s. Saved `--sub-lifetime` tokens stay in themes/presets (Rust sanitizer and preview CSS untouched).

## Next step
Manual check of the real Tauri app (see T12-T13 evidence), then commit on user approval.
