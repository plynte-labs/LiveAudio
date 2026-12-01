// SPDX-License-Identifier: MIT

//! LiveAudio CLI - Headless binary and service runner.
//!
//! Provides headless background service execution for OpenCohost, VoiceAI, and automated deployments:
//! - Full pipeline: Hardware Audio Capture (CPAL) -> Silero VAD (ONNX) -> Native ASR Worker -> WebSocket Server (Tokio).
//! - Zero GUI, ~28MB core RAM footprint.
//! - Parent PID Watchdog and Windows Job Object 100% orphan/zombie prevention.

use std::collections::VecDeque;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::time::sleep;

mod mcp;

const THIRD_PARTY_NOTICES: &str = include_str!("../../../THIRD_PARTY_NOTICES.md");

use liveaudio_audio::{
    AudioChunkReceiver, AudioDeviceInfo, AudioStreamConfig, CpalAudioSource, ResilientCapture,
};
use liveaudio_core::acoustic_events::{
    AcousticEventLifecycle, AcousticSpeechEndReason, AcousticSpeechEvent,
};
use liveaudio_core::asr::worker::{
    presentation_text, transcript_text_from_result, worker_init_payload,
};
use liveaudio_core::backend::{
    backend_name, ct2_fallback, doctor_lines, ort_fallback_config, prepare_worker, select_backend,
    Ct2Failure,
};
use liveaudio_core::config::{get_data_home, get_hf_home, load_config, LiveAudioConfig};
use liveaudio_core::job_object::JobObject;
use liveaudio_core::runtime::{discover_ct2_worker, discover_native_worker, discover_ort_dylib};
use liveaudio_core::{
    cuda_driver_version, detect_gpu_adapters, nvidia_runtime_dir, nvidia_runtime_status,
    AsrBackendKind,
};
use liveaudio_core::service_lock::ServiceLock;
use liveaudio_core::supervisor::{
    is_parent_alive, HealthEmitter, ProcessSupervisor, SupervisorError,
};
use liveaudio_ipc::ServiceEventType;
use liveaudio_network::{
    candidate_ports, start_if_enabled, subtitle_from_worker_result, BacklogPolicy,
    PendingUtteranceTracker, WsServer, WsServerConfig,
};
use liveaudio_vad::{
    cpu_runtime_library_path, initialize_onnx_runtime, SileroVad, VadConfig, VadEngine,
    VadTransition,
};

fn resolve_cli_onnx_runtime_path(
    executable: &Path,
    development_resource_dir: &Path,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let development_library = cpu_runtime_library_path(development_resource_dir)?;
    let resource_dir = if development_library.is_file() {
        development_resource_dir.to_path_buf()
    } else {
        executable
            .parent()
            .ok_or("CLI executable has no parent directory")?
            .join("resources")
    };
    Ok(cpu_runtime_library_path(resource_dir)?)
}

/// Capture settings for `serve`: the persisted device, same as the desktop service.
fn cli_stream_config(config: &LiveAudioConfig) -> AudioStreamConfig {
    AudioStreamConfig {
        device_id: config.capture_device_id(),
        sample_rate: 16000,
        channels: 1,
        chunk_size: 512,
        ring_buffer_capacity: 500,
    }
}

/// `devices` output: the ids `audio_device.id` accepts, as the desktop lists them.
fn device_list_lines(enumerated: &[AudioDeviceInfo]) -> Vec<String> {
    let mut entries = vec![("default_microphone", "Default system microphone", true)];
    if cfg!(any(target_os = "windows", target_os = "linux")) {
        entries.push((
            "default_loopback",
            if cfg!(target_os = "windows") {
                "System audio / speakers (WASAPI loopback)"
            } else {
                "System audio / speakers (Loopback)"
            },
            false,
        ));
    }
    entries.extend(
        enumerated
            .iter()
            .map(|device| (device.id.as_str(), device.name.as_str(), device.is_default)),
    );
    entries
        .into_iter()
        .map(|(id, name, is_default)| {
            let marker = if is_default { " [DEFAULT]" } else { "" };
            format!("  [{id}] {name}{marker}")
        })
        .collect()
}

fn job_object_status(is_windows: bool, probe: impl FnOnce() -> std::io::Result<()>) -> String {
    if !is_windows {
        return "Windows Job Object: NOT APPLICABLE (non-Windows platform)".to_string();
    }
    match probe() {
        Ok(()) => "Windows Job Object: AVAILABLE (created with kill-on-close)".to_string(),
        Err(error) => format!("Windows Job Object: UNAVAILABLE ({error})"),
    }
}

/// Writes, reads back and removes a file under a non-ASCII directory in `root`.
fn unicode_path_status(root: &Path) -> String {
    let dir = root.join(format!(
        "liveaudio doctor accénts 🎙️ {}",
        std::process::id()
    ));
    let check = || -> std::io::Result<()> {
        std::fs::create_dir(&dir)?;
        let file = dir.join("prueba ñ.txt");
        std::fs::write(&file, "ok")?;
        if std::fs::read_to_string(&file)? != "ok" {
            return Err(std::io::Error::other("read-back mismatch"));
        }
        Ok(())
    };
    let result = check();
    let _ = std::fs::remove_dir_all(&dir);
    match result {
        Ok(()) => format!("Unicode Path Support: VERIFIED ({})", root.display()),
        Err(error) => format!("Unicode Path Support: FAILED ({}: {error})", root.display()),
    }
}

fn observe_and_publish_acoustic_transition(
    lifecycle: &mut AcousticEventLifecycle,
    server: &WsServer,
    enabled: bool,
    transition: VadTransition,
) {
    if enabled {
        if let Some(event) = lifecycle.observe_vad_transition(transition, Instant::now()) {
            publish_acoustic_event(server, &event);
        }
    }
}

