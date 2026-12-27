/** The one bottom sheet: confirmations, menus, logs and the combat drawers. */

/** Investment steps read as a list: what is owned, what comes next, what is still locked. */
function renderLevels(levels) {
  const list = document.createElement('ol');
  list.className = 'level-list';
  for (const { state, head, price, text } of levels) {
    const row = document.createElement('li');
    row.className = state;
    for (const [tag, value] of [['strong', head], ['small', price], ['span', text]]) {
      const part = document.createElement(tag);
      part.textContent = value;
      row.appendChild(part);
    }
    list.appendChild(row);
  }
  return list;
}

export function createModalController() {
  const bg = document.getElementById('event-modal');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const choicesEl = document.getElementById('modal-choices');
  const closeEl = document.getElementById('modal-close');
  const sheetEl = document.getElementById('sheet');
  let isOpen = false;
  let closable = false;
  let opener = null;

  function close() {
    if (!isOpen) return;
    isOpen = false;
    bg.classList.remove('open');
    choicesEl.innerHTML = '';
    bodyEl.innerHTML = '';
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  function dismiss() {
    if (closable) close();
  }

  /**
   * body: text, `{levels}` or `{html}` (markup built by this app, never raw text from a save).
   * Without choices, or with `closable`, the sheet also closes by its button, a tap outside or Escape.
   */
  function open(title, body, choices = [], options = {}) {
    if (!isOpen) opener = document.activeElement;
    isOpen = true;
    closable = options.closable ?? choices.length === 0;
    closeEl.hidden = !closable;
    titleEl.textContent = title;
    bodyEl.className = `sheet-body ${body?.html ? 'is-markup' : ''}`;
    if (body?.html) bodyEl.innerHTML = body.html;
    else bodyEl.textContent = body?.levels ? '' : body ?? '';
    if (body?.levels) bodyEl.appendChild(renderLevels(body.levels));
    choicesEl.innerHTML = '';

    for (const choice of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = ['btn', choice.cls, choice.tone].filter(Boolean).join(' ');
      if (choice.cls === 'pack-choice') {
        const lines = choice.label.split('\n');
        for (const [i, line] of lines.entries()) {
          const part = document.createElement(i === 0 ? 'strong' : 'span');
          part.textContent = line;
          btn.appendChild(part);
        }
      } else btn.textContent = choice.label;
      btn.disabled = Boolean(choice.disabled);
      btn.addEventListener('click', () => {
        close();
        if (typeof choice.onSelect === 'function') choice.onSelect();
      });
      choicesEl.appendChild(btn);
    }

    bg.classList.add('open');
    // A new recipe or facility should always start at the heading.
    sheetEl.scrollTo?.(0, 0);
    // The next investment step is what the button below refers to, so bring it into view.
    bodyEl.querySelector?.('.is-next')?.scrollIntoView?.({ block: 'nearest' });
    (closable ? closeEl : choicesEl.querySelector?.('button:not(:disabled)'))?.focus?.({ preventScroll: true });
  }

  closeEl.addEventListener('click', close);
  bg.addEventListener('click', (ev) => {
    if (ev.target === bg) dismiss();
  });

  return { open, close, dismiss, isOpen: () => isOpen };
}
