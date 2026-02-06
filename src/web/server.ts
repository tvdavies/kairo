import { Hono } from "hono";
import { readBoard } from "../board/board.ts";
import { withBoard } from "../board/board.ts";
import { getBoardPath } from "../board/resolve.ts";
import { getUI } from "./ui.ts";
import type { ServerWebSocket } from "bun";

interface WSData {
  id: string;
}

const clients = new Set<ServerWebSocket<WSData>>();

export async function startWebServer(
  kairoDir: string,
  requestedPort: number,
): Promise<{
  port: number;
  broadcastBoard: () => void;
  broadcastAgentOutput: (agentId: string, data: Buffer) => void;
}> {
  const app = new Hono();

  app.get("/", (c) => c.html(getUI()));

  app.get("/api/board", async (c) => {
    const board = await readBoard();
    return c.json(board);
  });

  app.post("/api/task/:id/move", async (c) => {
    const taskId = c.req.param("id");
    const { column } = await c.req.json<{ column: string }>();

    await withBoard(async (board) => {
      const task = board.tasks.find((t) => t.id === taskId);
      if (!task) return;
      task.column = column as "backlog" | "in-progress" | "done" | "failed";
      if (column === "backlog") {
        task.agent = null;
        task.startedAt = null;
      }
    });

    broadcastBoard();
    return c.json({ ok: true });
  });

  const server = Bun.serve({
    port: requestedPort,
    fetch(req, server) {
      const url = new URL(req.url);

      // WebSocket upgrade
      if (url.pathname === "/ws") {
        const upgraded = server.upgrade(req, {
          data: { id: crypto.randomUUID() },
        });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }

      return app.fetch(req);
    },
    websocket: {
      open(ws: ServerWebSocket<WSData>) {
        clients.add(ws);
        // Send initial board state
        readBoard()
          .then((board) => ws.send(JSON.stringify({ type: "board", data: board })))
          .catch(() => {});
      },
      close(ws: ServerWebSocket<WSData>) {
        clients.delete(ws);
      },
      message(ws: ServerWebSocket<WSData>, message) {
        try {
          const msg = JSON.parse(String(message));
          if (msg.type === "move") {
            withBoard(async (board) => {
              const task = board.tasks.find((t: { id: string }) => t.id === msg.taskId);
              if (!task) return;
              task.column = msg.column;
              if (msg.column === "backlog") {
                task.agent = null;
                task.startedAt = null;
              }
            }).then(() => broadcastBoard());
          }
        } catch {}
      },
    },
  });

  function broadcastBoard() {
    readBoard()
      .then((board) => {
        const msg = JSON.stringify({ type: "board", data: board });
        for (const ws of clients) {
          try {
            ws.send(msg);
          } catch {}
        }
      })
      .catch(() => {});
  }

  function broadcastAgentOutput(agentId: string, data: Buffer) {
    const msg = JSON.stringify({
      type: "agent-output",
      agentId,
      data: data.toString("utf-8"),
    });
    for (const ws of clients) {
      try {
        ws.send(msg);
      } catch {}
    }
  }

  return {
    port: server.port,
    broadcastBoard,
    broadcastAgentOutput,
  };
}
