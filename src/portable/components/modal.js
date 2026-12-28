function levelList(levels) {
  const list = document.createElement('ol');
  list.className = 'level-list';
  for (const { state, head, price, text } of levels) {
    const item = document.createElement('li');
    item.className = state;
    for (const [tag, content] of [
      ['strong', head],
      ['small', price],
      ['span', text],
    ]) {
      const section = document.createElement(tag);
      section.textContent = content;
      item.appendChild(section);
    }
    list.appendChild(item);
  }
  return list;
}

export function createModal() {
  const overlay = document.getElementById('event-modal');
  const titleElement = document.getElementById('modal-title');
  const bodyElement = document.getElementById('modal-body');
  const choicesElement = document.getElementById('modal-choices');
  const closeButton = document.getElementById('modal-close');
  const sheet = document.getElementById('sheet');
  let opened = false;
  let closable = false;
  let previousFocus = null;

  function close() {
    if (opened) {
      opened = false;
      overlay.classList.remove('open');
      choicesElement.innerHTML = '';
      bodyElement.innerHTML = '';
      if (previousFocus?.isConnected) {
        previousFocus.focus({
          preventScroll: true,
        });
      }
      previousFocus = null;
    }
  }

  function dismiss() {
    if (closable) {
      close();
    }
  }

  function open(title, body, choices = [], options = {}) {
    if (!opened) {
      previousFocus = document.activeElement;
    }
    opened = true;
    closable = options.closable ?? choices.length === 0;
    closeButton.hidden = !closable;
    titleElement.textContent = title;
    bodyElement.className = `sheet-body ${body?.html ? 'is-markup' : ''}`;
    if (body?.html) {
      bodyElement.innerHTML = body.html;
    } else {
      bodyElement.textContent = body?.levels ? '' : (body ?? '');
    }
    if (body?.levels) {
      bodyElement.appendChild(levelList(body.levels));
    }
    choicesElement.innerHTML = '';
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = ['btn', choice.cls, choice.tone].filter(Boolean).join(' ');
      if (choice.cls === 'pack-choice') {
        const lines = choice.label.split('\n');
        for (const [index, line] of lines.entries()) {
          const textElement = document.createElement(index === 0 ? 'strong' : 'span');
          textElement.textContent = line;
          button.appendChild(textElement);
        }
      } else {
        button.textContent = choice.label;
      }
      button.disabled = !!choice.disabled;
      button.addEventListener('click', () => {
        close();
        if (typeof choice.onSelect === 'function') {
          choice.onSelect();
        }
      });
      choicesElement.appendChild(button);
    }
    overlay.classList.add('open');
    sheet.scrollTo?.(0, 0);
    bodyElement.querySelector?.('.is-next')?.scrollIntoView?.({
      block: 'nearest',
    });
    (closable ? closeButton : choicesElement.querySelector?.('button:not(:disabled)'))?.focus?.({
      preventScroll: true,
    });
  }
  closeButton.addEventListener('click', close);
  overlay.addEventListener('click', event => {
    if (event.target === overlay) {
      dismiss();
    }
  });
  return {
    open,
    close,
    dismiss,
    isOpen: () => opened,
  };
}
