# Windows 7 compatibility notes

The package targets Electron 22.3.27 / Chromium 108 / Node.js 16.17.1, the final Electron major release line that runs on Windows 7.

Compatibility changes already present in the recovered project:
- Uses Electron's `protocol.registerBufferProtocol` API.
- Supplies `fetch`, `Headers`, `Request`, `Response` and `FormData` through Undici 5.x for the bundled Node 16 runtime.
- Rebuilds `better-sqlite3` 8.7.0 against the Electron 22 ABI during the Windows build.
- Uses a portable no-installer EXE and stores app data beside that EXE.
- Removes the machine activation gate while retaining employee sign-in and permissions.
- Removes WhatsApp UI, sending actions, IPC routes and legacy message records.

Limitations:
- Electron 22 is end-of-support (2023) and receives no current security fixes.
- A real Windows 7 SP1 x64 test is still required.
- Printer drivers, Windows updates and VC++ runtime prerequisites may vary by machine.
