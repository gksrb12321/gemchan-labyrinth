import { preview } from '../../engine/stage10.js';

// The cards and target picker need the per-ally and enemy-shield projections.

export function previewAction(state, data, command) {
  return preview(state, data, command, {
    details: true,
  });
}
