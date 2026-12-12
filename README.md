# procscope

procscope is a Windows task manager built with Native Shell. Search and sort running processes, inspect their details, or end a task after confirming it. Performance shows live CPU, memory, disk, and network activity. The desktop app also runs on Linux.

CPU ranking defaults to a smoothed average. Switch to **CPU (now)** for the latest sample. Expand programs to see their processes beneath the combined CPU and memory totals, or choose **Group by: None** for a flat list. On Windows, service hosts show the names of their services.

![procscope showing an expanded program and live process details on Linux](docs/screenshot.png)

## Run from source

Install Native Shell 0.9 and Rust using rustup. On Windows, install Visual Studio Build Tools with Desktop development with C++, the Windows SDK, and LLVM. On Debian or Ubuntu, install `libgtk-4-dev` and `clang`. [Native Shell installation](https://nsh.dev/docs/installation.md)

```sh
nsh run --target windows
# On Linux:
nsh run --target linux
```

## Build and test

```sh
nsh build --release
cargo build --locked --manifest-path ext/procscope-native/Cargo.toml
nsh check
nsh test
cargo test --locked --manifest-path ext/procscope-native/Cargo.toml
```

## Package for Windows

Run `procscope.exe` from any folder on Windows 10 1809 or later (x64). The executable contains the app and its runtime and runs without installation, administrator rights, or extra files. procscope keeps its settings in memory and creates no app files or registry entries. The release ZIP contains the same executable.

From the repository root, build with Native Shell **0.9.0** and the `x86_64-pc-windows-msvc` Rust target:

```sh
nsh build --release -o .nsh/out/windows-portable-bundle
cargo build --locked --release --target x86_64-pc-windows-msvc --manifest-path windows/Cargo.toml
```

On Linux, use `cargo xwin build` in the second command with the same arguments. Find the executable at `windows/target/x86_64-pc-windows-msvc/release/procscope.exe`. [NSH Windows embedding API](https://nsh.dev/docs/windows.md#embedding-in-a-win32-app)
