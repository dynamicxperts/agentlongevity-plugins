# AgentLongevity Claude Desktop Bundle (`.mcpb`)

Drag-and-drop Desktop Extension bundle (`.mcpb`, formerly DXT) wrapping the local stdio MCP bridge from the official npm package **`agentlongevity`**.

> **Never use `ali-cli`:** That is an unrelated npm package. Always use `agentlongevity`.

## Build the `.mcpb` Archive

```bash
chmod +x pack.sh
./pack.sh
```

This runs `npx @anthropic-ai/mcpb pack` using [`manifest.json`](manifest.json) to produce `agentlongevity.mcpb`.

## Install in Claude Desktop

1. Open **Claude Desktop → Settings → Extensions**.
2. Drag and drop `agentlongevity.mcpb` onto the window.
3. Enter your `Agent ID` (`registration_id`) and optional `API Key` (`access_token`, stored in the OS keychain).

For remote cloud usage without local Node, use [`../claude-connector/`](../claude-connector/) instead.
