//! Standalone Windows host for the TSX app and its process monitor.
#![windows_subsystem = "windows"]

use std::process::ExitCode;

use nsh_core::desktop::MainWindowOptions;
use nsh_platform_windows::{
    AppOptions, AppSource, Appearance, Bundle, CacheOptions, Limits, fatal_error, run_app,
    set_ui_sets,
};
use serde::Deserialize;

const MANIFEST: &str = include_str!("../../nsh.json");
const BYTECODE: &[u8] = include_bytes!("../../.nsh/out/windows-portable-bundle/bundle.nshc");

#[derive(Deserialize)]
struct Manifest {
    name: String,
    id: String,
    appearance: String,
    window: serde_json::Value,
}

fn app() -> Result<(Bundle, AppOptions), String> {
    let manifest: Manifest = serde_json::from_str(MANIFEST).map_err(|error| error.to_string())?;
    let appearance = match manifest.appearance.as_str() {
        "light" => Appearance::Light,
        "dark" => Appearance::Dark,
        "system" => Appearance::System,
        value => return Err(format!("Invalid appearance: {value}")),
    };

    // SAFETY: the pinned NSH CLI compiled this app's trusted, embedded bytecode.
    let mut bundle = unsafe { Bundle::bytecode(BYTECODE.to_vec()) }.with_app_id(Some(&manifest.id));
    bundle.main_window = Some(MainWindowOptions::from_json(&manifest.window)?);
    let options = AppOptions {
        app_id: manifest.id,
        title: manifest.name,
        appearance,
        limits: Limits::standalone(),
        cache: CacheOptions::off(),
        ..AppOptions::default()
    };
    Ok((bundle, options))
}

fn main() -> ExitCode {
    let (bundle, options) = match app() {
        Ok(app) => app,
        Err(error) => {
            fatal_error(&format!("Cannot load embedded procscope metadata: {error}"));
            return ExitCode::FAILURE;
        }
    };
    set_ui_sets(vec![
        nsh_base::registry(),
        procscope_native::__nsh_native_module(),
    ]);
    run_app(AppSource::Bundle(bundle), options)
}