fn publish_acoustic_event(server: &WsServer, event: &AcousticSpeechEvent) {
    if let Err(error) = server.broadcast_acoustic_event(event) {
        eprintln!("Failed to publish acoustic event: {error}");
    }
}

fn close_and_publish_acoustic_attempt(
    lifecycle: &mut AcousticEventLifecycle,
    server: &WsServer,
    enabled: bool,
    reason: AcousticSpeechEndReason,
) {
    if enabled {
        if let Some(event) = lifecycle.close_attempt(reason, Instant::now()) {
            publish_acoustic_event(server, &event);
        }
    }
}

fn audio_receiver_close_reason(receiver: &AudioChunkReceiver) -> AcousticSpeechEndReason {
    if receiver.capture_failed() {
        AcousticSpeechEndReason::CaptureError
    } else {
        AcousticSpeechEndReason::ServiceStopped
    }
}

fn capture_error_preempts_audio(receiver: &AudioChunkReceiver) -> bool {
    receiver.capture_failed()
}

async fn send_audio_command_until_cancelled(
    supervisor: &ProcessSupervisor,
    cancellation: &tokio_util::sync::CancellationToken,
    command: &serde_json::Value,
) -> Result<(), SupervisorError> {
    tokio::select! {
        biased;
        _ = cancellation.cancelled() => Ok(()),
        result = supervisor.send_command(command) => result,
    }
}

