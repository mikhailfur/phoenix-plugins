/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * GPUI draws plugin SVGs with the button's text color. Keep these as filled
 * paths, not strokes: the account row renders the shape, not a styled <svg>.
 */
export const HEADPHONES_SLASH_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M12 3a9 9 0 0 0-9 9v1h2v-1a7 7 0 0 1 14 0v1h2v-1a9 9 0 0 0-9-9Z"/><rect x="2" y="12" width="4" height="8" rx="2"/><rect x="18" y="12" width="4" height="8" rx="2"/><path d="M3.3 2.3 1.9 3.7l18.8 18.8 1.4-1.4Z"/></svg>`;

export const HEADPHONES_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M12 3a9 9 0 0 0-9 9v1h2v-1a7 7 0 0 1 14 0v1h2v-1a9 9 0 0 0-9-9Z"/><rect x="2" y="12" width="4" height="8" rx="2"/><rect x="18" y="12" width="4" height="8" rx="2"/></svg>`;
