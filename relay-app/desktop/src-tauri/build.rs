fn main() {
    // native_http is the first app command; declaring it generates the allow-native-http permission, which the
    // steward-only REMOTE capability (capabilities/steward-native-http.json) grants. A page served from the
    // local gateway is a remote origin to Tauri, so without that capability the command is refused.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["native_http"])),
    )
    .expect("failed to run tauri-build");
}
