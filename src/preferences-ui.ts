/** The Reading and Listening screens, under Settings. */
import { RATES, chooseRate, player } from './player/ui';
import {
  FONTS, INKS, type Preferences, RANGES, type Range, SCROLLS, SHADES, SKIPS, VIEWS, preferences, resetReading, setPreferences,
} from './preferences';
import { type Child, h } from './ui/dom';

const title = (text: string) => h('header', {}, h('h1', { tabIndex: -1 }, text));
const group = (name: string, ...children: Child[]) => h('section', { 'aria-label': name }, ...children);

function slider(name: Range, label: string, describe: (value: number) => string): HTMLElement {
  const { min, max, step } = RANGES[name];
  const value = h('output', { htmlFor: name });
  const input = h('input', { type: 'range', id: name, min, max, step });
  const show = () => {
    value.textContent = describe(input.valueAsNumber);
    input.setAttribute('aria-valuetext', value.textContent);
    input.style.setProperty('--done', `${((input.valueAsNumber - min) / (max - min)) * 100}%`);
  };
  input.value = String(preferences()[name]);
  input.addEventListener('input', () => {
    setPreferences({ [name]: input.valueAsNumber });
    show();
  });
  show();
  return h('div', { className: 'slider' }, h('div', { className: 'row' }, h('label', { htmlFor: name }, label), value), input);
}

function toggle(name: 'indent' | 'justify' | 'follow' | 'dim' | 'resume', label: string): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: preferences()[name], onchange: () => setPreferences({ [name]: input.checked }) });
  return h('label', { className: 'switch' }, h('span', {}, label), input);
}

/** Radio buttons drawn as a segmented control. */
function segments<K extends 'view' | 'shade' | 'tint' | 'scroll'>(name: K, label: string, options: Record<Preferences[K], { label: string }>, after: () => void = () => {}): HTMLElement {
  return h('fieldset', {}, h('legend', {}, label), h('div', { className: 'options' },
    ...(Object.keys(options) as Preferences[K][]).map((id) => h('label', {},
      h('input', { type: 'radio', name, checked: preferences()[name] === id, onchange: () => {
        setPreferences({ [name]: id });
        after();
      } }),
      h('span', {}, options[id].label)))));
}

function choice(label: string, options: [string | number, string][], value: string | number, pick: (value: string) => void): HTMLElement {
  const select = h('select', { onchange: () => pick(select.value) }, ...options.map(([id, text]) => h('option', { value: id }, text)));
  select.value = String(value);
  return h('label', { className: 'choice' }, h('span', {}, label), select);
}

export function readingScreen(redraw: () => void): Child[] {
  const scrolling = group('Scrolling',
    segments('scroll', 'Auto-scroll', SCROLLS),
    h('p', { className: 'quiet' }, 'Adds a button to each chapter that scrolls the page for you.'));
  const how = h('p', { className: 'quiet' });
  const showView = () => {
    const pages = preferences().view === 'pages';
    scrolling.hidden = pages;
    how.textContent = pages ? 'Swipe, or tap the left or right side, to turn the page. Tap the middle to hide the buttons.' : 'Each chapter is one long page.';
  };
  showView();
  return [
    title('Reading'),
    h('div', { className: 'sample', role: 'img', 'aria-label': 'How a page will look' }, h('div', { className: 'reading' },
      h('p', {}, 'The lamp was already lit when she reached the top of the stairs, and somebody had left the window open.'),
      h('p', {}, '“You came after all,” he said, and moved his books to make room for her.'))),
    group('Reading view', segments('view', 'Reading view', VIEWS, showView), how),
    group('Text',
      slider('size', 'Text size', String),
      choice('Font', Object.entries(FONTS).map(([id, font]) => [id, font.label]), preferences().font, (font) => setPreferences({ font: font as Preferences['font'] }))),
    group('Layout',
      slider('line', 'Line spacing', (n) => n.toFixed(1)),
      slider('gap', 'Paragraph spacing', (n) => (n ? String(n) : 'None')),
      slider('margin', 'Side margins', String),
      toggle('indent', 'Indent paragraphs'),
      toggle('justify', 'Justify text')),
    group('Colour',
      segments('shade', 'Page', SHADES),
      segments('tint', 'Text colour', INKS),
      slider('ink', 'Text brightness', (n) => `${n}%`)),
    scrolling,
    h('button', { onclick: () => {
      resetReading();
      redraw();
    } }, 'Reset reading settings'),
  ];
}

export function listeningScreen(): Child[] {
  const skips = SKIPS.map((n): [number, string] => [n, `${n} seconds`]);
  return [
    title('Listening'),
    group('Playback',
      choice('Speed', RATES.map((r) => [r, `${r}×`]), player.rate, (rate) => chooseRate(Number(rate))),
      choice('Skip back', skips, preferences().back, (n) => setPreferences({ back: Number(n) })),
      choice('Skip ahead', skips, preferences().forward, (n) => setPreferences({ forward: Number(n) }))),
    group('Text', toggle('follow', 'Follow the voice'),
      h('p', { className: 'quiet' }, 'Keeps the words being read aloud on the screen.')),
    group('AirPods', toggle('resume', 'Carry on after a break'),
      h('p', { className: 'quiet' }, 'Stays ready for 10 minutes after your AirPods come out, so that the book can carry on when you put them back.')),
    group('Battery', toggle('dim', 'Darken while preparing'),
      h('p', { className: 'quiet' }, 'The screen has to stay on while chapters are made. It goes black after 30 seconds without a touch. Tap to light it again.')),
  ];
}
