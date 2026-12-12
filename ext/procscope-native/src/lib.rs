//! Native process and performance data for the TSX application.
use nsh_core::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
#[cfg(not(target_os = "linux"))]
use sysinfo::Disks;
use sysinfo::{
    Networks, Pid, Process, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind, Users,
};

#[cfg(windows)]
mod windows_processes;

#[native_module("procscope-native")]
fn native(registry: &mut Registry) {
    registry.module::<SystemMonitor>();
}

/// Reads process and system data on a blocking worker thread.
#[module]
pub struct SystemMonitor;

#[module]
impl SystemMonitor {
    /// Returns one JSON snapshot. Rates are measured since the preceding snapshot.
    pub async fn sample() -> Result<String, String> {
        blocking(|| {
            let mut sampler = sampler()
                .lock()
                .map_err(|_| "Sampler lock failed".to_string())?;
            serde_json::to_string(&sampler.sample()).map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Returns details only if the process still has the selected identity.
    pub async fn details(pid: u32, identity: String) -> Result<String, String> {
        blocking(move || {
            let details = process_details(pid, &identity)?;
            serde_json::to_string(&details).map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// Ends the selected process, after checking its identity again.
    pub async fn end_task(pid: u32, identity: String) -> Result<(), String> {
        blocking(move || end_process(pid, &identity))
            .await
            .map_err(|error| error.to_string())?
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    processes: Vec<ProcessRow>,
    cpu: f32,
    cores: Vec<f32>,
    memory_used: u64,
    memory_total: u64,
    disk_read: Option<f64>,
    disk_write: Option<f64>,
    net_rx: f64,
    net_tx: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProcessRow {
    name: String,
    pid: u32,
    identity: String,
    cpu: f32,
    cpu_avg: f32,
    memory: u64,
    user: String,
    status: String,
    program_key: String,
    category: ProcessCategory,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    services: Vec<Service>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum ProcessCategory {
    App,
    Background,
    System,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Service {
    pub(crate) name: String,
    pub(crate) display_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Details {
    path: Option<String>,
    command: Option<Vec<String>>,
    started_at: Option<u64>,
    parent_pid: Option<u32>,
    threads: Option<usize>,
}

struct Sampler {
    system: System,
    users: Users,
    networks: Networks,
    #[cfg(not(target_os = "linux"))]
    disks: Disks,
    previous_time: Option<Instant>,
    process_cpu: HashMap<u32, (String, f32)>,
    previous_disk: Option<(u64, u64)>,
    previous_network: Option<(u64, u64)>,
}

fn sampler() -> &'static Mutex<Sampler> {
    static SAMPLER: OnceLock<Mutex<Sampler>> = OnceLock::new();
    SAMPLER.get_or_init(|| Mutex::new(Sampler::new()))
}

impl Sampler {
    fn new() -> Self {
        // Avoid holding a file descriptor for every process on Linux.
        #[cfg(target_os = "linux")]
        sysinfo::set_open_files_limit(0);
        Self {
            system: System::new(),
            users: Users::new_with_refreshed_list(),
            networks: Networks::new_with_refreshed_list(),
            #[cfg(not(target_os = "linux"))]
            disks: Disks::new_with_refreshed_list(),
            previous_time: None,
            process_cpu: HashMap::new(),
            previous_disk: None,
            previous_network: None,
        }
    }

    fn sample(&mut self) -> Snapshot {
        // Keep the System between calls so CPU usage compares two observations.
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        let refresh = ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_user(UpdateKind::OnlyIfNotSet)
            .with_exe(UpdateKind::OnlyIfNotSet)
            .without_tasks();
        #[cfg(windows)]
        let windows_processes = windows_processes::WindowsProcesses::collect();
        self.system
            .refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
        self.networks.refresh(true);
        #[cfg(target_os = "linux")]
        let disk = disk_totals();
        #[cfg(not(target_os = "linux"))]
        let disk = {
            self.disks.refresh(true);
            disk_totals(&self.disks)
        };
        let now = Instant::now();
        let seconds = self
            .previous_time
            .map(|then| now.duration_since(then).as_secs_f64());
        let cpu_count = self.system.cpus().len().max(1) as f32;
        let mut processes = Vec::with_capacity(self.system.processes().len());
        let mut process_cpu = HashMap::with_capacity(processes.capacity());
        let cpu_weight = cpu_sample_weight(seconds.unwrap_or_default());
        for process in self.system.processes().values() {
            let pid = process.pid().as_u32();
            // Some protected processes expose a row but deny access to their
            // creation time. Keep the row visible and refuse actions on it.
            let identity = process_identity(pid, process);
            let cpu = (process.cpu_usage() / cpu_count).clamp(0.0, 100.0);
            let cpu_avg = if let Some(identity) = &identity {
                let average = average_cpu(self.process_cpu.get(&pid), identity, cpu, cpu_weight);
                process_cpu.insert(pid, (identity.clone(), average));
                average
            } else {
                cpu
            };
            let user = process_user_name(process, &self.users);
            let name = process.name().to_string_lossy().into_owned();
            let path = process.exe().filter(|path| !path.as_os_str().is_empty());
            #[cfg(windows)]
            let services = windows_processes.services(pid).to_vec();
            #[cfg(not(windows))]
            let services = Vec::new();
            #[cfg(windows)]
            let category = if !services.is_empty() {
                ProcessCategory::System
            } else if windows_processes.has_window(pid) {
                ProcessCategory::App
            } else if windows_processes.is_system_executable(path, &name, pid) {
                ProcessCategory::System
            } else {
                ProcessCategory::Background
            };
            #[cfg(not(windows))]
            let category = process_category(process);
            processes.push(ProcessRow {
                program_key: program_key(path, &name),
                category,
                services,
                name,
                pid,
                identity: identity.unwrap_or_else(|| format!("unavailable:{pid}")),
                cpu,
                cpu_avg,
                memory: process.memory(),
                user,
                status: process.status().to_string(),
            });
        }
        // Keep history for live identities only. An exited process never lends its average to a reused PID.
        self.process_cpu = process_cpu;
        let network = self
            .networks
            .list()
            .values()
            .fold((0_u64, 0_u64), |totals, item| {
                (
                    totals.0.saturating_add(item.total_received()),
                    totals.1.saturating_add(item.total_transmitted()),
                )
            });
        let (net_rx, net_tx) =
            rates(self.previous_network, Some(network), seconds).unwrap_or((0.0, 0.0));
        let disk_rates = rates(self.previous_disk, disk, seconds);
        self.previous_time = Some(now);
        self.previous_disk = disk;
        self.previous_network = Some(network);
        Snapshot {
            processes,
            cpu: self.system.global_cpu_usage(),
            cores: self
                .system
                .cpus()
                .iter()
                .map(|cpu| cpu.cpu_usage())
                .collect(),
            memory_used: self.system.used_memory(),
            memory_total: self.system.total_memory(),
            disk_read: disk_rates.map(|value| value.0),
            disk_write: disk_rates.map(|value| value.1),
            net_rx,
            net_tx,
        }
    }
}

fn program_key(path: Option<&Path>, name: &str) -> String {
    let (kind, value) = match path {
        Some(path) => ("path", path.to_string_lossy()),
        None => ("name", name.into()),
    };
    let key = format!("{kind}:{value}");
    if cfg!(windows) {
        key.replace('/', "\\").to_lowercase()
    } else {
        key
    }
}

#[cfg(target_os = "linux")]
fn process_category(process: &Process) -> ProcessCategory {
    // Use Linux's usual UID ranges and treat the monitor user's programs as apps.
    match process.user_id().map(|id| **id) {
        Some(0..=999 | 65_534) => ProcessCategory::System,
        Some(uid) if uid == unsafe { libc::geteuid() } => ProcessCategory::App,
        _ => ProcessCategory::Background,
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
fn process_category(_process: &Process) -> ProcessCategory {
    ProcessCategory::Background
}

fn process_user_name(process: &Process, users: &Users) -> String {
    if let Some(id) = process.user_id() {
        #[cfg(windows)]
        {
            use std::fmt::Write;

            // On Windows sysinfo reads TokenUser and exposes its SID through the UID.
            // Resolve the built-in accounts before consulting the account list.
            let mut sid = String::new();
            if write!(sid, "{}", **id).is_ok()
                && let Some(name) = well_known_account(&sid)
            {
                return name.to_string();
            }
        }
        if let Some(user) = users.get_user_by_id(id) {
            return user.name().to_string();
        }
    }
    "Unknown".to_string()
}

#[cfg(any(windows, test))]
fn well_known_account(sid: &str) -> Option<&'static str> {
    match sid {
        "S-1-5-18" => Some("SYSTEM"),
        "S-1-5-19" => Some("LOCAL SERVICE"),
        "S-1-5-20" => Some("NETWORK SERVICE"),
        _ => None,
    }
}

fn cpu_sample_weight(seconds: f64) -> f32 {
    // A six-second time constant keeps the smoothing consistent if samples arrive late.
    (1.0 - (-seconds / 6.0).exp()) as f32
}

fn average_cpu(previous: Option<&(String, f32)>, identity: &str, cpu: f32, weight: f32) -> f32 {
    match previous {
        Some((old_identity, average)) if old_identity == identity => {
            average + weight * (cpu - average)
        }
        _ => cpu,
    }
}

fn rates(
    previous: Option<(u64, u64)>,
    current: Option<(u64, u64)>,
    seconds: Option<f64>,
) -> Option<(f64, f64)> {
    let ((old_read, old_write), (read, write), elapsed) = (previous?, current?, seconds?);
    if elapsed <= 0.0 {
        return None;
    }
    Some((
        read.saturating_sub(old_read) as f64 / elapsed,
        write.saturating_sub(old_write) as f64 / elapsed,
    ))
}

#[cfg(target_os = "linux")]
fn disk_totals() -> Option<(u64, u64)> {
    // Kernel counters report 512-byte sectors. Count top-level block devices,
    // omitting partitions and virtual loop/ram devices to avoid double counting.
    let contents = std::fs::read_to_string("/proc/diskstats").ok()?;
    let mut read = 0_u64;
    let mut written = 0_u64;
    let mut found = false;
    for line in contents.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 10 {
            continue;
        }
        let name = fields[2];
        if name.starts_with("loop")
            || name.starts_with("ram")
            || name.starts_with("dm-")
            || name.starts_with("md")
        {
            continue;
        }
        if !std::path::Path::new("/sys/block").join(name).exists() {
            continue;
        }
        if let (Ok(r), Ok(w)) = (fields[5].parse::<u64>(), fields[9].parse::<u64>()) {
            read = read.saturating_add(r.saturating_mul(512));
            written = written.saturating_add(w.saturating_mul(512));
            found = true;
        }
    }
    found.then_some((read, written))
}

#[cfg(not(target_os = "linux"))]
fn disk_totals(disks: &Disks) -> Option<(u64, u64)> {
    if disks.list().is_empty() {
        return None;
    }
    Some(disks.list().iter().fold((0_u64, 0_u64), |totals, disk| {
        let usage = disk.usage();
        (
            totals.0.saturating_add(usage.total_read_bytes),
            totals.1.saturating_add(usage.total_written_bytes),
        )
    }))
}

fn process_details(pid: u32, identity: &str) -> Result<Details, String> {
    let mut system = System::new();
    let refresh = ProcessRefreshKind::nothing()
        .with_exe(UpdateKind::Always)
        .with_cmd(UpdateKind::Always)
        .without_tasks();
    let target = Pid::from_u32(pid);
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[target]), true, refresh);
    let process = system
        .process(target)
        .ok_or_else(|| "Process no longer exists".to_string())?;
    check_identity(pid, process, identity)?;
    let command: Vec<String> = process
        .cmd()
        .iter()
        .map(|part| part.to_string_lossy().into_owned())
        .collect();
    Ok(Details {
        path: process
            .exe()
            .map(|path| path.to_string_lossy().into_owned()),
        command: if command.is_empty() {
            None
        } else {
            Some(command)
        },
        started_at: (process.start_time() != 0).then_some(process.start_time()),
        parent_pid: process.parent().map(|parent| parent.as_u32()),
        threads: thread_count(pid),
    })
}

#[cfg(windows)]
fn thread_count(pid: u32) -> Option<usize> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    // The process snapshot includes the thread count without opening each thread.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Process32FirstW(snapshot, &mut entry);
        let mut count = None;
        while found != 0 {
            if entry.th32ProcessID == pid {
                count = Some(entry.cntThreads as usize);
                break;
            }
            found = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        count
    }
}

#[cfg(target_os = "linux")]
fn thread_count(pid: u32) -> Option<usize> {
    let (_, threads) = linux_process_stats(pid)?;
    Some(threads)
}

#[cfg(not(any(target_os = "linux", windows)))]
fn thread_count(_pid: u32) -> Option<usize> {
    None
}

fn check_identity(pid: u32, process: &Process, expected: &str) -> Result<(), String> {
    match process_identity(pid, process) {
        Some(current) if current == expected => Ok(()),
        _ => Err("The selected process has exited or its PID was reused".to_string()),
    }
}

#[cfg(target_os = "linux")]
fn process_identity(pid: u32, _process: &Process) -> Option<String> {
    let (start_ticks, _) = linux_process_stats(pid)?;
    Some(start_ticks.to_string())
}

#[cfg(target_os = "linux")]
fn linux_process_stats(pid: u32) -> Option<(u64, usize)> {
    // The name in /proc/PID/stat can contain spaces or parentheses. Fields
    // after its final ')' begin with state. Discard the name before decoding
    // because Linux process names can contain non-UTF-8 bytes.
    let stat = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
    let name_end = stat.iter().rposition(|byte| *byte == b')')?;
    let tail = std::str::from_utf8(&stat[name_end + 1..]).ok()?;
    let mut fields = tail.split_ascii_whitespace();
    // Linux reports the total thread count in field 20 and start ticks in 22.
    let threads = fields.nth(17)?.parse().ok()?;
    let start_ticks = fields.nth(1)?.parse().ok()?;
    Some((start_ticks, threads))
}

#[cfg(windows)]
fn process_identity(pid: u32, _process: &Process) -> Option<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME};
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut creation: FILETIME = std::mem::zeroed();
        let mut exit: FILETIME = std::mem::zeroed();
        let mut kernel: FILETIME = std::mem::zeroed();
        let mut user: FILETIME = std::mem::zeroed();
        let ok = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user);
        CloseHandle(handle);
        if ok == 0 {
            return None;
        }
        Some(format!(
            "{}:{}",
            creation.dwHighDateTime, creation.dwLowDateTime
        ))
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
fn process_identity(_pid: u32, process: &Process) -> Option<String> {
    (process.start_time() != 0).then(|| process.start_time().to_string())
}

#[cfg(target_os = "linux")]
fn end_process(pid: u32, identity: &str) -> Result<(), String> {
    use std::os::fd::{FromRawFd, OwnedFd};
    if pid == std::process::id() {
        return Err("Cannot end procscope itself".to_string());
    }
    // A pidfd refers to the original process even if its numeric PID is reused.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) as i32 };
    if fd < 0 {
        return Err(format!(
            "Cannot open process: {}",
            std::io::Error::last_os_error()
        ));
    }
    let handle = unsafe { OwnedFd::from_raw_fd(fd) };
    let mut system = System::new();
    let target = Pid::from_u32(pid);
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[target]),
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    let process = system
        .process(target)
        .ok_or_else(|| "Process no longer exists".to_string())?;
    check_identity(pid, process, identity)?;
    use std::os::fd::AsRawFd;
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            handle.as_raw_fd(),
            libc::SIGTERM,
            std::ptr::null::<libc::siginfo_t>(),
            0,
        )
    };
    if result != 0 {
        return Err(format!(
            "Could not end process: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

#[cfg(windows)]
fn end_process(pid: u32, identity: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME};
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
        TerminateProcess,
    };

    if pid == std::process::id() {
        return Err("Cannot end procscope itself".to_string());
    }
    // Query and terminate through one handle, so a reused PID cannot point
    // the termination request at a different process.
    unsafe {
        let handle = OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE,
            0,
            pid,
        );
        if handle.is_null() {
            return Err(format!(
                "Cannot open process: {}",
                std::io::Error::last_os_error()
            ));
        }
        let mut creation: FILETIME = std::mem::zeroed();
        let mut exit: FILETIME = std::mem::zeroed();
        let mut kernel: FILETIME = std::mem::zeroed();
        let mut user: FILETIME = std::mem::zeroed();
        let queried = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user);
        let current = format!("{}:{}", creation.dwHighDateTime, creation.dwLowDateTime);
        let result = if queried == 0 {
            Err(format!(
                "Cannot read process identity: {}",
                std::io::Error::last_os_error()
            ))
        } else if current != identity {
            Err("The selected process has exited or its PID was reused".to_string())
        } else if TerminateProcess(handle, 1) == 0 {
            Err(format!(
                "Could not end process: {}",
                std::io::Error::last_os_error()
            ))
        } else {
            Ok(())
        };
        CloseHandle(handle);
        result
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
fn end_process(pid: u32, identity: &str) -> Result<(), String> {
    if pid == std::process::id() {
        return Err("Cannot end procscope itself".to_string());
    }
    let mut system = System::new();
    let target = Pid::from_u32(pid);
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[target]),
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    let process = system
        .process(target)
        .ok_or_else(|| "Process no longer exists".to_string())?;
    check_identity(pid, process, identity)?;
    if process.kill() {
        Ok(())
    } else {
        Err(
            "Could not end process. Check its permissions and whether it is still running."
                .to_string(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn well_known_windows_accounts_are_named_by_sid() {
        assert_eq!(well_known_account("S-1-5-18"), Some("SYSTEM"));
        assert_eq!(well_known_account("S-1-5-19"), Some("LOCAL SERVICE"));
        assert_eq!(well_known_account("S-1-5-20"), Some("NETWORK SERVICE"));
        assert_eq!(well_known_account("S-1-5-21-100-200-300-1001"), None);
        assert_eq!(well_known_account("S-1-5-180"), None);
        assert_eq!(well_known_account(""), None);
    }

    #[test]
    fn cpu_average_smooths_spikes_and_accounts_for_elapsed_time() {
        let previous = ("start".to_string(), 10.0);
        let spike = average_cpu(Some(&previous), "start", 70.0, cpu_sample_weight(1.0));
        assert!((spike - 19.21).abs() < 0.02);

        let next = ("start".to_string(), spike);
        let after_two_samples = average_cpu(Some(&next), "start", 70.0, cpu_sample_weight(1.0));
        let after_delayed_sample =
            average_cpu(Some(&previous), "start", 70.0, cpu_sample_weight(2.0));
        assert!((after_two_samples - after_delayed_sample).abs() < 0.001);
    }

    #[test]
    fn cpu_average_starts_fresh_for_new_or_reused_pids() {
        let previous = ("old-start".to_string(), 90.0);
        let weight = cpu_sample_weight(1.0);
        assert_eq!(average_cpu(None, "start", 12.0, weight), 12.0);
        assert_eq!(
            average_cpu(Some(&previous), "new-start", 12.0, weight),
            12.0
        );
    }

    #[test]
    fn rate_handles_first_sample_and_counter_reset() {
        assert_eq!(rates(None, Some((20, 40)), Some(1.0)), None);
        assert_eq!(
            rates(Some((10, 30)), Some((30, 20)), Some(2.0)),
            Some((10.0, 0.0))
        );
        assert_eq!(rates(Some((10, 30)), Some((30, 40)), Some(0.0)), None);
    }

    #[test]
    fn sample_contains_this_process_and_details() {
        let mut sampler = Sampler::new();
        let snapshot = sampler.sample();
        assert!(snapshot.memory_total > 0);
        let row = snapshot
            .processes
            .iter()
            .find(|p| p.pid == std::process::id())
            .unwrap();
        assert!(!row.identity.is_empty());
        let detail = process_details(row.pid, &row.identity).unwrap();
        assert!(detail.started_at.is_some());
        assert!(process_details(row.pid, "wrong identity").is_err());
        assert!(end_process(row.pid, &row.identity).is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn ending_selected_child_works() {
        let mut child = std::process::Command::new("sleep")
            .arg("10")
            .spawn()
            .unwrap();
        let mut system = System::new();
        let target = Pid::from_u32(child.id());
        system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[target]),
            true,
            ProcessRefreshKind::nothing().without_tasks(),
        );
        let identity = process_identity(child.id(), system.process(target).unwrap()).unwrap();
        assert_eq!(thread_count(child.id()), Some(1));
        let result = end_process(child.id(), &identity);
        if result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait().unwrap();
        assert!(result.is_ok());
        assert!(!status.success());
    }

    #[test]
    fn ending_stale_identity_does_not_kill_process() {
        let mut child = std::process::Command::new(if cfg!(windows) { "cmd" } else { "sleep" })
            .args(if cfg!(windows) {
                vec!["/C", "timeout", "/T", "10"]
            } else {
                vec!["10"]
            })
            .spawn()
            .unwrap();
        assert!(end_process(child.id(), "stale").is_err());
        assert!(child.try_wait().unwrap().is_none());
        child.kill().unwrap();
        child.wait().unwrap();
    }
}
