//! What a wall screen doesn't do (RFC-025 §5.1, §6.2): `wall.js` in every
//! frame (no file chooser, context menu, page zoom or text selection outside
//! fields; the cursor hides when still). The file chooser is the way out to
//! the desktop, so WebKitGTK also refuses it natively, in every frame and
//! live; WebView2 has no such hook. Printing and saving lead there too: the
//! script stops both, and on Windows the browser's own keys are off as well.

use crate::shell;
use tauri::{webview::WebviewBuilder, AppHandle, Runtime, Webview};

/// The script for a webview opened now (its frames from other sites keep
/// this until the webview is opened again).
pub(crate) fn guard<R: Runtime>(builder: WebviewBuilder<R>, kiosk: bool) -> WebviewBuilder<R> {
    builder
        .browser_accelerator_keys(!kiosk)
        .initialization_script_for_all_frames(
            include_str!("wall.js").replace("__TIEDENWERK_WALL_JSON__", if kiosk { "true" } else { "false" }),
        )
}

/// The live mode, for the dashboard's top frame and its own frames.
pub(crate) fn follow_mode(app: &AppHandle, kiosk: bool) {
    use tauri::Manager;
    crate::keyhook::set(kiosk);
    if let Some(page) = app.get_webview(shell::PAGE) {
        let _ = page.eval(format!("window.__tiedenwerkWall?.({kiosk})"));
        browser_keys(&page, !kiosk);
    }
}

/// WebView2's own keys (Ctrl+P, F5, Ctrl+F, …; typing and Ctrl+C/V are not
/// among them). A change holds from the next page load on; until then
/// `wall.js` alone stops the ones that lead out.
#[cfg(windows)]
fn browser_keys(page: &Webview, on: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows::core::Interface;
    let _ = page.with_webview(move |platform| {
        let set = unsafe {
            platform
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
                .and_then(|settings| settings.cast::<ICoreWebView2Settings3>())
                .and_then(|settings| settings.SetAreBrowserAcceleratorKeysEnabled(on))
        };
        if let Err(error) = set {
            shell::trace("browser-keys-failed", serde_json::json!({ "on": on, "why": error.to_string() }));
        }
    });
}

#[cfg(not(windows))]
fn browser_keys(_page: &Webview, _on: bool) {}

/// WebKitGTK: refuse the chooser itself while this is a wall screen.
#[cfg(target_os = "linux")]
pub(crate) fn native(app: &AppHandle, webview: &Webview) {
    use webkit2gtk::{FileChooserRequestExt, WebViewExt};
    let app = app.clone();
    let _ = webview.with_webview(move |platform| {
        platform.inner().connect_run_file_chooser(move |_, request| {
            if shell::is_kiosk(&app) {
                shell::trace("file-chooser-refused", serde_json::json!({}));
                request.cancel();
                true
            } else {
                false
            }
        });
    });
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn native(_app: &AppHandle, _webview: &Webview) {}
