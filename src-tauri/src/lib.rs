// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// CladeForge desktop shell.
//
// The frontend (React) does all tree editing, parsing and rendering. The Rust
// side deliberately keeps a *small, explicit* surface:
//   * the dialog plugin provides native open/save file pickers;
//   * a handful of `#[tauri::command]`s perform the actual file IO on a path the
//     user picked in the dialog.
//
// Routing IO through our own commands means the webview never needs the broad
// `fs:allow-**` capability (least privilege). It also establishes the JS <-> Rust
// boundary that heavier native work (simulation / inference) can grow into later —
// see `app_info` as the seed of that compute surface.
//
// Because a command name is callable by *any* script in the webview, "the user
// picked this path" is an assumption, not a guarantee: every path argument is
// therefore validated (`validate_path`) against an allow-list of roots, with
// traversal and symlink escape rejected, before a single byte is read or
// written.
//
// The allow-list is just the user's document folders and the per-user temp dir.
// `$HOME` is deliberately not on it: `$HOME` *is* `~/.ssh`, `~/.aws`, the keychain
// directories and every browser profile, and on macOS `/Volumes` also reaches the
// boot volume, so other users' homes too. Anything else is accepted only after a
// *person* chose it in a native dialog — recorded in the filesystem scope that the
// dialog plugin's own Rust side maintains, never by the webview — and that folder
// is then allowed for the rest of the run, so the flow the UI depends on (pick a
// path, then write to it) still works end to end.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError};

use serde::Serialize;
use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;

#[derive(Serialize)]
struct AppInfo {
    name: String,
    version: String,
    tauri: String,
}

/// Largest file `read_text_file` will load into memory. Mirrors
/// `MAX_NATIVE_READ_BYTES` in `src/io/native.ts`; a tree file of that size is
/// already far past what the app can render, so hitting it means the user
/// picked a wrong file (a fasta, a zip) — better an error than an OOM.
const MAX_READ_BYTES: u64 = 256 * 1024 * 1024;

/// The home directory — or directories, since Windows may set both `HOME` and
/// `USERPROFILE` — canonicalised so a symlinked home cannot present two
/// different identities to the allow-list.
fn home_dirs() -> Vec<PathBuf> {
    let mut homes: BTreeSet<PathBuf> = BTreeSet::new();
    for key in ["HOME", "USERPROFILE"] {
        if let Ok(value) = std::env::var(key) {
            if !value.trim().is_empty() {
                if let Ok(canonical) = Path::new(&value).canonicalize() {
                    homes.insert(canonical);
                }
            }
        }
    }
    homes.into_iter().collect()
}

/// Directories a dialog-picked path may live in without any further approval:
/// the user's document locations (`Documents`, `Desktop`, `Downloads`) and the
/// per-user temporary directory.
///
/// Deliberately not `$HOME`: allowing it would let a picked path widen to every
/// dotfile in the account — `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/Library` (keychain,
/// browser profiles) on macOS and `%APPDATA%` on Windows — and the mounted-volume
/// roots (`/Volumes` on macOS, `/media` and `/run/media` on Linux) would reach the
/// boot volume and other users' private files. Under the threat model at the top of
/// this file that is not hypothetical: the SVG exporter interpolates user-authored
/// strings into attributes.
///
/// Everything else is gated by [`approved_roots`] — a folder enters the policy only
/// because a person picked a file inside it in a native dialog. Mounted volumes are
/// left out of the fixed list for the same reason, and exporting to a USB drive
/// still works through that mechanism.
///
/// Folders that do not exist on this machine drop out silently, which is what keeps
/// the rejection message honest: it must never name a folder the check refuses, such
/// as `/tmp` on macOS, where `temp_dir()` resolves to the private `$TMPDIR`.
fn static_roots() -> Vec<PathBuf> {
    let mut roots: BTreeSet<PathBuf> = BTreeSet::new();
    for home in home_dirs() {
        for name in ["Documents", "Desktop", "Downloads"] {
            if let Ok(canonical) = home.join(name).canonicalize() {
                roots.insert(canonical);
            }
        }
    }
    // `$TMPDIR` (`/var/folders/…/T`, private) on macOS, `/tmp` on Linux: the save
    // dialog can legitimately be pointed there.
    if let Ok(canonical) = std::env::temp_dir().canonicalize() {
        roots.insert(canonical);
    }
    roots.into_iter().collect()
}

/// Folders the user approved by choosing a file inside one of them in the
/// native open/save dialog.
///
/// The set is persisted to a plain file under the OS config dir
/// (`$XDG_CONFIG_HOME/app.cladeforge.desktop` / `~/Library/Application
/// Support/...` / `%APPDATA%\...`), because the review flagged the real
/// workflow break: a科研 user's working folders (`~/research/...`, a NAS mount)
/// are NOT under Documents, and re-approving them after every app restart made
/// "recent files" useless. Persistence is guarded by the same
/// [`widening_is_safe`] policy as the in-memory path — nothing a person did not
/// pick in a dialog is ever recorded, hidden folders directly inside the home
/// are still refused, and the file only ever CONTAINS canonical directory
/// paths, so a tampered entry can at worst point somewhere that must also
/// pass `validate_path`'s symlink/traversal checks before any IO happens.
static APPROVED_ROOTS: OnceLock<Mutex<BTreeSet<PathBuf>>> = OnceLock::new();

/// Where the persisted approvals live, or None when the OS gives no config dir.
fn approved_roots_file() -> Option<PathBuf> {
    // Tests must never read or write the per-user approval record. `cargo test`
    // used to append this machine's real `approved-roots.txt`, so a test run
    // mutated the installed app's path allow-list and left a line behind for a
    // fixture directory it then deleted (review M2). Redirecting the file under
    // the temp dir keeps the production path — and the policy it feeds —
    // untouched by the suite.
    if cfg!(test) {
        return Some(std::env::temp_dir().join(format!(
            "cladeforge-approved-roots-test-{}.txt",
            std::process::id()
        )));
    }
    if let Ok(dir) = std::env::var("XDG_CONFIG_HOME") {
        if !dir.trim().is_empty() {
            return Some(
                PathBuf::from(dir)
                    .join("app.cladeforge.desktop")
                    .join("approved-roots.txt"),
            );
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        if !home.trim().is_empty() {
            let base = if cfg!(target_os = "macos") {
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support")
            } else if cfg!(target_os = "windows") {
                std::env::var("APPDATA")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| PathBuf::from(&home))
            } else {
                PathBuf::from(home).join(".config")
            };
            return Some(
                base.join("app.cladeforge.desktop")
                    .join("approved-roots.txt"),
            );
        }
    }
    None
}

fn load_approved_roots() -> BTreeSet<PathBuf> {
    let mut out = BTreeSet::new();
    if let Some(path) = approved_roots_file() {
        if let Ok(text) = std::fs::read_to_string(&path) {
            for line in text.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                let p = PathBuf::from(line);
                // Re-run the admission policy on load: a folder that was safe
                // when approved but has since become a symlink into the home
                // (or was hand-added to the file) is dropped, not honoured.
                if widening_is_safe(&p) && p.is_dir() {
                    out.insert(p);
                }
            }
        }
    }
    out
}

fn persist_approved_roots(guard: &BTreeSet<PathBuf>) {
    let Some(path) = approved_roots_file() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut body = String::from(
        "# CladeForge dialog-approved working folders (one canonical path per line)\n",
    );
    // Prune entries whose folder is gone before rewriting the file: `load`
    // already ignores them, but leaving them behind made the record grow without
    // bound (every deleted project folder stayed in it forever) and made the file
    // misleading to anyone auditing it by hand (review M2).
    for root in guard.iter().filter(|root| root.is_dir()) {
        body.push_str(&root.to_string_lossy());
        body.push('\n');
    }
    // Atomic-enough for this file: temp + rename on the same volume. A failed
    // write used to leave an empty / half-written `approved-roots.tmp` behind.
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    } else {
        let _ = std::fs::remove_file(&tmp);
    }
}

