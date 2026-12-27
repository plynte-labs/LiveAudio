# Changelog

Todos los cambios notables de LiveAudio se documentan aquí.

---

## [1.6.7] - 2026-12-26

### Fixed

- **High CPU use while listening** — The voice detector kept several CPU cores busy the whole time transcription was running, even in silence. On an 8-core test PC the app went from about 2.7 cores to 0.02, with identical voice detection. It affected every version since 1.5.0, with any model or compute device.

---

## [1.6.6] - 2026-12-01

### Added

- **Ribbon stack order** — Choose whether the newest Ribbon line appears on top (default) or below, in book reading order. Thanks to [@scryptkyddy](https://github.com/scryptkyddy) for the idea ([#40](https://github.com/plynte-labs/LiveAudio/issues/40)).
- **Reading-speed subtitle duration** — Each subtitle now stays on screen as long as it takes to read it: characters ÷ reading speed (default 15 chars/s), within a minimum (5 s) and a maximum (15 s). Long lines no longer disappear before viewers can finish them. The three settings live in the Subtitles tab; overlay URLs can override them with `?min=`, `?max=` and `?cps=`. A custom "Time on screen" from a saved style becomes the new minimum.
- **"Parakeet (Recommended)" profile** — CPU-first preset that runs on any PC without CUDA; it is the default for new installs. Existing profiles are unchanged.

### Changed

- **Display settings reach the OBS overlay** — Display mode, Ribbon lines, Ribbon order and the duration settings are sent to open overlays over WebSocket when you save (and to overlays that connect later), with no URL change. URL parameters still win when present.
- **Explicit save on every tab** — Home, Subtitles, Style and Advanced show an "Unsaved changes" chip and ask Save or Discard when you leave the tab or close the app. Style no longer saves on every change: edits show in the in-app preview and reach OBS when you press Save.
- **Ribbon Order** is enabled only when Display Mode is Ribbon, with a tooltip explaining how to enable it.
- **Details menu redesigned** — WebSocket, VAD, model, device and audio input in readable label/value rows that wrap instead of being cut off; the VAD indicator moved into it.
- **Confirmation before clearing** the live subtitle feed and the event log.
- **Frontend split into modules** — `app.js` was split into focused ES modules; the frontend test suite now checks behavior instead of source text.
- The Live Subtitles Feed "Test" button was removed.

### Fixed

- **Engine and performance card overflowed** horizontally on small windows; Model and Compute now stack in one column.
- **Spanish text in the English UI** — The hardware status prefix ("Configurado"), the default audio device suffix, the prompt suggestion toast and the event log button titles are now translated.
- **Maximize/Restore button** shows the right label for the window state.

---

## [1.6.5] - 2026-11-24

**Parakeet es ahora el modelo recomendado** en lugar de Whisper para español e inglés: casi no alucina frases en silencio o ruido y en CPU es aproximadamente el doble de rápido que Whisper `small`. Whisper sigue disponible para otros idiomas, la traducción al inglés y el prompt de contexto.

### Agregado

- **Modelo local Parakeet-TDT 0.6B v3 (NVIDIA, CC-BY-4.0)** — int8 en CPU (~0.7 GB) y encoder de precisión completa en GPU mediante DirectML/CUDA, descargado bajo demanda (~2.5 GB) con respaldo automático a CPU y detección automática de idioma ES/EN.
- **Opción "Seguir idioma de OpenCohost"** — Con línea de estado del idioma detectado.

### Cambiado

- **Worker CUDA con ciclo de release propio** — El pin de `ct2-worker.pin.json` sigue la versión del crate del worker y apunta al release `ct2-worker-vX.Y.Z`, por lo que una versión nueva de la app ya no obliga a recompilar y subir el worker. Si un worker habla otra versión del protocolo, se detiene al iniciar y la app vuelve a ONNX Runtime.
- **Worker CUDA `ct2-worker-v1.6.0` publicado** — Compilado con CUDA 12.8 y validado con el runtime cuBLAS 12.8 / cuDNN 9 que la app descarga; la aceleración NVIDIA para Whisper queda disponible.
- **Oferta de aceleración NVIDIA** — Se oculta, y la instalación se rechaza antes de descargar, cuando el worker CUDA aún no está publicado.
- **Pestaña Avanzado reorganizada** en secciones con iconos.
- **Selector "Modelo" agrupado** por Whisper/Parakeet.
- **El control de hilos de CPU** solo está activo cuando se usa CPU.
- **Hilos de CPU automáticos** — Nuevo interruptor "Automático" (activado por defecto): usa la mitad de los núcleos y deshabilita el control manual. Una configuración anterior con un número de hilos personalizado se conserva en modo manual.
- **Interruptores de prompt y blacklist** — En Avanzado, "Usar prompt de contexto" y "Filtrar frases de la blacklist" (activados por defecto) permiten apagar cada función sin borrar el texto. El prompt solo afecta a los modelos Whisper; Parakeet lo ignora.
- **Iconos de sección** en la pantalla principal.
- **Indicadores "Detenido" e "Inactivo" eliminados.**

### Corregido

- **Blacklist por palabras completas y solo en los bordes** — Antes cualquier coincidencia, incluso dentro de otra palabra ("comemos" por "memos", "unlikely" por "like"), descartaba la frase completa. Ahora solo se comparan palabras completas: si la frase es solo texto vetado se descarta, si la frase vetada está al inicio o al final se recorta y se conserva el resto, y en medio del texto no se toca. Se quitaron `like`, `gracias` y `memos` de las listas predeterminadas (las listas guardadas por el usuario no se modifican).
- **Textos de Vocabulario y filtros traducidos** — Las ayudas y ejemplos del prompt y de la blacklist, el título del indicador de hardware, el selector de idioma, el botón de cerrar, los puertos y varios avisos seguían el idioma español aunque la interfaz estuviera en inglés. La ayuda de la blacklist describe ahora el recorte en los bordes.
- **Instalador de Windows** publicado de nuevo como `LiveAudio-Setup-<versión>.exe`.
- **Resolución de `pactl`** movida fuera del runtime asíncrono.
- **Advertencias de Rust 1.100** (`try_update`, `homepage` redundante).
- **Registro de eventos traducido** — Las líneas de servicio, estado, preparación del entorno y las fases del worker siguen el idioma de la interfaz.

### Agregado (Linux)

- **Audio y Loopback nativo en Linux** — Enumeración amigable de micrófonos y captura de audio del sistema (`default_loopback`) mediante monitores PipeWire/PulseAudio con respaldo automático a ALSA y filtrado de dispositivos virtuales ruidosos.
- **Empaquetado `.AppImage` + `.deb` y actualizador en Linux** — `tauri.linux.conf.json` genera paquetes `.AppImage` y `.deb`; el actualizador integrado soporta actualizaciones firmadas para `linux-x86_64` (`.AppImage`), mientras que instalaciones `.deb` reciben aviso para actualizar desde GitHub Releases.
- **Contención de procesos huérfanos en Linux** — El supervisor aplica `PR_SET_PDEATHSIG` (`SIGKILL`) al sidecar ASR para garantizar cierre limpio si el proceso padre termina abruptamente.
- **Fuentes del sistema en Linux e higiene de `xdg-open` en AppImage** — Descubrimiento de fuentes instaladas mediante `fc-list : family` en `liveaudio-core`, y limpieza de `APPIMAGE`, `APPDIR`, `LD_LIBRARY_PATH` y `LD_PRELOAD` al lanzar `xdg-open` desde un AppImage.

### Cambiado (Linux)

- **Descarga oficial de ONNX Runtime 1.24.4 en Linux desde NuGet** — `node packaging/fetch_onnxruntime.mjs` obtiene el paquete oficial `Microsoft.ML.OnnxRuntime` 1.24.4 con verificación SHA-256, y el worker ASR standalone descubre `../lib/LiveAudio/onnxruntime/linux-x64/libonnxruntime.so.1.24.4`.
- **Guardia de plataforma para runtime NVIDIA** — `install_nvidia_runtime` rechaza ejecución fuera de Windows sin tocar red ni disco.
- **Textos de interfaz neutrales por plataforma** — Las etiquetas de interfaz reemplazan referencias fijas a Windows (`WASAPI Loopback`, `DirectML / CPU`) por etiquetas multiplataforma (`System Audio (Loopback)` / `Audio del sistema (Loopback)` y `Compatible (GPU / CPU)`).

---

## [1.6.0] - 2026-11-13

### Agregado

- **Actualizador integrado en la aplicación (In-App Updater)** — Soporte de actualizaciones automáticas seguras mediante `tauri-plugin-updater` en Windows (instalador NSIS pasivo).
- **Protección de transmisiones (Stream Safety)** — Bloqueo estricto de descargas e instalaciones mientras la transcripción esté activa o existan clientes OBS conectados. Opción de "Instalar al cerrar" diferida.
- **Verificación criptográfica Minisign** — Verificación obligatoria de firmas Ed25519 antes de ejecutar cualquier instalador de actualización.
- **Control de privacidad en Ajustes** — Selector para activar o desactivar la comprobación periódica (cada 24 h) de versiones en GitHub Releases; el audio y las transcripciones permanecen 100% locales en la máquina.
- **Arquitectura 100% Rust + Tauri 2 Nativa (Zero Python)** — Eliminación completa de dependencias de Python y de entornos virtuales. Motor de transcripción ASR migrado a Rust nativo con aceleración por hardware DirectX 12 mediante ONNX Runtime DirectML (`onnxruntime.dll` + `DirectML.dll`) en Windows y fallback CPU multi-hilo en Windows y Linux.
- **Motor NVIDIA CUDA opcional** — Worker ASR CTranslate2 y runtime NVIDIA cuBLAS/cuDNN, descargados solo tras una acción explícita del usuario. La descarga del worker está fijada por URL, SHA-256 y tamaño.
- **Lista de puertos permitidos del WebSocket en Avanzado** — Elige qué puertos loopback locales pueden conectarse al servidor WebSocket en Ajustes > Avanzado > Conexiones locales permitidas.

### Cambiado

- **Limpieza de restos de uv/Python** — Se elimina el subcomando `liveaudio-cli setup-runtime` (ya no aprovisiona nada), los shims de `uv`/Python en `liveaudio-core::runtime`, la variable `TORCH_HOME` del worker y la documentación de desarrollo basada en `uv`.
- **Aviso de privacidad y alcance de red** — Documentación actualizada para reflejar con precisión la consulta periódica a GitHub Releases y la descarga de modelos en primer inicio.

- **Control granular de permisos MCP (Model Context Protocol)** — Sustitución del switch único `mcp_enabled` por dos opciones independientes en Ajustes > Avanzado: `mcp_style_enabled` (bajo riesgo, lectura/escritura de temas, estilos, presets y modo de subtítulos) y `mcp_system_enabled` (riesgo medio, parámetros de modelo, VAD, dispositivo, prompts y red). Migración automática segura: configs previas con `mcp_enabled: true` activan únicamente `mcp_style_enabled` (bajo riesgo), dejando `mcp_system_enabled` apagado para requerir activación intencionada del usuario; quien utilizaba MCP para control completo del sistema debe reactivar el switch de sistema en Ajustes > Avanzado. Se retira `ws_allowed_loopback_ports` de las claves parcheables por agentes: la lista blanca de puertos para la lectura de transcripciones queda restringida exclusivamente a la UI de escritorio y Tauri IPC.
- **ONNX Runtime 1.24.4 unificado y descargado en build** — Windows y Linux usan la misma versión; los binarios de ONNX Runtime/DirectML ya no se versionan en git: `node packaging/fetch_onnxruntime.mjs` los descarga de fuentes oficiales verificando SHA-256 (CI y release lo ejecutan). La licencia de DirectML se distribuye con la app.
- **El AppImage de Linux encuentra el ONNX Runtime incluido** — El worker y el core resuelven la librería de ONNX Runtime desde el directorio de recursos de Tauri en Linux.
- **La instalación CUDA verifica primero el worker** — El worker CUDA fijado se descarga y verifica por SHA-256 antes de bajar los archivos del runtime de NVIDIA.
- **Actualización al cerrar limitada a 120 s** — La instalación de la actualización al cerrar tiene un límite de 120 segundos.
- **Actualizador integrado solo en Windows** — En Linux las actualizaciones son manuales. Los artefactos de Linux son el AppImage, el paquete `.deb` y el archivo del CLI.
- **Límite de conexiones y de mensajes del WebSocket** — El servidor acepta como máximo 64 conexiones simultáneas y cierra las que envían mensajes o frames entrantes de más de 64 KiB.
- **El overlay del directorio de trabajo solo aplica en debug** — El HTML del overlay relativo al directorio de trabajo solo se usa en builds de debug.
- **Descargas de modelos Whisper fijadas** — Los repositorios Whisper integrados están fijados a un commit. Las descargas se verifican contra el tamaño y el SHA-256 LFS del Hub antes de usarse.
- **Content Security Policy estricta** — La ventana de la app corre con una CSP estricta: sin scripts inline ni eval y sin objetos embebidos.
- **"Borrar datos de la app" del desinstalador es completo** — La opción ahora borra `%APPDATA%\LiveAudio` (config y sesiones) y `%LOCALAPPDATA%\LiveAudio` (modelos y runtime CUDA). Nunca se ejecuta durante una actualización.
- **Los builds de release fijan el CLI de Tauri** — Los builds de release usan `@tauri-apps/cli@2.12.1` y `cargo build --locked`.
- **CI corre todos los tests JS en develop** — CI corre todas las suites de `tests-js` y el harness del frontend en pushes a `master` y `develop`.

### Aviso de Migración

- Los usuarios en la versión 1.5.1 o anterior deben instalar la versión 1.6.0 manualmente una vez desde GitHub Releases, ya que las versiones anteriores no incluyen el módulo de actualización ni la clave pública de verificación.
- **Migración MCP:** Usuarios que tenían activado el switch anterior `mcp_enabled` mantendrán activo únicamente el switch de estilos (`mcp_style_enabled`). Quien usaba MCP completo debe reactivar manualmente el switch de sistema (`mcp_system_enabled`) en Ajustes > Avanzado.

---

## [1.2.7] - 2026-10-07

### Mejorado

- Preparación ASR: estados de caché, descarga, carga y disponibilidad visibles; avisos de espera con tiempo de etapa y contadores de bytes legibles, sin porcentajes globales estimados.

### Corregido

- Instalador Windows: validación HTTPS nativa mediante un contexto TLS específico y backend incluido, manteniendo las comprobaciones de certificados y hostname. El propietario confirmó que rc4 funciona en su equipo Windows y en una VM; no se certifica una instantánea limpia sin certificados previamente descargados ni todas las políticas de red posibles.

## [1.2.7rc4] - 2026-10-07

### Corregido

- Instalador Windows: las solicitudes HTTPS del launcher usan validación nativa de certificados mediante un contexto TLS específico, sin desactivar la comprobación de certificados ni de hostname. El backend se incluye en el ejecutable; las políticas y conectividad del sistema siguen condicionando las actualizaciones de certificados. La validación en una VM Windows limpia queda pendiente.

## [1.2.7rc3] - 2026-10-07

### Mejorado

- Preparación ASR: avisos de espera cada 15 segundos con tiempo de la etapa, sin implicar avance de red; los contadores pequeños usan B/KiB en lugar de redondear a 0.0 MiB.

## [1.2.7rc2] - 2026-10-07

### Corregido

- Preparación ASR visible: consulta de caché, descarga con bytes disponibles cuando se informan (incluye datos reanudados), carga GPU/CPU y listo; sin porcentajes globales estimados. Aviso de posible descarte de audio en cola y carga alternativa CPU sin volver a descargar.

## [1.2.6] — 2026-08-03

### Agregado

- **Asistente nativo de selección de rutas y migración** — El instalador incluye un diálogo visual nativo (`_prompt_migration`) que detecta instalaciones previas en `AppData` ofreciendo mantener la ubicación o migrar a una ruta personalizada (ej. Disco `E:\`), transfiriendo `data/` (`config.json` y `sessions/`) de forma segura y liberando espacio en `C:\`.
- **Registro global de ubicación** — Persistencia de la ruta de instalación elegida en `%APPDATA%\LiveAudio\install_location.json` para ejecuciones futuras.
- **Progreso en tiempo real de ASR** — Notificación continua y en paralelo del porcentaje de descarga/inicialización de modelos Whisper (ej. `[IA PROGRESO] 45% (185.0M/480.0M)`).
- **Protección de hot-swap** — Deshabilitación automática del botón "Aplicar cambios" mientras la descarga o inicialización de ASR esté activa para prevenir la cancelación de cargas en progreso.

---

## [1.2.5] — 2026-08-03

### Corregido

- **Carga instantánea de modelos ASR local (`local_files_only=True`)** — Reparada la demora síncrona de hasta 3 minutos producida por peticiones de red a Hugging Face en cada inicio. Ahora el motor carga maquetas en disco de forma instantánea (~0.6s) y degrada suavemente a CPU si CUDA falla.

---

## [1.2.4] — 2026-08-03

### Agregado

- **Seguridad y compatibilidad de Origin en WebSocket** — El servidor WebSocket valida el Origin de las conexiones entrantes para bloquear accesos no autorizados desde navegadores externos, permitiendo únicamente integraciones locales loopback (localhost, 127.0.0.1 y ::1) y fuentes de navegador de OBS.
- **Descubrimiento automático de puerto fallback WS** — Si el puerto principal de WebSocket está ocupado, se escanean y ofrecen automáticamente puertos alternativos desde la UI.
- **Toggles independientes para sinks de disco y puerto WS** — Control independiente desde la interfaz para persistencia en archivo de texto o emisión WebSocket.

### Corregido

- **Recuperación de bloqueo silencioso de configuración** — Reparada la falla donde un bloqueo huérfano de `config.json` descartaba cambios de ajustes en silencio. Ahora las escrituras son atómicas y los bloqueos obsoletos (>30s) se limpian automáticamente.
- **Visibilidad del Overlay OBS** — El renderizado de subtítulos en `subtitulos_obs.html` ya no depende de `requestAnimationFrame`, asegurando actualización continua aun cuando la pestaña o el navegador de OBS no esté visible/enfocado.

### Rendimiento

- **Inicialización diferida del Manager** — Postergación de la creación del `Manager` de multiprocessing hasta su primer uso real, reduciendo la huella de memoria y el tiempo de arranque inicial de la interfaz.

---

## [1.2.3] — 2026-07-10

### Corregido

- **Fallo silencioso cuando el puerto WebSocket está ocupado** — si otra aplicación ya usaba el puerto de subtítulos (`ws_port`, por defecto 8765), el servidor WebSocket moría al iniciar mientras la app seguía registrando "Subtitulo enviado a OBS" (ese log medía el encolado interno, no la entrega real) y OBS conectaba con la aplicación equivocada sin mostrar error. Ahora: chequeo previo del puerto antes de arrancar el sistema (diálogo claro con el puerto en conflicto y las dos soluciones: cerrar la otra aplicación o cambiar `ws_port` en `config.json` y agregar `?port=` a la URL del navegador en OBS), monitoreo de salud del proceso WebSocket (a los 2 s del arranque y luego cada 5 s, avisa en consola y en el estado sin robar el foco en medio del stream) y mensaje específico de "puerto en uso" en el log del servidor. En POSIX el chequeo replica el `SO_REUSEADDR` del bind real para no dar falsos "ocupado" por sockets en TIME_WAIT tras un Stop→Start normal.

### Tests

- 8 tests nuevos (TDD): probe de puerto libre/ocupado, camino de error de bind ejercido en proceso, wiring de la GUI y paridad de claves i18n es/en. Suite total: 551.

---

## [1.2.2] — 2026-07-01

### Corregido

- **Actualizaciones in-app visibles y accionables** — el aviso de update ya no se pierde cuando la app detecta una versión nueva en la pantalla de bienvenida y luego reconstruye la pantalla principal. La versión detectada queda guardada como estado de la app y el aviso se vuelve a renderizar al entrar al panel principal.
- **Cadencia del updater** — el chequeo ahora corre en el primer inicio del día y luego, como máximo, cada 6 horas. Si no hay internet o falla la consulta, no interrumpe al usuario ni persiste un timestamp falso.
- **UX de update** — el banner mantiene “Actualizar ahora” y agrega “Más tarde” para posponer el aviso durante la sesión.
- **Versión visible** — la pantalla de bienvenida muestra la versión actual de LiveAudio para evitar confusión entre builds instalados y ejecuciones desde código fuente.

### Tests

- Cobertura agregada para cadencia del updater, fallos de red silenciosos, ciclo de vida del banner al reconstruir la UI y etiqueta de versión en bienvenida.

---

## [1.2.1] — 2026-06-27

### Corregido

- **Ventana casi invisible al cambiar de monitor / redimensionar** — CustomTkinter bajaba la opacidad de la ventana a 0.15 ante un cambio de DPI y la restauraba sin `try/finally`; si algo fallaba en el medio quedaba clavada en 15%. Se desactiva el DPI awareness automático de CTk al import (app y diálogo de crash) y se agrega `minsize` de ventana y de la columna de ajustes para que el panel en vivo no colapse al achicar. (ADR-013)
- **Cierre del proceso Manager** — `_shutdown()` ahora cierra explícitamente el `mp.Manager` del config compartido en vez de dejarlo para el `atexit`. (ADR-014)

### Rendimiento

- **RAM base: procesos GUI y WebSocket libres de torch** — en Windows `spawn` reimportaba torch en cada proceso. La GUI, el servidor WebSocket y el Manager ya no cargan torch ni faster-whisper: imports diferidos al sitio de spawn vía shims libres de torch (`core/workers.py`), enumeración de dispositivos en un módulo sin torch (`core/devices.py`), sonda CUDA out-of-process (`utils/cuda.py`, porque `import ctranslate2` arrastra torch) y localización de `torch/lib` vía `find_spec` sin importar torch (`utils/dllpath.py`). (ADR-014)
- **Fuga de RAM en sesiones largas** — el Silero VAD corría sin `torch.inference_mode()`, acumulando un grafo de autograd anclado a su estado LSTM persistente que nunca se liberaba. Medido: +583 MB / 20k chunks sin el guard, vs 0 MB plano con él. (ADR-015)

### Documentación

- ADR-013/014/015 en `docs/ARCHITECTURE_DECISIONS.md`; "decision ladder" de minimalismo en `CLAUDE.md` y `AGENTS.md`; proposals de seguimiento en `openspec/changes/` (probe CUDA en build frozen, allocator nativo del ASR, fallback cuda→cpu).

### Tests

- `tests/test_lazy_imports.py` — garantiza que importar la GUI no cargue torch/faster-whisper/ctranslate2. Suite total: 537 en verde.

---

## [1.1.0] — 2026-06-10 (sin publicar)

### Nuevo sistema de empaquetado y distribución

Reemplazo completo del workflow de distribución portable (Python embebido + launcher C# + PyInstaller) por un instalador liviano basado en [uv](https://docs.astral.sh/uv/).

- **Instalador bootstrapper** — `LiveAudio-Setup-X.Y.Z.exe` (Windows) y `LiveAudio-X.Y.Z-linux-x64.tar.gz` (Linux), ~25-45 MB. En el primer arranque detecta GPU NVIDIA automáticamente (driver ≥525, VRAM ≥4 GB) y descarga Python 3.11 + dependencias con el backend correcto de torch (`cpu` o `cu121`). Arranques posteriores son instantáneos.
- **Reestructura a paquete** — `main.py`, `core/` y `utils/` se movieron al paquete `liveaudio/` con `pyproject.toml` (hatchling) y `uv.lock`. Entry point: `liveaudio = "liveaudio.app:main"`. Versión única en `liveaudio/__init__.py`.
- **Extras de torch en conflicto** — `uv sync --extra cpu` o `--extra cu121`; los índices de PyTorch se enrutan por extra vía `tool.uv.sources`. Cada release publica `requirements-cpu.txt` / `requirements-cu121.txt` como alternativa pip.
- **Datos de usuario en ubicación estándar** — config y sesiones viven en `%APPDATA%\LiveAudio` / `~/.config/liveaudio` (override con `LIVEAUDIO_HOME`); migración automática del `config.json` legacy. Modo portable con `portable.marker`.
- **Actualizaciones in-app** — botón "Update now" que delega en el launcher (`--update`): descarga solo el código nuevo, reutiliza torch cacheado, verifica SHA256.
- **CI/CD** — `ci.yml` (ruff + pytest + self-test del launcher en Windows y Ubuntu) y `release.yml` (tag `v*` → draft release con instaladores, wheel, src zip y `SHA256SUMS.txt`).
- **Carga de DLLs robusta** — el hack de `PATH` para `torch\lib` se reemplazó por `os.add_dll_directory` + prepend de PATH en `liveaudio/utils/dllpath.py`, aplicado también en el proceso hijo de ASR.
- **SSL verificado en el updater** — primero contexto verificado; fallback no verificado solo ante `SSLCertVerificationError`, con warning en log.

### Eliminado

- `build_portable.py`, `compile_portable.bat`, `compile_pyinstaller.bat`, `LiveAudio.spec`, `setup_linux.sh` — reemplazados por el bootstrapper y CI.
- Launcher C# compilado con `csc.exe`, parcheo de `python310._pth` y `tkinter-embed` — ya no son necesarios.

### Documentación

- `docs/EMPAQUETADO_Y_ACTUALIZACION.md` → `docs/PACKAGING_AND_UPDATES.md` (doc canónico de packaging, en inglés).
- README y CONTRIBUTING actualizados al flujo nuevo (instalador para usuarios, `uv sync` para desarrollo).

### Tests

- 384 tests (69 nuevos: launcher, updater, pinning contra pyproject.toml).

---

## [Unreleased] — 2026-05-09

### Public Launch Readiness

- **Canonical public repository** — referencias públicas alineadas a `https://github.com/plynte-labs/LiveAudio`.
- **Portable/runtime dependency parity** — `Pillow` agregado a `requirements.txt` y al instalador portable porque `main.py` importa `PIL.Image` e `ImageTk`.
- **Public artifact sanitization** — los artifacts públicos de workflow deben evitar rutas personales, secretos, envs privados y URLs internas.
- **Non-blocking follow-up clarity** — el track de separación de idioma ASR/UI queda documentado como seguimiento no bloqueante para launch.

### Critical Bug Fixes (Dream Team Audit)

9 fixes de alta y crítica severidad identificados por el equipo de 4 agents especializados.

#### Resilience & Stability

- **ASR freeze recovery** — `model.transcribe()` ahora tiene timeout de 15s vía `ThreadPoolExecutor`. Si Whisper se congela, el sistema continúa al siguiente chunk en vez de quedarse bloqueado indefinidamente.
- **Queue backpressure non-blocking** — El worker VAD ya no se bloquea cuando la cola de audio está llena. Usa `put_nowait()` con estrategia de descarte del fragmento más viejo.
- **Graceful shutdown** — El productor de audio ahora responde a señal de apagado, cierra el stream explícitamente y espera al thread VAD con timeout.
- **VAD download error handling** — Si Silero VAD no se puede cargar (sin internet, cache corrupto), se muestra un error claro en la UI en vez de fallar silenciosamente.

#### Security & Sanitization

- **Unicode bidi strip** — Se eliminan caracteres peligrosos U+202E, U+202D, U+200E, U+200F, U+0000, U+001b tanto en Python (`_sanitize_text()`) como en JavaScript (`subtitulos_obs.html`). Previene ataques de inversión de texto en subtítulos.
- **Error log sanitization** — Los mensajes de error ahora usan `type(e).__name__` en vez de `str(e)` para evitar que contenido transcrito se filtre a logs técnicos.

#### Configuration & Compatibility

- **WebSocket port wiring** — El puerto WS ahora es configurable vía `ws_port` en `config.json`. El HTML de OBS lee el puerto del parámetro `?port=XXXX` en la URL. Default: `8765`.
- **Dependency version pinning** — Todas las dependencias en `requirements.txt` tienen límites superiores para evitar roturas por actualizaciones mayores:
  - `websockets>=14.0,<17.0`
  - `torch>=2.0.0,<2.7.0`
  - `faster-whisper>=1.0.0,<2.0.0`
  - `numpy>=1.24.0,<2.1.0`
  - `sounddevice>=0.4.6,<0.5.0`
  - `customtkinter>=5.2.0,<6.0.0`
- **Output_dir validation** — Antes de aplicar cambios, se valida que la carpeta de salida exista, sea un directorio, y sea escribible. Si no, se aborta con mensaje claro.

#### GPU & Performance

- **GPU auto-detection at startup** — Al iniciar, LiveAudio detecta si CUDA está disponible. Si no, cambia automáticamente a `cpu`. Ya no crashea en máquinas sin GPU.
- **VRAM monitoring** — Antes de cada transcripción en CUDA, se verifica la VRAM disponible. Si hay menos de 500MB libres, se libera la caché de CUDA antes de transcribir.
- **CUDA validation on device change** — Al cambiar a `cuda`, se verifica `torch.cuda.is_available()` Y se ejecuta `torch.zeros(1).cuda()` como prueba. Si falla, se rechaza el cambio con error claro.

### Tests

- 63 tests nuevos agregados (172 total).
- Cobertura: ASR timeout, backpressure, shutdown, Unicode, WS port, dependency pinning, VAD errors, output_dir validation, GPU detection, VRAM monitoring.

### Documentation

- `docs/WEBSOCKET_OBS.md` — Actualizado con puerto configurable y parámetro `?port=`.
- `docs/GETTING_STARTED.md` — Agregada sección de auto-detección de GPU y VRAM monitoring.
- Este CHANGELOG creado.

---

## [Previous]

Sin changelog previo. Cambes anteriores documentados solo en commits de git.
