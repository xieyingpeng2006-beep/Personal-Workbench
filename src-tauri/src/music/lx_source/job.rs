//! Windows handles never escape to JavaScript. Configure before resuming the
//! primary thread; assignment/limit failures close the entire worker, fail closed.
use std::{
    fs::File,
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle},
    path::Path,
};
use windows::{
    core::{PCWSTR, PWSTR},
    Win32::{
        Foundation::*,
        Security::SECURITY_ATTRIBUTES,
        System::{
            JobObjects::*,
            Pipes::{CreatePipe, PeekNamedPipe},
            Threading::*,
        },
    },
};

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
// Kernel handles may be used across threads. Ownership is unique; close is in Drop.
unsafe impl Send for Handle {}
unsafe impl Sync for Handle {}

pub struct Job(Handle);
impl Job {
    pub fn new() -> Result<Self, String> {
        unsafe {
            let job = Self(Handle(
                CreateJobObjectW(None, PCWSTR::null()).map_err(|_| "job_create")?,
            ));
            let limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
                BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION {
                    LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                        | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
                        | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                        | JOB_OBJECT_LIMIT_JOB_MEMORY
                        | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
                    ActiveProcessLimit: 1,
                    ..Default::default()
                },
                ProcessMemoryLimit: 192 * 1024 * 1024,
                JobMemoryLimit: 192 * 1024 * 1024,
                ..Default::default()
            };
            SetInformationJobObject(
                job.0 .0,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .map_err(|_| "job_limits")?;
            // At most two workers: each receives at most 10% of system CPU.
            let cpu = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
                ControlFlags: JOB_OBJECT_CPU_RATE_CONTROL_ENABLE
                    | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
                Anonymous: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0 { CpuRate: 1000 },
            };
            SetInformationJobObject(
                job.0 .0,
                JobObjectCpuRateControlInformation,
                &cpu as *const _ as _,
                size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
            )
            .map_err(|_| "job_cpu_limit")?;
            Ok(job)
        }
    }
    pub fn terminate(&self) {
        unsafe {
            let _ = TerminateJobObject(self.0 .0, 1);
        }
    }
}

fn pipe() -> Result<(Handle, Handle), String> {
    let mut read = HANDLE::default();
    let mut write = HANDLE::default();
    let security = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        bInheritHandle: true.into(),
        ..Default::default()
    };
    unsafe {
        CreatePipe(&mut read, &mut write, Some(&security), 0).map_err(|_| "pipe_create")?;
    }
    Ok((Handle(read), Handle(write)))
}
fn file(handle: Handle) -> File {
    let raw = handle.0 .0;
    std::mem::forget(handle);
    unsafe { File::from_raw_handle(raw) }
}
struct Attributes {
    pointer: LPPROC_THREAD_ATTRIBUTE_LIST,
    _storage: Vec<usize>,
}
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe {
            DeleteProcThreadAttributeList(self.pointer);
        }
    }
}

