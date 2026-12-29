//! The watchdog (RFC-025 §7.5).
//!
//! - **Crashes.** The process that starts is a small supervisor; the app runs
//!   as its child. A child that dies (any exit but a clean one) is started
//!   again within a second. Three deaths in five minutes: the next start
//!   shows a plain message with "Restart" instead of looping. On a wall
//!   screen, where nobody may come by for days, it also starts again by
//!   itself after ten minutes, then twenty, up to an hour (`pause_after`).
//! - **A hung page.** The injected script beats every ten seconds; thirty
//!   seconds without a beat while the server is reachable, the page reloads.
//!   A page whose script never yields doesn't reload (the engine waits for
//!   it): thirty seconds later still no beat, the app ends itself and the
//!   supervisor starts it again, with a fresh renderer.
//! - **A frozen app** (wall screen only): the event loop is asked to answer
//!   every ten seconds; thirty seconds without, the app ends itself and the
//!   supervisor starts it again. In a window a native dialog (a file
//!   chooser) holds the loop legitimately, and someone is there anyway.
//!
//! `TIEDENWERK_NO_SUPERVISOR=1` runs the app without the supervisor.

use crate::shell;
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// Set on the child: it is the app, not the supervisor.
const CHILD: &str = "TIEDENWERK_WATCHDOG_CHILD";
/// Set on the child after three deaths in five minutes: a plain flag. Until
/// the PC restarts after an update, a supervisor of the version before can
/// start this one, so what this says stays the same.
const CRASHED: &str = "TIEDENWERK_CRASHED";
/// Set along with it on a wall screen: the seconds until it starts again by
/// itself. Without it the message waits for someone.
const CRASH_PAUSE: &str = "TIEDENWERK_CRASH_PAUSE";
/// How the previous child ended, for the next one's log.
const LAST_CRASH: &str = "TIEDENWERK_LAST_CRASH";
static AFTER_CRASH: Mutex<Option<String>> = Mutex::new(None);
/// The supervisor's process id, for the child to end with it.
const PARENT: &str = "TIEDENWERK_SUPERVISOR_PID";
const CRASH_WINDOW: Duration = Duration::from_secs(300);
const CRASH_LIMIT: usize = 3;
/// How the "it keeps crashing" start ends when its pause is over.
const TRY_AGAIN: i32 = 102;
const FIRST_PAUSE: Duration = Duration::from_secs(600);
const LONGEST_PAUSE: Duration = Duration::from_secs(3600);
const HANG: Duration = Duration::from_secs(30);
/// How often it looks, and the gap between two looks that can only mean the
/// PC slept (or the whole process stood still): nothing could beat then.
const LOOK: Duration = Duration::from_secs(5);
const SLEPT: Duration = Duration::from_secs(20);

static START: LazyLock<Instant> = LazyLock::new(Instant::now);
/// Both in `now()`'s milliseconds.
static BEAT: AtomicU64 = AtomicU64::new(0);
static PONG: AtomicU64 = AtomicU64::new(0);
/// The dashboard's window is on screen: not hidden (closed to the
/// background for notifications) and not minimised. Read on the event loop.
static SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
static CRASHED_START: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// When this start, after too many crashes, tries again by itself.
static TRY_AGAIN_AT: Mutex<Option<Instant>> = Mutex::new(None);

