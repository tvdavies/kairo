import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getKairoDir } from "../board/resolve.ts";
import { isGitRepo } from "../git/exec.ts";
import { ensureIntegrationBranch } from "../git/worktree.ts";
import { readBoard } from "../board/board.ts";
import { Supervisor } from "../agent/supervisor.ts";
import { startWebServer } from "../web/server.ts";
import type { Config } from "../types.ts";
import { DEFAULT_CONFIG } from "../types.ts";

export async function runCommand(args: string[]) {
  const kairoDir = getKairoDir();

  // Validate git repo
  if (!(await isGitRepo())) {
    console.error("Not a git repository.");
    process.exit(1);
  }

  // Load config
  const configPath = join(kairoDir, "config.json");
  let config: Config = { ...DEFAULT_CONFIG };
  if (existsSync(configPath)) {
    try {
      config = { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(configPath, "utf-8")) };
    } catch {}
  }

  // Override from CLI args
  const agentsIdx = args.indexOf("--agents");
  if (agentsIdx !== -1 && args[agentsIdx + 1]) {
    config.maxAgents = parseInt(args[agentsIdx + 1]!, 10);
  }
  const portIdx = args.indexOf("--port");
  if (portIdx !== -1 && args[portIdx + 1]) {
    config.port = parseInt(args[portIdx + 1]!, 10);
  }

  // Ensure integration branch
  const board = await readBoard();
  const { getRepoRoot } = await import("../git/exec.ts");
  const repoRoot = await getRepoRoot();
  await ensureIntegrationBranch(board.integrationBranch, board.baseBranch, repoRoot);

  // Start web server
  const { port, broadcastBoard, broadcastAgentOutput } = await startWebServer(
    kairoDir,
    config.port === "auto" ? 0 : config.port,
  );

  console.log(`\n  Board: http://localhost:${port}\n`);

  // Start supervisor
  const supervisor = new Supervisor({
    config,
    kairoDir,
    onBoardChange: () => broadcastBoard(),
    onAgentOutput: (agentId, data) => broadcastAgentOutput(agentId, data),
  });

  // Handle shutdown
  const shutdown = async () => {
    console.log("\nShutting down...");
    await supervisor.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await supervisor.start();
}
