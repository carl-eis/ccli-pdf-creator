# CCLI Downloader

Desktop app (Tauri 2 + Rust + React 19) that batch-downloads SongSelect chord-chart PDFs for a setlist, numbered in order.

See `docs/` for the investigation, endpoint reference and implementation plan.

## Development

Prerequisites: Node 24+, Rust stable, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```sh
npm install
npm run tauri dev      # run the app
npm run lint           # ESLint
npm run format         # Prettier
npm test               # Vitest
cd src-tauri && cargo fmt && cargo clippy && cargo test
```
