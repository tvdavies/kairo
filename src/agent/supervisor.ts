import { watch, type FSWatcher } from "node:fs";
import { readBoard } from "../board/board.ts";
import { withBoard } from "../board/board.ts";
import { getBoardPath, getKairoDir } from "../board/resolve.ts";
import { getRepoRoot } from "../git/exec.ts";
import { parkWorktree } from "../git/worktree.ts";
import type { Config } from "../types.ts";
import { loadAgentPrompt } from "./prompt.ts";
import { spawnAgent, type AgentProcess } from "./spawn.ts";

export interface SupervisorOptions {
  config: Config;
  kairoDir: string;
  onBoardChange?: () => void;
  onAgentOutput?: (agentId: string, data: Buffer) => void;
}

export class Supervisor {
  private agents = new Map<string, AgentProcess>();
  private running = false;
  private watcher: FSWatcher | null = null;
  private opts: SupervisorOptions;
  private checkInterval: ReturnType<typeof setInterval> | null = null;

  constructor(opts: SupervisorOptions) {
    this.opts = opts;
  }

  async start() {
    this.running = true;
    const kairoDir = this.opts.kairoDir;
    const prompt = loadAgentPrompt(kairoDir);
    const boardPath = getBoardPath();

    // Watch board.json for external changes (e.g., web UI drag)
    this.watcher = watch(boardPath, { persistent: false }, () => {
      this.opts.onBoardChange?.();
      this.handleBoardChange();
    });

    // Check periodically for interrupt signals and completion
    this.checkInterval = setInterval(() => this.tick(), 2000);

    // Initial spawn
    await this.spawnNeeded(prompt);
  }

  async stop() {
    this.running = false;

    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }

    // Terminate all agents
    const parkPromises: Promise<void>[] = [];
    for (const [agentId, agent] of this.agents) {
      agent.process.kill("SIGTERM");
      parkPromises.push(this.parkAgentTask(agentId));
    }
    await Promise.allSettled(parkPromises);

    // Force kill after timeout
    setTimeout(() => {
      for (const [, agent] of this.agents) {
        try {
          agent.process.kill("SIGKILL");
        } catch {}
      }
    }, 10_000);
  }

  getAgents(): Map<string, AgentProcess> {
    return this.agents;
  }

  private async tick() {
    if (!this.running) return;

    const board = await readBoard();
    const allDone = board.tasks.every(
      (t) => t.column === "done" || t.column === "failed",
    );

    if (allDone) {
      console.log("\nAll tasks completed. Shutting down.");
      await this.stop();
      process.exit(0);
    }

    // Check for interrupted tasks (moved back to backlog by web UI)
    await this.handleBoardChange();

    // Spawn more agents if needed
    const prompt = loadAgentPrompt(this.opts.kairoDir);
    await this.spawnNeeded(prompt);
  }

  private async spawnNeeded(prompt: string) {
    if (!this.running) return;

    const board = await readBoard();
    const backlogWithDepsMet = board.tasks.filter((t) => {
      if (t.column !== "backlog") return false;
      const doneTasks = new Set(board.tasks.filter((x) => x.column === "done").map((x) => x.id));
      return t.dependencies.every((dep) => doneTasks.has(dep));
    });

    const activeCount = this.agents.size;
    const slotsAvailable = this.opts.config.maxAgents - activeCount;
    const tasksAvailable = backlogWithDepsMet.length;
    const toSpawn = Math.min(slotsAvailable, tasksAvailable);

    for (let i = 0; i < toSpawn; i++) {
      const agentId = `agent-${Date.now()}-${i}`;
      const agent = spawnAgent({
        agentId,
        prompt,
        kairoDir: this.opts.kairoDir,
        onOutput: (data) => this.opts.onAgentOutput?.(agentId, data),
        onExit: (code) => this.handleAgentExit(agentId, code),
      });
      this.agents.set(agentId, agent);
      console.log(`Spawned ${agentId}`);
    }
  }

  private async handleAgentExit(agentId: string, code: number | null) {
    this.agents.delete(agentId);

    if (code !== 0 && code !== null) {
      console.error(`Agent ${agentId} exited with code ${code}`);
      // Mark its task as failed
      try {
        await withBoard(async (board) => {
          const task = board.tasks.find(
            (t) => t.column === "in-progress" && t.agent === agentId,
          );
          if (task) {
            task.column = "failed";
            task.completedAt = new Date().toISOString();
          }
        });
      } catch {}
    }

    // Trigger re-evaluation
    if (this.running) {
      const prompt = loadAgentPrompt(this.opts.kairoDir);
      await this.spawnNeeded(prompt);
    }
  }

  private async handleBoardChange() {
    if (!this.running) return;

    try {
      const board = await readBoard();

      // Find agents whose tasks were moved back to backlog (interrupted)
      for (const [agentId, agent] of this.agents) {
        const task = board.tasks.find(
          (t) => t.agent === agentId && t.column === "backlog",
        );
        if (task) {
          console.log(`Interrupting ${agentId} — task ${task.id} moved to backlog`);
          agent.process.kill("SIGTERM");

          if (task.worktree && task.branch) {
            await parkWorktree(task.worktree, task.branch);
          }
          // Clear agent assignment but keep worktree/branch for resume
          task.agent = null;
          task.startedAt = null;
          await import("../board/board.ts").then((m) => m.writeBoard(board));

          this.agents.delete(agentId);
        }
      }
    } catch {
      // Board may be locked by another process
    }
  }

  private async parkAgentTask(agentId: string) {
    try {
      await withBoard(async (board) => {
        const task = board.tasks.find(
          (t) => t.column === "in-progress" && t.agent === agentId,
        );
        if (task) {
          if (task.worktree && task.branch) {
            await parkWorktree(task.worktree, task.branch);
          }
          task.column = "backlog";
          task.agent = null;
          task.startedAt = null;
        }
      });
    } catch {}
  }
}
