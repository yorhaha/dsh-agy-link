// Client-side local image display & lightbox enhancer for dsh-agy-link.
//
// Implementation lives in ./images/*:
//   - styles.ts  : injected stylesheet
//   - media.ts   : media URL + image-file detection
//   - lightbox.ts: fullscreen preview modal
//   - scanner.ts : DOM scanner + mutation observer
//
// This module keeps the public surface stable for existing importers; the
// scroll/overlay gating lives in the scanner itself, so there is no second
// copy of the gate here.
export { buildMediaUrl, isImageFile } from './images/media.ts';
export { openLightbox } from './images/lightbox.ts';
export { installImageEnhancer, setClientContext, openInRightSidebar } from './images/scanner.ts';
