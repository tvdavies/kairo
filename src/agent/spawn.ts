import type { Subprocess } from "bun";

export interface AgentProcess {
  agentId: string;
  process: Subprocess;
  outputBuffer: Buffer[];
}

export interface SpawnOptions {
  agentId: string;
  prompt: string;
  kairoDir: string;
  onOutput?: (data: Buffer) => void;
  onExit?: (code: number | null) => void;
}

export function spawnAgent(opts: SpawnOptions): AgentProcess {
  const outputBuffer: Buffer[] = [];

  const proc = Bun.spawn(
    ["claude", "--print", "--verbose", opts.prompt],
    {
      env: {
        ...process.env,
        KAIRO_AGENT_ID: opts.agentId,
        KAIRO_DIR: opts.kairoDir,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  // Capture stdout
  const reader = async (stream: ReadableStream<Uint8Array> | null) => {
    if (!stream) return;
    const rdr = stream.getReader();
    while (true) {
      const { done, value } = await rdr.read();
      if (done) break;
      const buf = Buffer.from(value);
      outputBuffer.push(buf);
      opts.onOutput?.(buf);
    }
  };

  reader(proc.stdout as ReadableStream<Uint8Array>);
  reader(proc.stderr as ReadableStream<Uint8Array>);

  proc.exited.then((code) => {
    opts.onExit?.(code);
  });

  return { agentId: opts.agentId, process: proc, outputBuffer };
}