fn encode_f32_le_base64(samples: &[f32]) -> String {
    let mut bytes = Vec::with_capacity(samples.len() * 4);
    for s in samples {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    const B64_CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i];
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] } else { 0 };
        let n = ((b0 as u32) << 16) | ((b1 as u32) << 8) | (b2 as u32);
        out.push(B64_CHARS[((n >> 18) & 63) as usize] as char);
        out.push(B64_CHARS[((n >> 12) & 63) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(B64_CHARS[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < bytes.len() {
            out.push(B64_CHARS[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

#[cfg(test)]
mod parent_pid_tests {
    use super::parse_parent_pid_args;

    #[test]
    fn rejects_missing_invalid_and_nonpositive_parent_pid_before_service_start() {
        for args in [
            vec!["--parent-pid".to_string()],
            vec!["--parent-pid".to_string(), "abc".to_string()],
            vec!["--parent-pid".to_string(), "0".to_string()],
            vec!["--parent-pid".to_string(), "-1".to_string()],
        ] {
            assert!(parse_parent_pid_args(&args, None).is_err(), "args={args:?}");
        }
    }

    #[test]
    fn rejects_invalid_environment_parent_pid_and_accepts_positive_pid() {
        assert!(parse_parent_pid_args(&[], Some("not-a-pid")).is_err());
        assert!(parse_parent_pid_args(&[], Some("0")).is_err());
        assert_eq!(parse_parent_pid_args(&[], Some("42")).unwrap(), 42);
        assert_eq!(parse_parent_pid_args(&[], None).unwrap(), 0);
    }
}

#[cfg(test)]
mod acoustic_event_adapter_tests {
    use super::*;
    use liveaudio_core::supervisor::WorkerProcessConfig;
    use std::sync::atomic::Ordering;

    #[test]
    fn cli_runtime_resolution_uses_explicit_resource_roots_only() {
        let executable = PathBuf::from(r"C:\LiveAudio\liveaudio-cli.exe");
        let packaged = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packaging");
        let resolved = super::resolve_cli_onnx_runtime_path(&executable, &packaged)
            .expect("existing dev resource should resolve");
        assert!(resolved.is_absolute());
        assert!(resolved.is_file());
    }

    #[test]
    fn cli_runtime_resolution_falls_back_to_executable_resources_not_cwd() {
        let root =
            std::env::temp_dir().join(format!("liveaudio-cli-resources-{}", std::process::id()));
        let executable = root.join("bin/liveaudio-cli.exe");
        let development = root.join("missing-development-assets");
        let packaged = root.join("bin/resources");
        let library = cpu_runtime_library_path(&packaged).expect("supported test platform");
        std::fs::create_dir_all(library.parent().expect("runtime parent"))
            .expect("resource directory");
        std::fs::write(&library, b"test fixture").expect("runtime fixture");

        let resolved = super::resolve_cli_onnx_runtime_path(&executable, &development)
            .expect("executable-relative package path");
        assert_eq!(resolved, library);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn cli_acoustic_event_adapter_obeys_opt_in_flag_without_audio_hardware() {
        let server = WsServer::default();
        let mut lifecycle = AcousticEventLifecycle::new();

        observe_and_publish_acoustic_transition(
            &mut lifecycle,
            &server,
            false,
            VadTransition::SpeechStart,
        );
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            0
        );

        observe_and_publish_acoustic_transition(
            &mut lifecycle,
            &server,
            true,
            VadTransition::SpeechStart,
        );
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            1
        );

        close_and_publish_acoustic_attempt(
            &mut lifecycle,
            &server,
            true,
            AcousticSpeechEndReason::ServiceStopped,
        );
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            2
        );
        close_and_publish_acoustic_attempt(
            &mut lifecycle,
            &server,
            true,
            AcousticSpeechEndReason::ServiceStopped,
        );
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            2
        );
    }

    #[tokio::test]
    async fn cli_audio_send_cancellation_closes_active_acoustic_event_once() {
        #[cfg(windows)]
        let (command, args) = (
            "powershell.exe".to_string(),
            vec![
                "-NoProfile".to_string(),
                "-NonInteractive".to_string(),
                "-Command".to_string(),
                "Write-Output '{\"event\":\"ready\"}'; Start-Sleep -Seconds 60".to_string(),
            ],
        );
        #[cfg(not(windows))]
        let (command, args) = (
            "sh".to_string(),
            vec![
                "-c".to_string(),
                "printf '{\"event\":\"ready\"}\\n'; sleep 60".to_string(),
            ],
        );

        let config = WorkerProcessConfig {
            name: "cli-nonreading-worker".to_string(),
            command,
            args,
            ready_timeout: Duration::from_secs(5),
            auto_respawn: false,
            ..WorkerProcessConfig::default()
        };
        let mut supervisor = ProcessSupervisor::new(config, std::process::id(), 0, None)
            .expect("supervisor creation");
        supervisor
            .start_internal()
            .await
            .expect("mock worker ready handshake");
        let supervisor = Arc::new(supervisor);
        let command = serde_json::json!({"cmd":"transcribe", "payload":"x".repeat(4096)});

        let mut producers = Vec::new();
        for _ in 0..256 {
            let supervisor = supervisor.clone();
            let command = command.clone();
            producers.push(tokio::spawn(async move {
                supervisor.send_command(&command).await
            }));
        }
        tokio::time::timeout(Duration::from_secs(2), async {
            while producers.iter().all(|producer| producer.is_finished()) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("worker queue producers should be active");
        assert!(
            producers.iter().any(|producer| !producer.is_finished()),
            "nonreading worker must leave commands pending"
        );

        let cancellation = tokio_util::sync::CancellationToken::new();
        let server = WsServer::default();
        let mut lifecycle = AcousticEventLifecycle::new();
        observe_and_publish_acoustic_transition(
            &mut lifecycle,
            &server,
            true,
            VadTransition::SpeechStart,
        );
        let task = {
            let supervisor = supervisor.clone();
            let cancellation = cancellation.clone();
            let command = command.clone();
            let server = server.clone();
            tokio::spawn(async move {
                send_audio_command_until_cancelled(&supervisor, &cancellation, &command)
                    .await
                    .expect("cancellation should end pending submission cleanly");
                let mut lifecycle = lifecycle;
                close_and_publish_acoustic_attempt(
                    &mut lifecycle,
                    &server,
                    true,
                    AcousticSpeechEndReason::ServiceStopped,
                );
                close_and_publish_acoustic_attempt(
                    &mut lifecycle,
                    &server,
                    true,
                    AcousticSpeechEndReason::ServiceStopped,
                );
            })
        };
        tokio::task::yield_now().await;
        cancellation.cancel();
        tokio::time::timeout(Duration::from_secs(1), task)
            .await
            .expect("canceled audio send must allow task join")
            .expect("audio task join");

        for producer in producers {
            producer.abort();
            let _ = producer.await;
        }
        let supervisor = Arc::try_unwrap(supervisor).unwrap_or_else(|_| {
            panic!("all worker queue producers and audio send task must be released")
        });
        supervisor
            .stop_internal(Duration::from_secs(1))
            .await
            .expect("mock worker must be reaped");
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            2,
            "cancellation must publish exactly one matching end after the start"
        );
    }

    #[tokio::test]
    async fn cli_capture_error_closes_active_acoustic_event_once() {
        let (tx, rx) = tokio::sync::mpsc::channel(1);
        drop(tx);
        let failed = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let mut receiver =
            liveaudio_audio::AudioChunkReceiver::with_capture_error(rx, failed.clone());
        assert!(receiver.recv().await.is_none());

        let server = WsServer::default();
        let mut lifecycle = AcousticEventLifecycle::new();
        observe_and_publish_acoustic_transition(
            &mut lifecycle,
            &server,
            true,
            VadTransition::SpeechStart,
        );
        close_and_publish_acoustic_attempt(
            &mut lifecycle,
            &server,
            true,
            audio_receiver_close_reason(&receiver),
        );
        close_and_publish_acoustic_attempt(
            &mut lifecycle,
            &server,
            true,
            audio_receiver_close_reason(&receiver),
        );

        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            2,
            "capture failure must emit one end after the start"
        );
    }

    #[tokio::test]
    async fn cli_fatal_capture_discards_queued_would_start_chunk_and_closes_active_once() {
        let (tx, rx) = tokio::sync::mpsc::channel(2);
        tx.send(liveaudio_audio::AudioChunk::new(
            vec![0.5; 512],
            16_000,
            1,
            1,
        ))
        .await
        .unwrap();
        tx.send(liveaudio_audio::AudioChunk::new(
            vec![0.5; 512],
            16_000,
            1,
            2,
        ))
        .await
        .unwrap();
        let failed = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let mut receiver = AudioChunkReceiver::with_capture_error(rx, failed);
        let queued_chunk = receiver.recv().await.expect("queued capture chunk");

        let server = WsServer::default();
        let mut lifecycle = AcousticEventLifecycle::new();
        observe_and_publish_acoustic_transition(
            &mut lifecycle,
            &server,
            true,
            VadTransition::SpeechStart,
        );
        let mut close_reason = AcousticSpeechEndReason::ServiceStopped;
        let mut vad_evaluations = 0;
        let mut asr_submissions = 0;
        if capture_error_preempts_audio(&receiver) {
            close_reason = audio_receiver_close_reason(&receiver);
        } else {
            for _frame in queued_chunk.samples.chunks_exact(512) {
                vad_evaluations += 1;
                asr_submissions += 1;
            }
        }
        close_and_publish_acoustic_attempt(&mut lifecycle, &server, true, close_reason);
        close_and_publish_acoustic_attempt(&mut lifecycle, &server, true, close_reason);

        assert_eq!(
            vad_evaluations, 0,
            "fatal capture must not mutate VAD state"
        );
        assert_eq!(
            asr_submissions, 0,
            "fatal capture must not submit queued audio"
        );
        assert_eq!(
            server
                .metrics()
                .broadcast_messages_total
                .load(Ordering::SeqCst),
            2,
            "active speech gets exactly one end after the start"
        );
        assert_eq!(
            audio_receiver_close_reason(&receiver),
            AcousticSpeechEndReason::CaptureError
        );
    }
}

/// Takes the service lock for this pipeline.
fn acquire_service_lock(dir: &Path) -> Result<ServiceLock, &'static str> {
    match ServiceLock::try_acquire(dir) {
        Ok(Some(lock)) => Ok(lock),
        Ok(None) => Err("service-already-running"),
        Err(_) => Err("service-lock-unwritable"),
    }
}

#[cfg(test)]
mod service_lock_tests {
    use super::acquire_service_lock;

    #[test]
    fn serve_refuses_to_start_while_another_owner_holds_the_service_lock() {
        let home = std::env::temp_dir().join(format!(
            "liveaudio-cli-service-lock-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&home);
        let foreign = liveaudio_core::ServiceLock::try_acquire(&home)
            .expect("lock file opens")
            .expect("foreign owner holds the service lock");
        assert_eq!(
            acquire_service_lock(&home).err(),
            Some("service-already-running")
        );
        drop(foreign);
        let own = acquire_service_lock(&home).expect("free lock is acquired");
        assert_eq!(
            liveaudio_core::service_lock_holder(&home).expect("query"),
            Some(liveaudio_core::ServiceLockHolder {
                pid: Some(std::process::id()),
                ws_port: None
            })
        );
        drop(own);
        let _ = std::fs::remove_dir_all(home);
    }
}

fn parse_parent_pid_args(args: &[String], env_pid: Option<&str>) -> Result<u32, String> {
    if let Some(index) = args
        .iter()
        .position(|arg| arg == "--parent-pid" || arg == "-p")
    {
        let raw = args
            .get(index + 1)
            .filter(|value| !value.starts_with('-'))
            .ok_or_else(|| "--parent-pid requires a positive integer".to_string())?;
        return parse_positive_pid(raw);
    }
    match env_pid {
        Some(raw) => parse_positive_pid(raw),
        None => Ok(0),
    }
}

fn parse_positive_pid(raw: &str) -> Result<u32, String> {
    let pid = raw
        .parse::<u32>()
        .map_err(|_| "parent PID must be a positive integer".to_string())?;
    if pid == 0 {
        return Err("parent PID must be a positive integer".to_string());
    }
    Ok(pid)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    liveaudio_core::suppress_loader_error_dialogs();
    let args: Vec<String> = env::args().collect();

    if args
        .iter()
        .any(|arg| arg == "--licenses" || arg == "--license")
    {
        print!("{THIRD_PARTY_NOTICES}");
        return Ok(());
    }

    if args.get(1).map(String::as_str) == Some("mcp") {
        mcp::run_stdio().await?;
        return Ok(());
    }

    // Check for help
    if args
        .iter()
        .any(|a| a == "help" || a == "--help" || a == "-h")
    {
        print_usage();
        return Ok(());
    }

    // Check for doctor
    if args.iter().any(|a| a == "doctor" || a == "--doctor") {
        run_doctor().await?;
        return Ok(());
    }

    // Check for devices
    if args.iter().any(|a| a == "devices" || a == "--devices") {
        list_devices().await?;
        return Ok(());
    }

    // Parse parent PID (CLI arg --parent-pid <PID> or -p <PID>, or env var LIVEAUDIO_PARENT_PID)
    let arg_values = args.iter().skip(1).cloned().collect::<Vec<_>>();
    let env_parent_pid = match env::var_os("LIVEAUDIO_PARENT_PID") {
        Some(value) => Some(value.into_string().map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "LIVEAUDIO_PARENT_PID must be a positive integer",
            )
        })?),
        None => None,
    };
    let parent_pid = parse_parent_pid_args(&arg_values, env_parent_pid.as_deref())
        .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidInput, message))?;

    let mut custom_port: Option<u16> = None;

    for (i, arg) in args.iter().enumerate() {
        if (arg == "--port" || arg == "-P") && i + 1 < args.len() {
            if let Ok(port) = args[i + 1].parse::<u16>() {
                custom_port = Some(port);
            }
        }
    }

    // Check for service / headless daemon
    let is_service = args
        .iter()
        .any(|a| a == "serve" || a == "--service" || a == "-s")
        || parent_pid > 0;

    if is_service {
        eprintln!("Starting LiveAudio headless background service daemon...");
        run_service(parent_pid, custom_port).await?;
    } else {
        eprintln!("Starting LiveAudio pipeline in standalone mode...");
        run_service(0, custom_port).await?;
    }

    Ok(())
}