fn approved_store() -> &'static Mutex<BTreeSet<PathBuf>> {
    APPROVED_ROOTS.get_or_init(|| Mutex::new(load_approved_roots()))
}

fn approved_roots() -> Vec<PathBuf> {
    let guard = approved_store()
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    // A folder the user approved and later deleted cannot be written into anyway,
    // and keeping it would put an unusable path into the rejection message — which
    // promises that everything it names is usable.
    guard.iter().filter(|root| root.is_dir()).cloned().collect()
}

/// Remember the folder a person just picked a file in, if remembering it is safe.
/// The set is persisted so the approval survives an app restart (review PM-53).
fn remember_approved_root(dir: &Path) {
    if !widening_is_safe(dir) {
        return;
    }
    let canonical = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let mut guard = approved_store()
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if guard.insert(canonical) {
        persist_approved_roots(&guard);
    }
}

/// Approving one file must not hand the whole policy back.
///
/// Without this, picking `/Users/me/.ssh/config` would approve `~/.ssh` and
/// picking `/Users/me/tree.nwk` would approve all of `$HOME` — precisely the hole
/// [`static_roots`] is designed to avoid. A folder is therefore only remembered
/// when it is not a filesystem or top-level folder (`/`, `/Volumes`, `C:\Users`),
/// not a home directory itself, and not a hidden folder sitting directly inside one
/// (`~/.ssh`, `~/.aws`, `~/.gnupg`). The one file the user actually chose stays
/// usable in every case; only the widening is refused.
fn widening_is_safe(dir: &Path) -> bool {
    let Some(parent) = dir.parent() else {
        return false; // `/` and `C:\` report no parent
    };
    if !dir.is_absolute() {
        return false;
    }
    // A top-level folder (`/Volumes`, `/Users`, `/usr`, `C:\Users`) is a whole tree,
    // not the folder a person meant to work in — and `/Volumes` by itself reaches the
    // boot volume and every other user's home, which no single approval should open.
    if parent.parent().is_none() {
        return false;
    }
    let canonical = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    for home in home_dirs() {
        if canonical == home {
            return false;
        }
        if let Ok(relative) = canonical.strip_prefix(&home) {
            // The FIRST component below the home decides, not only a direct child.
            // Two holes came from the old `components().count() == 1` test: a path
            // one level deeper (`~/.ssh/keys`, `~/.aws/credentials`) was memorable
            // because its parent was not the direct child, and `~/Library` /
            // `%USERPROFILE%\AppData` are not dotted at all yet hold the keychain,
            // browser profiles and application credentials — the very folders
            // `static_roots` refuses to whitelist (review M1).
            let first = relative
                .components()
                .next()
                .and_then(|component| component.as_os_str().to_str());
            if first.is_some_and(|name| {
                name.starts_with('.')
                    || PROTECTED_HOME_DIRS
                        .iter()
                        .any(|protected| name.eq_ignore_ascii_case(protected))
            }) {
                return false;
            }
        }
    }
    true
}

/// Home sub-trees that are never remembered as an approved working folder, even
/// when a person picked a file inside one: they hold the keychain, mail, browser
/// profiles and application credentials. Dotted names (`~/.ssh`, `~/.aws`,
/// `~/.config`, `~/.local`) are refused separately and need no entry here.
const PROTECTED_HOME_DIRS: [&str; 4] = ["Library", "AppData", "Local Settings", "Application Data"];

/// Every root the policy accepts at this moment: the fixed document folders, the
/// temporary folder, and whatever a dialog approved earlier in this run.
fn allowed_roots() -> Vec<PathBuf> {
    let mut roots = static_roots();
    roots.extend(approved_roots());
    roots
}

/// Exact files the operating system handed this process: a double-clicked
/// document from `argv`, or a path forwarded by the single-instance plugin.
///
/// `static_roots` deliberately covers only Documents/Desktop/Downloads/temp, so a
/// document the user opened by double-clicking inside `~/research` (or on a
/// mounted volume) was refused by the allow-list even though the OS — not a
/// script — supplied the path: the file association could only ever work after
/// the same folder had been approved once through the dialog (review H2). Those
/// exact files, and nothing else, are admitted here.
///
/// The set is filled ONLY from `document_paths_from_args`, which already drops
/// flags, missing paths, directories and every extension the bundle does not
/// claim, and from the single-instance callback that runs the same filter. A
/// path whose home-relative prefix is dotted or one of [`PROTECTED_HOME_DIRS`]
/// is never registered, so `~/.ssh/anything.nwk` cannot be smuggled in through a
/// launcher argument.
static OS_DELIVERED_FILES: OnceLock<Mutex<BTreeSet<PathBuf>>> = OnceLock::new();

fn os_delivered_slot() -> &'static Mutex<BTreeSet<PathBuf>> {
    OS_DELIVERED_FILES.get_or_init(|| Mutex::new(BTreeSet::new()))
}

/// True when `path` sits under a dotted or protected folder inside the home
/// directory — the locations [`widening_is_safe`] refuses as a widened root.
fn is_sensitive_home_path(path: &Path) -> bool {
    for home in home_dirs() {
        if let Ok(relative) = path.strip_prefix(&home) {
            let first = relative
                .components()
                .next()
                .and_then(|component| component.as_os_str().to_str());
            return first.is_some_and(|name| {
                name.starts_with('.')
                    || PROTECTED_HOME_DIRS
                        .iter()
                        .any(|protected| name.eq_ignore_ascii_case(protected))
            });
        }
    }
    false
}

/// Admit one OS-supplied document path for this process.
fn remember_os_delivered_file(raw: &str) {
    let Ok(canonical) = Path::new(raw).canonicalize() else {
        return;
    };
    if !canonical.is_file() || is_sensitive_home_path(&canonical) {
        return;
    }
    let mut guard = os_delivered_slot()
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    guard.insert(canonical);
}

/// True when `resolved` is one of the documents the OS handed us at launch.
fn is_os_delivered_file(resolved: &Path) -> bool {
    let guard = os_delivered_slot()
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    guard.contains(resolved)
}

/// The rejection text, generated from the roots themselves.
///
/// Hand-writing the list of folders lets the message and the policy disagree — and
/// the message is what the user trusts. Building it from [`allowed_roots`] makes
/// that structurally impossible: the folders named here are the folders the check
/// above actually accepted.
fn refusal(path: &Path) -> String {
    let roots = allowed_roots();
    let listed = if roots.is_empty() {
        String::from("none — this machine has no Documents, Desktop, Downloads or temp folder that could be resolved")
    } else {
        roots
            .iter()
            .map(|root| format!("`{}`", describe(root)))
            .collect::<Vec<String>>()
            .join(", ")
    };
    format!(
        "Refusing {}: it is outside the folders CladeForge may access ({}). To work somewhere else, choose the file with the open or save dialog: the folder you pick is then allowed, and the approval is remembered across app restarts.",
        describe(path),
        listed
    )
}

