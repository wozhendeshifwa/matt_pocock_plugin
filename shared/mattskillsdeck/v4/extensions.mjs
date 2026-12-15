import { createCounterView } from './counter-view.mjs'
import { createMediaView } from './media-view.mjs'
import { createExperimentView } from './experiment-view.mjs'
import { createRetroView } from './retro-view.mjs'

// Each entry receives the host's React instance and returns a run-scoped view.
export const extensions = {
  counter: createCounterView,
  media: createMediaView,
  experiment: createExperimentView,
  retro: createRetroView,
}
