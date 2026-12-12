import type { Api, ProviderSetupView, Settings, SettingsView } from '../shared/types';
import { movedOrder, pageOf, sourceLabel } from './format.js';

const api = (window as unknown as { creditDial: Api }).creditDial;
const REPO_URL = 'https://github.com/molpass/credit-dial';
/** Services per page of the list, so that the list never needs a scroll bar. */
const SERVICES_PER_PAGE = 6;

let lang = 'en';
let s: Record<string, string> = {};
let view: SettingsView;
/** Edited copy. The service list saves it at once; the other tabs when Save is pressed. */
let draft: Settings;
/** 'general', 'alerts', 'services', 'about', or the id of the service being set up. */
let tab = 'general';
let servicePage = 0;
/** Service that was just turned off and still has a key or login: ask whether to delete it. */
let askRemove: string | undefined;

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

function inline(...nodes: HTMLElement[]): HTMLElement {
  const box = el('span', { className: 'inline' });
  box.append(...nodes);
  return box;
}

function checkbox(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

function numberInput(value: number | undefined, min: number, max: number, onChange: (v: number | undefined) => void) {
  const input = el('input', { type: 'number', min: String(min), max: String(max), step: 'any', value: value === undefined ? '' : String(value) });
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
    field(s.updateCheck, checkbox(draft.updateCheck, (v) => (draft.updateCheck = v))),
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

function aboutFields(): HTMLElement[] {
  const link = el('button', { type: 'button', textContent: s.sourceCode });
  link.addEventListener('click', () => void api.openExternal(REPO_URL));
  const diagnostics = el('button', { type: 'button', id: 'diagnostics', textContent: s.diagnostics });
  diagnostics.addEventListener('click', () => void api.openDiagnostics());
  const out: HTMLElement[] = [
    ...[s.about1, s.about2, s.about3, s.about4, s.about5].map((text) => el('p', { className: 'note', textContent: text })),
    el('p', { className: 'note', textContent: fmt(s.version, { v: view.version }) }),
  ];
  const update = view.update;
  if (update) {
    const newer = el('button', { type: 'button', id: 'update', className: 'link', textContent: fmt(s.newVersion, { v: update.version }) });
    newer.addEventListener('click', () => void api.openExternal(update.url));
    const line = el('p', { className: 'note' });
    line.append(newer);
    out.push(line);
  }
  out.push(inline(link, diagnostics));
  return out;
}

async function reloadView(): Promise<void> {
  view = await api.getSettings();
  draw();
}

/**
 * Saves which services are on and their order at once, on top of the settings that are stored.
 * Edits on the other tabs stay in the draft until Save is pressed.
 */
async function saveNow(): Promise<void> {
  const stored = structuredClone(view.settings);
  stored.order = [...draft.order];
  for (const id of Object.keys(stored.providers)) stored.providers[id].enabled = draft.providers[id].enabled;
  await api.saveSettings(stored);
  status(s.saved);
  await reloadView();
}

/** A key or login was just stored for a service: show it without a second step. */
async function afterSecretStored(id: string): Promise<void> {
  if (view.settings.providers[id].enabled) return reloadView();
  draft.providers[id].enabled = true;
  await saveNow();
}

function keyField(p: ProviderSetupView): HTMLElement[] {
  const input = el('input', { type: 'password', placeholder: s.apiKeyPlaceholder, autocomplete: 'off' });
  const save = el('button', { type: 'button', textContent: s.saveKey });
  save.addEventListener('click', async () => {
    if (!input.value.trim()) return;
    const ok = await api.setApiKey(p.id, input.value);
    input.value = '';
    status(ok ? s.saved : s.errBadKey);
    if (ok) await afterSecretStored(p.id);
  });

  const state = inline(el('span', { textContent: p.hasSecret ? s.apiKeySaved : s.apiKeyNone }));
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
  return [field(s.apiKey, state), field('', inline(input, save))];
}

function loginField(p: ProviderSetupView): HTMLElement {
  const login = el('button', { type: 'button', textContent: s.login });
  login.addEventListener('click', async () => {
    login.disabled = true;
    status(s.loginWaiting);
    const result = await api.login(p.id);
    status(result.ok ? s.loggedIn : fmt(s.loginFailed, { e: result.error ?? '' }));
    if (result.ok) await afterSecretStored(p.id);
    else await reloadView();
  });
  const logout = el('button', { type: 'button', textContent: s.logout, disabled: !p.hasSecret });
  logout.addEventListener('click', async () => {
    await api.clearSecret(p.id);
    status(s.loggedOut);
    await reloadView();
  });
  return field(s.account, inline(el('span', { textContent: p.hasSecret ? s.loggedIn : s.loggedOut }), login, logout));
}

/** The value in use right now and where it comes from, next to the field that can override it. */
function hint(value: string | undefined, source: ProviderSetupView['limitSource']): HTMLElement {
  const text = value !== undefined && source ? fmt(s.inUse, { v: value, src: sourceLabel(source, s) }) : s.inUseNone;
  return el('span', { className: 'hint', textContent: text });
}

function providerFields(p: ProviderSetupView): HTMLElement[] {
  const ps = draft.providers[p.id];
  const back = el('button', { type: 'button', textContent: s.backToServices, id: 'back' });
  back.addEventListener('click', () => {
    tab = 'services';
    draw();
  });
  // Turning a service on or off is done in the list only, where its key is asked about.
  const out: HTMLElement[] = [el('div', { className: 'field' })];
  out[0].append(back);
  out.push(...(p.authKind === 'apiKey' ? keyField(p) : [loginField(p)]));
  if (p.group === 'prepaid') {
    out.push(field(s.lowAmount, numberInput(ps.lowAmount, 0, 1_000_000, (v) => (ps.lowAmount = v))));
    return out;
  }
  // Empty fields mean "use what the service reports or what the app observed".
  const quota = numberInput(ps.monthlyQuota, 1, 100_000_000, (v) => (ps.monthlyQuota = v));
  out.push(field(s.monthlyQuota, inline(quota, hint(p.limit?.toLocaleString(lang, { maximumFractionDigits: 1 }), p.limitSource))));
  const date = el('input', { type: 'date', value: ps.resetAnchor ?? '' });
  date.addEventListener('input', () => (ps.resetAnchor = date.value || undefined));
  const resetDate =
    p.resetAt === undefined ? undefined : new Date(p.resetAt).toLocaleDateString(lang, { year: 'numeric', month: 'numeric', day: 'numeric' });
  out.push(field(s.resetAnchor, inline(date, hint(resetDate, p.resetSource))));
  out.push(
    field(
      s.resetCycle,
      select(ps.resetCycle ?? 'monthly', [['monthly', s.cycleMonthly], ['days30', s.cycleDays30]], (v) => {
        ps.resetCycle = v as 'monthly' | 'days30';
      }),
    ),
  );
  out.push(field(s.resetAlertOn, checkbox(ps.resetAlert, (v) => (ps.resetAlert = v))));
  return out;
}

function serviceRow(p: ProviderSetupView, index: number, count: number): HTMLElement {
  const ps = draft.providers[p.id];
  const row = el('div', { className: 'service' });
  row.dataset.id = p.id;
  const box = checkbox(ps.enabled, (v) => {
    ps.enabled = v;
    // Turning a service off keeps its key or login unless the user says otherwise.
    askRemove = !v && p.hasSecret ? p.id : askRemove === p.id ? undefined : askRemove;
    void saveNow();
  });
  box.setAttribute('aria-label', p.name);
  const name = el('span');
  name.append(
    el('span', { className: 'name', textContent: p.name }),
    ' ',
    el('span', { className: 'kind', textContent: p.group === 'prepaid' ? s.groupPrepaid : s.groupSubscription }),
  );
  const state = el('span', {
    className: p.hasSecret ? 'state ok' : 'state',
    textContent: p.hasSecret ? s.ready : p.authKind === 'apiKey' ? s.needKey : s.needLogin,
  });
  const move = (delta: -1 | 1, label: string, text: string) => {
    const button = el('button', { type: 'button', textContent: text, disabled: index + delta < 0 || index + delta >= count });
    button.setAttribute('aria-label', `${label}: ${p.name}`);
    button.addEventListener('click', () => {
      draft.order = movedOrder(draft.order, p.id, delta);
      void saveNow();
    });
    return button;
  };
  const setup = el('button', { type: 'button', textContent: s.configure, className: 'setup' });
  setup.addEventListener('click', () => {
    tab = p.id;
    status('');
    draw();
  });
  const tools = el('span', { className: 'tools' });
  tools.append(move(-1, s.moveUp, '▲'), move(1, s.moveDown, '▼'), setup);
  row.append(box, name, state, tools);
  return row;
}

function removeQuestion(p: ProviderSetupView): HTMLElement {
  const row = el('div', { className: 'confirm', id: 'confirm' });
  const answer = (text: string, remove: boolean) => {
    const button = el('button', { type: 'button', textContent: text });
    button.addEventListener('click', async () => {
      askRemove = undefined;
      if (remove) await api.clearSecret(p.id, true);
      await reloadView();
    });
    return button;
  };
  row.append(el('span', { textContent: fmt(s.removeAsk, { name: p.name }) }), answer(s.removeDelete, true), answer(s.removeKeep, false));
  return row;
}

function serviceFields(): HTMLElement[] {
  const ordered = draft.order
    .map((id) => view.providers.find((p) => p.id === id))
    .filter((p): p is ProviderSetupView => p !== undefined);
  const page = pageOf(ordered, servicePage, SERVICES_PER_PAGE);
  servicePage = page.index;
  $('pager').hidden = page.pages <= 1;
  $('pageLabel').textContent = fmt(s.page, { a: page.index + 1, b: page.pages });
  const out: HTMLElement[] = [el('p', { className: 'note', textContent: view.firstRun ? s.welcome : s.servicesIntro })];
  out.push(...page.items.map((p) => serviceRow(p, ordered.indexOf(p), ordered.length)));
  const asked = view.providers.find((p) => p.id === askRemove && p.hasSecret);
  if (asked) out.push(removeQuestion(asked));
  return out;
}

function draw(): void {
  const tabs: [string, string][] = [
    ['general', s.tabGeneral],
    ['alerts', s.tabAlerts],
    ['services', s.tabServices],
    ['about', s.tabAbout],
  ];
  const provider = view.providers.find((p) => p.id === tab);
  const nav = $('nav');
  nav.replaceChildren();
  for (const [id, label] of tabs) {
    const button = el('button', { type: 'button', textContent: label });
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(id === tab || (id === 'services' && !!provider)));
    button.addEventListener('click', () => {
      tab = id;
      status('');
      draw();
    });
    nav.append(button);
  }

  $('pager').hidden = true;
  $('heading').textContent = provider?.name ?? tabs.find(([id]) => id === tab)?.[1] ?? '';
  const fields = provider
    ? providerFields(provider)
    : tab === 'services'
      ? serviceFields()
      : tab === 'alerts'
        ? alertFields()
        : tab === 'about'
          ? aboutFields()
          : generalFields();
  $('fields').replaceChildren(...fields);
}

async function start(): Promise<void> {
  const res = await api.getStrings();
  lang = res.lang;
  s = res.strings;
  view = await api.getSettings();
  draft = structuredClone(view.settings);
  const wanted = window.location.hash.slice(1);
  if (wanted === 'services' || view.firstRun) tab = 'services';
  else if (view.providers.some((p) => p.id === wanted)) tab = wanted;
  document.title = `${s.appName} — ${s.settings}`;
  $('save').textContent = s.save;
  $('version').textContent = fmt(s.version, { v: view.version });
  $('save').addEventListener('click', async () => {
    await api.saveSettings(draft);
    status(s.saved);
    await reloadView();
  });
  $('prev').addEventListener('click', () => {
    servicePage -= 1;
    draw();
  });
  $('next').addEventListener('click', () => {
    servicePage += 1;
    draw();
  });
  draw();
}

void start();