fn describe(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

/// The syntactic layer of [`validate_path`]: non-empty, absolute, no `..`.
///
/// Split out so the shared case table can exercise the rules the
/// client mirrors. A test that re-types these checks instead of calling them
/// cannot notice the real function drifting; calling this one is what keeps the
/// two sides consistent.
fn syntactic_rejection(raw: &str) -> Option<String> {
    if raw.trim().is_empty() {
        return Some("Empty path".to_string());
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Some(format!("Refusing relative path: {raw}"));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Some(format!("Refusing path containing '..': {raw}"));
    }
    None
}

/// Reject anything that is not an absolute, traversal-free path inside one of
/// `allowed_roots`, resolving symlinks so an escape cannot hide behind one.
///
/// Only `..` is rejected explicitly. `.` needs no check: `Path::components()`
/// normalises it away, so a `Component::CurDir` could never be observed here, and
/// guarding for it would imply a check that does not exist. Canonicalisation
/// collapses `.` regardless, so the guarantee that matters — no escaping the
/// allow-list — still holds.
///
/// `for_write` paths usually do not exist yet, so their *parent* is resolved and
/// the file name re-attached; an existing destination is resolved too, so a
/// symlink standing where the user meant to write cannot redirect the output.
///
/// The scope-free form of [`validate_path`], i.e. the policy with no dialog
/// approvals consulted at all. Only the tests need it; production calls go through
/// a command, which always has a window to ask.
#[cfg(test)]
fn validate_path(raw: &str, for_write: bool) -> Result<PathBuf, String> {
    validate_path_scoped(raw, for_write, None)
}

/// [`validate_path`]'s one escape hatch: a path the user selected in the native
/// open/save dialog.
///
/// `dialog_scope` is Tauri's own filesystem scope, which `tauri-plugin-fs` manages
/// and the **dialog plugin's Rust command handlers** extend with every path a
/// person picks (native drag-and-drop adds its drops the same way). A script in
/// the webview has no way to add an entry to it — it can only make the human look
/// at a dialog and click — so consulting it here is what turns "the user picked
/// this path" from an assumption into an established fact, and it is why the
/// allow-list does not have to cover all of `$HOME`.
///
/// The folder holding an approved file is remembered for the rest of the session
/// (subject to [`widening_is_safe`]), which is what keeps the second export of a
/// series — same folder, different file name, each chosen in its own dialog —
/// working without a fresh approval per file.
fn validate_path_scoped(
    raw: &str,
    for_write: bool,
    dialog_scope: Option<&tauri::fs::Scope>,
) -> Result<PathBuf, String> {
    if let Some(reason) = syntactic_rejection(raw) {
        return Err(reason);
    }
    let path = Path::new(raw);
    let resolved = if for_write {
        let parent = path
            .parent()
            .ok_or_else(|| format!("Path has no parent directory: {raw}"))?;
        let file = path
            .file_name()
            .ok_or_else(|| format!("Path has no file name: {raw}"))?;
        let anchor = parent
            .canonicalize()
            .map_err(|e| format!("Cannot resolve directory {}: {e}", describe(parent)))?;
        let target = anchor.join(file);
        // Overwriting an existing file must not follow a symlink out of scope.
        if let Ok(existing) = target.canonicalize() {
            existing
        } else {
            target
        }
    } else {
        path.canonicalize()
            .map_err(|e| format!("Cannot resolve {raw}: {e}"))?
    };
    let roots = allowed_roots();
    if roots.iter().any(|root| resolved.starts_with(root)) {
        return Ok(resolved);
    }
    // A document the OS handed us (double-click / "open with" / second launch).
    // Checked before the dialog scope because there is no dialog in that flow.
    if is_os_delivered_file(&resolved) {
        return Ok(resolved);
    }
    if dialog_scope.is_some_and(|scope| scope.is_allowed(&resolved)) {
        if let Some(parent) = resolved.parent() {
            remember_approved_root(parent);
        }
        return Ok(resolved);
    }
    Err(refusal(&resolved))
}

/// Lightweight capability probe + the anchor of the native compute boundary.
#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "CladeForge".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        tauri: tauri::VERSION.to_string(),
    }
}

/// Read a UTF-8 text file the user selected via the open dialog.
///
/// `max_bytes` lets the caller ask for the ceiling that actually applies to the
/// document type it is about to parse. The frontend rejects a tree above
/// `MAX_TREE_CHARS` (64 MB) and a project above `MAX_PROJECT_CHARS` (192 MB), so
/// reading a 250 MB file to the full 256 MB ceiling means marshalling it into
/// memory, copying it across IPC as a JSON string, and only THEN refusing it —
/// several times the peak memory needed, after a visible stall.
/// Zero or an omitted value falls back to the hard ceiling.
#[tauri::command]
fn read_text_file(
    window: tauri::Window,
    path: String,
    max_bytes: Option<u64>,
) -> Result<String, String> {
    let target = validate_path_scoped(&path, false, window.try_fs_scope().as_ref())?;
    let limit = max_bytes
        .filter(|m| *m > 0)
        .unwrap_or(MAX_READ_BYTES)
        .min(MAX_READ_BYTES);
    let meta = std::fs::metadata(&target)
        .map_err(|e| format!("Cannot stat {}: {e}", describe(&target)))?;
    // Refuse anything that is not a regular file BEFORE opening it: a FIFO
    // (named pipe) inside an allowed directory would block `read_to_string`
    // forever with no timeout, freezing the UI with no error to show.
    if !meta.is_file() {
        return Err(format!("{} is not a regular file", describe(&target)));
    }
    let size = meta.len();
    if size > limit {
        return Err(format!(
            "{} is {} MB, above the {} MB limit for this kind of file",
            describe(&target),
            size / (1024 * 1024),
            limit / (1024 * 1024)
        ));
    }
    // Name the file: a bare "stream did not contain valid UTF-8" tells the user that
    // *a* file was not text without saying which one, and the app can be pointed at
    // several per import. No translation is attempted — this string, like the other
    // Rust-side errors, is English-only by design; the webview maps the frequent
    // cases (this one among them) to bilingual guidance.
    std::fs::read_to_string(&target)
        .map_err(|e| format!("Cannot read {} as a text file: {e}", describe(&target)))
}

/// Modification time of a file, in milliseconds since the Unix epoch — the
/// disk-side half of the external-modification guard (M12): before an in-place
/// ⌘S the webview compares the mtime it recorded at open with the file's mtime
/// NOW and asks instead of silently overwriting a colleague's edit.
#[tauri::command]
fn stat_file_mtime(window: tauri::Window, path: String) -> Result<Option<u128>, String> {
    let target = validate_path_scoped(&path, false, window.try_fs_scope().as_ref())?;
    let meta = match std::fs::metadata(&target) {
        Ok(meta) => meta,
        // A missing file is a real answer — there is nothing on disk to compare
        // against. Every OTHER failure (permissions, an unmounted volume, an I/O
        // error) must not be reported as "unknown", because the frontend treats
        // `null` as "no mtime recorded, skip the check" and the external-edit
        // guard would then silently stop protecting the file (review L4).
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Cannot stat {}: {e}", describe(&target))),
    };
    Ok(meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis()))
}

/// Read raw bytes for the encoding-fallback open path. When `read_text_file`
/// refuses a non-UTF-8 file (the default output of Chinese-locale Excel is
/// GBK), the webview re-reads it as bytes and decodes with its own
/// `TextDecoder('gb18030')` — no encoding crate on this side, same allow-list
/// and size ceiling as the text path.
#[tauri::command]
fn read_binary_file(
    window: tauri::Window,
    path: String,
    max_bytes: Option<u64>,
) -> Result<Vec<u8>, String> {
    let target = validate_path_scoped(&path, false, window.try_fs_scope().as_ref())?;
    let limit = max_bytes
        .filter(|m| *m > 0)
        .unwrap_or(MAX_READ_BYTES)
        .min(MAX_READ_BYTES);
    let meta = std::fs::metadata(&target)
        .map_err(|e| format!("Cannot stat {}: {e}", describe(&target)))?;
    // Same regular-file guard as the text path: never block on a FIFO.
    if !meta.is_file() {
        return Err(format!("{} is not a regular file", describe(&target)));
    }
    if meta.len() > limit {
        return Err(format!(
            "{} is {} MB, above the {} MB limit for this kind of file",
            describe(&target),
            meta.len() / (1024 * 1024),
            limit / (1024 * 1024)
        ));
    }
    std::fs::read(&target).map_err(|e| format!("Cannot read {}: {e}", describe(&target)))
}

