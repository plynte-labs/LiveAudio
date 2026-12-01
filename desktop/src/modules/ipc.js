// SPDX-License-Identifier: MIT

/**
 * IPC bridge: Tauri invoke/listen, with an in-browser mock backend for isolated preview.
 */

export const isTauri = typeof window !== 'undefined' && Boolean(window.__TAURI__ && window.__TAURI__.core);

export async function invoke(cmd, args = {}) {
  if (isTauri) {
    return await window.__TAURI__.core.invoke(cmd, args);
  }
  return mockInvoke(cmd, args);
}

export async function listen(eventName, callback) {
  if (isTauri && window.__TAURI__.event) {
    return await window.__TAURI__.event.listen(eventName, callback);
  }
  // Mock listener stub
  return () => {};
}

// In-browser mock handler for isolated preview & testing
// i18n-allow-begin: browser-only mock backend returns Spanish sample data
function mockInvoke(cmd, args) {
  console.log(`[Mock Tauri IPC] ${cmd}`, args);
  switch (cmd) {
    case 'get_config':
      return Promise.resolve({
        output_dir: 'E:\\LiveAudio\\sessions',
        device: 'cuda',
        cpu_threads: 8,
        model_size: 'parakeet (Multilingüe ES/EN, CPU)',
        blacklist: 'amara.org, subtítulos por, suscríbete, dale like, gracias por ver',
        continuous_session: true,
        subtitle_style: 'default',
        subtitle_theme: {},
        subtitle_presets: [],
        subtitle_display_mode: 'adaptive',
        subtitle_ribbon_max_lines: 3,
        subtitle_ribbon_order: 'newest_top',
        subtitle_reading_cps: 15,
        subtitle_min_duration_sec: 5,
        subtitle_max_duration_sec: 15,
        subtitle_backlog_policy: 'auto',
        subtitle_max_live_delay_sec: 10.0,
        subtitle_catchup_interval_sec: 1.5,
        silence_timeout: 0.5,
        max_chunk_duration: 3.0,
        transcription_purpose: 'subtitles',
        asr_decode_timeout_sec: 15,
        audio_device: null,
        selected_profile_id: 'parakeet_recommended',
        profile_mode: 'preset',
        ws_port: 8765,
        obs_enabled: true,
        mcp_style_enabled: false,
        mcp_system_enabled: false,
        check_updates_enabled: true,
        prewarm: true,
        save_transcript_enabled: true,
        save_vtt_enabled: true,
        whisper_context_prompt_es: '',
        whisper_context_prompt_en: '',
        asr_language: 'es',
        follow_opencohost_language: false,
        settings_navigation_mode: 'tabs',
        language: 'es',
        diagnostics_enabled: false,
        diagnostics_level: 'minimal',
        diagnostics_export_dir: null,
        last_update_check: 0,
        vad_speech_pad_ms: 200,
        vad_threshold: 0.5,
      });

    case 'save_subtitle_style':
      return Promise.resolve({
        subtitle_theme: args.theme || {},
        subtitle_presets: args.presets || [],
        subtitle_style: args.subtitleStyle || 'default',
      });

    case 'check_for_updates':
      return Promise.resolve(null);

    case 'install_update_now':
      return Promise.resolve();

    case 'set_install_on_close':
      return Promise.resolve();

    case 'take_startup_warning':
      return Promise.resolve(null);

    case 'get_updater_status':
      return Promise.resolve({
        current_version: '1.6.5',
        available_update: null,
        install_on_close: false,
        is_checking: false,
        is_installing: false,
        stream_busy: false,
        last_check: 0,
      });

    case 'save_config':
      return Promise.resolve(args.config || true);

    case 'prepare_asr_runtime':
      return Promise.resolve();

    case 'get_allowed_connections':
      return Promise.resolve({
        allowed_ports: [1420],
        recent_rejected: [],
      });

    case 'allow_loopback_port':
      return Promise.resolve({
        allowed_ports: [1420, args.port].filter((v, i, a) => a.indexOf(v) === i),
        recent_rejected: [],
      });

    case 'revoke_loopback_port':
      return Promise.resolve({
        allowed_ports: [1420].filter((p) => p !== args.port),
        recent_rejected: [],
      });

    case 'cancel_runtime_setup':
      return Promise.resolve(true);

    case 'get_profile_presets':
      return Promise.resolve([
        { id: 'parakeet_recommended', label: 'Parakeet (Recommended)', description: 'Recommended for most PCs: runs on CPU without CUDA, can use the GPU if selected, auto-detects ES/EN.', device: 'cpu', model_size: 'parakeet (Multilingüe ES/EN, CPU)', silence_timeout: 0.5, subtitle_backlog_policy: 'auto', subtitle_max_live_delay_sec: 10, subtitle_catchup_interval_sec: 1.5 },
        { id: 'fast', label: 'Fast', description: 'Lower delay and shorter phrases; slightly reduces precision.', device: 'cpu', model_size: 'base (Rápido)', silence_timeout: 0.4, subtitle_backlog_policy: 'live_only', subtitle_max_live_delay_sec: 5, subtitle_catchup_interval_sec: 0.8 },
        { id: 'balanced', label: 'Balanced', description: 'Recommended for most sessions.', device: 'cuda', model_size: 'small (Balance CPU)', silence_timeout: 0.5, subtitle_backlog_policy: 'auto', subtitle_max_live_delay_sec: 10, subtitle_catchup_interval_sec: 1.5 },
        { id: 'quality', label: 'Quality', description: 'More precision; can use more VRAM and take longer.', device: 'cuda', model_size: 'turbo (Máxima precisión GPU)', silence_timeout: 1, subtitle_backlog_policy: 'auto', subtitle_max_live_delay_sec: 15, subtitle_catchup_interval_sec: 2 },
        { id: 'stable_streaming', label: 'Stable streaming', description: 'Reduces GPU load for gaming or streaming on a busy PC.', device: 'cpu', model_size: 'small (Balance CPU)', silence_timeout: 0.6, subtitle_backlog_policy: 'live_only', subtitle_max_live_delay_sec: 6, subtitle_catchup_interval_sec: 1 },
      ]);

    case 'open_session_folder':
      return Promise.resolve('E:\\LiveAudio\\sessions\\session-demo');

    case 'reset_config_defaults':
      return mockInvoke('get_config', {});

    case 'get_gpu_backend_status':
      return Promise.resolve({
        adapters: [{ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 3060', dedicated_vram_mb: 12115 }],
        cuda_driver_version: 12080,
        nvidia_runtime: { installed: false, missing: ['cublas64_12.dll'] },
        worker_published: true,
        license_urls: ['https://developer.download.nvidia.com/compute/cudnn/redist/cudnn/LICENSE.txt'],
        selected_backend: 'ort',
        reason: 'nvidia_runtime_not_installed',
        default_cpu_threads: 4,
        max_cpu_threads: 8,
      });

    case 'install_nvidia_runtime':
      return Promise.reject('Preview mode: NVIDIA runtime install is only available in the desktop app.');

    case 'cancel_nvidia_runtime_install':
      return Promise.resolve(false);

    case 'get_audio_devices':
      return Promise.resolve([
        { id: 'default_microphone', name: 'Micrófono predeterminado del sistema', is_default: true, kind: 'input' },
        { id: 'default_loopback', name: 'Audio del sistema / Altavoces (Loopback)', is_default: false, kind: 'loopback' },
        { id: 'input_usb_mic', name: 'Micrófono USB HyperX SoloCast', is_default: false, kind: 'input' },
      ]);

    case 'get_service_status':
      return Promise.resolve({
        is_running: false,
        asr_state: 'stopped',
        vad_onset: false,
        ws_port: 8765,
        ws_clients: 0,
        active_device: null,
        model_size: 'small (Balance CPU)',
        device: 'cuda',
        uptime_sec: 0.0,
        restart_count: 0,
        session_path: null,
      });

    case 'start_service':
      return Promise.resolve({
        is_running: true,
        asr_state: 'listening',
        vad_onset: false,
        ws_port: 8765,
        ws_clients: 0,
        active_device: 'Micrófono predeterminado',
        model_size: 'small (Balance CPU)',
        device: 'cuda',
        uptime_sec: 0.5,
        restart_count: 0,
        session_path: 'E:\\LiveAudio\\sessions\\session-demo',
      });

    case 'stop_service':
      return Promise.resolve({
        is_running: false,
        asr_state: 'stopped',
        vad_onset: false,
        ws_port: 8765,
        ws_clients: 0,
        active_device: null,
        model_size: 'small (Balance CPU)',
        device: 'cuda',
        uptime_sec: 0.0,
        restart_count: 0,
        session_path: 'E:\\LiveAudio\\sessions\\session-demo',
      });

    case 'restart_service':
      return mockInvoke('start_service', {});

    case 'get_obs_overlay_info':
      return Promise.resolve({
        url: 'http://127.0.0.1:8765/overlay?port=8765',
        port: 8765,
        width: 1920,
        height: 1080,
        instructions: "En OBS Studio: Añadir fuente -> 'Navegador' (Browser Source). Ancho 1920, Alto 1080, FPS 60.",
      });

    case 'export_diagnostics':
      return Promise.resolve({
        path: 'E:\\LiveAudio\\sessions\\LiveAudio_Diagnostic_1700000000.json',
        timestamp: '1700000000',
        success: true,
      });

    case 'get_recent_logs':
      return Promise.resolve([
        'LiveAudio Desktop Logging Initialized',
        'Log file: C:\\Users\\...\\logs\\liveaudio-desktop.log',
      ]);

    default:
      return Promise.reject(`Command not found: ${cmd}`);
  }
}
// i18n-allow-end
