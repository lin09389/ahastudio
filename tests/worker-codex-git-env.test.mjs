import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

import { createSwarmDriverLauncher } from '../dist-electron/swarm/swarm-drivers.js';
import { createWorkstreamDriverLauncher } from '../dist-electron/workstream/workstream-agent-runner.js';

function fakeCodex(t, dir) {
  const bin = join(dir, 'bin');
  const windows = process.platform === 'win32';
  const entry = windows ? join(bin, 'node_modules', '@openai', 'codex', 'bin') : bin;
  mkdirSync(entry, { recursive: true });
  if (windows) writeFileSync(join(bin, 'codex.cmd'), '@echo off');
  const trace = join(dir, 'trace.json').replaceAll('\\', '/');
  writeFileSync(join(entry, windows ? 'codex.js' : 'codex'),
    `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(trace)},JSON.stringify({k0:process.env.GIT_CONFIG_KEY_0,k1:process.env.GIT_CONFIG_KEY_1,v1:process.env.GIT_CONFIG_VALUE_1}));`,
    { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = bin + delimiter + before;
  t.after(() => { process.env.PATH = before; });
}

function gitRepo(dir) {
  for (const args of [['init'], ['remote', 'add', 'origin', 'https://example.invalid/x.git']]) {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  }
}

async function traceEnv(trace) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try { return JSON.parse(readFileSync(trace, 'utf8')); } catch {}
    if (Date.now() > deadline) throw new Error('the fake Codex never wrote its environment trace');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

const events = { onTurnStarted() {}, onTurnCompleted() {}, onExit() {}, onRequest: async () => ({ decision: 'decline' }) };
const credentials = { url: 'http://127.0.0.1:1/x', token: 'secret' };

test('a Swarm Codex worker launches with the Git guard environment', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aha-codex-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  gitRepo(dir);
  fakeCodex(t, dir);
  const trace = join(dir, 'trace.json');
  const swarmLauncher = createSwarmDriverLauncher({ mcpServerPath: 'mcp.cjs', nodePath: 'node' });
  const driver = swarmLauncher({
    cliId: 'codex', cwd: dir, policy: 'full-auto', credentials,
    requiredTool: 'report_done', approvedTools: [], events,
  });
  t.after(() => driver.close().catch(() => {}));
  const env = await traceEnv(trace);
  assert.equal(env.k0, 'core.hooksPath');
  assert.equal(env.k1, 'remote.origin.pushurl');
  assert.equal(env.v1, 'aha-blocked://push-disabled');
});

test('a Workstream Codex worker launches with the Git guard environment', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aha-codex-env-ws-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  gitRepo(dir);
  fakeCodex(t, dir);
  const trace = join(dir, 'trace.json');
  const wsLauncher = createWorkstreamDriverLauncher({ mcpServerPath: 'mcp.cjs', nodePath: 'node' });
  const driver = wsLauncher({
    workstreamId: 'ws', agentId: 'a', handle: 'h', role: 'task-agent',
    cliId: 'codex', cwd: dir, policy: 'full-auto', network: false,
    executionScope: 'sandboxed-worker', credentials,
    approvedTools: [], requiredTool: 'report_done', developerInstructions: '',
    resumeSessionId: null, events,
  });
  t.after(() => driver.close().catch(() => {}));
  const env = await traceEnv(trace);
  assert.equal(env.k0, 'core.hooksPath');
});
