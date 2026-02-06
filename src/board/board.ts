import { existsSync } from "node:fs";
import type { Board, Column, Task } from "../types.ts";
import { DEFAULT_COLUMNS } from "../types.ts";
import { withBoardLock } from "./lock.ts";
import { getBoardPath } from "./resolve.ts";

export async function readBoard(from?: string): Promise<Board> {
  const path = getBoardPath(from);
  if (!existsSync(path)) {
    console.error(`Board file not found: ${path}`);
    process.exit(1);
  }
  const raw = await Bun.file(path).json();
  return validateBoard(raw);
}

export async function writeBoard(board: Board, from?: string): Promise<void> {
  const path = getBoardPath(from);
  await Bun.write(path, JSON.stringify(board, null, 2) + "\n");
}

export async function withBoard<T>(
  fn: (board: Board) => T | Promise<T>,
  from?: string,
): Promise<T> {
  return withBoardLock(async () => {
    const board = await readBoard(from);
    const result = await fn(board);
    await writeBoard(board, from);
    return result;
  }, from);
}

export function createBoard(project: string, baseBranch: string, tasks: Omit<Task, "column" | "agent" | "worktree" | "branch" | "startedAt" | "completedAt">[]): Board {
  return {
    version: 1,
    project,
    baseBranch,
    integrationBranch: "kairo/integration",
    columns: DEFAULT_COLUMNS,
    tasks: tasks.map((t) => ({
      ...t,
      column: "backlog" as Column,
      agent: null,
      worktree: null,
      branch: null,
      startedAt: null,
      completedAt: null,
    })),
  };
}

export function getAvailableTasks(board: Board): Task[] {
  const doneTasks = new Set(
    board.tasks.filter((t) => t.column === "done").map((t) => t.id),
  );

  return board.tasks.filter((t) => {
    if (t.column !== "backlog") return false;
    // All dependencies must be done
    return t.dependencies.every((dep) => doneTasks.has(dep));
  });
}

function validateBoard(raw: unknown): Board {
  if (!raw || typeof raw !== "object") throw new Error("Invalid board: not an object");
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "number") throw new Error("Invalid board: missing version");
  if (typeof obj.project !== "string") throw new Error("Invalid board: missing project");
  if (!Array.isArray(obj.tasks)) throw new Error("Invalid board: missing tasks array");
  return raw as Board;
}
