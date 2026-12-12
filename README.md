# procscope

procscope is a Windows task manager built with Native Shell. Search and sort running processes, inspect their details, or end a task after confirming it. Performance shows live CPU, memory, disk, and network activity. The desktop app also runs on Linux.

![procscope showing live processes and a selected process on Linux](docs/screenshot.png)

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

On Windows, run `nsh package --target windows`. Distribute `.nsh/out/procscope.zip` or install Inno Setup 6 before packaging to also generate `.nsh/out/procscope-setup.exe`. Keep the `nsh` folder beside `procscope.exe` when copying the unpacked app. [NSH Windows packaging](https://nsh.dev/docs/windows.md#packaging)