/// Milliseconds since the app started. Not the time of day: a PC that sets
/// its clock after boot would look frozen for as long as the jump.
fn now() -> u64 {
    u64::try_from(START.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Whether thirty seconds have passed since `mark`.
fn overdue(t: u64, mark: u64) -> bool {
    u128::from(t.saturating_sub(mark)) > HANG.as_millis()
}

fn slept(t: u64, last_look: u64) -> bool {
    u128::from(t.saturating_sub(last_look)) > SLEPT.as_millis()
}

/// Whether too many crashes in a row: decides the next start.
pub(crate) fn too_many(deaths: &[Instant], at: Instant) -> bool {
    deaths.iter().filter(|d| at.duration_since(**d) < CRASH_WINDOW).count() >= CRASH_LIMIT
}

/// How long a wall screen waits after three crashes in a row, the
/// `earlier`th time that happens without a calm run in between.
fn pause_after(earlier: u32) -> Duration {
    // Debug builds only, for dev/test-shell.sh.
    #[cfg(debug_assertions)]
    if let Some(seconds) = std::env::var("TIEDENWERK_TEST_CRASH_PAUSE").ok().and_then(|s| s.parse().ok()) {
        return Duration::from_secs(seconds);
    }
    (FIRST_PAUSE * 2u32.pow(earlier.min(3))).min(LONGEST_PAUSE)
}

/// What the supervisor tells a child that starts after too many crashes.
fn crash_env(pause: Option<Duration>) -> Vec<(&'static str, String)> {
    let mut env = vec![(CRASHED, "1".to_string())];
    env.extend(pause.map(|p| (CRASH_PAUSE, p.as_secs().to_string())));
    env
}

/// What the child makes of it: None for an ordinary start, else its pause.
fn crash_start(var: impl Fn(&str) -> Option<String>) -> Option<Option<Duration>> {
    var(CRASHED)?;
    Some(var(CRASH_PAUSE).and_then(|s| s.parse().ok()).filter(|s| *s > 0).map(Duration::from_secs))
}

/// Called first in `main`. In the supervisor it never returns: it runs the
/// app as a child until that ends cleanly. In the child it returns.
pub(crate) fn supervise_or_continue() {
    if std::env::var_os(CHILD).is_some() {
        // Not inherited by a process the app starts itself (an update's
        // restart): that one is a supervisor again.
        std::env::remove_var(CHILD);
        let parent = std::env::var(PARENT).ok().and_then(|p| p.parse().ok());
        std::env::remove_var(PARENT);
        if let Ok(status) = std::env::var(LAST_CRASH) {
            std::env::remove_var(LAST_CRASH);
            *AFTER_CRASH.lock().unwrap_or_else(|e| e.into_inner()) = Some(status);
        }
        end_with_parent(parent);
        if let Some(pause) = crash_start(|name| std::env::var(name).ok()) {
            std::env::remove_var(CRASHED);
            std::env::remove_var(CRASH_PAUSE);
            CRASHED_START.store(true, Ordering::SeqCst);
            if let Some(pause) = pause {
                *TRY_AGAIN_AT.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now() + pause);
                // A thread, not the page: the page may be what is broken.
                let _ = std::thread::Builder::new().name("try-again".into()).spawn(move || {
                    std::thread::sleep(pause);
                    shell::trace("crash-retry", json!({ "after": pause.as_secs() }));
                    end_now(TRY_AGAIN);
                });
            }
        }
        return;
    }
    if std::env::var_os("TIEDENWERK_NO_SUPERVISOR").is_some() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let mut deaths: Vec<Instant> = Vec::new();
    let mut last_crash: Option<String> = None;
    let mut pauses: u32 = 0;
    loop {
        let started = Instant::now();
        let crashed = too_many(&deaths, started);
        // A wall screen tries again by itself; elsewhere someone is there.
        let pause = (crashed && crate::server::was_wall_screen()).then(|| pause_after(pauses));
        let mut command = std::process::Command::new(&exe);
        command.args(&args).env(CHILD, "1").env(PARENT, std::process::id().to_string());
        if crashed {
            command.envs(crash_env(pause));
        }
        if let Some(status) = &last_crash {
            command.env(LAST_CRASH, status);
        }
        let Ok(mut child) = command.spawn() else {
            // The app can't start at all: nothing to supervise.
            std::process::exit(1);
        };
        let status = child.wait();
        if status.as_ref().is_ok_and(|s| s.success()) || (crashed && pause.is_none()) {
            // Quit on purpose, or the "it keeps crashing" start ended
            // (Restart there starts a fresh supervisor).
            std::process::exit(status.ok().and_then(|s| s.code()).unwrap_or(0));
        }
        if let Some(pause) = pause {
            // Its pause is over, or not even the message could be shown: then
            // the rest of the pause passes here.
            if status.ok().and_then(|s| s.code()) != Some(TRY_AGAIN) {
                std::thread::sleep(pause.saturating_sub(started.elapsed()));
            }
            pauses += 1;
            deaths.clear();
            continue;
        }
        if started.elapsed() >= CRASH_WINDOW {
            pauses = 0;
        }
        let status = status.map_or_else(|e| e.to_string(), |s| s.to_string());
        // The supervisor has no log of its own: the next child writes it.
        shell::trace("crashed", json!({ "status": status }));
        last_crash = Some(status);
        deaths.push(Instant::now());
        deaths.retain(|d| d.elapsed() < CRASH_WINDOW);
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// A supervisor that is stopped (a `kill`, an installer, a logout) takes
/// the app with it, instead of leaving it running unsupervised.
#[cfg(target_os = "linux")]
fn end_with_parent(parent: Option<u32>) {
    unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) };
    // It may have ended already, before the line above.
    if parent.is_some_and(|p| std::os::unix::process::parent_id() != p) {
        std::process::exit(0);
    }
}

#[cfg(windows)]
fn end_with_parent(parent: Option<u32>) {
    use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
    let Some(parent) = parent else { return };
    let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, parent) };
    if handle.is_null() {
        std::process::exit(0);
    }
    let handle = handle as usize;
    let _ = std::thread::Builder::new().name("supervisor".into()).spawn(move || {
        unsafe { WaitForSingleObject(handle as _, INFINITE) };
        std::process::exit(0);
    });
}

