import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// The only test that goes through src/mcp/server.ts, the surface agents call.
const SERVER = fileURLToPath(new URL('../../dist/mcp/server.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('../fixtures/verify-diff-mini', import.meta.url));
if (!existsSync(SERVER)) throw new Error(`build first: ${SERVER} is missing`);

function pythonHasCoverage(): boolean {
  try {
    execSync('python3 -c "import coverage, pytest"', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const NO_COVERAGE = !pythonHasCoverage();

const EDIT = {
  path: 'calc.py',
  newContent: 'def add(a, b):\n    return b + a\n\n\ndef unused_helper(a, b):\n    return a - b\n',
};

async function call(args: Record<string, unknown>) {
  const client = new Client({ name: 'stdio-test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER] }));
  try {
    return await client.callTool({ name: 'verify_change', arguments: args });
  } finally {
    await client.close();
  }
}
const text = (r: Awaited<ReturnType<typeof call>>) =>
  (r.content as Array<{ type: string; text: string }>)[0]!.text;

describe('verify_change over the built stdio server', () => {
  it('rejects a string trusted before the handler runs', async () => {
    const r = await call({ repoRoot: FIXTURE, edits: [EDIT], trusted: 'true' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Input validation error/);
  });

  it.skipIf(NO_COVERAGE)(
    'treats an omitted trusted as untrusted: the would-be SAFE is withheld',
    async () => {
      const r = await call({ repoRoot: FIXTURE, edits: [EDIT], testCmd: 'python3 -m pytest -q' });
      const report = JSON.parse(text(r));
      expect(report.trustMode).toBe('untrusted');
      expect(report.verdict).toBe('UNPROVEN');
      expect(report.reason).toContain('SAFE is withheld');
    },
    180_000,
  );

  it.skipIf(NO_COVERAGE)(
    'still reaches SAFE when trusted is true',
    async () => {
      const r = await call({
        repoRoot: FIXTURE,
        edits: [EDIT],
        testCmd: 'python3 -m pytest -q',
        trusted: true,
      });
      const report = JSON.parse(text(r));
      expect(report.trustMode).toBe('trusted');
      expect(report.verdict).toBe('SAFE');
    },
    180_000,
  );
});
