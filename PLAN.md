# Kairo — AI Agent Task Orchestrator

A lightweight CLI utility that turns an AI-generated plan into a task board, spins up AI agents to work each task in parallel (each in its own git worktree), and provides a real-time web UI to monitor and control everything.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                    kairo CLI                             │
│                                                         │
│  init ─── plan → AI → .kairo/board.json                  │
│  run  ─── spawn agents, start web server                │
│  tasks ── list tasks (used by agents)                   │
│  pull ─── claim a task + create worktree (agents)       │
│  done ─── complete a task + merge worktree (agents)     │
│  fail ─── mark task failed, release lock (agents)       │
│                                                         │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  .kairo/board.json ← single source of truth (locked)    │
│                                                         │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Web UI (Preact + Hono + WebSocket)                     │
│  ├── Kanban board with drag-and-drop                    │
│  ├── Agent terminal output per task                     │
│  └── Drag-to-interrupt (move in-progress → backlog)     │
│                                                         │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Agent Supervisor                                       │
│  ├── Spawns N claude-code subprocesses                  │
│  ├── Watches board.json for interrupt signals           │
│  ├── Manages git worktrees per task                     │
│  └── Captures PTY output for web UI streaming           │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

## Project Directory Structure

When `kairo init` is run in a project, it creates:

```
project/
├── .kairo/
│   ├── board.json          # Single source of truth for all task state
│   ├── board.json.lock     # Advisory lock file for concurrent access
│   ├── config.json         # Project-level kairo settings
│   ├── agent-prompt.md     # Editable prompt template for agents
│   └── worktrees/          # Git worktrees for in-progress tasks
│       ├── task-001/
│       └── task-002/
├── .claude/
│   └── skills/
│       └── kairo/
│           └── SKILL.md    # Claude Code skill for kairo task workflow
└── ...existing project files
```

The `.kairo/` directory is the home for all kairo state. It should be added to `.gitignore` (kairo will offer to do this on init).

The `.claude/skills/kairo/SKILL.md` file teaches Claude Code agents how to interact with the kairo CLI. This skill file is what enables agents to autonomously pull tasks, work on them, and mark them done. It is committed to the repo so that any Claude Code session in the project automatically has kairo awareness.

## Data Model

`.kairo/board.json` — the single source of truth:

```json
{
  "version": 1,
  "project": "my-project",
  "baseBranch": "main",
  "integrationBranch": "kairo/integration",
  "columns": ["backlog", "in-progress", "done", "failed"],
  "tasks": [
    {
      "id": "task-001",
      "title": "Implement user auth endpoint",
      "description": "Create POST /auth/login ...",
      "column": "backlog",
      "agent": null,
      "worktree": null,
      "branch": null,
      "startedAt": null,
      "completedAt": null,
      "dependencies": [],
      "output": []
    }
  ]
}
```

File locking: all mutations go through a `withBoardLock(fn)` helper that uses `flock`-style advisory locks on `.kairo/board.json.lock`. This ensures atomic read-modify-write even with multiple agent subprocesses calling `kairo pull` / `kairo done` concurrently.

## CLI Surface

Deliberately minimal. Agents only need 3 commands:

| Command | Who uses it | What it does |
|---------|------------|--------------|
| `kairo init <plan>` | Human | Create `.kairo/`, generate board from plan via AI, install skills |
| `kairo run` | Human | Start supervisor: spawn agents + web server |
| `kairo tasks` | Agent | List available tasks (respects dependencies) |
| `kairo pull` | Agent | Claim next available task, create worktree, print task details |
| `kairo done [--message <msg>]` | Agent | Mark current task done, merge worktree |
| `kairo fail [--reason <reason>]` | Agent | Mark current task failed, clean up worktree |
| `kairo status` | Human | Print board summary to terminal |

No subcommand nesting. No flags soup. The agent prompt only needs to know: `kairo tasks`, `kairo pull`, `kairo done`.

## Technology Stack

