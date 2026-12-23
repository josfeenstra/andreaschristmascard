import '../styles/tools.css';
import qrcode from 'qrcode-generator';
import { cardUrl, codeFromUrl, decodeCard, emptyCard, encodeCard, sanitise, LIMITS, type Card } from '../card/codec';
import { browserLang } from '../card/i18n';
import type { Lang } from '../scene/scene';

const ui = {
  en: {
    title: 'Write a Christmas card',
    heading: 'Write a card',
    lead: 'Your words ride along inside the link. Nothing is saved anywhere.',
    to: 'For',
    toPh: 'Sam',
    message: 'Message',
    messagePh: 'Write something nice…',
    from: 'From (signed “~ name”)',
    fromPh: 'Andrea',
    lettering: 'Lettering on the card',
    painted: 'Merry Christmas!',
    ownWords: 'Your own words',
    titleHint: 'Up to two lines, set in the same face and colour.',
    language: 'Language of the card',
    wind: 'Wind',
    calm: 'Calm',
    breeze: 'Breeze',
    windy: 'Windy',
    snow: 'Let it snow',
    share: 'Share it',
    copy: 'Copy link',
    copied: 'Copied',
    shareVia: 'Share…',
    openCard: 'Open the card',
    qr: 'QR code',
    qrSave: 'Save QR code',
    editExisting: 'Change a card you already made',
    load: 'Load',
    loaded: 'Loaded. Change it above and copy the new link.',
    notACard: 'That does not look like a card link.',
    credit: 'Illustration by',
    pvEnvelope: 'Envelope',
    pvClosed: 'Card',
    pvPlay: 'Play',
    pvMessage: 'Message',
    pvWide: 'Computer',
    pvPhone: 'Phone',
    length: 'Link length: {n} characters.',
    long: 'Link length: {n} characters. Some apps cut off links this long; a shorter message is safer.',
    anyone: 'Anyone who has the link can read the card.',
    shareTitle: 'A Christmas card for you',
  },
  nl: {
    title: 'Schrijf een kerstkaart',
    heading: 'Schrijf een kaart',
    lead: 'Je woorden reizen mee in de link. Er wordt niets opgeslagen.',
    to: 'Voor',
    toPh: 'Sam',
    message: 'Bericht',
    messagePh: 'Schrijf iets liefs…',
    from: 'Van (ondertekend met “~ naam”)',
    fromPh: 'Andrea',
    lettering: 'Tekst op de kaart',
    painted: 'Merry Christmas!',
    ownWords: 'Eigen woorden',
    titleHint: 'Maximaal twee regels, in hetzelfde lettertype en dezelfde kleur.',
    language: 'Taal van de kaart',
    wind: 'Wind',
    calm: 'Kalm',
    breeze: 'Briesje',
    windy: 'Winderig',
    snow: 'Laat het sneeuwen',
    share: 'Deel de kaart',
    copy: 'Kopieer link',
    copied: 'Gekopieerd',
    shareVia: 'Delen…',
    openCard: 'Open de kaart',
    qr: 'QR-code',
    qrSave: 'QR-code opslaan',
    editExisting: 'Een eerder gemaakte kaart aanpassen',
    load: 'Laden',
    loaded: 'Geladen. Pas de kaart hierboven aan en kopieer de nieuwe link.',
    notACard: 'Dat lijkt geen kaartlink te zijn.',
    credit: 'Illustratie van',
    pvEnvelope: 'Envelop',
    pvClosed: 'Kaart',
    pvPlay: 'Afspelen',
    pvMessage: 'Bericht',
    pvWide: 'Computer',
    pvPhone: 'Telefoon',
    length: 'Lengte van de link: {n} tekens.',
    long: 'Lengte van de link: {n} tekens. Sommige apps kappen zulke lange links af; een korter bericht is veiliger.',
    anyone: 'Iedereen met de link kan de kaart lezen.',
    shareTitle: 'Een kerstkaart voor jou',
  },
} satisfies Record<Lang, Record<string, string>>;

const DRAFT_KEY = 'card-draft-v1';
const uiLang = browserLang();
const s = ui[uiLang];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('form');
const preview = $<HTMLIFrameElement>('preview');
const link = $<HTMLInputElement>('link');
const site = new URL(import.meta.env.BASE_URL, location.origin);

// the writer's own words
document.documentElement.lang = uiLang;
document.title = s.title;
for (const el of document.querySelectorAll<HTMLElement>('[data-s]')) {
  const key = el.dataset.s as keyof typeof s;
  if (s[key]) el.textContent = s[key];
}
$<HTMLInputElement>('f-to').placeholder = s.toPh;
$<HTMLTextAreaElement>('f-message').placeholder = s.messagePh;
$<HTMLInputElement>('f-from').placeholder = s.fromPh;

const field = <T extends Element>(name: string) => form.elements.namedItem(name) as unknown as T;
const radio = (name: string) => (form.elements.namedItem(name) as RadioNodeList).value;

function readForm(): Card {
  return sanitise({
    to: field<HTMLInputElement>('to').value,
    message: field<HTMLTextAreaElement>('message').value,
    from: field<HTMLInputElement>('from').value,
    title: radio('titleMode') === 'custom' ? field<HTMLTextAreaElement>('title').value : '',
    lang: radio('lang') as Lang,
    snow: field<HTMLInputElement>('snow').checked,
    wind: Number(radio('wind')) as Card['wind'],
  });
}

