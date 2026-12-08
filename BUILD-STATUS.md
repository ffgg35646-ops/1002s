# Build status — Original-workflow standalone edition

## Applied in this source package
- Uses the recovered Sufra POS `web/` interface and `dist-electron/` backend instead of the earlier reduced independent UI.
- Removes the machine-bound activation/license gate from startup, IPC, and the local HTTP API.
- Keeps staff login and permissions intact.
- Removes WhatsApp routes, settings entry, visible send controls, automatic send helpers, IPC endpoints, and WhatsApp permission keys.
- Keeps SQLite, original migrations, print agent, backups, inventory, delivery, LAN/mobile and other operational modules.
- Excludes the separate activation page and license modules from the packaged output.

## Not yet proven
- No final Windows portable executable has been built from this modified tree in this environment.
- No Windows 7 SP1 machine test has been run.
- Printer hardware, drawer/kitchen setup, LAN phone workflows and backup/restore require end-to-end acceptance.
- Existing data migration from a previously installed build was not tested.
