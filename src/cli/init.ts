import { existsSync, mkdirSync, readFileSync, appendFileSync } from "node:fs";
import { join, basename } from "node:path";
import { createBoard } from "../board/board.ts";
import { getCurrentBranch, isGitRepo } from "../git/exec.ts";
import type { Config } from "../types.ts";
import { DEFAULT_CONFIG } from "../types.ts";
import { SKILL_TEMPLATE, AGENT_PROMPT_TEMPLATE } from "../templates/index.ts";

export async function initCommand(args: string[]) {
  const planPath = args[0];
  if (!planPath) {
    console.error("Usage: kairo init <plan-file>");
    console.error("  Provide a plan file (markdown, text) to decompose into tasks.");
    process.exit(1);
  }

  if (!existsSync(planPath)) {
    console.error(`Plan file not found: ${planPath}`);
    process.exit(1);
  }

  const projectRoot = process.cwd();
  const kairoDir = join(projectRoot, ".kairo");
  const projectName = basename(projectRoot);

  // Check git repo
  if (!(await isGitRepo())) {
    console.error("Not a git repository. kairo requires git for worktree management.");
    process.exit(1);
  }

  const baseBranch = await getCurrentBranch();

  // Bootstrap .kairo/ directory
  console.log("Initializing kairo project...\n");

  mkdirSync(join(kairoDir, "worktrees"), { recursive: true });

  // Write config
  const config: Config = { ...DEFAULT_CONFIG };
  await Bun.write(join(kairoDir, "config.json"), JSON.stringify(config, null, 2) + "\n");
  console.log("  Created .kairo/config.json");

  // Write agent prompt template
  await Bun.write(join(kairoDir, "agent-prompt.md"), AGENT_PROMPT_TEMPLATE);
  console.log("  Created .kairo/agent-prompt.md");

  // Install Claude Code skill
  const skillDir = join(projectRoot, ".claude", "skills", "kairo");
  mkdirSync(skillDir, { recursive: true });
  await Bun.write(join(skillDir, "SKILL.md"), SKILL_TEMPLATE);
  console.log("  Created .claude/skills/kairo/SKILL.md");

  // Add .kairo/ to .gitignore
  const gitignorePath = join(projectRoot, ".gitignore");
  let needsGitignore = true;
  if (existsSync(gitignorePath)) {
    const content = readFileSync(gitignorePath, "utf-8");
    if (content.includes(".kairo/") || content.includes(".kairo")) {
      needsGitignore = false;
    }
  }
  if (needsGitignore) {
    appendFileSync(gitignorePath, "\n# Kairo task orchestrator state\n.kairo/\n");
    console.log("  Added .kairo/ to .gitignore");
  }

  // Read plan and decompose via AI
  const planContent = readFileSync(planPath, "utf-8");
  console.log(`\n  Decomposing plan from ${planPath}...`);

  const tasks = await decomposePlan(planContent, projectName);

  // Create board
  const board = createBoard(projectName, baseBranch, tasks);

  // Write board — we need to write directly since .kairo/ was just created
  const boardPath = join(kairoDir, "board.json");
  await Bun.write(boardPath, JSON.stringify(board, null, 2) + "\n");

  console.log(`\n  Created .kairo/board.json with ${tasks.length} tasks`);
  console.log(`  Base branch: ${baseBranch}`);
  console.log(`\n  Run 'kairo status' to see the board.`);
  console.log(`  Run 'kairo run' to start agents.\n`);
}

async function decomposePlan(
  planContent: string,
  projectName: string,
): Promise<{ id: string; title: string; description: string; dependencies: string[] }[]> {
  const prompt = `You are a project planner. Break the following plan into discrete, actionable tasks for a Kanban board.

Rules:
- Each task should be independently workable in a separate git worktree
- Tasks should be small enough for one focused work session
- Include dependency IDs where tasks must be done in order
- Use IDs like "task-001", "task-002", etc.
- Output ONLY a JSON array, no markdown fences, no explanation

Each task object must have:
- "id": string (e.g. "task-001")
- "title": string (short, imperative)
- "description": string (detailed enough for a developer to implement)
- "dependencies": string[] (IDs of tasks that must complete first, empty array if none)

Plan:
${planContent}`;

  try {
    // Use Claude Code CLI for AI decomposition
    const proc = Bun.spawn(
      ["claude", "--print", "--model", "sonnet", prompt],
      {
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    if (exitCode !== 0) {
      const stderr = await new Response(proc.stderr).text();
      throw new Error(`claude CLI failed: ${stderr}`);
    }

    // Extract JSON from response (may have markdown fences)
    const jsonMatch = stdout.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error("No JSON array found in AI response");
    }

    const tasks = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(tasks)) throw new Error("Response is not an array");

    return tasks.map((t: Record<string, unknown>, i: number) => ({
      id: (t.id as string) ?? `task-${String(i + 1).padStart(3, "0")}`,
      title: (t.title as string) ?? "Untitled task",
      description: (t.description as string) ?? "",
      dependencies: Array.isArray(t.dependencies) ? (t.dependencies as string[]) : [],
    }));
  } catch (err) {
    console.error(`\n  AI decomposition failed: ${err}`);
    console.error("  Falling back to a single task with the full plan.\n");

    return [
      {
        id: "task-001",
        title: `Implement plan for ${projectName}`,
        description: planContent,
        dependencies: [],
      },
    ];
  }
}
