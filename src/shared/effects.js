/**
 * Photo Effect Presets Configuration
 * PRD Reference: F-27, F-28
 *
 * Defines 7 photo filter presets applied strictly to photos (not template overlay).
 * Filter strings match standard CSS filter syntax and Canvas ctx.filter.
 */

export const EFFECT_PRESETS = Object.freeze({
  normal: Object.freeze({
    id: 'normal',
    label: 'Normal',
    filter: 'none'
  }),
  bw: Object.freeze({
    id: 'bw',
    label: 'Hitam Putih',
    filter: 'grayscale(1) contrast(1.1)'
  }),
  sepia: Object.freeze({
    id: 'sepia',
    label: 'Sepia',
    filter: 'sepia(0.8) contrast(1.05)'
  }),
  vintage: Object.freeze({
    id: 'vintage',
    label: 'Vintage',
    filter: 'sepia(0.35) contrast(1.1) saturate(0.85) brightness(1.05)'
  }),
  cerah: Object.freeze({
    id: 'cerah',
    label: 'Cerah',
    filter: 'brightness(1.1) contrast(1.05) saturate(1.2)'
  }),
  hangat: Object.freeze({
    id: 'hangat',
    label: 'Hangat',
    filter: 'sepia(0.2) saturate(1.2) hue-rotate(-10deg)'
  }),
  dingin: Object.freeze({
    id: 'dingin',
    label: 'Dingin',
    filter: 'saturate(1.1) hue-rotate(15deg) brightness(1.02)'
  })
});

export const EFFECT_LIST = Object.freeze(Object.values(EFFECT_PRESETS));

/**
 * Customer-selectable effect presets on the Kiosk Review screen (excludes 'normal'
 * because original/unfiltered photos and compositeOriginal are always saved automatically).
 * PRD Reference: F-27, F-28
 */
export const SELECTABLE_EFFECT_LIST = Object.freeze(
  EFFECT_LIST.filter((preset) => preset.id !== 'normal')
);

export const DEFAULT_SELECTABLE_EFFECT_ID = SELECTABLE_EFFECT_LIST[0].id;

/**
 * Resolves an effect ID to a valid customer-selectable preset ID (never 'normal').
 * Falls back to DEFAULT_SELECTABLE_EFFECT_ID when empty, 'normal', or unknown.
 * @param {string} id
 * @returns {string}
 */
export function resolveSelectableEffectId(id) {
  if (!id || typeof id !== 'string') {
    return DEFAULT_SELECTABLE_EFFECT_ID;
  }
  const normalized = id.toLowerCase().trim();
  const match = SELECTABLE_EFFECT_LIST.find((preset) => preset.id === normalized);
  return match ? match.id : DEFAULT_SELECTABLE_EFFECT_ID;
}

/**
 * Retrieves an effect preset by its ID, with automatic fallback to 'normal'
 * for unknown, null, or invalid IDs.
 * @param {string} id
 * @returns {{ id: string, label: string, filter: string }}
 */
export function getEffect(id) {
  if (!id || typeof id !== 'string') {
    return EFFECT_PRESETS.normal;
  }
  const normalized = id.toLowerCase().trim();
  return EFFECT_PRESETS[normalized] || EFFECT_PRESETS.normal;
}