#[cfg(not(any(target_os = "linux", windows)))]
fn end_with_parent(_parent: Option<u32>) {}

/// How the previous run ended, when this start follows a crash.
pub(crate) fn after_crash() -> Option<String> {
    AFTER_CRASH.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// This start follows three crashes in five minutes: Connect shows the
/// message instead of connecting.
pub(crate) fn crashed_start() -> bool {
    CRASHED_START.load(Ordering::SeqCst)
}

/// Seconds until this start tries again by itself (a wall screen).
pub(crate) fn tries_again_in() -> Option<u64> {
    let at = (*TRY_AGAIN_AT.lock().unwrap_or_else(|e| e.into_inner()))?;
    Some(at.saturating_duration_since(Instant::now()).as_secs())
}

/// The message's "Restart": a fresh start under a fresh supervisor.
pub(crate) fn restart(app: &AppHandle) {
    CRASHED_START.store(false, Ordering::SeqCst);
    shell::trace("restart", json!({}));
    app.restart();
}

/// The page's heartbeat (bridge.js).
pub(crate) fn beat() {
    BEAT.store(now(), Ordering::SeqCst);
}

/// A new dashboard page: it has thirty seconds for its first beat.
pub(crate) fn page_loaded() {
    beat();
}

pub(crate) fn start(app: &AppHandle) {
    PONG.store(now(), Ordering::SeqCst);
    let app = app.clone();
    let mut reloaded_at: Option<u64> = None;
    let mut last_look = now();
    let _ = std::thread::Builder::new().name("watchdog".into()).spawn(move || loop {
        std::thread::sleep(LOOK);
        let t = now();
        if slept(t, last_look) {
            // Thirty seconds from now for both, as after a start.
            shell::trace("watchdog-gap", json!({ "seconds": (t - last_look) / 1000 }));
            BEAT.store(t, Ordering::SeqCst);
            PONG.store(t, Ordering::SeqCst);
        }
        last_look = t;
        let looking = app.clone();
        let _ = app.run_on_main_thread(move || {
            PONG.store(t, Ordering::SeqCst);
            let shown = looking.get_window(shell::MAIN).is_none_or(|w| {
                w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false)
            });
            SHOWN.store(shown, Ordering::SeqCst);
        });
        let dashboard = app.get_webview(shell::PAGE);
        let last = BEAT.load(Ordering::SeqCst);
        if reloaded_at.is_some_and(|r| last >= r) {
            reloaded_at = None;
        }
        let offline = shell::state(&app).offline.load(Ordering::SeqCst);
        // A window in the background is not watched: the engine slows a
        // hidden page's timers down to a beat a minute or less, which would
        // read as a hang and reload it (or restart the app) behind the
        // user's back. It counts as alive until it is shown again.
        if dashboard.is_some() && !SHOWN.load(Ordering::SeqCst) {
            beat();
            reloaded_at = None;
        }
        let last = BEAT.load(Ordering::SeqCst);
        let quiet = t.saturating_sub(last) / 1000;
        match dashboard {
            Some(page) if !offline && overdue(t, last) => match reloaded_at {
                None => {
                    shell::trace("page-hung", json!({ "quiet": quiet }));
                    reloaded_at = Some(t);
                    let _ = page.reload();
                }
                Some(r) if overdue(t, r) => {
                    shell::trace("page-still-hung", json!({ "quiet": quiet }));
                    end_now(101);
                }
                Some(_) => {}
            },
            Some(_) => {}
            None => {
                beat();
                reloaded_at = None;
            }
        }
        let pong = PONG.load(Ordering::SeqCst);
        if shell::is_kiosk(&app) && overdue(t, pong) {
            shell::trace("app-frozen", json!({ "frozen": t.saturating_sub(pong) / 1000 }));
            end_now(101);
        }
    });
}