fn print_usage() {
    println!("LiveAudio CLI v0.1.0 — High-performance Headless STT Service");
    println!("Usage: liveaudio-cli [COMMAND] [OPTIONS]\n");
    println!("Commands:");
    println!("  serve, --service  Run as headless daemon for OpenCohost/OBS (default if parent-pid is given)");
    println!("  devices           Enumerate audio input devices");
    println!(
        "  mcp               Serve MCP over stdio for agents (requires enabling MCP in LiveAudio)"
    );
    println!("  doctor            Run environment and hardware diagnostics");
    println!("  help, --help      Print this help message\n");
    println!("Options:");
    println!("  --parent-pid, -p <PID>   Parent process ID for watchdog supervision");
    println!("  --port, -P <PORT>        WebSocket listen port (default: 8765)");
    println!("  --licenses               Show bundled third-party notices");
}

async fn run_service(
    parent_pid: u32,
    port_override: Option<u16>,
) -> Result<(), Box<dyn std::error::Error>> {
    let current_pid = std::process::id();
    // 1. Health Emitter (Arc for multi-task sharing)
    let emitter = Arc::new(HealthEmitter::new(current_pid, parent_pid, None));

    // Held for the whole service lifetime: one pipeline per data home (desktop or CLI).
    let mut service_lock = match acquire_service_lock(&get_data_home()) {
        Ok(lock) => lock,
        Err(code) => {
            let mut payload = serde_json::Map::new();
            payload.insert("code".to_string(), serde_json::json!(code));
            emitter.emit(ServiceEventType::Fatal, payload);
            eprintln!("LiveAudio service not started: {code}");
            std::process::exit(2);
        }
    };

    let executable = std::env::current_exe()?;
    let development_resource_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packaging");
    let runtime_path = resolve_cli_onnx_runtime_path(&executable, &development_resource_dir)?;
    initialize_onnx_runtime(runtime_path)?;

    let config = load_config().unwrap_or_default();
    let effective_base_port = port_override.unwrap_or(config.ws_port);

    // Validate native worker binary and ONNX Runtime library before opening listeners or audio resources.
    let mut selected = prepare_worker(liveaudio_core::backend::effective_backend_pref(&config.asr_backend, &config.device, &config.model_size)).await?;
    eprintln!(
        "ASR backend: {} ({})",
        backend_name(selected.kind),
        selected.reason
    );

    emitter.emit_service_state("starting");

    eprintln!("============================================================");
    eprintln!("LiveAudio Headless Service Daemon");
    eprintln!(
        "PID: {} | Parent PID Watchdog: {}",
        current_pid,
        if parent_pid > 0 {
            format!("{}", parent_pid)
        } else {
            "None".to_string()
        }
    );
    eprintln!(
        "Base Port: {} | Device: {} | Model: {}",
        effective_base_port, config.device, config.model_size
    );
    eprintln!("============================================================");

    // 2. WebSocket Server
    let mut ws = WsServer::new(WsServerConfig {
        base_port: effective_base_port,
        backlog_policy: BacklogPolicy::from_config(&config.subtitle_backlog_policy),
        max_live_delay_sec: config.subtitle_max_live_delay_sec as f32,
        ..Default::default()
    });
    let effective_port =
        match start_if_enabled(&mut ws, config.obs_enabled, effective_base_port).await {
            Ok(Some(port)) => {
                eprintln!("WebSocket server listening on ws://127.0.0.1:{}", port);
                Some(port)
            }
            Ok(None) => {
                eprintln!("WebSocket server disabled (obs_enabled=false); transcription continues");
                None
            }
            Err(e) => {
                eprintln!("Failed to bind WebSocket server: {}", e);
                return Err(e.into());
            }
        };

    if effective_port.is_some() {
        // Stored by the server, so overlays that connect later receive the saved theme.
        if let Err(error) = ws.broadcast_theme(config.subtitle_theme.clone().into_iter().collect())
        {
            eprintln!("Could not send the subtitle theme: {error}");
        }
        if let Err(error) = ws.broadcast_display(&liveaudio_network::DisplayWireMessage::from_config(&config)) {
            eprintln!("Could not send the subtitle display settings: {error}");
        }
    }

    if let Some(effective_port) = effective_port {
        // Emit ws_port event immediately over stdout JSON-lines for OpenCohost discovery
        emitter.emit_ws_port(effective_base_port, effective_port);
        // Desktop monitors read the bound port from the lock (it may differ after port fallback).
        if let Err(error) = service_lock.record_ws_port(effective_port) {
            eprintln!("Could not record the WebSocket port in the service lock: {error}");
        }
    }

    // 3. Supervised ASR Worker
    let clean_model_name = config
        .model_size
        .split_whitespace()
        .next()
        .unwrap_or("small")
        .to_string();

    let clean_lang = liveaudio_core::opencohost::language_override(&config).unwrap_or_else(|| {
        config
            .language
            .as_deref()
            .filter(|l| !l.is_empty() && *l != "auto")
            .unwrap_or("es")
            .to_string()
    });

    selected.config.init_payload = Some(worker_init_payload(
        &config,
        &clean_model_name,
        &clean_lang,
        config.context_prompt(&clean_lang),
    ));
    selected.config.decode_timeout =
        Some(Duration::from_secs(config.asr_decode_timeout_sec.into()));

    emitter.emit_asr_state("starting", Some("starting"), Some(1));
    eprintln!(
        "Spawning ASR worker ('{}' on {})...",
        clean_model_name, config.device
    );
    emitter.emit_asr_state("loading", Some("loading"), Some(1));

    let mut supervisor =
        ProcessSupervisor::new(selected.config.clone(), current_pid, parent_pid, None)?;

    let mut worker_events = supervisor.subscribe_worker_events();
    if let Err(error) = supervisor.start_internal().await {
        if selected.kind != AsrBackendKind::Ct2Cuda {
            return Err(error.into());
        }
        // A failed ct2 start is retried once on the ORT worker for this session.
        let _ = supervisor.stop_internal(Duration::from_secs(2)).await;
        let (kind, reason) = ct2_fallback(Ct2Failure::Start);
        eprintln!(
            "ct2 CUDA worker failed ({error}); falling back to ASR backend {} ({reason})",
            backend_name(kind)
        );
        let config = ort_fallback_config(&selected.config);
        supervisor = ProcessSupervisor::new(config, current_pid, parent_pid, None)?;
        worker_events = supervisor.subscribe_worker_events();
        supervisor.start_internal().await?;
    }
    eprintln!("ASR worker ready for inference");

    emitter.emit_asr_state("ready", Some("ready"), Some(1));
    emitter.emit_service_state("running");

    let supervisor_arc = Arc::new(supervisor);

    // 4. Audio Capture (CPAL), supervised: standby, reconnect and stall watchdog.
    let stream_config = cli_stream_config(&config);
    let device_label = stream_config
        .device_id
        .clone()
        .unwrap_or_else(|| "default microphone".to_string());
    let audio_source = CpalAudioSource::new().with_rnnoise_enabled(config.rnnoise_enabled);
    let (mut audio_capture, mut audio_rx) = ResilientCapture::start(
        audio_source,
        stream_config,
        liveaudio_audio::get_input_device_count,
    )
    .await?;
    let mut audio_state_rx = audio_capture.state();
    eprintln!(
        "Audio capture on {device_label} (16kHz mono): {:?}",
        *audio_state_rx.borrow_and_update()
    );

    // 5. Silero VAD (ONNX)
    let vad_cfg = VadConfig {
        sample_rate: 16000,
        chunk_size: 512,
        threshold: config.vad_threshold,
        speech_pad_ms: config.vad_speech_pad_ms,
        silence_timeout_ms: (config.silence_timeout * 1000.0).round() as u32,
        max_chunk_duration_sec: config.max_chunk_duration as f32,
    };
    let mut vad = SileroVad::new(vad_cfg)?;
    eprintln!("Silero VAD engine active");

    // Emit Ready Event (legacy compatibility)
    let mut ready_payload = serde_json::Map::new();
    ready_payload.insert("status".to_string(), serde_json::json!("ready"));
    ready_payload.insert("port".to_string(), serde_json::json!(effective_port));
    emitter.emit(ServiceEventType::Ready, ready_payload);

    let cancel_token = tokio_util::sync::CancellationToken::new();

    // Background Task: Worker events -> WebSocket Broadcast & ASR status relay
    let ws_clone = ws.clone();
    let cancel_worker = cancel_token.clone();
    let active_style = config.subtitle_style.clone();
    let backlog_policy = BacklogPolicy::from_config(&config.subtitle_backlog_policy);
    let max_live_delay_sec = config.subtitle_max_live_delay_sec;
    let catchup_interval_sec = config.subtitle_catchup_interval_sec;
    let pending_utterances = Arc::new(std::sync::Mutex::new(PendingUtteranceTracker::default()));
    let pending_events = pending_utterances.clone();
    let emitter_worker = emitter.clone();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_worker.cancelled() => break,
                msg_res = worker_events.recv() => {
                    match msg_res {
                        Ok(val) => {
                            if let Some(event_name) = val.get("event").and_then(|v| v.as_str()) {
                                match event_name {
                                    "transcription_result" => {
                                        if let Some(payload) = val.get("payload") {
                                            let text = transcript_text_from_result(payload);
                                            let utt_id = payload.get("utterance_id").and_then(|u| u.as_str()).unwrap_or("utt");
                                            let inference_sec = payload.get("inference_sec").and_then(|d| d.as_f64())
                                                .or_else(|| payload.get("latency_sec").and_then(|d| d.as_f64())).unwrap_or(0.0);
                                            let timing = pending_events.lock().unwrap_or_else(|p| p.into_inner()).complete(utt_id, inference_sec);
                                            if !text.is_empty() {
                                                let dur_sec = payload.get("duration_sec").and_then(|d| d.as_f64()).unwrap_or(3.0);
                                                eprintln!("[ASR Transcription] [{}] \"{}\" ({:.2}s)", utt_id, text, dur_sec);

                                                let wire_msg = subtitle_from_worker_result(
                                                    utt_id.to_string(),
                                                    presentation_text(&text),
                                                    active_style.clone(),
                                                    inference_sec,
                                                    timing,
                                                    backlog_policy,
                                                    max_live_delay_sec,
                                                    catchup_interval_sec,
                                                );
                                                if let Some(wire_msg) = wire_msg {
                                                    let _ = ws_clone.broadcast_subtitle(&wire_msg);
                                                }
                                            }
                                        }
                                    }
                                    "ready" => {
                                        emitter_worker.emit_asr_state("ready", Some("ready"), Some(1));
                                    }
                                    "download_progress" => {
                                        emitter_worker.emit_asr_state("downloading", Some("downloading"), Some(1));
                                    }
                                    "error" => {
                                        if let Some(code) = val.get("payload").and_then(|p| p.get("code")).and_then(|c| c.as_str()) {
                                            if code == "cuda_oom" {
                                                emitter_worker.emit_asr_state("fallback_cpu", Some("fallback_cpu"), Some(1));
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    // Background Task: Audio Capture -> VAD -> Supervisor Transcribe Command
    let cancel_audio = cancel_token.clone();
    let supervisor_audio = supervisor_arc.clone();
    let lang_clone = clean_lang.clone();
    let decode_timeout_ms = u64::from(config.asr_decode_timeout_sec) * 1000;

    let pre_buffer_capacity = vad.config().pre_buffer_chunks().max(1);
    let max_samples = (16000.0 * config.max_chunk_duration.ceil()) as usize;
    let ws_audio = ws.clone();
    let acoustic_events_enabled = config.acoustic_events_enabled;

    let audio_task = tokio::spawn(async move {
        let mut utterance_samples: Vec<f32> = Vec::with_capacity(max_samples.max(16000 * 5));
        let mut pre_roll_chunks: VecDeque<Vec<f32>> =
            VecDeque::with_capacity(pre_buffer_capacity + 1);
        let mut is_in_utterance = false;
        let mut utterance_seq = 0u64;
        let mut acoustic_lifecycle = AcousticEventLifecycle::new();
        let mut close_reason = AcousticSpeechEndReason::ServiceStopped;

        'capture: loop {
            tokio::select! {
                _ = cancel_audio.cancelled() => break,
                Ok(()) = audio_state_rx.changed() => {
                    // No service event type fits capture state; stdout stays JSON-lines only.
                    eprintln!("Audio capture state: {:?}", *audio_state_rx.borrow_and_update());
                }
                chunk_opt = audio_rx.recv() => {
                    let chunk = match chunk_opt {
                        Some(c) => {
                            if capture_error_preempts_audio(&audio_rx) {
                                close_reason = AcousticSpeechEndReason::CaptureError;
                                break 'capture;
                            }
                            c
                        },
                        None => {
                            close_reason = audio_receiver_close_reason(&audio_rx);
                            break;
                        },
                    };

                    for frame in chunk.samples.chunks_exact(512) {
                        if capture_error_preempts_audio(&audio_rx) {
                            close_reason = AcousticSpeechEndReason::CaptureError;
                            break 'capture;
                        }
                        match vad.evaluate_chunk(frame) {
                            Ok(decision) => {
                                observe_and_publish_acoustic_transition(
                                    &mut acoustic_lifecycle,
                                    &ws_audio,
                                    acoustic_events_enabled,
                                    decision.transition,
                                );
                                match decision.transition {
                                    VadTransition::SpeechStart => {
                                        is_in_utterance = true;
                                        utterance_samples.clear();
                                        for pre in pre_roll_chunks.drain(..) {
                                            utterance_samples.extend_from_slice(&pre);
                                        }
                                        utterance_samples.extend_from_slice(frame);
                                    }
                                    VadTransition::SpeechEnd { duration_ms, .. } => {
                                        if is_in_utterance {
                                            utterance_samples.extend_from_slice(frame);
                                            is_in_utterance = false;

                                            if utterance_samples.len() >= 4800 {
                                                utterance_seq += 1;
                                                let b64_audio = encode_f32_le_base64(&utterance_samples);
                                                let cmd = serde_json::json!({
                                                    "version": 1,
                                                    "cmd": "transcribe",
                                                    "timestamp_ms": SystemTime::now()
                                                        .duration_since(UNIX_EPOCH)
                                                        .map(|d| d.as_millis() as u64)
                                                        .unwrap_or(0),
                                                    "payload": {
                                                        "utterance_id": format!("utt_{}", utterance_seq),
                                                        "sequence": utterance_seq,
                                                        "audio_data": b64_audio,
                                                        "sample_rate": 16000,
                                                        "channels": 1,
                                                        "duration_ms": duration_ms,
                                                        "language": lang_clone,
                                                        "timeout_ms": decode_timeout_ms,
                                                    }
                                                });
                                                let utterance_id = format!("utt_{}", utterance_seq);
                                                let created_at_sec = SystemTime::now().duration_since(UNIX_EPOCH)
                                                    .map(|d| d.as_secs_f64()).unwrap_or(0.0);
                                                pending_utterances.lock().unwrap_or_else(|p| p.into_inner()).track(utterance_id.clone(), created_at_sec);
                                                if send_audio_command_until_cancelled(
                                                    &supervisor_audio,
                                                    &cancel_audio,
                                                    &cmd,
                                                )
                                                .await
                                                .is_err()
                                                {
                                                    pending_utterances.lock().unwrap_or_else(|p| p.into_inner()).remove(&utterance_id);
                                                }
                                            }
                                            utterance_samples.clear();
                                        }
                                    }
                                    VadTransition::None => {
                                        if is_in_utterance {
                                            utterance_samples.extend_from_slice(frame);
                                            if utterance_samples.len() >= max_samples {
                                                utterance_samples.truncate(max_samples);
                                            }
                                        } else {
                                            if pre_roll_chunks.len() >= pre_buffer_capacity {
                                                pre_roll_chunks.pop_front();
                                            }
                                            pre_roll_chunks.push_back(frame.to_vec());
                                        }
                                    }
                                }
                            }
                            Err(e) => {
                                eprintln!("Silero VAD evaluation error: {e}");
                                is_in_utterance = false;
                                utterance_samples.clear();
                                vad.reset();
                            }
                        }
                    }
                }
            }
        }
        if audio_rx.capture_failed() {
            close_reason = AcousticSpeechEndReason::CaptureError;
        }
        close_and_publish_acoustic_attempt(
            &mut acoustic_lifecycle,
            &ws_audio,
            acoustic_events_enabled,
            close_reason,
        );
        audio_capture.stop().await;
    });

    // Parent PID Watchdog
    if parent_pid > 0 {
        let cancel_watchdog = cancel_token.clone();
        tokio::spawn(async move {
            loop {
                sleep(Duration::from_secs(1)).await;
                if !is_parent_alive(parent_pid) {
                    eprintln!(
                        "\nParent process PID {} died. Triggering graceful shutdown.",
                        parent_pid
                    );
                    cancel_watchdog.cancel();
                    break;
                }
            }
        });
    }

    eprintln!("\nLiveAudio service daemon running. Waiting for audio / connections... (Press Ctrl+C to stop)");

    tokio::select! {
        _ = tokio::signal::ctrl_c() => {
            eprintln!("\nReceived Ctrl+C interrupt.");
        }
        _ = cancel_token.cancelled() => {
            eprintln!("\nShutdown triggered.");
        }
    }

    cancel_token.cancel();
    audio_task.await?;
    emitter.emit_service_state("stopping");

    // Only a confirmed worker exit is reported as stopped.
    match shut_down_worker(&supervisor_arc).await {
        Ok(()) => {
            emitter.emit(ServiceEventType::Stopped, serde_json::Map::new());
            eprintln!("LiveAudio service shutdown completed: worker stopped.");
            Ok(())
        }
        Err(error) => {
            eprintln!("LiveAudio service shutdown incomplete: {error}");
            Err(error.into())
        }
    }
}

/// Longest the CLI waits for the worker to exit after asking it to shut down.
const WORKER_SHUTDOWN_GRACE: Duration = Duration::from_millis(1500);

/// Stops the worker through the supervisor's bounded stop: the shutdown request is queued
/// under the grace deadline, then the worker is force-killed and reaped if it does not exit.
async fn shut_down_worker(supervisor: &ProcessSupervisor) -> Result<(), SupervisorError> {
    supervisor.stop_internal(WORKER_SHUTDOWN_GRACE).await
}

async fn list_devices() -> Result<(), Box<dyn std::error::Error>> {
    let enumerated = liveaudio_audio::enumerate_cpal_devices()?;
    println!("=== Audio Input Devices (id for audio_device.id) ===");
    for line in device_list_lines(&enumerated) {
        println!("{line}");
    }
    Ok(())
}

async fn run_doctor() -> Result<(), Box<dyn std::error::Error>> {
    println!("=== LiveAudio Doctor ===");
    println!("OS: {}", std::env::consts::OS);
    println!("Architecture: {}", std::env::consts::ARCH);

    println!(
        "{}",
        job_object_status(cfg!(windows), || JobObject::create().map(drop))
    );

    // Native ASR Worker Discovery
    match discover_native_worker() {
        Some(worker) => println!("Native ASR Worker: DISCOVERED ({})", worker.display()),
        None => println!("Native ASR Worker: NOT FOUND"),
    }
    match discover_ort_dylib() {
        Some(dylib) => println!("ONNX Runtime Library: DISCOVERED ({})", dylib.display()),
        None => println!("ONNX Runtime Library: NOT FOUND"),
    }

    // GPU / NVIDIA runtime / backend selection
    let adapters = detect_gpu_adapters();
    let driver = cuda_driver_version();
    let nvidia = nvidia_runtime_status(&nvidia_runtime_dir());
    let ct2_worker = discover_ct2_worker();
    let pref = load_config().unwrap_or_default().asr_backend;
    let selected = select_backend(&pref, &adapters, driver, &nvidia, ct2_worker.as_deref());
    for line in doctor_lines(&adapters, driver, &nvidia, ct2_worker.as_deref(), selected) {
        println!("{line}");
    }

    // Model Cache Directory Layout
    let data_home = get_data_home();
    let hf_cache = get_hf_home();
    println!("App Data Home: {}", data_home.display());
    println!("HuggingFace Cache (HF_HOME): {}", hf_cache.display());

    println!("{}", unicode_path_status(&std::env::temp_dir()));

    // Candidate port range
    let ports = candidate_ports(8765, None);
    println!("WebSocket Port candidates: {:?}", ports);

    println!("Diagnostics complete.");
    Ok(())
}

#[cfg(test)]
mod headless_parity_tests {
    use super::*;
    use liveaudio_audio::AudioDeviceInfo;
    use liveaudio_core::LiveAudioConfig;

    #[test]
    fn serve_capture_uses_the_persisted_audio_device() {
        let config = LiveAudioConfig {
            audio_device: Some(serde_json::json!({ "id": "loopback:Speakers" })),
            ..LiveAudioConfig::default()
        };
        let stream = cli_stream_config(&config);
        assert_eq!(stream.device_id.as_deref(), Some("loopback:Speakers"));
        assert_eq!((stream.sample_rate, stream.channels), (16000, 1));
        assert_eq!(
            cli_stream_config(&LiveAudioConfig::default()).device_id,
            None
        );
    }

    #[test]
    fn devices_lists_selectable_ids_from_the_enumerator() {
        let enumerated = vec![
            AudioDeviceInfo::new("Mic (USB)", "Mic (USB)", true, 1, vec![48000], false),
            AudioDeviceInfo::new("loopback:Speakers", "Speakers", false, 2, vec![48000], true),
        ];
        let lines = device_list_lines(&enumerated);
        assert!(lines.iter().any(|l| l.contains("[default_microphone]")));
        assert_eq!(
            lines.iter().any(|l| l.contains("[default_loopback]")),
            cfg!(any(target_os = "windows", target_os = "linux"))
        );
        assert!(lines
            .iter()
            .any(|l| l.contains("[Mic (USB)]") && l.ends_with("[DEFAULT]")));
        assert!(lines.iter().any(|l| l.contains("[loopback:Speakers]")));
        assert!(!lines.iter().any(|l| l.contains("[0]") || l.contains("[1]")));
    }

    #[test]
    fn doctor_reports_job_object_only_where_it_applies() {
        assert!(job_object_status(false, || Ok(())).contains("NOT APPLICABLE"));
        assert!(job_object_status(true, || Ok(())).contains("AVAILABLE"));
        let failed = job_object_status(true, || Err(std::io::Error::other("denied")));
        assert!(failed.contains("UNAVAILABLE") && failed.contains("denied"));
    }

    #[test]
    fn doctor_unicode_path_check_really_writes_and_cleans_up() {
        let root = std::env::temp_dir().join(format!("liveaudio-doctor-{}", std::process::id()));
        std::fs::create_dir_all(&root).expect("root");
        let line = unicode_path_status(&root);
        assert!(line.contains("VERIFIED"), "{line}");
        assert_eq!(std::fs::read_dir(&root).expect("read root").count(), 0);

        let not_a_dir = root.join("plain-file");
        std::fs::write(&not_a_dir, b"x").expect("file");
        assert!(unicode_path_status(&not_a_dir).contains("FAILED"));
        let _ = std::fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod shutdown_tests {
    use super::*;
    use liveaudio_core::supervisor::WorkerProcessConfig;
    use std::time::Instant;

    #[tokio::test]
    async fn shutdown_stops_a_worker_that_ignores_the_shutdown_command() {
        #[cfg(windows)]
        let (command, args) = (
            "powershell.exe".to_string(),
            vec![
                "-NoProfile".to_string(),
                "-NonInteractive".to_string(),
                "-Command".to_string(),
                "Write-Output '{\"event\":\"ready\"}'; Start-Sleep -Seconds 60".to_string(),
            ],
        );
        #[cfg(not(windows))]
        let (command, args) = (
            "sh".to_string(),
            vec![
                "-c".to_string(),
                "printf '{\"event\":\"ready\"}\\n'; sleep 60".to_string(),
            ],
        );

        let config = WorkerProcessConfig {
            name: "cli-shutdown-worker".to_string(),
            command,
            args,
            ready_timeout: Duration::from_secs(5),
            auto_respawn: false,
            ..WorkerProcessConfig::default()
        };
        let mut supervisor = ProcessSupervisor::new(config, std::process::id(), 0, None)
            .expect("supervisor creation");
        supervisor
            .start_internal()
            .await
            .expect("mock worker ready handshake");
        let pid = supervisor.child_pid().await.expect("worker pid");

        let started = Instant::now();
        shut_down_worker(&supervisor)
            .await
            .expect("shutdown must stop the worker within its bound");
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(!is_parent_alive(pid), "shutdown must reap the worker");
    }
}