/// Write UTF-8 text to a path the user selected via the save dialog.
/// Uses atomic write (temp file + rename) so a crash mid-write cannot
/// truncate the user's project file.
#[tauri::command]
fn write_text_file(
    window: tauri::Window,
    path: String,
    contents: String,
) -> Result<Vec<String>, String> {
    // The text path had no ceiling at all while the binary path had one, so a
    // compromised webview (or a runaway serializer) could fill the disk through
    // the command documented for project files (review L2).
    if contents.len() > MAX_WRITE_BYTES {
        return Err(format!(
            "Refusing to write {} MB of text (limit {} MB)",
            contents.len() / (1024 * 1024),
            MAX_WRITE_BYTES / (1024 * 1024)
        ));
    }
    let target = validate_path_scoped(&path, true, window.try_fs_scope().as_ref())?;
    atomic_write(&target, contents.as_bytes())
}

/// Write raw bytes (PNG / PDF exports) to a user-selected save path.
/// Uses atomic write (temp file + rename) for the same crash-safety reason.
/// Largest file `write_binary_file` will accept. The canvas budget itself
/// caps a figure at 67 Mpx (≈ 268 MB of RGBA), and PNG/PDF encodings of that
/// are far smaller; anything larger means the webview was compromised or a
/// bug is spiralling — refuse instead of writing a half-terabyte file.
const MAX_WRITE_BYTES: usize = 512 * 1024 * 1024;

#[tauri::command]
fn write_binary_file(
    window: tauri::Window,
    path: String,
    contents: Vec<u8>,
) -> Result<Vec<String>, String> {
    if contents.len() > MAX_WRITE_BYTES {
        return Err(format!(
            "Refusing to write {} MB (limit {} MB)",
            contents.len() / (1024 * 1024),
            MAX_WRITE_BYTES / (1024 * 1024)
        ));
    }
    let target = validate_path_scoped(&path, true, window.try_fs_scope().as_ref())?;
    atomic_write(&target, &contents)
}

// --- desktop shell wiring: close guard + file association -------------------
//
// Two OS-integration paths a browser build never sees, both flagged by the
// 2026-11-10 review round (A-01 / A-02, C#1–C#3):
//
//   * CloseRequested — the window × button / Alt+F4 / ⌘Q used to exit with no
//     unsaved-changes prompt: the only real data-loss path the app had (the
//     autosave snapshot refuses writes when storage is unavailable or full).
//     Dirty state lives in the webview, so the shell does the only thing it
//     can: hold the close, ask the webview, and destroy the window when the
//     webview confirms (or immediately, when nothing was dirty).
//
//   * Launch paths — the bundle declares file associations, so the OS hands us
//     argv paths at startup; a second launch while we are already running is
//     folded into this process by the single-instance plugin. Both are routed
//     to the webview, which opens them through the same pipeline as ⌘O.

/// True once the webview has registered its close-guard listener. Before that
/// nothing can be dirty, and a failed frontend load must never wedge the
/// window shut — so an early close falls through and the window closes.
static WEBVIEW_READY: AtomicBool = AtomicBool::new(false);

/// True while a close request is parked waiting for the webview's answer.
///
/// Used only to make the SECOND close attempt fall through (see the window-event
/// handler): without it, a renderer that never answers held the window shut with
/// no way out but a process kill.
static CLOSE_REQUEST_PENDING: AtomicBool = AtomicBool::new(false);

/// How long a parked close request keeps the guard armed before it expires.
const CLOSE_PROMPT_GRACE: std::time::Duration = std::time::Duration::from_secs(20);

/// File paths this process was launched with, awaiting the webview. Consumed
/// once by `take_launch_paths`; later launches arrive as events instead.
static PENDING_LAUNCH_PATHS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();

fn launch_paths_slot() -> &'static Mutex<Vec<String>> {
    PENDING_LAUNCH_PATHS.get_or_init(|| Mutex::new(Vec::new()))
}

/// The argv entries that look like a document handed to us by the OS: existing
/// regular files, not options. Everything else (flags, missing files,
/// directories) is dropped, so a shell wrapper's arguments cannot inject a
/// read and a stale shortcut cannot produce a confusing error dialog. Entries
/// whose extension the bundle's `fileAssociations` never claims are dropped
/// too — the webview would ultimately answer every such file with the same
/// "import failed" dialog, so there is nothing to gain from handing it over.
fn document_paths_from_args<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .filter(|arg| std::fs::metadata(arg).map(|m| m.is_file()).unwrap_or(false))
        .filter(|arg| {
            // Match on the lowercased FILE NAME — `Path::extension` would read
            // a project document's double extension `.cladeforge.json` as just
            // "json" and let any companion .json file through.
            let name = std::path::Path::new(arg)
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let ext = name.rsplit('.').next().unwrap_or("");
            name.ends_with(".cladeforge.json")
                || matches!(ext, "nwk" | "newick" | "tree" | "tre" | "nex" | "nexus")
        })
        .collect()
}

/// The webview signals that its shell listeners are registered. Only after
/// this point does the close guard hold closes for confirmation.
#[tauri::command]
fn notify_webview_ready() {
    WEBVIEW_READY.store(true, Ordering::SeqCst);
}

/// The webview confirmed the close (or there was nothing to confirm).
#[tauri::command]
fn confirm_close_window(window: tauri::Window) {
    // The decision arrived, so a later close request (or another window) starts
    // from a clean slate rather than inheriting "pending".
    CLOSE_REQUEST_PENDING.store(false, Ordering::SeqCst);
    // `destroy` bypasses CloseRequested (which this shell now intercepts), so
    // this is the one-way exit the confirmed dialog stands for.
    let _ = window.destroy();
}

/// Paths this process itself was launched with (OS file association). Consumed
/// once at webview startup; a launch while we are already running arrives via
/// the single-instance plugin as a `cladeforge:open-path` event instead.
#[tauri::command]
fn take_launch_paths() -> Vec<String> {
    match launch_paths_slot().lock() {
        Ok(mut pending) => std::mem::take(&mut *pending),
        Err(poisoned) => std::mem::take(&mut poisoned.into_inner()),
    }
}

/// Where the temporary file is staged, and what this process owes the cleanup.
struct Staging {
    dir: PathBuf,
    /// True when this process created `dir` itself and must remove it again.
    /// False for the last-resort fallback (the bare temp dir), which is not ours
    /// to delete.
    owns_dir: bool,
}

/// A random token for temp names.
///
/// A bare nanosecond timestamp would not do: two processes can land on the same tick
/// and collide, and another account on a shared machine can predict the name and
/// pre-create the file. `std` exposes no CSPRNG without a dependency, so this folds
/// together OS entropy read from `/dev/urandom` where that exists, plus the pid, a
/// per-process counter, the clock and the ASLR'd address of a stack variable, and
/// mixes the result with the splitmix64 finaliser.
///
/// The token is defence in depth, not the load-bearing part: `O_CREAT | O_EXCL`
/// makes a collided or pre-created name fail (and the caller then retries with a
/// fresh token), and the staging directory is mode 0700, so nobody else can even
/// list what is inside.
fn random_token() -> String {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed) as u64;
    let pid = std::process::id() as u64;
    let anchor = 0u8;
    // ASLR puts this stack variable at an address another account cannot predict.
    let stack = std::ptr::from_ref(&anchor).cast::<u8>() as usize as u64;
    let mut mixed = now ^ pid.rotate_left(11) ^ count.rotate_left(23) ^ stack.rotate_left(3);
    #[cfg(unix)]
    {
        use std::io::Read;
        // `read_exact`, never `fs::read`: /dev/urandom has no end to read to.
        if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
            let mut buf = [0u8; 8];
            if file.read_exact(&mut buf).is_ok() {
                mixed ^= u64::from_le_bytes(buf);
            }
        }
    }
    mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    format!("{:016x}", mixed ^ (mixed >> 31))
}

