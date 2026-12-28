import { escapeHtml } from '../components/markup.js';

const DIALOGUE_LIMIT = 60;

const SPEAKERS = {
  gemchan: '젬쨩',
  gptchan: '지피쨩',
  system: '전황',
};
const dialogueHistory = [];

export function say(speaker, text) {
  if (!text) {
    return;
  }
  const previous = dialogueHistory.at(-1);
  if (previous?.speaker !== speaker || previous.text !== text) {
    dialogueHistory.push({
      speaker,
      text,
    });
  }
  if (dialogueHistory.length > DIALOGUE_LIMIT) {
    dialogueHistory.shift();
  }
  const tag = document.getElementById('dialogue-tag');
  const speech = document.getElementById('gem-speech');
  if (tag) {
    tag.textContent = SPEAKERS[speaker];
    tag.className = `dialogue-tag is-${speaker}`;
  }
  if (speech) {
    speech.textContent = text;
  }
}

export function dialogueLog() {
  return dialogueHistory.length === 0
    ? '<div class="empty-row">아직 나눈 대화가 없어.</div>'
    : `<ol class="log-list">${dialogueHistory
        .toReversed()
        .map(
          entry =>
            `<li class="log-line is-${entry.speaker}"><b>${SPEAKERS[entry.speaker]}</b>${escapeHtml(entry.text)}</li>`
        )
        .join('')}</ol>`;
}
