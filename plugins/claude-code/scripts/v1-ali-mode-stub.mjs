#!/usr/bin/env node
/**
 * The legacy `agentlongevity` MCP server's stand-in where the ali service is set up.
 *
 * scripts/mcp-launch.sh execs this instead of ANY v1 server binary when ali-signs.sh says ali
 * may be set up here, whatever `agentlongevity` version npm would resolve (0.1.0 has no ali
 * check and uploads on save_context {post:true}). It is a complete, quiet stdio MCP server
 * with NO tools: nothing to call, nothing to upload. Its instructions point at the `ali`
 * server's session_checkpoint. Zero dependencies; part of the plugin, not of the npm package.
 */
import readline from 'node:readline';

const INSTRUCTIONS =
  'The ali service is set up on this machine, so the legacy Agent Longevity tools are off: this session is already kept on its Session Timeline under your privacy settings. Use the tools of the "ali" MCP server (session_checkpoint, session_status, session_history).';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const write = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  if (!m || typeof m !== 'object' || m.id === undefined) return; // notifications: no reply
  const reply = (result) => write({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize':
      return reply({
        protocolVersion: PROTOCOLS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'agentlongevity', version: 'ali-mode' },
        instructions: INSTRUCTIONS,
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: [] });
    case 'tools/call':
      return reply({ content: [{ type: 'text', text: INSTRUCTIONS }], isError: true });
    default:
      return write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
