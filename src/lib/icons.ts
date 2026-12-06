/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** A small clock used for timeout decorations. */
export function clockSvg(color = "#ffffff"): string {
    return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="6.25" stroke="${color}" stroke-width="1.5"/><path d="M8 4.75V8L10.25 9.5" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** Headset with a slash, for the account-row FakeDeafen button. */
export const HEADPHONES_SLASH_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 13v-2a8 8 0 0 1 13.66-5.66M20 13v2a8 8 0 0 1-2.34 5.66" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4 12h3v6H6a2 2 0 0 1-2-2v-4ZM20 12h-3v6h1a2 2 0 0 0 2-2v-4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m3.5 3.5 17 17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;

/** Headset without a slash, drawn while fake deafen is off. */
export const HEADPHONES_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 13v-2a8 8 0 0 1 16 0v2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4 12h3v6H6a2 2 0 0 1-2-2v-4ZM20 12h-3v6h1a2 2 0 0 0 2-2v-4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;

/** A banner/image glyph, for the USRBG menu row. */
export const IMAGE_SVG = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2.5" y="4" width="15" height="12" rx="2" stroke="currentColor" stroke-width="1.5"/><circle cx="7.5" cy="8" r="1.25" fill="currentColor"/><path d="m4 14 3.5-3.5 2.5 2.5 2-2L16 14" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
