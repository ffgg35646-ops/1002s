# Sufra POS — Original-Workflow Standalone Edition

This edition is based on the recovered application bundle and Electron backend from the supplied Sufra POS Windows build. It keeps the original POS interface, local SQLite database, migrations, staff login and role permissions, catalog, sales, kitchens, tables, inventory, raw materials, recipes, purchasing, suppliers, delivery, reservations, customers, wallets, shifts, returns, reports, printing, backups, audit log and restaurant-LAN/mobile access.

Only the machine activation/licensing flow and WhatsApp screens/actions have been removed. Employee login and employee permissions remain.

## Build

Windows x64 build machine, Node.js 20+, npm, and Visual Studio C++ Build Tools are required.

```powershell
npm install --no-audit --no-fund
npm run check
npm run dist:portable
```

The portable executable is written to `release/`. The GitHub Actions workflow builds the same portable executable and stores it as a workflow artifact.

## Data

The app uses the original SQLite database and migration set. On a portable launch, app data is kept in `Sufra POS Data` beside the executable. Keep the folder with the EXE and make sure it is writable.

## Important verification limits

The delivered input contained recovered Electron JavaScript and bundled web assets, not the original TypeScript/React authoring project. The original UI/backend runtime is retained from those recovered files; it is not a fresh source-level rebuild. JavaScript syntax and static integrity checks can be run here, but this environment does not have a Windows 7 machine or a connected npm registry. A Windows portable build and real device acceptance (login, all workflows, printers, LAN/mobile and backups) must pass before calling the package production-ready. Electron 22 is selected for the supplied Windows 7 compatibility target and is end-of-support upstream.

## Owner program connection

The owner program connects only to the manager account and the manager's lightweight activity log. The POS database, products, orders, payments and local workflows remain on this PC.

1. Create a client from the owner program's control panel and copy the generated `remote-control.json`.
2. Put that file inside the portable app's `Sufra POS Data` folder, beside `restaurant-pos.sqlite`.
3. Start the POS while it has internet access. It checks the owner service at startup and every 60 seconds.
4. The owner can then update the primary manager's name, login code, active state and password, and view the manager's audit entries.

The owner service stores only the manager login hash, a client-token hash, a revision number and the allow-listed manager activity labels. It does not copy the POS database or business records.
