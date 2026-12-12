import type { Api, CardView, Lang, UpdateInfo } from '../shared/types';
import { amountView, footerKind, resetLabel, sourceText } from './format.js';

const api = (window as unknown as { creditDial: Api }).creditDial;

let lang: Lang = 'en';
let s: Record<string, string> = {};
let cards: CardView[] = [];
let pageIndex = 0;
let pageSize = 1;
/** Services whose browser login was started from a card, with the time it gives up. */
const loggingIn = new Map<string, number>();
/** Why the last login started from a card failed, until the next try. */
const loginErrors = new Map<string, string>();
let update: UpdateInfo | undefined;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const fmt = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

function el(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const number = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 1 });
const money = (n: number) => n.toLocaleString(lang, { style: 'currency', currency: 'USD' });

function resetText(resetAt: number, now: number): string {
  const label = resetLabel(resetAt, now);
  const at = new Date(resetAt);
  // A date in another year needs the year, or "Dec 9" a year from now reads as today.
  const year = at.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  const date = at.toLocaleDateString(lang, { year, month: 'short', day: 'numeric' });
  // A reset time in the past is a value kept from before a failed check: print the date alone.
  if (label.kind === 'past') return date;
  const lead = label.kind === 'today' ? s.resetsToday : label.n === 1 ? s.resetsIn1 : fmt(s.resetsIn, { n: label.n });
  return `${lead} · ${date}`;
}

function updatedText(card: CardView): string {
  if (card.loading) return s.loading;
  if (card.fetchedAt === undefined) return s.never;
  const d = new Date(card.fetchedAt);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  const t = sameDay ? time : `${d.toLocaleDateString(lang, { month: 'short', day: 'numeric' })} ${time}`;
  return fmt(s.updated, { t });
}

function errorText(card: CardView): string | undefined {
  switch (card.error) {
    case 'noKey':
      return s.errNoKey;
    case 'badKey':
      return s.errBadKey;
    case 'loginRequired':
      return s.errLoginRequired;
    case 'transient':
      return s.errTransient;
    case 'parse':
      return s.errParse;
    case 'other':
      return fmt(s.errOther, { e: card.errorDetail ?? '?' });
    default:
      return undefined;
  }
}

function renderCard(card: CardView, now: number): HTMLElement {
  const root = el('section', 'card');

  const top = el('div', 'row');
  top.append(el('span', 'name', card.name), el('span', 'plan', card.plan ?? ''));
  root.append(top);

  const prepaid = card.group === 'prepaid';
  if (card.remaining !== undefined && prepaid) {
    // A prepaid balance has no allowance and no reset: the amount alone.
    const mid = el('div', 'row');
    const amount = el('span', 'amount', money(card.remaining));
    amount.append(' ', el('span', 'unit', s.balance));
    mid.append(amount);
    root.append(mid);
  } else if (card.remaining !== undefined) {
    const view = amountView(card)!;
    const mid = el('div', 'row');
    const amount = el('span', 'amount', number(view.big));
    const unit =
      view.kind === 'purchased' ? s.purchasedBig : card.limit !== undefined ? `${s.of} ${number(card.limit)} ${s[card.unit]}` : s[card.unit];
    amount.append(' ', el('span', 'unit', unit));
    mid.append(amount, el('span', 'pct', card.ratio !== undefined ? `${Math.round(card.ratio * 100)}%` : ''));
    root.append(mid);

    // The bar is always the plan credits against the monthly allowance.
    const bar = el('div', card.ratio !== undefined && card.ratio <= 0.1 ? 'bar low' : 'bar');
    const fill = el('i');
    fill.style.width = `${Math.round((card.ratio ?? 0) * 100)}%`;
    bar.append(fill);
    root.append(bar);

    if (view.kind === 'purchased') {
      root.append(el('div', 'small', fmt(s.planLine, { a: number(view.plan), b: view.limit !== undefined ? number(view.limit) : '?' })));
    } else if (card.purchasedRemaining !== undefined) {
      // The big number and the bar are plan credits; purchased credits are a separate amount.
      root.append(el('div', 'small', `${s.purchasedCredits} ${number(card.purchasedRemaining)}`));
    }
  }

  if (card.remaining === undefined && card.limit !== undefined && !prepaid) {
    // No balance yet: the stored allowance alone.
    root.append(el('div', 'small', fmt(s.quotaLine, { a: number(card.limit) })));
  }

  const bottom = el('div', 'row small');
  const footer = prepaid ? 'none' : footerKind(card);
  const left =
    footer === 'reset'
      ? resetText(card.resetAt!, now)
      : footer === 'quotaUnknown'
        ? card.cycleSearching
          ? s.cycleSearching
          : s.quotaUnknown
        : footer === 'resetUnknown'
          ? s.resetUnknown
          : '';
  bottom.append(el('span', undefined, left), el('span', undefined, updatedText(card)));
  root.append(bottom);

  if (card.cycleSearching && footer !== 'quotaUnknown') root.append(el('div', 'small', s.cycleSearching));
  if (footer === 'quotaUnknown' && !card.cycleSearching) {
    // Nothing found in the records: the values can be typed in that service's settings.
    const hint = el('div', 'small');
    const link = el('button', 'link small', s.quotaHintLink) as HTMLButtonElement;
    link.type = 'button';
    link.dataset.settings = card.id;
    link.addEventListener('click', () => void api.openSettings(card.id));
    hint.append(`${s.quotaHint} `, link);
    root.append(hint);
  }

  const sources = sourceText(card, s);
  if (sources) root.append(el('div', 'small source', card.cycleUnsure ? `${sources} (${s.cycleUnsure})` : sources));

  if (card.pendingGrant) root.append(el('div', 'small notice', card.pendingGrant === 'waiting' ? s.pendingWaiting : s.pendingCheck));

  const error = errorText(card);
  if (error) root.append(el('div', 'error', error));
  if (card.error === 'loginRequired' && card.authKind === 'mcpOAuth') root.append(loginRow(card));
  return root;
}

