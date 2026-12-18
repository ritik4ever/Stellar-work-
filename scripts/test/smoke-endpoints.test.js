// Run with: node --test scripts/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { fetchJson, checkRpcHealth, checkHorizon } = require('../verify-post-deploy-smoke');

/** Serves one fixed response per test from a local HTTP server. */
async function serve(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/`;
}
const reply = (status, body) => (_req, res) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
};

test('fetchJson resolves a 200 JSON body', async (t) => {
  const url = await serve(t, reply(200, '{"ok":true}'));
  assert.deepEqual(await fetchJson(url), { ok: true });
});

test('fetchJson rejects server errors even with a JSON body', async (t) => {
  const url = await serve(t, reply(503, '{"error":"down"}'));
  await assert.rejects(fetchJson(url), /HTTP 503/);
});

test('fetchJson rejects malformed JSON', async (t) => {
  const url = await serve(t, reply(200, '<html>'));
  await assert.rejects(fetchJson(url), /Invalid JSON/);
});

test('fetchJson rejects after the deadline', async (t) => {
  const url = await serve(t, () => {});
  await assert.rejects(fetchJson(url, null, { timeoutMs: 50 }), /Timed out/);
});

test('checkRpcHealth sends getHealth and accepts healthy', async () => {
  let sent;
  const result = await checkRpcHealth('https://rpc', async (_url, body) => {
    sent = JSON.parse(body);
    return { result: { status: 'healthy', latestLedger: 5 } };
  });
  assert.equal(sent.method, 'getHealth');
  assert.equal(result.latestLedger, 5);
});

test('checkRpcHealth rejects JSON-RPC errors and unhealthy results', async () => {
  await assert.rejects(
    checkRpcHealth('https://rpc', async () => ({ error: { message: 'nope' } })),
    /getHealth returned error: nope/
  );
  await assert.rejects(
    checkRpcHealth('https://rpc', async () => ({ result: { status: 'unhealthy' } })),
    /status 'unhealthy'/
  );
  await assert.rejects(checkRpcHealth('https://rpc', async () => ({})), /status 'missing'/);
});

test('checkHorizon requires a Horizon root on the expected network', async () => {
  const root = { horizon_version: '2', core_version: '21', network_passphrase: 'Test' };
  assert.equal(await checkHorizon('https://h', 'Test', async () => root), root);
  await assert.rejects(checkHorizon('https://h', 'Test', async () => ({ status: 404 })), /not a Horizon/);
  await assert.rejects(checkHorizon('https://h', 'Main', async () => root), /expected 'Main'/);
});
