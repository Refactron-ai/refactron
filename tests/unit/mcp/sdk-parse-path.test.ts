import { describe, it, expect } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { verifyChangeInputSchema } from '../../../src/mcp/tools/verify-change.js';

// #185: the SDK parses tool input with its own zod copy, not z.object(shape).
async function connected() {
  const seen: unknown[] = [];
  const server = new McpServer({ name: 'sdk-path', version: '0.0.0' });
  server.registerTool('verify_change', { inputSchema: verifyChangeInputSchema }, async (a) => {
    seen.push(a);
    return { content: [{ type: 'text' as const, text: 'ok' }] };
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'sdk-path-client', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { client, seen, close };
}

async function callThroughSdk(args: Record<string, unknown>) {
  const { client, seen, close } = await connected();
  try {
    const res = await client.callTool({ name: 'verify_change', arguments: args });
    return { res, seen };
  } finally {
    await close();
  }
}

const trustedSeen = (seen: unknown[]) => (seen[0] as { trusted?: unknown }).trusted;

describe('verify_change through the SDK parse path', () => {
  it('delivers an omitted trusted to the handler as undefined', async () => {
    const { res, seen } = await callThroughSdk({ repoRoot: '/repo' });
    expect(res.isError).toBeFalsy();
    expect(seen).toHaveLength(1);
    expect(trustedSeen(seen)).toBeUndefined();
  });

  it('delivers booleans unchanged', async () => {
    expect(trustedSeen((await callThroughSdk({ repoRoot: '/r', trusted: true })).seen)).toBe(true);
    expect(trustedSeen((await callThroughSdk({ repoRoot: '/r', trusted: false })).seen)).toBe(
      false,
    );
  });

  for (const bad of ['true', 'yes', 1, 'false', 0, null]) {
    it(`rejects trusted=${JSON.stringify(bad)} before the handler runs`, async () => {
      const { res, seen } = await callThroughSdk({ repoRoot: '/repo', trusted: bad });
      expect(res.isError).toBe(true);
      expect(seen).toHaveLength(0);
    });
  }

  it('lists the input schema agents read', async () => {
    const { client, close } = await connected();
    const { tools } = await client.listTools().finally(close);
    const schema = tools[0]!.inputSchema as {
      required?: string[];
      properties: Record<string, { type?: string; description?: string }>;
    };
    expect(schema.required).toEqual(['repoRoot']);
    expect(Object.keys(schema.properties).sort()).toEqual(
      ['edits', 'repoRoot', 'testCmd', 'trusted', 'unifiedDiff'].sort(),
    );
    expect(schema.properties.trusted!.type).toBe('boolean');
    expect(schema.properties.trusted!.description).toContain('Default false');
    expect(schema.properties.testCmd!.description).toBe(
      verifyChangeInputSchema.testCmd.description,
    );
  });
});