| Component | Technology | Rationale |
|-----------|-----------|-----------|
| Runtime | Bun | Fast, single-binary compile target |
| CLI framework | `@commander-js/extra-typings` or raw `process.argv` | Minimal, typed |
| Board file | JSON | Simple, diffable, no extra parser deps |
| File locking | `bun:ffi` → flock / proper-lockfile | Cross-process safety |
| Web server | Hono | Lightweight, works great with Bun |
| WebSocket | Hono + Bun native WS | Real-time board updates + terminal streaming |
| Web UI | Preact + HTM (no build step) | Tiny, served as inline bundle |
| Terminal capture | node-pty (or Bun PTY) | Capture agent terminal output |
| Terminal rendering | xterm.js | Display agent terminals in browser |
| Git operations | Simple `Bun.spawn` wrappers around `git` | Worktree create/remove/merge |
| AI (plan parsing) | Claude Code CLI (`claude` command) | First backend, extensible later |
| Distribution | `bun build --compile` | Single binary |

---

## Phases

### Phase 1 — Core Data Model & CLI Skeleton

**Goal:** A working CLI that can read/write board.json with file locking, and agents can pull/complete tasks from it.

#### Tasks

1. **Project scaffolding**
   - `bun init`, tsconfig, project structure
   - Directory layout:
     ```
     src/
       cli/           # Command handlers
       board/         # Board read/write/lock logic
       git/           # Worktree operations
       agent/         # Agent supervisor + spawning
       web/           # Hono server + WebSocket + UI
       types.ts       # Shared types
     ```
   - Entry point: `src/index.ts`

2. **Board data model & types**
   - Define TypeScript types for Board, Task, Column, AgentStatus
   - Board schema validation (lightweight, no zod — just runtime checks)
   - Board file path resolution: looks for `.kairo/board.json` in cwd or walks up to find a `.kairo/` directory

3. **File-locked board access**
   - Implement `withBoardLock<T>(fn: (board: Board) => T): Promise<T>`
   - Uses advisory file lock on `.kairo/board.json.lock`
   - Read → apply fn → write-back is atomic within the lock
   - Lock timeout with clear error message if stuck

4. **`kairo tasks` command**
   - Reads board.json (no lock needed, read-only)
   - Prints available tasks (column === "backlog", dependencies met)
   - Machine-readable output (JSON) when `--json` flag passed
   - Human-readable table otherwise

5. **`kairo pull` command**
   - Acquires lock
   - Finds first available task (backlog, deps met)
   - Moves task to "in-progress", sets agent ID, timestamp
   - Releases lock
   - Prints task details (id, title, description) so the agent can work on it

6. **`kairo done` command**
   - Acquires lock
   - Finds the in-progress task assigned to this agent
   - Moves task to "done", sets completedAt
   - Releases lock

7. **`kairo fail` command**
   - Same as done but moves to "failed" column
   - Accepts `--reason` for recording why

8. **`kairo status` command**
   - Pretty-prints the board state to terminal
   - Shows columns with task counts and titles

#### Exit Criteria
- Can manually create a board.json
- Can run `kairo pull` from multiple terminals concurrently without races
- `kairo tasks` → `kairo pull` → `kairo done` lifecycle works

---

### Phase 2 — Git Worktree Management

**Goal:** Each task gets its own git worktree. On completion, changes merge into an integration branch.

#### Tasks

1. **Git utility layer**
   - Helper: `gitExec(args: string[]): Promise<string>` — runs git commands, returns stdout
   - Detect repo root, current branch
   - Validate that we're in a git repo on `kairo run`

