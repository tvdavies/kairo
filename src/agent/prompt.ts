import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function loadAgentPrompt(kairoDir: string): string {
  const customPath = join(kairoDir, "agent-prompt.md");
  if (existsSync(customPath)) {
    return readFileSync(customPath, "utf-8");
  }

  // Fallback built-in prompt
  return `You are an autonomous coding agent. Use kairo pull to get a task, do the work, then kairo done.`;
}
