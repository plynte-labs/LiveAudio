// SPDX-License-Identifier: MIT

use std::time::Duration;

use futures_util::StreamExt;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

use liveaudio_network::protocol::DisplayWireMessage;
use liveaudio_network::server::WsServer;
use liveaudio_network::traits::NetworkServer;

async fn next_frame<S>(read: &mut S) -> Message
where
    S: futures_util::Stream<Item = Result<Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    tokio::time::timeout(Duration::from_secs(2), read.next())
        .await
        .expect("timed out waiting for frame")
        .expect("stream closed")
        .expect("websocket error")
}

#[test]
fn display_wire_shape_is_stable() {
    let json =
        serde_json::to_value(DisplayWireMessage::new("ribbon", 4, "newest_bottom", 4.0, 12.5, 18)).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "type": "display",
            "mode": "ribbon",
            "ribbon_max_lines": 4,
            "ribbon_order": "newest_bottom",
            "min_duration_sec": 4.0,
            "max_duration_sec": 12.5,
            "reading_cps": 18,
        })
    );
}

#[tokio::test]
async fn late_joiner_receives_the_stored_display_after_theme_and_before_cues() {
    use liveaudio_network::protocol::SubtitleWireMessage;
    use std::collections::HashMap;

    let mut server = WsServer::default();
    let port = server.start(19950).await.expect("Start server");
    server
        .broadcast_theme(HashMap::from([("--sub-color".to_string(), "#fff".to_string())]))
        .unwrap();
    server
        .broadcast_display(&DisplayWireMessage::new("ribbon", 2, "newest_top", 5.0, 15.0, 15))
        .unwrap();
    server
        .broadcast_display(&DisplayWireMessage::new("adaptive", 5, "newest_bottom", 3.0, 20.0, 25))
        .expect("Store display with no clients connected");
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs_f64();
    let cue = SubtitleWireMessage::new(
        "cue-1", "hola", "default", now, now, 0.0, 0.0, 0.0, false, 0.0,
    );
    server.broadcast_subtitle(&cue).unwrap();

    let (ws, _) = connect_async(format!("ws://127.0.0.1:{port}"))
        .await
        .expect("Late client connects");
    let (_write, mut read) = ws.split();

    let hello: serde_json::Value =
        serde_json::from_str(next_frame(&mut read).await.to_text().unwrap()).unwrap();
    assert_eq!(hello["type"], "hello");
    let theme: serde_json::Value =
        serde_json::from_str(next_frame(&mut read).await.to_text().unwrap()).unwrap();
    assert_eq!(theme["type"], "theme");
    let display: serde_json::Value =
        serde_json::from_str(next_frame(&mut read).await.to_text().unwrap()).unwrap();
    assert_eq!(display["type"], "display");
    assert_eq!(display["mode"], "adaptive", "latest display wins");
    assert_eq!(display["ribbon_max_lines"], 5);
    assert_eq!(display["ribbon_order"], "newest_bottom");
    assert_eq!(display["min_duration_sec"], 3.0);
    assert_eq!(display["max_duration_sec"], 20.0);
    assert_eq!(display["reading_cps"], 25);
    let cue: serde_json::Value =
        serde_json::from_str(next_frame(&mut read).await.to_text().unwrap()).unwrap();
    assert_eq!(cue["text"], "hola");

    server.stop().await.expect("Stop server");
}

#[tokio::test]
async fn connected_client_receives_display_live() {
    let mut server = WsServer::default();
    let port = server.start(19951).await.expect("Start server");
    let (ws, _) = connect_async(format!("ws://127.0.0.1:{port}")).await.unwrap();
    let (_write, mut read) = ws.split();
    let _hello = next_frame(&mut read).await;

    server
        .broadcast_display(&DisplayWireMessage::new("single", 3, "newest_top", 5.0, 15.0, 15))
        .unwrap();
    let display: serde_json::Value =
        serde_json::from_str(next_frame(&mut read).await.to_text().unwrap()).unwrap();
    assert_eq!(display["type"], "display");
    assert_eq!(display["mode"], "single");

    server.stop().await.expect("Stop server");
}