2. **Integration branch setup**
   - On `kairo run`, create `kairo/integration` branch from current HEAD (if it doesn't exist)
   - This is where all completed task branches get merged

3. **Worktree creation on `kairo pull`**
   - After claiming a task, create a worktree:
     ```
     git worktree add .kairo/worktrees/task-001 -b kairo/task-001 kairo/integration
     ```
   - Worktrees live inside `.kairo/worktrees/` — ignored by git via `.kairo/` in `.gitignore`
   - Store worktree path and branch name in board.json task entry
   - The agent's cwd is set to this worktree

4. **Worktree cleanup on `kairo done`**
   - Commit any uncommitted changes in the worktree (agent should have committed, but safety net)
   - Merge task branch into integration branch
   - Remove the worktree: `git worktree remove .kairo/worktrees/task-001`
   - Handle merge conflicts: if conflict, mark task as "conflict" status, notify via WebSocket

5. **Worktree cleanup on `kairo fail`**
   - Remove worktree and branch
   - No merge attempted

6. **Worktree parking on interrupt**
   - When a task is moved from in-progress back to backlog (via web UI):
     - Stash or commit WIP in the worktree with a `[kairo-wip]` message
     - Keep the worktree and branch intact (task can be resumed later)
     - Release the task assignment so another agent (or the same one) can pick it up later

#### Exit Criteria
- `kairo pull` creates a worktree, agent works in it
- `kairo done` merges into integration branch, cleans up
- No stale worktrees left after a full run

---

### Phase 3 — AI Plan Ingestion (`kairo init`)

**Goal:** `kairo init` bootstraps the `.kairo/` directory, creates Claude Code skills, and uses AI to decompose a plan into board tasks.

#### Tasks

1. **`.kairo/` directory bootstrapping**
   - Create `.kairo/` directory in the project root
   - Create `.kairo/config.json` with defaults
   - Create `.kairo/worktrees/` directory
   - Create `.kairo/agent-prompt.md` — editable template for agent system prompts
   - Offer to add `.kairo/` to `.gitignore` (worktrees and lock files shouldn't be tracked)

2. **`.claude/skills/kairo/SKILL.md` generation**
   - Create `.claude/skills/kairo/` directory (create `.claude/` and `.claude/skills/` if they don't exist)
   - Write `SKILL.md` with instructions for agents:
     ```markdown
     # Kairo Task Workflow

     You are working in a project managed by kairo. Use these commands:

     - `kairo tasks` — list available tasks you can work on
     - `kairo pull` — claim the next available task (creates a git worktree for you)
     - `kairo done --message "what you did"` — mark your current task as complete
     - `kairo fail --reason "why"` — mark your current task as failed

     Workflow:
     1. Run `kairo pull` to get a task. It will print the task details and set your working directory.
     2. Do the work described in the task.
     3. Commit your changes.
     4. Run `kairo done` to complete the task.
     5. If `kairo tasks` shows more work, run `kairo pull` again.
     6. If no tasks remain, you're done — exit.
     ```
   - This file is intended to be committed to the repo so skills are available to any Claude Code session

3. **`kairo init` command**
   - Accepts a plan file path or reads from stdin
   - Reads the plan content
   - Runs the directory bootstrapping (task 1) and skill generation (task 2)

4. **Plan-to-tasks AI call**
   - Sends the plan to Claude Code CLI with a structured prompt:
     - "Break this plan into discrete, actionable tasks suitable for a Kanban board"
     - "Each task should be independently workable in a separate git worktree"
     - "Output as JSON array matching the task schema"
   - Parse and validate the AI response

5. **Board generation**
   - Create `.kairo/board.json` from the parsed tasks
   - All tasks start in "backlog"
   - Compute basic dependency ordering from the AI output

6. **Plan prompt template**
   - Configurable system prompt for how the AI should decompose plans
   - Default template built into kairo, overridable via `.kairo/config.json`

#### Exit Criteria
- `kairo init plan.md` creates `.kairo/` directory with `board.json`
- `.claude/skills/kairo/SKILL.md` exists and is usable by Claude Code
- Tasks are reasonably decomposed with descriptions an agent can act on

---

### Phase 4 — Agent Supervisor & Spawning

**Goal:** `kairo run` spawns Claude Code agents that autonomously pull and complete tasks.

#### Tasks

1. **Agent supervisor core**
   - Manages a pool of N concurrent agents (default: 3, configurable)
   - Each agent is a Claude Code subprocess
   - Supervisor monitors board.json for completion — exits when all tasks are done or failed

2. **Agent subprocess spawning**
   - Spawn each agent using PTY (pseudo-terminal) so we capture full terminal output
   - Agent's prompt instructs it to:
     1. Run `kairo pull` to get a task
     2. Work on the task in the assigned worktree
     3. Run `kairo done` when finished
     4. Repeat until `kairo pull` returns "no tasks available"
   - Pass the kairo binary path and board path as environment variables

3. **Agent prompt template**
   - The system prompt given to each Claude Code agent
   - Includes: project context, how to use `kairo pull/done/fail`, coding guidelines
   - Injected with: task details after pull, worktree path
   - Stored in `.kairo/agent-prompt.md` (auto-generated by `kairo init`, user-editable)

4. **Agent lifecycle management**
   - Track agent PIDs and their assigned task IDs
   - If an agent crashes: mark its task as "failed", clean up worktree
   - If all tasks done: gracefully terminate all agents, stop web server, exit

5. **Interrupt handling**
   - Poll board.json periodically (or use fs.watch)
   - If a task that's assigned to an agent is moved back to "backlog":
     - Send SIGTERM to that agent's process
     - Park the worktree (commit WIP)
     - Spawn a replacement agent that will pick up the next available task

6. **Concurrency control**
   - Max parallel agents setting
   - Don't spawn more agents than available tasks
   - Agents that finish a task and find no more available tasks exit cleanly

#### Exit Criteria
- `kairo run` spawns agents that pull tasks, work on them, and complete them
- When all tasks are done, the process exits cleanly
- Interrupting a task via board.json edit causes the agent to stop

---

### Phase 5 — Real-Time Web UI

**Goal:** A local web server serves a Kanban board with live updates, agent terminal streaming, and drag-to-interrupt.

#### Tasks

1. **Hono HTTP server**
   - Starts on a random available port (or configurable)
   - Prints URL to terminal on `kairo run`: `Board: http://localhost:PORT`
   - Serves static assets (bundled inline — no separate build step)

2. **WebSocket server**
   - Mounted alongside Hono on the same port
   - Broadcasts board state changes to all connected clients
   - Streams agent terminal output (per-task channels)
   - Receives commands from the UI (move task, interrupt agent)

3. **Board state broadcasting**
   - Watch board.json for changes (fs.watch + debounce)
   - On any change, read board and broadcast full state to all WS clients
   - Clients receive and re-render

4. **Preact Kanban UI**
   - Single-page app served inline (no build pipeline)
   - Using Preact + HTM (tagged template literals, no JSX compilation needed)
   - Columns: Backlog, In Progress, Done, Failed
   - Task cards show: title, assigned agent, elapsed time
   - Responsive, works in a browser

5. **Drag-and-drop**
   - Drag a task card between columns
   - Moving an in-progress task to backlog sends an interrupt command via WS
   - Server receives the command → updates board.json → triggers agent interrupt
   - Moving a backlog task to in-progress is not allowed (agents pull tasks themselves)

6. **Agent terminal viewer**
   - Click on an in-progress task card → opens a panel/modal with live terminal output
   - Uses xterm.js to render ANSI terminal output
   - Terminal data streamed via WebSocket from the PTY capture
   - Read-only view (no input to the agent)

7. **Progress summary**
   - Header bar showing: X/Y tasks done, N agents active, elapsed time
   - Visual progress bar

#### Exit Criteria
- `kairo run` opens a URL in the terminal
- Browser shows a live Kanban board that updates in real-time
- Can click on tasks to see agent terminal output
- Can drag in-progress tasks back to backlog to interrupt agents

---

### Phase 6 — Polish & Distribution

**Goal:** Single-binary distribution, error handling, graceful shutdown, documentation.

#### Tasks

1. **Single binary build**
   - `bun build --compile src/index.ts --outfile kairo`
   - Ensure all assets (UI HTML/JS) are embedded
   - Test on Linux and macOS

2. **Graceful shutdown**
   - Handle SIGINT/SIGTERM on the supervisor
   - On shutdown: send SIGTERM to all agents, wait for cleanup, park all in-progress tasks
   - Timeout: force-kill after 10s

3. **Error handling & edge cases**
   - Agent crashes mid-task
   - Merge conflicts on done
   - Board.json corruption recovery
   - Lock stuck (stale lock detection with PID check)
   - Repo with uncommitted changes at `kairo run` start

4. **Skill file refinement**
   - Iterate on `.claude/skills/kairo/SKILL.md` based on real agent behavior
   - Ensure the skill instructions are minimal but sufficient for agents to operate autonomously
   - Test that a fresh `claude` session with the skill can complete the pull → work → done loop

5. **Configuration**
   - `.kairo/config.json` for settings:
     - `maxAgents`: number of parallel agents (default 3)
     - `backend`: "claude-code" (extensible later)
     - `port`: web UI port (default: auto)
   - CLI flags override config file

6. **Documentation**
   - README.md with quick-start
   - Example workflow
   - Architecture overview

#### Exit Criteria
- `kairo` runs as a single binary with no runtime dependencies (except git and claude)
- Clean shutdown on Ctrl+C
- Works end-to-end: init → run → tasks complete → agents exit → done

---

## Implementation Order & Dependencies

```
Phase 1 ──→ Phase 2 ──→ Phase 4 ──→ Phase 6
  │                        ↑
  └──→ Phase 3 ────────────┘

Phase 1 ──→ Phase 5 (can start after Phase 1, iterated through Phase 4)
```

- **Phase 1** is the foundation — everything depends on it
- **Phase 2** (git worktrees) and **Phase 3** (AI init) can be built in parallel after Phase 1
- **Phase 4** (agent spawning) needs Phase 2 + Phase 3
- **Phase 5** (web UI) can start after Phase 1 and evolve incrementally
- **Phase 6** (polish) is the final pass

## Key Design Decisions

1. **board.json is the source of truth.** Not a database, not in-memory state. Every mutation goes through file-locked read-modify-write. This is simple, debuggable, and makes the state trivially inspectable.

2. **Agents are stateless subprocesses.** They don't maintain a connection to the supervisor. They interact purely through the CLI commands and board.json. This makes them replaceable and interruptible.

3. **No build pipeline for the UI.** Preact + HTM with tagged templates means we can serve the entire UI as a single HTML file embedded in the binary. No webpack, no vite, no node_modules for the frontend.

4. **Worktrees, not branches.** Git worktrees let agents work in parallel on different tasks without stepping on each other. Each agent has its own checkout in its own directory.

5. **Minimal CLI surface.** An agent only needs to know 3 commands. Less surface = fewer things that can go wrong = simpler prompts.

## File Structure

### Kairo source (this repo)

```
kairo/
├── src/
│   ├── index.ts              # Entry point, CLI routing
│   ├── types.ts              # Board, Task, Config types
│   ├── board/
│   │   ├── lock.ts           # File locking primitives
│   │   ├── board.ts          # Read/write/mutate .kairo/board.json
│   │   └── resolve.ts        # Walk up to find .kairo/ directory
│   ├── cli/
│   │   ├── init.ts           # kairo init — bootstrap .kairo/ and .claude/skills/
│   │   ├── run.ts            # kairo run
│   │   ├── tasks.ts          # kairo tasks
│   │   ├── pull.ts           # kairo pull
│   │   ├── done.ts           # kairo done
│   │   ├── fail.ts           # kairo fail
│   │   └── status.ts         # kairo status
│   ├── git/
│   │   ├── exec.ts           # git command wrapper
│   │   └── worktree.ts       # Worktree create/remove/merge
│   ├── agent/
│   │   ├── supervisor.ts     # Agent pool management
│   │   ├── spawn.ts          # Spawn claude-code with PTY
│   │   ├── prompt.ts         # Agent prompt template
│   │   └── interrupt.ts      # Interrupt handling
│   ├── web/
│   │   ├── server.ts         # Hono routes + WebSocket
│   │   ├── ws.ts             # WebSocket message handling
│   │   └── ui.ts             # Inline Preact/HTM UI as string
│   └── templates/
│       └── skill.md          # Template for .claude/skills/kairo/SKILL.md
├── package.json
├── tsconfig.json
└── PLAN.md
```

### What `kairo init` creates in a target project

```
my-project/
├── .kairo/                     # Created by kairo init (gitignored)
│   ├── board.json              # Task board state
│   ├── board.json.lock         # Advisory lock (transient)
│   ├── config.json             # Project-level settings
│   ├── agent-prompt.md         # Editable agent prompt template
│   └── worktrees/              # Git worktrees for in-progress tasks
├── .claude/                    # Created if it doesn't exist
│   └── skills/
│       └── kairo/
│           └── SKILL.md        # Teaches agents the kairo workflow
└── .gitignore                  # .kairo/ added if not already present
```