pub struct Child {
    process: Handle,
    pub job: std::sync::Arc<Job>,
}
impl Child {
    pub fn spawn(
        exe: &Path,
        argument: &str,
        job: std::sync::Arc<Job>,
    ) -> Result<(Self, File, File), String> {
        use std::os::windows::ffi::OsStrExt;
        let (stdin_read, stdin_write) = pipe()?;
        let (stdout_read, stdout_write) = pipe()?;
        // stderr goes to the same bounded protocol pipe. No plugin text reaches
        // the app log; unexpected bytes are a protocol violation.
        let handles = [stdin_read.0, stdout_write.0];
        unsafe {
            SetHandleInformation(stdin_write.0, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))
                .map_err(|_| "pipe_inherit")?;
            SetHandleInformation(stdout_read.0, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))
                .map_err(|_| "pipe_inherit")?;
            let mut size = 0;
            let _ = InitializeProcThreadAttributeList(None, 1, None, &mut size);
            let mut storage = vec![0usize; size.div_ceil(size_of::<usize>())];
            let pointer = LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());
            InitializeProcThreadAttributeList(Some(pointer), 1, None, &mut size)
                .map_err(|_| "attributes_init")?;
            let attributes = Attributes {
                pointer,
                _storage: storage,
            };
            UpdateProcThreadAttribute(
                attributes.pointer,
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                Some(handles.as_ptr().cast()),
                size_of_val(&handles),
                None,
                None,
            )
            .map_err(|_| "attributes_handles")?;
            let startup = STARTUPINFOEXW {
                StartupInfo: STARTUPINFOW {
                    cb: size_of::<STARTUPINFOEXW>() as u32,
                    dwFlags: STARTF_USESTDHANDLES,
                    hStdInput: stdin_read.0,
                    hStdOutput: stdout_write.0,
                    hStdError: stdout_write.0,
                    ..Default::default()
                },
                lpAttributeList: attributes.pointer,
            };
            let wide: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
            let mut command: Vec<u16> = format!("\"{}\" {}", exe.display(), argument)
                .encode_utf16()
                .chain(Some(0))
                .collect();
            // No account/proxy/Node/loader environment is inherited.
            let root = std::env::var("SystemRoot").map_err(|_| "system_root")?;
            let environment: Vec<u16> = format!("SystemRoot={root}\0WINDIR={root}\0\0")
                .encode_utf16()
                .collect();
            let cwd: Vec<u16> = root.encode_utf16().chain(Some(0)).collect();
            let mut info = PROCESS_INFORMATION::default();
            CreateProcessW(
                PCWSTR(wide.as_ptr()),
                Some(PWSTR(command.as_mut_ptr())),
                None,
                None,
                true,
                CREATE_SUSPENDED
                    | CREATE_NO_WINDOW
                    | CREATE_UNICODE_ENVIRONMENT
                    | EXTENDED_STARTUPINFO_PRESENT,
                Some(environment.as_ptr().cast()),
                PCWSTR(cwd.as_ptr()),
                &startup.StartupInfo,
                &mut info,
            )
            .map_err(|_| "worker_spawn")?;
            let child = Self {
                process: Handle(info.hProcess),
                job,
            };
            let thread = Handle(info.hThread);
            if AssignProcessToJobObject(child.job.0 .0, child.process.0).is_err() {
                let _ = TerminateProcess(child.process.0, 1);
                return Err("job_assign".into());
            }
            if ResumeThread(thread.0) == u32::MAX {
                return Err("worker_resume".into());
            }
            Ok((child, file(stdout_read), file(stdin_write)))
        }
    }
    pub fn exited(&self) -> bool {
        unsafe { WaitForSingleObject(self.process.0, 0) == WAIT_OBJECT_0 }
    }
    pub fn available(pipe: &File) -> Result<usize, String> {
        let mut available = 0;
        unsafe {
            PeekNamedPipe(
                HANDLE(pipe.as_raw_handle()),
                None,
                0,
                None,
                Some(&mut available),
                None,
            )
            .map_err(|_| "worker_exited")?;
        }
        Ok(available as usize)
    }
}
impl Drop for Child {
    fn drop(&mut self) {
        self.job.terminate();
        // Only called from the dedicated blocking worker task, never UI thread.
        unsafe {
            WaitForSingleObject(self.process.0, 5000);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::Read,
        sync::Arc,
        time::{Duration, Instant},
    };
    fn fixture(name: &str) -> (Child, File, File) {
        Child::spawn(
            &std::env::current_exe().unwrap(),
            &format!("--ignored --exact lx_source::job::tests::{name} --nocapture"),
            Arc::new(Job::new().unwrap()),
        )
        .unwrap()
    }
    fn wait(child: &Child) {
        let start = Instant::now();
        while !child.exited() && start.elapsed() < Duration::from_secs(8) {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(child.exited(), "native fixture did not terminate");
    }
    #[test]
    fn limits_are_installed_on_real_job() {
        let job = Job::new().unwrap();
        unsafe {
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            QueryInformationJobObject(
                Some(job.0 .0),
                JobObjectExtendedLimitInformation,
                &mut limits as *mut _ as _,
                size_of_val(&limits) as u32,
                None,
            )
            .unwrap();
            assert_eq!(limits.ProcessMemoryLimit, 192 * 1024 * 1024);
            assert_eq!(limits.JobMemoryLimit, 192 * 1024 * 1024);
            assert_eq!(limits.BasicLimitInformation.ActiveProcessLimit, 1);
            assert!(limits
                .BasicLimitInformation
                .LimitFlags
                .contains(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE));
            let mut cpu = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION::default();
            QueryInformationJobObject(
                Some(job.0 .0),
                JobObjectCpuRateControlInformation,
                &mut cpu as *mut _ as _,
                size_of_val(&cpu) as u32,
                None,
            )
            .unwrap();
            assert_eq!(cpu.Anonymous.CpuRate, 1000);
            assert!(cpu
                .ControlFlags
                .contains(JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP));
        }
    }
    #[test]
    fn native_abort_memory_and_descendant_limits_are_isolated() {
        for name in ["fixture_abort", "fixture_memory", "fixture_descendant"] {
            let (child, mut output, _input) = fixture(name);
            wait(&child);
            if name == "fixture_descendant" {
                let mut text = String::new();
                output.read_to_string(&mut text).unwrap();
                assert!(text.contains("DESCENDANT_BLOCKED"), "{text}");
            }
        }
    }
    #[test]
    fn job_termination_reaps_uncooperative_native_worker() {
        let (child, _output, _input) = fixture("fixture_hang");
        std::thread::sleep(Duration::from_millis(100));
        assert!(!child.exited());
        child.job.terminate();
        wait(&child);
    }
    #[test]
    #[ignore]
    fn fixture_abort() {
        std::process::abort();
    }
    #[test]
    #[ignore]
    fn fixture_memory() {
        let mut allocations = Vec::new();
        loop {
            allocations.push(vec![1u8; 16 * 1024 * 1024]);
            std::hint::black_box(&allocations);
        }
    }
    #[test]
    #[ignore]
    fn fixture_hang() {
        loop {
            std::thread::sleep(Duration::from_secs(1));
        }
    }
    #[test]
    #[ignore]
    fn fixture_descendant() {
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "lx_source::job::tests::fixture_hang",
            ])
            .spawn();
        if let Ok(mut child) = result {
            let start = Instant::now();
            loop {
                if let Some(status) = child.try_wait().unwrap() {
                    assert!(!status.success());
                    break;
                }
                if start.elapsed() > Duration::from_secs(2) {
                    let _ = child.kill();
                    let _ = child.wait();
                    panic!("descendant escaped process limit");
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        println!("DESCENDANT_BLOCKED");
    }
}
