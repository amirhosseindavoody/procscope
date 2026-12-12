//! Windows-specific facts used to classify and name process rows.
use std::collections::{HashMap, HashSet};
use std::path::Path;

use windows::Win32::Foundation::{ERROR_MORE_DATA, HWND, LPARAM};
use windows::Win32::System::Services::{
    CloseServiceHandle, ENUM_SERVICE_STATUS_PROCESSW, EnumServicesStatusExW, OpenSCManagerW,
    SC_ENUM_PROCESS_INFO, SC_MANAGER_ENUMERATE_SERVICE, SERVICE_ACTIVE, SERVICE_CONTINUE_PENDING,
    SERVICE_PAUSE_PENDING, SERVICE_PAUSED, SERVICE_RUNNING, SERVICE_WIN32,
};
use windows::Win32::System::SystemInformation::GetWindowsDirectoryW;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GWL_EXSTYLE, GetWindowLongW, GetWindowTextLengthW, GetWindowThreadProcessId,
    IsWindowVisible, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, PCWSTR};

use crate::Service;

pub(crate) struct WindowsProcesses {
    services: HashMap<u32, Vec<Service>>,
    visible_windows: HashSet<u32>,
    windows_directory: Option<String>,
}

impl WindowsProcesses {
    pub(crate) fn collect() -> Self {
        Self {
            services: collect_services(),
            visible_windows: collect_visible_windows(),
            windows_directory: windows_directory(),
        }
    }

    pub(crate) fn services(&self, pid: u32) -> &[Service] {
        self.services.get(&pid).map(Vec::as_slice).unwrap_or(&[])
    }

    pub(crate) fn has_window(&self, pid: u32) -> bool {
        self.visible_windows.contains(&pid)
    }

    pub(crate) fn is_system_executable(&self, path: Option<&Path>, name: &str, pid: u32) -> bool {
        if pid == 0 || pid == 4 {
            return true;
        }
        if let Some(path) = path {
            if let Some(directory) = &self.windows_directory {
                let path = path.to_string_lossy().replace('/', "\\").to_lowercase();
                return path.starts_with(directory);
            }
            return false;
        }
        // Protected core processes may not expose their executable path.
        matches!(
            name.to_ascii_lowercase().as_str(),
            "system"
                | "registry"
                | "smss.exe"
                | "csrss.exe"
                | "wininit.exe"
                | "services.exe"
                | "lsass.exe"
                | "winlogon.exe"
                | "svchost.exe"
        )
    }
}

fn windows_directory() -> Option<String> {
    let mut buffer = vec![0_u16; 32_768];
    let length = unsafe { GetWindowsDirectoryW(Some(&mut buffer)) } as usize;
    if length == 0 || length >= buffer.len() {
        return None;
    }
    let directory = String::from_utf16_lossy(&buffer[..length]);
    // The trailing separator prevents e.g. C:\Windows-old matching C:\Windows.
    Some(format!(
        "{}\\",
        directory.trim_end_matches(['\\', '/']).to_lowercase()
    ))
}

fn collect_services() -> HashMap<u32, Vec<Service>> {
    let mut services: HashMap<u32, Vec<Service>> = HashMap::new();
    let manager =
        unsafe { OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ENUMERATE_SERVICE) };
    let Ok(manager) = manager else {
        return services;
    };

    // Windows permits a maximum 256 KiB buffer. A usize allocation provides
    // the alignment required for the returned structures on both x86 and x64.
    const BUFFER_BYTES: usize = 256 * 1024;
    let mut buffer = vec![0_usize; BUFFER_BYTES / std::mem::size_of::<usize>()];
    let mut resume = 0_u32;
    loop {
        let previous_resume = resume;
        let mut needed = 0_u32;
        let mut returned = 0_u32;
        let bytes = unsafe {
            std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), BUFFER_BYTES)
        };
        let result = unsafe {
            EnumServicesStatusExW(
                manager,
                SC_ENUM_PROCESS_INFO,
                SERVICE_WIN32,
                SERVICE_ACTIVE,
                Some(bytes),
                &mut needed,
                &mut returned,
                Some(&mut resume),
                PCWSTR::null(),
            )
        };
        let has_more = result
            .as_ref()
            .is_err_and(|error| error.code() == ERROR_MORE_DATA.to_hresult());
        let max_entries = BUFFER_BYTES / std::mem::size_of::<ENUM_SERVICE_STATUS_PROCESSW>();
        if (!has_more && result.is_err()) || returned as usize > max_entries {
            break;
        }
        // Entries and their strings remain valid only until the next API call.
        let entries = unsafe {
            std::slice::from_raw_parts(
                buffer.as_ptr().cast::<ENUM_SERVICE_STATUS_PROCESSW>(),
                returned as usize,
            )
        };
        for entry in entries {
            let pid = entry.ServiceStatusProcess.dwProcessId;
            // Windows only guarantees the PID in these states.
            if pid == 0
                || !matches!(
                    entry.ServiceStatusProcess.dwCurrentState,
                    SERVICE_RUNNING
                        | SERVICE_PAUSE_PENDING
                        | SERVICE_PAUSED
                        | SERVICE_CONTINUE_PENDING
                )
            {
                continue;
            }
            let name = unsafe { entry.lpServiceName.to_string() }.unwrap_or_default();
            let display_name = unsafe { entry.lpDisplayName.to_string() }.unwrap_or_default();
            services
                .entry(pid)
                .or_default()
                .push(Service { name, display_name });
        }
        if !has_more || resume == previous_resume {
            break;
        }
    }
    unsafe {
        let _ = CloseServiceHandle(manager);
    }
    for hosted in services.values_mut() {
        hosted.sort_by(|left, right| left.name.cmp(&right.name));
    }
    services
}

fn collect_visible_windows() -> HashSet<u32> {
    unsafe extern "system" fn collect_window(window: HWND, param: LPARAM) -> BOOL {
        unsafe {
            let tool_window = GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0;
            if IsWindowVisible(window).as_bool() && !tool_window && GetWindowTextLengthW(window) > 0
            {
                let mut pid = 0;
                GetWindowThreadProcessId(window, Some(&mut pid));
                if pid != 0 {
                    let processes = &mut *(param.0 as *mut HashSet<u32>);
                    processes.insert(pid);
                }
            }
        }
        BOOL(1)
    }
    let mut processes = HashSet::new();
    unsafe {
        let _ = EnumWindows(
            Some(collect_window),
            LPARAM(&mut processes as *mut _ as isize),
        );
    }
    processes
}
