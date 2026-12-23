import type { Lang } from '../scene/scene';

const en = {
  pageTitle: 'A Christmas card for you',
  pageTitleFor: 'A Christmas card for {to}',
  forYou: 'A card for you',
  forName: 'For {to}',
  open: 'Tap to open',
  openDesktop: 'Click to open',
  dear: 'Dear {to},',
  replay: 'Again',
  make: 'Write your own card',
  credit: 'Illustration by',
  loading: 'Unwrapping…',
  defaultMessage: 'Wishing you a green, warm and colourful Christmas, and a new year in which everything grows.',
  posterAlt:
    'Illustration: a dense garden of green leaves with peppers, tomatoes, bean pods, a pumpkin and Brussels sprouts around the words Merry Christmas.',
  broken: 'This card link is incomplete, so the message could not be read. Ask the sender to share it again.',
  skip: 'Skip to the message',
  defaultTitle: 'Merry Christmas',
};

const nl: typeof en = {
  pageTitle: 'Een kerstkaart voor jou',
  pageTitleFor: 'Een kerstkaart voor {to}',
  forYou: 'Een kaart voor jou',
  forName: 'Voor {to}',
  open: 'Tik om te openen',
  openDesktop: 'Klik om te openen',
  dear: 'Lieve {to},',
  replay: 'Opnieuw',
  make: 'Schrijf zelf een kaart',
  credit: 'Illustratie van',
  loading: 'Aan het uitpakken…',
  defaultMessage: 'Een groene, warme en kleurrijke kerst gewenst, en een nieuw jaar waarin alles groeit.',
  posterAlt:
    'Illustratie: een dichte tuin van groene bladeren met pepers, tomaten, bonen, een pompoen en spruitjes rond de woorden Merry Christmas.',
  broken: 'Deze kaartlink is niet compleet, waardoor het bericht niet te lezen is. Vraag de afzender om de link opnieuw te delen.',
  skip: 'Ga naar het bericht',
  defaultTitle: 'Merry Christmas',
};

export const strings: Record<Lang, typeof en> = { en, nl };
export type Strings = typeof en;

export function browserLang(): Lang {
  return (navigator.language || 'en').toLowerCase().startsWith('nl') ? 'nl' : 'en';
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
