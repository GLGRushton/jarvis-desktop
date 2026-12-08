//! The Windows calls behind the four This PC actions and the app picker (card D-11). This and
//! `win32.rs` are the only modules with `unsafe`, and only because every Win32 and COM function
//! in the `windows` crate is an `unsafe fn`:
//!
//! - `SendInput` with a virtual key, down then up: the media keys and volume up, down and mute,
//!   exactly as a keyboard's own keys (Windows shows its volume flyout).
//! - Core Audio (`IMMDeviceEnumerator` -> `IAudioEndpointVolume::SetMasterVolumeLevelScalar`):
//!   setting the default output to a percentage, which no key can do.
//! - `LockWorkStation`: lock, as Windows+L.
//! - `ShellExecuteW("open", path)`: open an allow-listed program. The path comes from the
//!   person's own list, never from a message.
//! - `IFileOpenDialog`: the person picks a program for the list.
//!
//! No pointer we pass outlives its call; COM objects are released by the crate's smart pointers;
//! failures are values, never panics.

#![allow(unsafe_code)]

use std::path::{Path, PathBuf};

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
    VIRTUAL_KEY, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK, VK_MEDIA_STOP,
    VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FileOpenDialog, IFileOpenDialog, ShellExecuteW, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM,
    FOS_NOCHANGEDIR, SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

use super::command::{MediaKey, VolumeChange};

fn vk_for_media(k: MediaKey) -> VIRTUAL_KEY {
    match k {
        MediaKey::PlayPause => VK_MEDIA_PLAY_PAUSE,
        MediaKey::Next => VK_MEDIA_NEXT_TRACK,
        MediaKey::Previous => VK_MEDIA_PREV_TRACK,
        MediaKey::Stop => VK_MEDIA_STOP,
    }
}

fn key(vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// Press and release one virtual key.
fn tap(vk: VIRTUAL_KEY) -> Result<(), String> {
    let inputs = [key(vk, KEYBD_EVENT_FLAGS(0)), key(vk, KEYEVENTF_KEYUP)];
    let size = i32::try_from(std::mem::size_of::<INPUT>()).map_err(|e| e.to_string())?;
    // SAFETY: `inputs` is a live slice of fully initialised INPUTs for the length of the call.
    let sent = unsafe { SendInput(&inputs, size) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        // Blocked by UIPI (a higher-integrity window has focus) or by another input hook.
        Err("Windows did not take the key press".into())
    }
}

pub fn media(k: MediaKey) -> Result<(), String> {
    tap(vk_for_media(k))
}

pub fn volume(v: VolumeChange) -> Result<(), String> {
    match v {
        VolumeChange::Up => tap(VK_VOLUME_UP),
        VolumeChange::Down => tap(VK_VOLUME_DOWN),
        VolumeChange::Mute => tap(VK_VOLUME_MUTE),
        VolumeChange::Set(p) => set_master_volume(p),
    }
}

/// COM for the length of one call on this thread; undone on drop.
struct Com(bool);

impl Com {
    fn init(apartment: windows::Win32::System::Com::COINIT) -> Self {
        // SAFETY: no reserved pointer; balanced by CoUninitialize in Drop when it succeeded
        // (S_FALSE, already initialised, also counts and must be balanced).
        let hr = unsafe { CoInitializeEx(None, apartment) };
        Self(hr.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: balances the successful CoInitializeEx above on the same thread.
            unsafe { CoUninitialize() };
        }
    }
}

fn set_master_volume(percent: u8) -> Result<(), String> {
    let _com = Com::init(COINIT_MULTITHREADED);
    let level = f32::from(percent.min(100)) / 100.0;
    // SAFETY: COM is initialised on this thread; each call returns a Result and the interfaces
    // are released when they go out of scope; the event-context GUID may be null.
    unsafe {
        let devices: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let output = devices
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|_| "There is no sound output.".to_owned())?;
        let endpoint: IAudioEndpointVolume = output
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        endpoint
            .SetMasterVolumeLevelScalar(level, std::ptr::null())
            .map_err(|e| e.to_string())
    }
}

pub fn lock() -> Result<(), String> {
    // SAFETY: no arguments.
    unsafe { LockWorkStation() }.map_err(|e| e.to_string())
}

/// Open a program from the allow-list.
pub fn open(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("The program is no longer there.".into());
    }
    let file = HSTRING::from(path.as_os_str());
    let dir = path.parent().map(|d| HSTRING::from(d.as_os_str()));
    let _com = Com::init(COINIT_APARTMENTTHREADED);
    // SAFETY: the HSTRINGs live across the call; no parameters are passed to the program.
    let h = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &file,
            PCWSTR::null(),
            dir.as_ref().map_or(PCWSTR::null(), |d| PCWSTR(d.as_ptr())),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecute reports success as a value above 32.
    if h.0 as usize > 32 {
        Ok(())
    } else {
        Err(format!(
            "Windows could not open it (code {}).",
            h.0 as usize
        ))
    }
}

/// Ask the person for a program. `None` when they cancel. Runs a modal dialog, so call it off
/// the async runtime, on a thread of its own.
pub fn pick_exe(owner: Option<isize>) -> Result<Option<PathBuf>, String> {
    let _com = Com::init(COINIT_APARTMENTTHREADED);
    let name = HSTRING::from("Programs");
    let spec = HSTRING::from("*.exe");
    let filters = [COMDLG_FILTERSPEC {
        pszName: PCWSTR(name.as_ptr()),
        pszSpec: PCWSTR(spec.as_ptr()),
    }];
    let title = HSTRING::from("Choose a program Jarvis may open");
    // SAFETY: COM is initialised (STA) on this thread; the filter strings outlive the dialog;
    // the returned path is copied and then freed with CoTaskMemFree, as the API requires.
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| e.to_string())?;
        dialog.SetFileTypes(&filters).map_err(|e| e.to_string())?;
        dialog.SetTitle(&title).map_err(|e| e.to_string())?;
        let opts = dialog.GetOptions().map_err(|e| e.to_string())?;
        dialog
            .SetOptions(opts | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR)
            .map_err(|e| e.to_string())?;
        let owner = owner.map(|h| HWND(h as *mut core::ffi::c_void));
        if dialog.Show(owner).is_err() {
            // Cancelled (ERROR_CANCELLED) or closed: nothing chosen.
            return Ok(None);
        }
        let item = dialog.GetResult().map_err(|e| e.to_string())?;
        let raw = item
            .GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|e| e.to_string())?;
        let path = raw.to_string();
        CoTaskMemFree(Some(raw.0 as *const core::ffi::c_void));
        path.map(|p| Some(PathBuf::from(p)))
            .map_err(|e| e.to_string())
    }
}
