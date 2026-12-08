import type { Api, CardView, Lang } from '../shared/types';

const api = (window as unknown as { creditDial: Api }).creditDial;
const DAY_MS = 86_400_000;

let lang: Lang = 'en';
let s: Record<string, string> = {};
let cards: CardView[] = [];
let pageIndex = 0;
let pageSize = Infinity;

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

function resetText(resetAt: number | undefined, now: number): string {
  if (resetAt === undefined) return s.resetUnknown;
  const days = Math.max(0, Math.ceil((resetAt - now) / DAY_MS));
  const at = new Date(resetAt);
  // A date in another year needs the year, or "Dec 9" a year from now reads as today.
  const year = at.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  const date = at.toLocaleDateString(lang, { year, month: 'short', day: 'numeric' });
  const lead = resetAt - now < DAY_MS / 2 ? s.resetsToday : days === 1 ? s.resetsIn1 : fmt(s.resetsIn, { n: days });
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

  if (card.remaining !== undefined) {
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

    if (card.planRemaining !== undefined && card.purchasedRemaining !== undefined) {
      root.append(
        el(
          'div',
          'small',
          `${s.planCredits} ${number(card.planRemaining)} · ${s.purchasedCredits} ${number(card.purchasedRemaining)}`,
        ),
      );
    }
  }

  const bottom = el('div', 'row small');
  const left = card.remaining === undefined ? '' : card.limit === undefined ? s.quotaUnknown : resetText(card.resetAt, now);
  bottom.append(el('span', undefined, left), el('span', undefined, updatedText(card)));
  root.append(bottom);

  const error = errorText(card);
  if (error) root.append(el('div', 'error', error));
  return root;
}

function draw(): void {
  const enabled = cards.filter((c) => c.enabled);
  const pages = Math.max(1, Math.ceil(enabled.length / pageSize));
  pageIndex = Math.min(pageIndex, pages - 1);
  const shown = pageSize === Infinity ? enabled : enabled.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const now = Date.now();

  const host = $('cards');
  host.replaceChildren(...shown.map((c) => renderCard(c, now)));
  if (enabled.length === 0) host.append(el('div', 'empty', s.disabledAll));

  $('pager').hidden = pages <= 1;
  $('pageLabel').textContent = fmt(s.page, { a: pageIndex + 1, b: pages });
  ($('refresh') as HTMLButtonElement).disabled = cards.some((c) => c.loading);
}

/** Draws, then shrinks the page size until the panel fits the screen, so no scroll bar is needed. */
function render(): void {
  const max = window.screen.availHeight - 24;
  pageSize = Infinity;
  draw();
  let count = cards.filter((c) => c.enabled).length;
  while ($('root').offsetHeight > max && count > 1) {
    count -= 1;
    pageSize = count;
    draw();
  }
  void api.resize($('root').offsetHeight);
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
    draw();
  });
  $('next').addEventListener('click', () => {
    pageIndex += 1;
    draw();
  });
  api.onCards((next) => {
    cards = next;
    render();
  });
  cards = await api.getCards();
  render();
}

void start();
