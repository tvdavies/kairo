# Kairo

AI agent task orchestrator. Turns plans into Kanban boards, spawns AI agents to work tasks in parallel.

## Tech Stack

- **Runtime:** Bun
- **Web server:** Hono + Bun native WebSocket
- **UI:** Preact + HTM (inline, no build pipeline)
- **Build:** `bun build --compile src/index.ts --outfile kairo`

## Development

```sh
bun run src/index.ts <command>    # Run from source
bun build --compile src/index.ts --outfile kairo  # Build binary
```

## Project Structure

- `src/index.ts` — CLI entry point
- `src/types.ts` — Board, Task, Config types
- `src/board/` — Board read/write/lock logic (.kairo/board.json)
- `src/cli/` — Command handlers (init, run, tasks, pull, done, fail, status)
- `src/git/` — Git worktree operations
- `src/agent/` — Agent supervisor and spawning
- `src/web/` — Hono server, WebSocket, inline Preact UI
- `src/templates/` — Embedded template strings for skill/prompt files

## Key Patterns

- `board.json` is the single source of truth — all mutations go through `withBoardLock()`
- Lock uses `mkdirSync` (atomic) with PID-based stale detection
- Templates are embedded as string constants in `src/templates/index.ts` (not read from disk) so they work in compiled binaries
- UI is a single HTML string returned by `getUI()` — no build step, uses ESM imports from esm.sh
- Agents interact only via CLI commands (`kairo pull`, `kairo done`, `kairo fail`)

## Bun Conventions

- Use `bun` instead of `node`
- Use `Bun.serve()` for HTTP + WebSocket
- Use `Bun.spawn()` for subprocesses
- Use `Bun.write()` / `Bun.file()` for file I/O
- Use `Bun.sleep()` for async delays
