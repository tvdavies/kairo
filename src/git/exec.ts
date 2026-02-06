export async function gitExec(args: string[], cwd?: string): Promise<string> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: cwd ?? process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed (exit ${exitCode}):\n${stderr.trim()}`);
  }

  return stdout.trim();
}

export async function getRepoRoot(cwd?: string): Promise<string> {
  return gitExec(["rev-parse", "--show-toplevel"], cwd);
}

export async function getCurrentBranch(cwd?: string): Promise<string> {
  return gitExec(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
}

export async function isGitRepo(cwd?: string): Promise<boolean> {
  try {
    await gitExec(["rev-parse", "--is-inside-work-tree"], cwd);
    return true;
  } catch {
    return false;
  }
}

export async function branchExists(branch: string, cwd?: string): Promise<boolean> {
  try {
    await gitExec(["rev-parse", "--verify", branch], cwd);
    return true;
  } catch {
    return false;
  }
}

export async function hasUncommittedChanges(cwd?: string): Promise<boolean> {
  const status = await gitExec(["status", "--porcelain"], cwd);
  return status.length > 0;
}
