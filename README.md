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

Run `nsh package --target windows -o .nsh/out/windows` on Windows or cross-build on Linux with `cargo-xwin` and the `x86_64-pc-windows-msvc` Rust target. Distribute `.nsh/out/windows/procscope.zip`. On Windows, Inno Setup 6 can also produce `.nsh/out/windows/procscope-setup.exe`. Keep the `nsh` folder beside `procscope.exe` when copying the unpacked app. [NSH Windows packaging](https://nsh.dev/docs/windows.md#packaging)
