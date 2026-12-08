// R0 probe. Runs under Electron so it uses the same encrypted store and OAuth module as the app.
//
//   npm run probe -- elevenlabs | firecrawl          (keys from ELEVENLABS_API_KEY / FIRECRAWL_API_KEY)
//   npm run probe -- higgsfield | runway [--tools] [--balance] [--logout]
//
// It prints response shapes and token facts (lifetime, whether a refresh token exists). It never
// prints keys or tokens. --balance runs the provider's own query; no other tool can be called.

const { app, shell } = require('electron');
const path = require('node:path');

const SERVERS = {
  higgsfield: 'https://mcp.higgsfield.ai/mcp',
  runway: 'https://mcp.runwayml.com/mcp',
};
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const INSPECT = {
  higgsfield: [['transactions', { size: 10 }]],
  runway: [['whoami', {}]],
};

async function probeApi(service) {
  const { elevenlabs } = require('../../dist/providers/elevenlabs.js');
  const { firecrawl } = require('../../dist/providers/firecrawl.js');
  const provider = service === 'elevenlabs' ? elevenlabs : firecrawl;
  const envName = service === 'elevenlabs' ? 'ELEVENLABS_API_KEY' : 'FIRECRAWL_API_KEY';
  const apiKey = process.env[envName];
  if (!apiKey) {
    console.log(`[probe] ${envName} is not set`);
    return 2;
  }
  const raw = await provider.fetchRaw({ apiKey, fetch });
  console.log('[probe] raw response:');
  console.log(JSON.stringify(raw, null, 2));
  console.log('[probe] parsed:', JSON.stringify(provider.parse(raw)));
  return 0;
}

async function probeMcp(service) {
  const { McpSession } = require('../../dist/main/mcpOAuth.js');
  const { SecretStore } = require('../../dist/main/secrets.js');
  const store = new SecretStore(app.getPath('userData'));
  const session = new McpSession(service, SERVERS[service], store, (url) => shell.openExternal(url));

  if (process.argv.includes('--logout')) {
    session.logout();
    console.log('[probe] logged out');
    return 0;
  }
  if (!session.hasTokens()) {
    console.log(`[probe] opening the browser for ${service} login (waits up to 10 minutes)`);
    await session.login(LOGIN_TIMEOUT_MS);
    console.log('[probe] login complete');
  } else {
    console.log('[probe] stored tokens found: no login');
  }
  console.log('[probe] token info:', JSON.stringify(session.tokenInfo()));

  if (process.argv.includes('--tools')) {
    const tools = await session.listTools();
    console.log(`[probe] tools (${tools.length}):`);
    for (const t of tools) {
      console.log(`- ${t.name} | readOnlyHint=${t.readOnlyHint} | ${(t.description ?? '').replace(/\s+/g, ' ').slice(0, 110)}`);
    }
  }
  if (process.argv.includes('--inspect')) {
    // Read-only tools (readOnlyHint: true in tools/list) whose response shape the app depends on
    // or was checked for. The names are fixed here; the probe never takes a tool name as input.
    for (const [name, args] of INSPECT[service]) {
      const started = Date.now();
      const result = await session.callTool(name, args);
      console.log(`[probe] ${name} took ${Date.now() - started} ms`);
      console.log('[probe] text:');
      console.log(result.text);
      console.log('[probe] structured:', JSON.stringify(result.structured, null, 2));
    }
  }
  if (process.argv.includes('--balance')) {
    // The probe has no way to call a tool by name: it runs the provider's own query, which calls
    // that provider's balance tool and nothing else. Tools that generate anything spend credits.
    const provider = require(`../../dist/providers/${service}.js`)[service];
    const started = Date.now();
    const result = await provider.fetchRaw({
      fetch,
      callTool: (name, args) => {
        console.log(`[probe] calling ${name}`);
        return session.callTool(name, args);
      },
    });
    console.log(`[probe] took ${Date.now() - started} ms`);
    console.log('[probe] text:');
    console.log(result.text);
    console.log('[probe] structured:', JSON.stringify(result.structured, null, 2));
    console.log('[probe] parsed:', JSON.stringify(provider.parse(result)));
  }
  if (process.argv.includes('--cycle')) {
    // The provider's own query for the allowance and reset rhythm (read-only records).
    const provider = require(`../../dist/providers/${service}.js`)[service];
    if (!provider.fetchCycle) {
      console.log('[probe] this provider has no cycle query');
      return 0;
    }
    let calls = 0;
    const cycle = await provider.fetchCycle({
      fetch,
      callTool: (name, args) => {
        calls += 1;
        console.log(`[probe] calling ${name} ${JSON.stringify(args)}`);
        return session.callTool(name, args);
      },
    });
    console.log(`[probe] calls: ${calls}`);
    console.log('[probe] cycle:', JSON.stringify(cycle));
    if (cycle) {
      console.log(`[probe] anchor ${new Date(cycle.anchorAt).toISOString()} period ${cycle.periodMs / 86400000} days`);
    }
  }
  return 0;
}

app.setPath('userData', path.join(app.getPath('appData'), 'credit-dial'));
app.whenReady().then(async () => {
  const service = process.argv.find((a) => ['elevenlabs', 'firecrawl', 'higgsfield', 'runway'].includes(a));
  let code = 1;
  try {
    if (!service) console.log('[probe] usage: probe <elevenlabs|firecrawl|higgsfield|runway> [options]');
    else code = service in SERVERS ? await probeMcp(service) : await probeApi(service);
  } catch (err) {
    console.log('[probe] FAILED:', err && err.stack ? err.stack : err);
  }
  app.exit(code);
});
