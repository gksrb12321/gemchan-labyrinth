/**
 * Accessible modal dialog controller for B1F events and confirmations.
 */

export function createModalController() {
  const bg = document.getElementById('event-modal');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const choicesEl = document.getElementById('modal-choices');

  function close() {
    bg.classList.remove('open');
    choicesEl.innerHTML = '';
  }

  function open(title, body, choices = []) {
    titleEl.textContent = title;
    bodyEl.textContent = body;
    choicesEl.innerHTML = '';

    for (const choice of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${choice.cls || ''}`.trim();
      btn.textContent = choice.label;
      btn.disabled = Boolean(choice.disabled);
      btn.addEventListener('click', () => {
        close();
        if (typeof choice.onSelect === 'function') {
          choice.onSelect();
        }
      });
      choicesEl.appendChild(btn);
    }

    bg.classList.add('open');
  }

  return { open, close };
}
