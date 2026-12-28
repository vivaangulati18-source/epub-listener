export type Child = Node | string | false | null | undefined;
type Props = Record<string, unknown>;

/** Create an element. Text always goes in as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el) (el as unknown as Props)[key] = value;
    else if (value !== false && value != null) el.setAttribute(key, String(value));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export const card = (title: string, ...children: Child[]) => h('section', {}, h('h2', {}, title), ...children);
