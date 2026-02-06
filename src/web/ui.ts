export function getUI(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kairo Board</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    background: #0f1117;
    color: #e1e4e8;
    min-height: 100vh;
  }
  header {
    padding: 16px 24px;
    border-bottom: 1px solid #21262d;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  header h1 { font-size: 18px; font-weight: 600; }
  .progress-bar {
    width: 200px;
    height: 6px;
    background: #21262d;
    border-radius: 3px;
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: #58a6ff;
    border-radius: 3px;
    transition: width 0.3s ease;
  }
  .stats {
    font-size: 13px;
    color: #8b949e;
    display: flex;
    gap: 16px;
    align-items: center;
  }
  .board {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
    padding: 20px 24px;
    height: calc(100vh - 65px);
    overflow: hidden;
  }
  .column {
    background: #161b22;
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .column-header {
    padding: 12px 16px;
    font-size: 13px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #8b949e;
    border-bottom: 1px solid #21262d;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .column-header .count {
    background: #21262d;
    padding: 2px 8px;
    border-radius: 10px;
    font-size: 12px;
  }
  .column-body {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
  }
  .column-body.drag-over {
    background: rgba(88, 166, 255, 0.05);
  }
  .card {
    background: #0d1117;
    border: 1px solid #21262d;
    border-radius: 6px;
    padding: 12px;
    margin-bottom: 8px;
    cursor: grab;
    transition: border-color 0.15s, transform 0.1s;
  }
  .card:hover { border-color: #388bfd; }
  .card.dragging { opacity: 0.5; transform: scale(0.98); }
  .card-title { font-size: 14px; font-weight: 500; margin-bottom: 6px; }
  .card-id { font-size: 11px; color: #6e7681; font-family: monospace; }
  .card-agent {
    font-size: 11px;
    color: #58a6ff;
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .card-agent::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #3fb950;
    display: inline-block;
    animation: pulse 2s infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }
  .card-time { font-size: 11px; color: #6e7681; margin-top: 4px; }
  .card.clickable { cursor: pointer; }
  /* Terminal modal */
  .modal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.7);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }
  .modal {
    background: #0d1117;
    border: 1px solid #21262d;
    border-radius: 8px;
    width: 80vw;
    height: 70vh;
    display: flex;
    flex-direction: column;
  }
  .modal-header {
    padding: 12px 16px;
    border-bottom: 1px solid #21262d;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .modal-header h3 { font-size: 14px; }
  .modal-close {
    background: none;
    border: none;
    color: #8b949e;
    cursor: pointer;
    font-size: 18px;
  }
  .modal-body {
    flex: 1;
    overflow: auto;
    padding: 12px;
    font-family: "SF Mono", "Fira Code", monospace;
    font-size: 13px;
    line-height: 1.5;
    white-space: pre-wrap;
    color: #c9d1d9;
  }
  .col-backlog .column-header { color: #8b949e; }
  .col-in-progress .column-header { color: #58a6ff; }
  .col-done .column-header { color: #3fb950; }
  .col-failed .column-header { color: #f85149; }
</style>
</head>
<body>
<div id="app"></div>
<script type="module">
import { h, render, Component } from 'https://esm.sh/preact@10.25.4';
import { useState, useEffect, useRef } from 'https://esm.sh/preact@10.25.4/hooks';
import htm from 'https://esm.sh/htm@3.1.1';

const html = htm.bind(h);

const COLUMN_LABELS = {
  'backlog': 'Backlog',
  'in-progress': 'In Progress',
  'done': 'Done',
  'failed': 'Failed'
};

function elapsed(iso) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm';
  const hr = Math.floor(m / 60);
  return hr + 'h ' + (m % 60) + 'm';
}

function App() {
  const [board, setBoard] = useState(null);
  const [agentOutput, setAgentOutput] = useState({});
  const [selectedTask, setSelectedTask] = useState(null);
  const [dragTask, setDragTask] = useState(null);
  const ws = useRef(null);
  const elapsedTick = useRef(0);

  useEffect(() => {
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(proto + '//' + location.host + '/ws');
      ws.current = socket;

      socket.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'board') {
          setBoard(msg.data);
        } else if (msg.type === 'agent-output') {
          setAgentOutput(prev => ({
            ...prev,
            [msg.agentId]: (prev[msg.agentId] || '') + msg.data
          }));
        }
      };

      socket.onclose = () => setTimeout(connect, 1000);
    };
    connect();

    // Update elapsed times
    const interval = setInterval(() => {
      elapsedTick.current++;
      setBoard(b => b ? {...b} : b);
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  if (!board) return html\`<div style="padding:40px;text-align:center;color:#8b949e">Connecting...</div>\`;

  const done = board.tasks.filter(t => t.column === 'done').length;
  const total = board.tasks.length;
  const active = board.tasks.filter(t => t.column === 'in-progress').length;
  const pct = total > 0 ? (done / total * 100) : 0;

  function onDragStart(e, task) {
    setDragTask(task.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', task.id);
  }

  function onDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }

  function onDrop(e, column) {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('text/plain');
    if (!taskId) return;

    // Don't allow moving to in-progress (agents do that)
    if (column === 'in-progress') return;

    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'move', taskId, column }));
    }
    setDragTask(null);
  }

  function getTaskAgent(task) {
    return task.agent;
  }

  return html\`
    <header>
      <h1>\${board.project} — kairo</h1>
      <div class="stats">
        <span>\${done}/\${total} done</span>
        <span>\${active} active</span>
        <div class="progress-bar">
          <div class="progress-fill" style="width:\${pct}%"></div>
        </div>
      </div>
    </header>
    <div class="board">
      \${board.columns.map(col => {
        const tasks = board.tasks.filter(t => t.column === col);
        return html\`
          <div class="column col-\${col}">
            <div class="column-header">
              <span>\${COLUMN_LABELS[col] || col}</span>
              <span class="count">\${tasks.length}</span>
            </div>
            <div class="column-body"
              onDragOver=\${onDragOver}
              onDrop=\${(e) => onDrop(e, col)}
            >
              \${tasks.map(task => html\`
                <div
                  class="card \${dragTask === task.id ? 'dragging' : ''} \${task.agent ? 'clickable' : ''}"
                  draggable="true"
                  onDragStart=\${(e) => onDragStart(e, task)}
                  onDragEnd=\${() => setDragTask(null)}
                  onClick=\${() => task.agent ? setSelectedTask(task) : null}
                >
                  <div class="card-title">\${task.title}</div>
                  <div class="card-id">\${task.id}</div>
                  \${task.agent ? html\`<div class="card-agent">\${task.agent}</div>\` : null}
                  \${task.startedAt ? html\`<div class="card-time">\${elapsed(task.startedAt)}</div>\` : null}
                </div>
              \`)}
            </div>
          </div>
        \`;
      })}
    </div>
    \${selectedTask ? html\`
      <div class="modal-overlay" onClick=\${(e) => { if (e.target === e.currentTarget) setSelectedTask(null); }}>
        <div class="modal">
          <div class="modal-header">
            <h3>\${selectedTask.title} — \${selectedTask.agent || 'no agent'}</h3>
            <button class="modal-close" onClick=\${() => setSelectedTask(null)}>✕</button>
          </div>
          <div class="modal-body">\${agentOutput[selectedTask.agent] || 'No output yet...'}</div>
        </div>
      </div>
    \` : null}
  \`;
}

render(html\`<\${App} />\`, document.getElementById('app'));
</script>
</body>
</html>`;
}
