/**
 * Accessible modal dialog controller for events and confirmations.
 */

function renderVentMap({ rows, sides, key }) {
  const preview = document.createElement('div');
  preview.className = 'vent-preview';
  const heading = document.createElement('div');
  heading.className = 'vent-heading';
  heading.textContent = '서쪽 ←    온실 환풍도    → 동쪽';
  preview.appendChild(heading);
  const grid = document.createElement('div');
  grid.className = 'vent-grid';
  grid.style.setProperty('--cols', rows[0].length);
  for (const [y, row] of rows.entries()) {
    for (let x = 0; x < row.length; x++) {
      const pos = `${x},${y}`;
      const cell = document.createElement('span');
      const side = sides.east.includes(pos) ? 'east' : sides.west.includes(pos) ? 'west' : '';
      if (row[x] === '#') cell.className = 'empty';
      else if (side) cell.className = side;
      cell.textContent = pos === key ? '나' : ({ B: '보스', E: '정예', H: '샘', v: '적', h: '적', W: '입구' })[row[x]] || '';
      if (side) cell.setAttribute('aria-label', `${side === 'east' ? '동쪽' : '서쪽'} ${x}, ${y} ${cell.textContent}`);
      grid.appendChild(cell);
    }
  }
  preview.appendChild(grid);
  return preview;
}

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

  function close() {
    bg.classList.remove('open');
    choicesEl.innerHTML = '';
  }

  function open(title, body, choices = []) {
    titleEl.textContent = title;
    bodyEl.textContent = body?.levels ? '' : body?.text ?? body;
    if (body?.levels) bodyEl.appendChild(renderLevels(body.levels));
    if (body?.ventMap) bodyEl.appendChild(renderVentMap(body.ventMap));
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
        if (typeof choice.onSelect === 'function') {
          choice.onSelect();
        }
      });
      choicesEl.appendChild(btn);
    }

    bg.classList.add('open');
    // A new recipe or facility should always start at the heading.
    // The next investment step is what the button below refers to, so bring it into view first.
    bodyEl.querySelector?.('.is-next')?.scrollIntoView?.({ block: 'nearest' });
    bg.querySelector?.('.modal-panel')?.scrollTo?.(0,0);
  }

  return { open, close };
}