/** "Log in" on the card: straight to the browser login, without the settings window. */
function loginRow(card: CardView): HTMLElement {
  const row = el('div', 'row login');
  const waiting = (loggingIn.get(card.id) ?? 0) > Date.now();
  const button = el('button', 'primary', s.login) as HTMLButtonElement;
  button.dataset.login = card.id;
  button.disabled = waiting;
  button.addEventListener('click', () => void startLogin(card.id));
  row.append(button);
  if (waiting) row.append(el('span', 'small', s.loginCardWaiting));
  else if (loginErrors.has(card.id)) row.append(el('span', 'small error', fmt(s.loginFailed, { e: loginErrors.get(card.id)! })));
  return row;
}

const LOGIN_WAIT_MS = 10 * 60 * 1000;

async function startLogin(id: string): Promise<void> {
  loggingIn.set(id, Date.now() + LOGIN_WAIT_MS);
  loginErrors.delete(id);
  render();
  // The login gives up by itself after 10 minutes; the card then shows the button again.
  const timer = setTimeout(() => {
    loggingIn.delete(id);
    render();
  }, LOGIN_WAIT_MS);
  try {
    const result = await api.login(id);
    if (!result.ok) loginErrors.set(id, result.error ?? '');
  } catch {
    loginErrors.set(id, '');
  } finally {
    clearTimeout(timer);
    loggingIn.delete(id);
    render();
  }
}

function draw(): void {
  const enabled = cards.filter((c) => c.enabled);
  const pages = Math.max(1, Math.ceil(enabled.length / pageSize));
  pageIndex = Math.min(pageIndex, pages - 1);
  const shown = enabled.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const now = Date.now();

  const host = $('cards');
  host.replaceChildren(...shown.map((c) => renderCard(c, now)));
  if (enabled.length === 0) {
    const empty = el('div', 'empty', s.disabledAll);
    const choose = el('button', 'primary', s.chooseServices);
    choose.id = 'choose';
    choose.addEventListener('click', () => void api.openSettings('services'));
    empty.append(choose);
    host.append(empty);
  }

  const link = $('update') as HTMLButtonElement;
  link.hidden = !update;
  if (update) link.textContent = fmt(s.newVersion, { v: update.version });

  $('pager').hidden = pages <= 1;
  $('pageLabel').textContent = fmt(s.page, { a: pageIndex + 1, b: pages });
  ($('refresh') as HTMLButtonElement).disabled = cards.some((c) => c.loading);
}

/** Draws the current page and makes the window as tall as that page. */
function show(): void {
  draw();
  void api.resize($('root').offsetHeight);
}

/** True when every page is at most `max` pixels tall with the current page size. */
function everyPageFits(max: number, count: number): boolean {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  for (pageIndex = 0; pageIndex < pages; pageIndex++) {
    draw();
    if ($('root').offsetHeight > max) return false;
  }
  return true;
}

/**
 * Shrinks the page size until every page fits the screen, so no scroll bar is needed, then shows
 * the page the user was on. Cards differ in height, so each page is measured, not only the first.
 */
function render(): void {
  const max = window.screen.availHeight - 24;
  const count = cards.filter((c) => c.enabled).length;
  const keep = pageIndex;
  pageSize = Math.max(1, count);
  while (!everyPageFits(max, count) && pageSize > 1) pageSize -= 1;
  pageIndex = keep;
  show();
}

async function start(): Promise<void> {
  const res = await api.getStrings();
  lang = res.lang;
  s = res.strings;
  document.documentElement.lang = lang;
  $('title').textContent = s.appName;
  $('refresh').textContent = s.refresh;
  $('settings').textContent = s.settings;
  $('refresh').addEventListener('click', () => void api.refresh());
  $('settings').addEventListener('click', () => void api.openSettings());
  $('prev').addEventListener('click', () => {
    pageIndex = Math.max(0, pageIndex - 1);
    show();
  });
  $('next').addEventListener('click', () => {
    pageIndex += 1;
    show();
  });
  $('update').addEventListener('click', () => {
    if (update) void api.openExternal(update.url);
  });
  api.onCards((next) => {
    cards = next;
    void api.getUpdate().then((u) => {
      update = u;
      render();
    });
  });
  cards = await api.getCards();
  update = await api.getUpdate();
  render();
}

void start();
