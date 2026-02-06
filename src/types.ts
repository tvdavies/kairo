export type Column = "backlog" | "in-progress" | "done" | "failed";

export interface Task {
  id: string;
  title: string;
  description: string;
  column: Column;
  agent: string | null;
  worktree: string | null;
  branch: string | null;
  startedAt: string | null;
  completedAt: string | null;
  dependencies: string[];
}

export interface Board {
  version: number;
  project: string;
  baseBranch: string;
  integrationBranch: string;
  columns: Column[];
  tasks: Task[];
}

export interface Config {
  maxAgents: number;
  backend: string;
  port: number | "auto";
}

export const DEFAULT_CONFIG: Config = {
  maxAgents: 3,
  backend: "claude-code",
  port: "auto",
};

export const DEFAULT_COLUMNS: Column[] = ["backlog", "in-progress", "done", "failed"];