/// Create a directory only its owner can read, write or list.
///
/// Non-recursive on purpose: `create_dir_all` would happily accept a directory
/// somebody else pre-created (the classic `/tmp` squatting trick), and the mode is
/// then theirs, not ours.
#[cfg(unix)]
fn make_private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    let mut builder = std::fs::DirBuilder::new();
    // mkdir(2) applies the umask, and 0700 has no group/other bits left to mask,
    // so this is the mode we get regardless of the caller's umask.
    builder.mode(0o700);
    builder.create(dir)
}

/// Windows has no 0700: the directory inherits its ACL from the parent, which is
/// why the staging area is tried next to the destination first and the temp file
/// itself is created with `O_EXCL`.
#[cfg(not(unix))]
fn make_private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir(dir)
}

/// Open `path` for writing, failing if the name exists at all.
///
/// `create_new` is `O_CREAT | O_EXCL`: unlike `File::create`, it neither follows nor
/// truncates a symlink somebody left in the staging area, and it never clobbers an
/// existing file. On unix the mode is 0600, so a half-written export is never
/// group- or world-readable even in the fallback case.
#[cfg(unix)]
fn create_exclusive(path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

#[cfg(not(unix))]
fn create_exclusive(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}

/// Pick somewhere private to stage the temporary file.
///
/// Prefer a directory next to the destination: same filesystem, so the final
/// `rename` really is atomic. Fall back to a private directory in the per-user
/// temp dir when that parent is not writable (read-only volume, wrong ownership),
/// and only then to the temp dir itself.
fn staging_dir(dest_dir: &Path) -> Result<Staging, String> {
    let name = format!(
        ".cladeforge-staging-{}-{}",
        std::process::id(),
        random_token()
    );
    for candidate in [dest_dir.join(&name), std::env::temp_dir().join(&name)] {
        if make_private_dir(&candidate).is_ok() {
            return Ok(Staging {
                dir: candidate,
                owns_dir: true,
            });
        }
    }
    let temp = std::env::temp_dir();
    if temp.is_dir() {
        // Not private and not ours to remove, but writable: the file inside is
        // still created with O_EXCL and mode 0600 under an unguessable name.
        return Ok(Staging {
            dir: temp,
            owns_dir: false,
        });
    }
    Err(format!(
        "Cannot create a private temporary directory for {} or in {}",
        describe(dest_dir),
        describe(&temp)
    ))
}

/// Create the temporary file, retrying with a fresh token if the name is taken.
fn open_temp_file(staging: &Staging, dest: &Path) -> Result<(PathBuf, std::fs::File), String> {
    let stem = dest
        .file_name()
        .map(|name| {
            name.to_string_lossy()
                .chars()
                .map(|c| {
                    if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect::<String>()
        })
        .unwrap_or_else(|| String::from("cladeforge"));
    let mut reason = String::new();
    for _ in 0..8 {
        let pid = std::process::id();
        let token = random_token();
        let candidate = staging.dir.join(format!(".{stem}.cf-{pid}-{token}.tmp"));
        match create_exclusive(&candidate) {
            Ok(file) => return Ok((candidate, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                // Somebody pre-created our guess. Try a new one; never reuse it.
                reason = format!(
                    "{} already existed: the staging area is being raced or squatted",
                    describe(&candidate)
                );
                continue;
            }
            Err(e) => {
                reason = format!(
                    "Cannot create a temporary file in {}: {e}",
                    describe(&staging.dir)
                );
                break;
            }
        }
    }
    if reason.is_empty() {
        reason = format!(
            "Cannot find an unused temporary file name in {}",
            describe(&staging.dir)
        );
    }
    Err(reason)
}

/// Remove the temporary file, and the staging directory if this process created
/// it.
///
/// Returns a description of anything that could not be removed instead of
/// discarding the error with `let _ =`: an orphaned temp file
/// in the user's Documents folder is the data we just wrote, left behind under a
/// name that looks like junk, and on the fallback path it is left somewhere other
/// accounts can see.
fn discard_staging(staging: &Staging, tmp: &Path) -> Option<String> {
    let mut problems: Vec<String> = Vec::new();
    if let Err(e) = std::fs::remove_file(tmp) {
        if e.kind() != std::io::ErrorKind::NotFound {
            problems.push(format!(
                "the temporary file {} could not be removed: {e}",
                describe(tmp)
            ));
        }
    }
    if staging.owns_dir {
        if let Err(e) = std::fs::remove_dir(&staging.dir) {
            // A non-empty staging directory is left alone rather than deleted
            // recursively: files inside it are not necessarily ours.
            if e.kind() != std::io::ErrorKind::NotFound {
                problems.push(format!(
                    "the staging directory {} could not be removed: {e}",
                    describe(&staging.dir)
                ));
            }
        }
    }
    if problems.is_empty() {
        None
    } else {
        Some(problems.join("; "))
    }
}

/// Join an operation's error with any cleanup error, so neither hides the other.
fn with_cleanup_note(error: String, cleanup: Option<String>) -> String {
    match cleanup {
        Some(note) => format!("{error}; in addition, {note}"),
        None => error,
    }
}

/// Flush a directory so an entry created or renamed inside it survives a crash.
///
/// The file's own `sync_all` makes the bytes durable; it says nothing about the
/// rename, which is a change to the *parent directory*. Without this flush an atomic
/// write can come back after a power loss as "the file is gone" or "the file is the
/// old one".
#[cfg(unix)]
fn sync_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::File::open(dir)?.sync_all()
}

/// Opening a directory handle on Windows needs `FILE_FLAG_BACKUP_SECKEY`, which
/// `std::fs::File::open` does not set; the file-level `sync_all` before the rename
/// is therefore the strongest durability guarantee available without adding a
/// dependency on `windows-sys`.
#[cfg(not(unix))]
fn sync_dir(_dir: &Path) -> std::io::Result<()> {
    Ok(())
}

/// Give the temporary file the mode the destination is supposed to have.
///
/// The temp file is created 0600 so a half-written export can never be read, but
/// `rename` moves that inode into place, so without copying the destination's
/// mode every re-save would silently tighten the user's existing files to
/// owner-only — a figure copied to a shared volume or served from a lab folder
/// would stop opening for anybody else.
///
/// An existing regular file keeps its mode. A NEW file keeps 0600 instead of
/// being forced to 0644: an explicit 0644 is applied after `mkdir`/`open` and
/// therefore bypasses the caller's umask, so a user running with `umask 077`
/// still exported a world-readable project or figure into a shared directory
/// (review L3). `std` exposes no way to read the umask, and 0600 has no group or
/// other bits to mask, so it is the umask-independent answer; a user who wants
/// group access sets it on the file afterwards, exactly as for any other
/// owner-only document.
#[cfg(unix)]
fn finalise_mode(file: &std::fs::File, dest: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mode = match std::fs::metadata(dest) {
        Ok(meta) if meta.is_file() => meta.permissions().mode() & 0o7777,
        _ => 0o600,
    };
    file.set_permissions(std::fs::Permissions::from_mode(mode))
}

/// NTFS permissions are inherited from the directory and have no mode bits, so
/// there is nothing to copy.
#[cfg(not(unix))]
fn finalise_mode(_file: &std::fs::File, _dest: &Path) -> std::io::Result<()> {
    Ok(())
}

/// Write `data` to a private temporary file, then rename it into place.
/// The rename is atomic on POSIX (same filesystem), so the destination
/// file is either the old version or the new version — never a partial write.
/// Non-fatal outcomes (parent-dir flush failure, a leftover staging dir) come
/// back as WARNINGS in the `Ok` value — `eprintln!` is invisible in a release
/// desktop build (no console), so the webview surfaces them (C#14).
fn atomic_write(path: &Path, data: &[u8]) -> Result<Vec<String>, String> {
    use std::io::Write;

    let dest_dir = path
        .parent()
        .ok_or_else(|| format!("{} has no parent directory", describe(path)))?;
    let staging = staging_dir(dest_dir)?;
    let (tmp_path, mut tmp) = open_temp_file(&staging, path)?;

    let written = (|| -> std::io::Result<()> {
        tmp.write_all(data)?;
        tmp.flush()?;
        // Before the single `sync_all` below, so the mode change is as durable as
        // the data.
        finalise_mode(&tmp, path)?;
        // Durability BEFORE the rename: without this, a crash can leave the
        // destination pointing at a file whose contents never reached the disk.
        tmp.sync_all()
    })();
    // Close the handle first: Windows refuses to rename over an open file.
    drop(tmp);

    if let Err(e) = written {
        return Err(with_cleanup_note(
            format!("Writing {} failed: {e}", describe(&tmp_path)),
            discard_staging(&staging, &tmp_path),
        ));
    }

    if let Err(e) = std::fs::rename(&tmp_path, path) {
        return Err(with_cleanup_note(
            format!(
                "Cannot move the temporary file into place as {}: {e}",
                describe(path)
            ),
            discard_staging(&staging, &tmp_path),
        ));
    }

    let mut warnings: Vec<String> = Vec::new();

    // The rename is only durable once the parent directory is flushed too. This
    // is deliberately not fatal: the bytes ARE in place, and reporting a failed
    // save would make the user overwrite a file that already exists. It is
    // reported rather than swallowed — now through the command's return value,
    // which the webview shows as a notice.
    if let Err(e) = sync_dir(dest_dir) {
        warnings.push(format!(
            "{} was written, but its directory could not be flushed: {e}",
            describe(path)
        ));
    }

    // Same reasoning as above — the user's file is saved, so a leftover private
    // staging directory must not turn the call into an error, but it must also not
    // be silent.
    if let Some(note) = discard_staging(&staging, &tmp_path) {
        warnings.push(note);
    }
    Ok(warnings)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // File paths the OS passed on the command line (double-click on an
    // associated file). Parked for the webview to consume via
    // `take_launch_paths` once its listeners are registered.
    //
    // `args_os`, not `args`: `args()` panics on the first argument that is not
    // valid Unicode, which is legal on Linux, and the panic lands before the
    // builder runs — the app would exit with no window and no message (review
    // L1). A path that is not valid Unicode could not be opened anyway, so
    // dropping it is the honest outcome.
    let launch_paths = document_paths_from_args(
        std::env::args_os()
            .skip(1)
            .filter_map(|arg| arg.into_string().ok()),
    );
    // A document the OS handed us never went through a native dialog, so nothing
    // else would have recorded it: admit it to the allow-list before the webview
    // asks to read it (review H2).
    for path in &launch_paths {
        remember_os_delivered_file(path);
    }
    if !launch_paths.is_empty() {
        if let Ok(mut pending) = launch_paths_slot().lock() {
            pending.extend(launch_paths);
        }
    }

    tauri::Builder::default()
        // Fold a second launch (double-click while the app is already open)
        // into this process: its document paths are forwarded as events and
        // the running window comes to the front instead of a second instance
        // racing for the approved-roots record. Registered first, as the
        // plugin requires.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for path in document_paths_from_args(argv) {
                // Same reason as the startup path above: the forwarded document
                // must be readable before the event reaches the webview (H2).
                remember_os_delivered_file(&path);
                let _ = app.emit("cladeforge:open-path", path);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        // `tauri-plugin-fs` is initialised for one reason: it owns the filesystem
        // scope (`tauri::fs::Scope`) that the dialog plugin writes every
        // human-selected path into, and that scope is what lets `validate_path`
        // distinguish a path a person picked from one a script invented. No
        // `fs:` permission is granted in `capabilities/default.json`, so the webview
        // still cannot reach a single one of this plugin's commands — the plugin is
        // inert as an API and load-bearing as a record of approvals. Keep it that way:
        // granting `fs:*` would hand back the broad filesystem access this whole
        // module exists to avoid.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        // About → repository: open the default browser through the native shell.
        .plugin(tauri_plugin_opener::init())
        // Unsaved-changes close guard (A-01 / C#1): the × button / Alt+F4 / ⌘Q
        // hold for a webview decision once the webview is up (WEBVIEW_READY);
        // `confirm_close_window` is the one-way exit after that decision.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if WEBVIEW_READY.load(Ordering::SeqCst) {
                    // A second close attempt within the grace window is the user
                    // saying "yes, close it": the first attempt produced no
                    // visible prompt (a wedged renderer, a throwing listener), so
                    // holding it again would leave the window unclosable and force
                    // a kill, which is the one outcome this guard must never
                    // cause (review M3). Falling through closes the window the
                    // same way a plain × does.
                    if CLOSE_REQUEST_PENDING.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    api.prevent_close();
                    let _ = window.emit("cladeforge:close-requested", window.label().to_string());
                    // The flag must not stay set forever: after the grace window a
                    // fresh close request asks again, so one unanswered prompt does
                    // not permanently disable the unsaved-changes guard.
                    std::thread::spawn(|| {
                        std::thread::sleep(CLOSE_PROMPT_GRACE);
                        CLOSE_REQUEST_PENDING.store(false, Ordering::SeqCst);
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            read_text_file,
            read_binary_file,
            stat_file_mtime,
            write_text_file,
            write_binary_file,
            notify_webview_ready,
            confirm_close_window,
            take_launch_paths
        ])
        .run(tauri::generate_context!())
        .expect("error while running CladeForge");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The two tests that involve the process-wide approval registry must not
    /// overlap: one grows it, the other compares a rejection message against a
    /// snapshot of it, and a root appearing between the two reads would make that
    /// comparison fail for reasons that have nothing to do with the code under test.
    static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn rejects_relative_and_traversal_paths() {
        assert!(validate_path("", false).is_err());
        assert!(validate_path("tree.nwk", false).is_err());
        assert!(validate_path("/etc/../etc/passwd", false).is_err());
        assert!(validate_path("/tmp/../../etc/shadow", true).is_err());
    }

    #[test]
    fn launch_args_keep_only_associated_documents() {
        // An existing regular file that is neither an option nor one of the
        // bundle's associated documents used to be forwarded to the webview,
        // which could only answer it with the same "import failed" dialog. The
        // association table now pre-filters: project documents and tree files
        // pass (case-insensitively), everything else — flags, a bare .json
        // companion, an unknown extension, a missing file — is dropped.
        let dir = std::env::temp_dir().join(format!("cladeforge-args-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let mk = |name: &str| {
            let p = dir.join(name);
            std::fs::write(&p, b"x").unwrap();
            p.to_string_lossy().into_owned()
        };
        let tree = mk("tree.NWK");
        let project = mk("demo.cladeforge.json");
        let tree2 = mk("trees.nexus");
        let other = mk("notes.txt");
        let bare_json = mk("data.json");
        let paths = document_paths_from_args([
            "--flag".to_string(),
            tree.clone(),
            other,
            project.clone(),
            tree2.clone(),
            bare_json,
            "/definitely/missing/tree.nwk".to_string(),
        ]);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(paths, vec![tree, project, tree2]);
    }

    #[test]
    fn rejects_paths_outside_the_allow_list() {
        // A system path an arbitrary script would love to read or clobber.
        assert!(validate_path("/etc/hosts", false).is_err());
        assert!(validate_path("/etc/cladeforge-x", true).is_err());
        // Credentials such as `~/.ssh` must never become reachable, because `$HOME`
        // itself is not an allowed root. The directory is checked for *read*, so the
        // assertion is about the allow-list, not about whether it happens to exist.
        for home in home_dirs() {
            let ssh = home.join(".ssh");
            if ssh.is_dir() {
                assert!(
                    validate_path(&ssh.to_string_lossy(), false).is_err(),
                    "~/.ssh must not be inside the allow-list: {ssh:?}"
                );
            }
            // A plain folder in the home directory: legal for the human through the
            // dialog, refused for a script that only guesses the path.
            let elsewhere = home.join(format!("cladeforge-outside-{}", std::process::id()));
            assert!(
                validate_path(&elsewhere.to_string_lossy(), true).is_err(),
                "$HOME must not be whitelisted as a whole: {elsewhere:?}"
            );
        }
        // macOS mounts the boot volume under `/Volumes`, so a blanket volume root
        // would reach every other user's home too; it is not in the fixed list.
        if Path::new("/Volumes").is_dir() {
            assert!(validate_path("/Volumes", false).is_err());
        }
    }

    /// A rejection message must not advertise a folder the policy refuses: on macOS
    /// the text can name "the temporary folder" while `/tmp` is refused, because
    /// `temp_dir()` resolves to the private `$TMPDIR`, and users then hunt for a
    /// permission that does not exist. The message is generated from
    /// `allowed_roots()`, so the property is structural; this test keeps it true.
    #[test]
    fn the_rejection_message_names_exactly_the_allowed_folders() {
        let _guard = REGISTRY_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
        let message = refusal(Path::new("/etc/cladeforge-x"));
        // `refusal` has already dropped any root that stopped existing, so apply the
        // same filter here rather than comparing against a longer list.
        let roots: Vec<PathBuf> = allowed_roots()
            .into_iter()
            .filter(|root| root.is_dir())
            .collect();
        for root in &roots {
            // Every folder the policy allows has to appear; hiding one is the
            // failure in the other direction. `/tmp` is what exposes it on macOS,
            // where `temp_dir()` is the private `$TMPDIR` while the text would name
            // "the temporary folder".
            let listed = format!("`{}`", describe(root));
            assert!(
                message.contains(&listed),
                "the policy allows {} but the rejection message hides it: {message}",
                describe(root)
            );
            let file = root.join(format!("cladeforge-listed-{}.nwk", std::process::id()));
            let write = validate_path(&file.to_string_lossy(), true);
            assert!(
                write.is_ok(),
                "{} is advertised as allowed but refused: {write:?}",
                describe(root)
            );
        }
        // And every folder the message does name has to be a root the policy accepts.
        // The roots are the only back-quoted things in the text, so parsing them out
        // checks the second direction without trusting a hand-written list. (Skipped
        // if a real root contains a backtick itself, which would make the parse
        // meaningless — that is a curiosity of the machine, not of the policy.)
        let parsable = roots.iter().all(|root| !describe(root).contains('`'));
        if parsable {
            let mut rest = message.as_str();
            let mut named: usize = 0;
            while let Some(start) = rest.find('`') {
                rest = &rest[start + 1..];
                let Some(end) = rest.find('`') else { break };
                let token = &rest[..end];
                rest = &rest[end + 1..];
                named += 1;
                assert!(
                    roots.iter().any(|root| describe(root) == token),
                    "the rejection message advertises {token}, which the policy refuses"
                );
            }
            if roots.is_empty() {
                // Nothing to advertise, so the message must say so in words rather
                // than name a folder at all.
                assert_eq!(
                    named, 0,
                    "no folder is allowed yet the message names one: {message}"
                );
            } else {
                assert_eq!(
                    named,
                    roots.len(),
                    "the message named {named} folders while the policy allows {}: {message}",
                    roots.len()
                );
            }
        }
    }

    /// The dialog half of the policy, exercised through the part a test can reach:
    /// the session registry `validate_path_scoped` fills from Tauri's filesystem
    /// scope. Building a real scope needs a running app, so the registry is filled
    /// directly — the rest of the path (folder refused before, accepted after) is
    /// the production code.
    #[test]
    fn a_folder_approved_by_a_dialog_is_usable_for_the_session() {
        let _guard = REGISTRY_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
        let home = match home_dirs().first() {
            Some(home) => home.clone(),
            None => return, // no home directory to place the fixture in
        };
        let dir = home.join(format!("cladeforge-approval-{}", std::process::id()));
        if std::fs::create_dir_all(&dir).is_err() {
            return; // a home directory this process may not write in
        }
        let sibling = dir.join("figure.png");
        let as_str = sibling.to_string_lossy().to_string();
        assert!(
            validate_path(&as_str, true).is_err(),
            "a folder nobody approved must stay closed: {as_str}"
        );
        remember_approved_root(&dir);
        let after = validate_path(&as_str, true);
        if let Err(e) = std::fs::remove_dir(&dir) {
            eprintln!("CladeForge: the test fixture {dir:?} could not be removed: {e}");
        }
        assert!(
            after.is_ok(),
            "the folder a dialog approved should be usable: {after:?}"
        );
    }

    #[test]
    fn approving_one_file_never_approves_the_home_directory() {
        // `/`, a top-level tree and a home directory have no business being
        // remembered as roots. `/Volumes` is the one that matters on macOS: the boot
        // volume is mounted inside it, so approving it would reach every user's home.
        assert!(!widening_is_safe(Path::new("/")));
        assert!(!widening_is_safe(Path::new("/Volumes")));
        assert!(!widening_is_safe(Path::new("/Users")));
        for home in home_dirs() {
            assert!(
                !widening_is_safe(&home),
                "approving a file directly in $HOME must not reopen all of $HOME"
            );
            assert!(
                !widening_is_safe(&home.join(".ssh")),
                "a hidden folder directly inside $HOME must not widen to the session"
            );
            // The old rule only looked at DIRECT children of the home, so a path
            // one level deeper slipped through and `~/Library` (keychain, browser
            // profiles) was not dotted at all (review M1).
            assert!(
                !widening_is_safe(&home.join(".ssh").join("keys")),
                "a path below a hidden folder must not widen either"
            );
            for protected in ["Library", "AppData"] {
                assert!(
                    !widening_is_safe(&home.join(protected)),
                    "{protected} holds credentials and browser profiles, so it must never be approved"
                );
                assert!(
                    !widening_is_safe(&home.join(protected).join("sub")),
                    "{protected}/sub must not be memorable either"
                );
            }
            assert!(
                widening_is_safe(&home.join("Documents").join("paper")),
                "an ordinary nested folder should be memorable"
            );
        }
    }

    /// The OS hands us a document path when a person double-clicks an associated
    /// file. That path never passes through a dialog, so before the fix the read
    /// was refused by the allow-list and the file association only worked inside
    /// Documents/Desktop/Downloads/temp (review H2).
    #[test]
    fn an_os_delivered_document_is_readable_and_nothing_else_is() {
        let _guard = REGISTRY_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(home) = home_dirs().first().cloned() else {
            return;
        };
        let dir = home.join(format!("cladeforge-os-open-{}", std::process::id()));
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let delivered = dir.join("double-clicked.nwk");
        let sibling = dir.join("not-delivered.nwk");
        std::fs::write(&delivered, b"(A,B)R;").expect("write fixture");
        std::fs::write(&sibling, b"(A,B)R;").expect("write fixture");

        let delivered_arg = delivered.to_string_lossy().into_owned();
        assert!(
            validate_path(&delivered_arg, false).is_err(),
            "a folder nobody approved must stay closed before the OS hands us a file"
        );
        remember_os_delivered_file(&delivered_arg);
        let read = validate_path(&delivered_arg, false);
        let write = validate_path(&delivered_arg, true);
        let other = validate_path(&sibling.to_string_lossy(), false);

        let _ = std::fs::remove_dir_all(&dir);
        assert!(
            read.is_ok(),
            "the double-clicked document must open: {read:?}"
        );
        assert!(write.is_ok(), "saving in place must work too: {write:?}");
        assert!(
            other.is_err(),
            "admitting one document must not admit its folder: {other:?}"
        );
    }

    /// A launcher argument must not become a way to read a credential file:
    /// anything under a dotted or protected home folder is refused even when the
    /// OS (or a script pretending to be one) supplies it.
    #[test]
    fn an_os_delivered_path_inside_a_hidden_folder_is_refused() {
        let _guard = REGISTRY_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(home) = home_dirs().first().cloned() else {
            return;
        };
        let dir = home.join(format!(".cladeforge-secret-{}", std::process::id()));
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let file = dir.join("hidden.nwk");
        std::fs::write(&file, b"(A,B)R;").expect("write fixture");
        let arg = file.to_string_lossy().into_owned();
        remember_os_delivered_file(&arg);
        let read = validate_path(&arg, false);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(
            read.is_err(),
            "a dotted home folder must stay closed even for an OS-supplied path: {read:?}"
        );
    }

    /// `cargo test` must never touch the installed app's approval record: the
    /// suite used to append this machine's real `approved-roots.txt` (review M2).
    #[test]
    fn the_test_build_redirects_the_approval_record_to_the_temp_dir() {
        let path = approved_roots_file().expect("the test build must still have a store");
        assert!(
            path.starts_with(std::env::temp_dir()),
            "the test approval record must live under the temp dir, not {path:?}"
        );
    }

    #[test]
    fn a_dot_component_is_normalised_not_rejected() {
        // components() drops '.', so the real contract is that the path is accepted
        // and canonicalised — there is no guard for '.' that could ever fire.
        let dir = std::env::temp_dir();
        let name = format!("cladeforge-probe-{}.nwk", std::process::id());
        let file = dir.join(&name);
        std::fs::write(&file, b"(A,B)R;").expect("write fixture");
        let with_dot = format!("{}/{}/{}", dir.display(), ".", name);
        let resolved = validate_path(&with_dot, false);
        remove_fixture(&file);
        assert!(
            resolved.is_ok(),
            "'.' is normalised by components(); the path should resolve: {resolved:?}"
        );
    }

    #[test]
    fn accepts_a_file_in_the_temporary_directory() {
        let dir = std::env::temp_dir();
        let name = format!("cladeforge-test-{}.nwk", std::process::id());
        let file = dir.join(name);
        std::fs::write(&file, b"(A,B)R;").expect("write fixture");
        let as_str = file.to_string_lossy().to_string();
        let read = validate_path(&as_str, false);
        let write = validate_path(&as_str, true);
        remove_fixture(&file);
        assert!(read.is_ok(), "temp file should be readable: {read:?}");
        assert!(write.is_ok(), "temp file should be writable: {write:?}");
    }

    /// The SAME case table as `CASES` in `src/io/native.test.ts`. The client
    /// assertion and this command are the same rules written twice, in two
    /// languages, so both sides run this table to keep them identical.
    ///
    /// Only the syntactic rules are compared: canonicalisation, symlink resolution
    /// and the root allow-list need the path to exist on disk, which a shared
    /// table cannot assume.
    ///
    /// The loop calls `syntactic_rejection` — the function `validate_path` actually
    /// uses. Re-typing these three checks inline would make the table a test of
    /// itself: a change to the real rules would then pass silently.
    #[test]
    fn path_rule_table_matches_the_client() {
        // (path, accepted_by_the_syntactic_rules, note)
        //
        // `Path::is_absolute()` is platform-aware in both directions, and the POSIX
        // rows are affected: on Windows a drive-less `/home/u/tree.nwk` is
        // root-relative, not absolute, so the authoritative Rust rule rejects a shape
        // the cheap client pre-check lets through. That divergence is deliberate and
        // fails closed — the client never grants access, Rust decides — so the table
        // records what each host actually does rather than one ideal.
        let posix_absolute = !cfg!(windows);
        let mut cases: Vec<(&str, bool, &str)> = vec![
            ("", false, "empty"),
            ("   ", false, "whitespace only"),
            ("tree.nwk", false, "relative"),
            ("./tree.nwk", false, "relative with leading dot"),
            ("../tree.nwk", false, "relative traversal"),
            (
                "/home/u/tree.nwk",
                posix_absolute,
                "absolute POSIX; root-relative, so not absolute, on Windows",
            ),
            ("/home/u/../etc/passwd", false, "absolute with traversal"),
            ("/etc/../etc/passwd", false, "system path with traversal"),
            (
                "/home/u/./tree.nwk",
                posix_absolute,
                "dot component is normalised, not rejected",
            ),
        ];
        // `Path::is_absolute()` is platform-aware: a drive-letter or UNC path is
        // absolute only on Windows. The client accepts Windows syntax everywhere
        // because it is only a cheap pre-check and Rust is authoritative, so the
        // shared table compares Windows shapes only where this binary can call
        // them absolute.
        if cfg!(windows) {
            cases.extend_from_slice(&[
                ("C:\\Users\\u\\tree.nwk", true, "absolute Windows drive"),
                ("C:\\Users\\u\\..\\windows\\x", false, "Windows traversal"),
                ("\\\\server\\share\\tree.nwk", true, "Windows UNC"),
                ("\\\\server\\share\\..\\x", false, "UNC traversal"),
            ]);
        }
        for (raw, accept, note) in cases.iter().copied() {
            let rejected = syntactic_rejection(raw).is_some();
            assert_eq!(
                !rejected, accept,
                "rule mismatch for {raw:?} ({note}) — the client table in src/io/native.test.ts must agree"
            );
        }
        // Guard the guard: an all-true or all-false table proves nothing.
        assert!(
            cases.iter().any(|(_, accept, _)| *accept),
            "table accepts nothing"
        );
        assert!(
            cases.iter().any(|(_, accept, _)| !*accept),
            "table rejects nothing"
        );
    }

    #[test]
    fn atomic_write_replaces_the_destination() {
        let dir = std::env::temp_dir().join(format!("cladeforge-atomic-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("out.nwk");
        atomic_write(&target, b"(A,B)R;").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "(A,B)R;");
        atomic_write(&target, b"(C,D)R;").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "(C,D)R;");
        // A save must leave exactly one file behind. The staging directory and
        // the temporary file inside it are this process's litter, so their absence is
        // part of the contract, not a detail.
        let leftovers = entries_of(&dir);
        assert_eq!(
            leftovers,
            vec![target.clone()],
            "atomic_write left {leftovers:?} behind in {}",
            describe(&dir)
        );
        std::fs::remove_dir_all(&dir).expect("remove the fixture directory");
    }

    #[test]
    fn a_failed_rename_leaves_no_temporary_file_behind() {
        let dir = std::env::temp_dir().join(format!("cladeforge-rename-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create the fixture directory");
        // Renaming a file onto an existing DIRECTORY fails on every platform this app
        // targets, which is the cheapest reproducible way into the failure path whose
        // own cleanup error must not be swallowed.
        let blocker = dir.join("out.nwk");
        std::fs::create_dir(&blocker).expect("create the blocking directory");
        let error =
            atomic_write(&blocker, b"(A,B)R;").expect_err("renaming onto a directory must fail");
        let leftovers = entries_of(&dir);
        assert_eq!(
            leftovers,
            vec![blocker.clone()],
            "the failed write left {leftovers:?} behind: {error}"
        );
        std::fs::remove_dir_all(&dir).expect("remove the fixture directory");
    }

    #[test]
    fn temp_names_are_unique_and_not_a_bare_timestamp() {
        // A name built from `SystemTime` nanoseconds alone can collide across
        // processes and be guessed by whoever shares the temp directory.
        let first = random_token();
        let second = random_token();
        assert_ne!(first, second, "two tokens must not be identical");
        assert_eq!(first.len(), 16, "{first} is not a full 64-bit hex token");
        assert!(
            first.chars().all(|c| c.is_ascii_hexdigit()),
            "{first} should be hexadecimal"
        );
    }

    /// Test teardown that reports instead of swallowing: `let _ =` on a cleanup hides
    /// the failure, and a fixture left on a developer's machine is worth knowing.
    fn remove_fixture(path: &Path) {
        if let Err(e) = std::fs::remove_file(path) {
            eprintln!("CladeForge: the test fixture {path:?} could not be removed: {e}");
        }
    }

    fn entries_of(dir: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .expect("read the fixture directory")
            .filter_map(|entry| entry.ok().map(|entry| entry.path()))
            .collect()
    }
}
