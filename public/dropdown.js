// Custom dropdowns. A <select> stays in the page as the source of truth; this draws the button and list for it.
// An <input> with suggestions uses the same list.
const ITEM = 'dd-item';
let serial = 0;

function makeList(anchor, { label, onPick }) {
  const list = document.createElement('div');
  Object.assign(list, { className: 'dd-list', id: `dd-${++serial}`, popover: 'auto' });
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
  (anchor.closest('dialog') ?? document.body).append(list);
  anchor.setAttribute('role', 'combobox'); anchor.setAttribute('aria-haspopup', 'listbox'); anchor.setAttribute('aria-controls', list.id); anchor.setAttribute('aria-expanded', 'false');
  let active = -1;
  const items = () => [...list.children];
  const mark = (n) => {
    const all = items(); if (!all.length) return;
    active = Math.max(0, Math.min(n, all.length - 1));
    all.forEach((o, i) => o.classList.toggle('active', i === active));
    anchor.setAttribute('aria-activedescendant', all[active].id);
    all[active].scrollIntoView({ block: 'nearest' });
  };
  const place = () => {
    const r = anchor.getBoundingClientRect(); const below = innerHeight - r.bottom - 12; const above = r.top - 12;
    const up = below < 180 && above > below;
    list.style.minWidth = `${r.width}px`; list.style.maxHeight = `${Math.min(300, up ? above : below)}px`;
    list.style.left = `${Math.max(8, Math.min(r.left, innerWidth - list.offsetWidth - 8))}px`;
    list.style.top = up ? 'auto' : `${r.bottom + 4}px`; list.style.bottom = up ? `${innerHeight - r.top + 4}px` : 'auto';
  };
  const self = {
    get open() { return list.matches(':popover-open'); },
    get active() { return active; },
    show(options, value) {
      list.replaceChildren(...options.map((o, i) => {
        const n = document.createElement('div');
        Object.assign(n, { className: ITEM, id: `${list.id}-${i}`, textContent: o.label });
        n.dataset.value = o.value; n.setAttribute('role', 'option'); n.setAttribute('aria-selected', String(o.value === value));
        return n;
      }));
      active = -1; anchor.removeAttribute('aria-activedescendant');
      if (!options.length) return self.hide();
      if (!self.open) list.showPopover();
      place();
      const at = options.findIndex((o) => o.value === value); if (at >= 0) mark(at);
    },
    hide() { if (self.open) list.hidePopover(); },
    move: (d) => mark(active < 0 ? (d > 0 ? 0 : Infinity) : active + d),
    mark,
    pick() { const n = items()[active]; if (!n) return false; self.hide(); onPick(n.dataset.value); return true; },
    find(text) { const at = items().findIndex((n) => n.textContent.toLowerCase().startsWith(text)); if (at >= 0) mark(at); },
  };
  list.addEventListener('toggle', (e) => anchor.setAttribute('aria-expanded', String(e.newState === 'open')));
  list.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus where it is
  list.addEventListener('pointermove', (e) => { const at = items().indexOf(e.target.closest(`.${ITEM}`)); if (at >= 0 && at !== active) mark(at); });
  list.addEventListener('click', (e) => { const at = items().indexOf(e.target.closest(`.${ITEM}`)); if (at >= 0) { mark(at); self.pick(); anchor.focus(); } });
  addEventListener('resize', self.hide);
  addEventListener('scroll', (e) => { if (e.target !== list) self.hide(); }, true);
  return self;
}

const all = [];
/** Redraw the buttons after code has changed a select's value or options. */
export const syncDropdowns = () => all.forEach((f) => f());

export function dropdown(select) {
  const button = document.createElement('button');
  Object.assign(button, { type: 'button', className: 'dd', id: `${select.id}-button` });
  const outer = select.closest('label'); const label = outer ?? document.querySelector(`label[for="${select.id}"]`);
  const name = (outer ? outer.firstChild : label).textContent.trim();
  if (!outer) label.htmlFor = button.id;
  select.before(button); select.hidden = true;
  const options = () => [...select.options].map((o) => ({ value: o.value, label: o.textContent }));
  const sync = () => { const text = select.selectedOptions[0]?.textContent ?? ''; button.textContent = text; button.setAttribute('aria-label', `${name}: ${text}`); };
  const list = makeList(button, { label: name, onPick: (v) => {
    if (v === select.value) return;
    select.value = v; sync();
    for (const t of ['input', 'change']) select.dispatchEvent(new Event(t, { bubbles: true }));
  } });
  const show = () => list.show(options(), select.value);
  let wasOpen = false; let typed = ''; let timer;
  button.addEventListener('pointerdown', () => { wasOpen = list.open; }); // the browser closes the list before "click"
  button.addEventListener('click', (e) => { e.preventDefault(); button.focus(); /* WebKit does not focus a clicked button */ if (e.detail && wasOpen) list.hide(); else show(); wasOpen = false; });
  button.addEventListener('blur', list.hide);
  button.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { if (list.open) list.move(k === 'ArrowDown' ? 1 : -1); else show(); }
    else if (list.open && (k === 'Home' || k === 'End')) list.mark(k === 'Home' ? 0 : Infinity);
    else if (list.open && (k === 'Enter' || (k === ' ' && !typed))) list.pick();
    else if (k.length === 1 && k !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!list.open) show();
      clearTimeout(timer); typed += k.toLowerCase(); timer = setTimeout(() => { typed = ''; }, 600); list.find(typed);
    } else return;
    e.preventDefault();
  });
  all.push(sync); sync();
}

/** Text box with suggestions. The user may still type anything. `getOptions` returns strings. */
export function suggest(input, getOptions) {
  input.classList.add('dd-input'); input.setAttribute('aria-autocomplete', 'list');
  const list = makeList(input, { label: 'Suggestions', onPick: (v) => { input.value = v; } });
  const show = (everything) => { const q = everything ? '' : input.value.trim().toLowerCase(); list.show(getOptions().filter((o) => o.toLowerCase().includes(q)).map((o) => ({ value: o, label: o })), input.value); };
  input.addEventListener('click', () => show(true));
  input.addEventListener('input', () => show(false));
  input.addEventListener('blur', list.hide);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (list.open) list.move(e.key === 'ArrowDown' ? 1 : -1); else show(true); e.preventDefault(); }
    else if (e.key === 'Enter' && list.open && list.pick()) e.preventDefault();
  });
  return { show: () => { input.focus(); show(true); } };
}
