import type { Api, CardView, Lang } from '../shared/types';
import { footerKind, resetLabel, sourceText } from './format.js';

const api = (window as unknown as { creditDial: Api }).creditDial;

let lang: Lang = 'en';
let s: Record<string, string> = {};
let cards: CardView[] = [];
let pageIndex = 0;
let pageSize = 1;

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
    case 'network':
      return s.errNetwork;
    case 'parse':
      return s.errParse;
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
    const mid = el('div', 'row');
    const amount = el('span', 'amount', number(card.remaining));
    amount.append(' ', el('span', 'unit', card.limit !== undefined ? `${s.of} ${number(card.limit)} ${s[card.unit]}` : s[card.unit]));
    mid.append(amount, el('span', 'pct', card.ratio !== undefined ? `${Math.round(card.ratio * 100)}%` : ''));
    root.append(mid);

    const bar = el('div', card.ratio !== undefined && card.ratio <= 0.1 ? 'bar low' : 'bar');
    const fill = el('i');
    fill.style.width = `${Math.round((card.ratio ?? 0) * 100)}%`;
    bar.append(fill);
    root.append(bar);

    // The big number and the bar are plan credits; purchased credits are a separate amount.
    if (card.purchasedRemaining !== undefined) {
      root.append(el('div', 'small', `${s.purchasedCredits} ${number(card.purchasedRemaining)}`));
    }
  }

  const bottom = el('div', 'row small');
  const footer = prepaid ? 'none' : footerKind(card);
  const left =
    footer === 'reset' ? resetText(card.resetAt!, now) : footer === 'quotaUnknown' ? s.quotaUnknown : footer === 'resetUnknown' ? s.resetUnknown : '';
  bottom.append(el('span', undefined, left), el('span', undefined, updatedText(card)));
  root.append(bottom);

  const sources = sourceText(card, s);
  if (sources) root.append(el('div', 'small source', sources));

  const error = errorText(card);
  if (error) root.append(el('div', 'error', error));
  return root;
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
  api.onCards((next) => {
    cards = next;
    render();
  });
  cards = await api.getCards();
  render();
}

void start();