function fillForm(card: Card) {
  field<HTMLInputElement>('to').value = card.to;
  field<HTMLTextAreaElement>('message').value = card.message;
  field<HTMLInputElement>('from').value = card.from;
  field<HTMLTextAreaElement>('title').value = card.title;
  (form.elements.namedItem('titleMode') as RadioNodeList).value = card.title ? 'custom' : 'painted';
  (form.elements.namedItem('lang') as RadioNodeList).value = card.lang;
  (form.elements.namedItem('wind') as RadioNodeList).value = String(card.wind);
  field<HTMLInputElement>('snow').checked = card.snow;
}

let currentUrl = '';
let previewLoaded = false;
let pending = 0;

async function update() {
  const custom = radio('titleMode') === 'custom';
  $('f-title').hidden = !custom;
  $('title-hint').hidden = !custom;
  const card = readForm();
  $('count').textContent = String(field<HTMLTextAreaElement>('message').value.length);
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(card));
  } catch {
    /* private mode: the draft just is not kept */
  }
  const turn = ++pending;
  const code = await encodeCard(card);
  if (turn !== pending) return;
  currentUrl = cardUrl(site, code);
  link.value = currentUrl;
  $<HTMLAnchorElement>('open-card').href = currentUrl;
  const info = $('link-info');
  const long = currentUrl.length > 1800;
  info.textContent = (long ? s.long : s.length).replace('{n}', String(currentUrl.length)) + ' ' + s.anyone;
  info.classList.toggle('is-warning', long);
  drawQr();

  // the preview is the real card page; changing its # updates it without a reload
  const embedUrl = new URL(site);
  embedUrl.searchParams.set('embed', '1');
  embedUrl.hash = 'c=' + code;
  if (!previewLoaded) {
    preview.src = embedUrl.toString();
    previewLoaded = true;
  } else {
    preview.contentWindow?.location.replace(embedUrl.toString());
  }
}

function drawQr() {
  if ($('qr').hidden) return;
  const qr = qrcode(0, 'L');
  qr.addData(currentUrl, 'Byte');
  try {
    qr.make();
  } catch {
    $('qr-code').textContent = '';
    return;
  }
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#1f3d30"/></svg>`;
  $('qr-code').innerHTML = svg;
  $<HTMLAnchorElement>('qr-save').href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

let timer = 0;
form.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void update(), 180);
});

$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  try {
    await navigator.clipboard.writeText(currentUrl);
  } catch {
    link.select();
    document.execCommand('copy');
  }
  btn.textContent = s.copied;
  btn.classList.add('is-done');
  setTimeout(() => {
    btn.textContent = s.copy;
    btn.classList.remove('is-done');
  }, 1800);
});
link.addEventListener('focus', () => link.select());

if (typeof navigator.share === 'function') {
  const btn = $('native-share');
  btn.hidden = false;
  btn.addEventListener('click', () => {
    navigator.share({ title: s.shareTitle, url: currentUrl }).catch(() => {});
  });
}

$('toggle-qr').addEventListener('click', () => {
  const box = $('qr');
  box.hidden = !box.hidden;
  $('toggle-qr').setAttribute('aria-expanded', String(!box.hidden));
  drawQr();
});

async function loadFromLink(text: string): Promise<boolean> {
  let code: string | null = null;
  try {
    code = codeFromUrl(text.trim());
  } catch {
    code = null;
  }
  const card = code ? await decodeCard(code, uiLang) : null;
  if (!card) return false;
  fillForm(card);
  await update();
  return true;
}

$('load').addEventListener('click', async () => {
  const ok = await loadFromLink($<HTMLInputElement>('paste').value);
  const info = $('load-info');
  info.textContent = ok ? s.loaded : s.notACard;
  info.classList.toggle('is-warning', !ok);
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-seek]')) {
  btn.addEventListener('click', () => {
    const v = btn.dataset.seek!;
    const msg = v === 'play' ? { type: 'card:play' } : v === 'envelope' ? { type: 'card:envelope' } : { type: 'card:seek', t: Number(v) };
    preview.contentWindow?.postMessage(msg, location.origin);
  });
}
for (const input of document.querySelectorAll<HTMLInputElement>('input[name="pvsize"]')) {
  input.addEventListener('change', () => {
    document.querySelector('.preview-frame')!.classList.toggle('is-phone', input.value === 'phone' && input.checked);
  });
}

async function start() {
  field<HTMLTextAreaElement>('message').maxLength = LIMITS.message;
  // a card link opened in the writer (…/make/#c=…) is loaded for editing; otherwise the last draft
  const fromUrl = codeFromUrl(location.href);
  let card: Card | null = fromUrl ? await decodeCard(fromUrl, uiLang) : null;
  if (!card) {
    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) card = sanitise(JSON.parse(draft), uiLang);
    } catch {
      card = null;
    }
  }
  fillForm(card ?? emptyCard(uiLang));
  await update();
  (window as unknown as { __ready: boolean }).__ready = true;
}

void start();
