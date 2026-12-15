export const MSG = Object.freeze({
  GET_TAB_STATE: 'GET_TAB_STATE',
  GET_FRAME_STATE: 'GET_FRAME_STATE',
  PREVIEW_SPEED: 'PREVIEW_SPEED',
  SET_SITE_SPEED: 'SET_SITE_SPEED',
  CLEAR_SITE_RULE: 'CLEAR_SITE_RULE',
  SET_DEFAULT_SPEED: 'SET_DEFAULT_SPEED',
  SET_ENABLED: 'SET_ENABLED',
  SET_FORCE_QUALITY: 'SET_FORCE_QUALITY',
  GET_ALL_RULES: 'GET_ALL_RULES',
  UPSERT_RULE: 'UPSERT_RULE',
  DELETE_RULE: 'DELETE_RULE',
  EFFECTIVE_SPEED: 'EFFECTIVE_SPEED',
});

export const SPEED = Object.freeze({
  MIN: 0.1,
  MAX: 16,
  DEFAULT: 1,
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  defaultSpeed: SPEED.DEFAULT,
  forceQuality: false,
});

export const PRESETS = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);

export const MAX_RULES = 300;

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'settings',
  RULES: 'rules',
});

export const SLIDER_STEPS = 1000;