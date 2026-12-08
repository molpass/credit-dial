import type { Api, ProviderSetupView, Settings, SettingsView } from '../shared/types';

const api = (window as unknown as { creditDial: Api }).creditDial;

let s: Record<string, string> = {};
let view: SettingsView;
/** Edited copy. It is sent to the main process only when Save is pressed. */
let draft: Settings;
let tab = 'general';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), props);
}

function status(text: string): void {
  $('status').textContent = text;
}

function field(label: string, control: HTMLElement): HTMLElement {
  const row = el('div', { className: 'field' });
  const id = `f${document.querySelectorAll('.field').length}-${Math.random().toString(36).slice(2, 7)}`;
  if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
    control.id = id;
    row.append(el('label', { htmlFor: id, textContent: label }), control);
  } else {
    row.append(el('span', { textContent: label }), control);
  }
  return row;
}

function checkbox(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

function numberInput(value: number | undefined, min: number, max: number, onChange: (v: number | undefined) => void) {
  const input = el('input', { type: 'number', min: String(min), max: String(max), value: value === undefined ? '' : String(value) });
  input.addEventListener('input', () => {
    const n = input.valueAsNumber;
    onChange(Number.isFinite(n) ? n : undefined);
  });
  return input;
}

function select(value: string, options: [string, string][], onChange: (v: string) => void): HTMLSelectElement {
  const node = el('select');
  for (const [v, label] of options) node.append(el('option', { value: v, textContent: label, selected: v === value }));
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

function generalFields(): HTMLElement[] {
  const minutes = [0, 5, 15, 30, 60, 180];
  return [
    field(
      s.language,
      select(draft.lang, [['auto', s.langAuto], ['en', 'English'], ['ko', '한국어']], (v) => {
        draft.lang = v as Settings['lang'];
      }),
    ),
    field(
      s.refreshEvery,
      select(
        String(draft.refreshMinutes),
        [...new Set([...minutes, draft.refreshMinutes])]
          .sort((a, b) => a - b)
          .map((m) => [String(m), m === 0 ? s.refreshOff : fmt(s.minutes, { n: m })] as [string, string]),
        (v) => {
          draft.refreshMinutes = Number(v);
        },
      ),
    ),
    field(s.launchAtLogin, checkbox(draft.launchAtLogin, (v) => (draft.launchAtLogin = v))),
  ];
}

function alertFields(): HTMLElement[] {
  const a = draft.alerts;
  return [
    field(s.alertResetSoon, checkbox(a.resetSoon, (v) => (a.resetSoon = v))),
    field(s.alertResetDays, numberInput(a.resetDays, 0, 31, (v) => (a.resetDays = v ?? a.resetDays))),
    field(s.alertResetMinPercent, numberInput(a.resetMinPercent, 0, 100, (v) => (a.resetMinPercent = v ?? a.resetMinPercent))),
    field(s.alertPlanDepleted, checkbox(a.planDepleted, (v) => (a.planDepleted = v))),
    field(s.alertLow, checkbox(a.low, (v) => (a.low = v))),
    field(s.alertLowPercent, numberInput(a.lowPercent, 0, 100, (v) => (a.lowPercent = v ?? a.lowPercent))),
  ];
}

async function reloadView(): Promise<void> {
  view = await api.getSettings();
  draw();
}

function keyField(p: ProviderSetupView): HTMLElement[] {
  const input = el('input', { type: 'password', placeholder: s.apiKeyPlaceholder, autocomplete: 'off' });
  const save = el('button', { type: 'button', textContent: s.saveKey });
  save.addEventListener('click', async () => {
    if (!input.value.trim()) return;
    const ok = await api.setApiKey(p.id, input.value);
    input.value = '';
    status(ok ? s.saved : s.errBadKey);
    await reloadView();
  });
  const entry = el('span', { className: 'inline' });
  entry.append(input, save);

  const state = el('span', { className: 'inline' });
  state.append(el('span', { textContent: p.hasSecret ? s.apiKeySaved : s.apiKeyNone }));
  if (p.hasSecret) {
    const remove = el('button', { type: 'button', textContent: s.removeKey });
    remove.addEventListener('click', async () => {
      await api.clearSecret(p.id);
      await reloadView();
    });
    state.append(remove);
  }
  if (p.keyHelpUrl) {
    const help = el('button', { type: 'button', textContent: s.getKey });
    help.addEventListener('click', () => void api.openExternal(p.keyHelpUrl!));
    state.append(help);
  }
  return [field(s.apiKey, state), field('', entry)];
}

function loginField(p: ProviderSetupView): HTMLElement {
  const box = el('span', { className: 'inline' });
  box.append(el('span', { textContent: p.hasSecret ? s.loggedIn : s.loggedOut }));
  const login = el('button', { type: 'button', textContent: s.login });
  login.addEventListener('click', async () => {
    login.disabled = true;
    status(s.loginWaiting);
    const result = await api.login(p.id);
    status(result.ok ? s.loggedIn : fmt(s.loginFailed, { e: result.error ?? '' }));
    await reloadView();
  });
  const logout = el('button', { type: 'button', textContent: s.logout, disabled: !p.hasSecret });
  logout.addEventListener('click', async () => {
    await api.clearSecret(p.id);
    status(s.loggedOut);
    await reloadView();
  });
  box.append(login, logout);
  return field(s.account, box);
}

function providerFields(p: ProviderSetupView): HTMLElement[] {
  const ps = draft.providers[p.id];
  const out = [field(s.enabled, checkbox(ps.enabled, (v) => (ps.enabled = v)))];
  out.push(...(p.authKind === 'apiKey' ? keyField(p) : [loginField(p)]));
  if (p.manualQuota) {
    const quota = numberInput(ps.monthlyQuota, 1, 100_000_000, (v) => (ps.monthlyQuota = v));
    // Empty means "use what the service reports", with this number as the last resort.
    if (p.defaultMonthlyQuota !== undefined) quota.placeholder = String(p.defaultMonthlyQuota);
    out.push(field(s.monthlyQuota, quota));
    const date = el('input', { type: 'date', value: ps.resetAnchor ?? '' });
    date.addEventListener('input', () => (ps.resetAnchor = date.value || undefined));
    out.push(field(s.resetAnchor, date));
    out.push(
      field(
        s.resetCycle,
        select(ps.resetCycle ?? 'monthly', [['monthly', s.cycleMonthly], ['days30', s.cycleDays30]], (v) => {
          ps.resetCycle = v as 'monthly' | 'days30';
        }),
      ),
    );
  }
  out.push(field(s.resetAlertOn, checkbox(ps.resetAlert, (v) => (ps.resetAlert = v))));
  return out;
}

function draw(): void {
  const tabs: [string, string][] = [
    ['general', s.tabGeneral],
    ['alerts', s.tabAlerts],
    ...view.providers.map((p) => [p.id, p.name] as [string, string]),
  ];
  const nav = $('nav');
  nav.replaceChildren();
  tabs.forEach(([id, label], i) => {
    if (i === 2) nav.append(el('div', { className: 'sep' }));
    const button = el('button', { type: 'button', textContent: label });
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(id === tab));
    button.addEventListener('click', () => {
      tab = id;
      status('');
      draw();
    });
    nav.append(button);
  });

  const provider = view.providers.find((p) => p.id === tab);
  $('heading').textContent = tabs.find(([id]) => id === tab)?.[1] ?? '';
  $('fields').replaceChildren(...(provider ? providerFields(provider) : tab === 'alerts' ? alertFields() : generalFields()));
}

async function start(): Promise<void> {
  s = (await api.getStrings()).strings;
  view = await api.getSettings();
  draft = structuredClone(view.settings);
  document.title = `${s.appName} — ${s.settings}`;
  $('save').textContent = s.save;
  $('version').textContent = fmt(s.version, { v: view.version });
  $('save').addEventListener('click', async () => {
    await api.saveSettings(draft);
    status(s.saved);
  });
  draw();
}

void start();