/// Ends the process at once for the supervisor to start it again. Not
/// `abort`: on Windows that can bring up a crash report dialog on the wall.
fn end_now(code: i32) -> ! {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
        TerminateProcess(GetCurrentProcess(), code as u32);
    }
    std::process::exit(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wall_screen_tries_again_with_growing_pauses_up_to_an_hour() {
        let minutes: Vec<u64> = (0..6).map(|n| pause_after(n).as_secs() / 60).collect();
        assert_eq!(minutes, [10, 20, 40, 60, 60, 60]);
    }

    #[test]
    fn a_crashed_start_waits_for_someone_unless_it_is_told_a_pause() {
        let told = |env: Vec<(&'static str, String)>| {
            crash_start(move |name| env.iter().find(|(k, _)| *k == name).map(|(_, v)| v.clone()))
        };
        assert_eq!(told(vec![]), None);
        assert_eq!(told(crash_env(None)), Some(None));
        assert_eq!(told(crash_env(Some(FIRST_PAUSE))), Some(Some(FIRST_PAUSE)));
        // From a supervisor of the version before: the flag alone.
        assert_eq!(told(vec![(CRASHED, "1".into())]), Some(None));
    }

    #[test]
    fn its_time_is_the_apps_own_not_the_clocks() {
        // Seconds since 1970 would jump with the clock; this counts from the start.
        assert!(now() < 3_600_000);
        let before = now();
        std::thread::sleep(Duration::from_millis(20));
        assert!((20..5_000).contains(&(now() - before)));
    }

    #[test]
    fn thirty_seconds_without_a_sign_are_a_hang_and_a_long_gap_is_sleep() {
        assert!(!overdue(130_000, 100_000));
        assert!(overdue(130_001, 100_000));
        // A sign that came in after `t` was taken.
        assert!(!overdue(100_000, 100_050));
        // An ordinary look, a slow one, a night in standby.
        assert!(!slept(105_000, 100_000));
        assert!(!slept(115_000, 100_000));
        assert!(slept(8 * 3_600_000, 100_000));
    }

    #[test]
    fn three_deaths_in_five_minutes() {
        let at = Instant::now() + Duration::from_secs(1000);
        let ago = |s: u64| at - Duration::from_secs(s);
        assert!(!too_many(&[ago(10), ago(20)], at));
        assert!(too_many(&[ago(10), ago(20), ago(290)], at));
        // Spread over more than five minutes: keep restarting.
        assert!(!too_many(&[ago(10), ago(20), ago(400)], at));
    }
}
