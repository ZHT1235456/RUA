#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use tauri::Manager;

mod deepseek;
mod planner;

#[tauri::command]
async fn deepseek_next(
    instruction: String,
    scene: planner::Scene,
    history: Vec<planner::Observation>,
) -> deepseek::Reply<planner::Decision> {
    tauri::async_runtime::spawn_blocking(move || planner::next(&instruction, &scene, &history))
        .await
        .map_err(|_| "无法获取任务指令")?
}

#[tauri::command]
async fn deepseek_check() -> deepseek::Reply<&'static str> {
    tauri::async_runtime::spawn_blocking(deepseek::check)
        .await
        .map_err(|_| "无法检查 DeepSeek 连接")?
}

#[tauri::command]
fn smoke_test() -> bool {
    std::env::args().any(|arg| arg == "--smoke-test")
}

#[tauri::command]
fn finish_test(app: tauri::AppHandle, report: String) {
    if smoke_test() {
        let name = format!("rua-smoke-{}.json", std::process::id());
        let result = std::fs::write(std::env::temp_dir().join(name), report);
        app.exit(if result.is_ok() { 0 } else { 1 });
    }
}

#[tauri::command]
fn export_flight(app: tauri::AppHandle, data: String) -> Result<String, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?;
    let filename = format!("rua-flight-{}.json", now.as_millis());
    let path = app
        .path()
        .download_dir()
        .map_err(|e| e.to_string())?
        .join(&filename);
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    file.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    Ok(filename)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            smoke_test,
            finish_test,
            deepseek_check,
            deepseek_next,
            export_flight
        ])
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            if !smoke_test() {
                window.show()?;
            } else if std::env::args().any(|arg| arg == "--small") {
                window.set_fullscreen(false)?;
                window.set_size(tauri::LogicalSize::new(840.0, 540.0))?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("RUA desktop runtime failed");
}
