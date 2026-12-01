// Body portal for surfaces that must escape the conversation layout.
//
// This used to live in `ui/Modal.ts` next to the console dialog's machinery.
// The dialog is gone (the header no longer hosts a console), so the only
// remaining portal consumer is the subagent panel — a plain positioning helper,
// not an overlay contract.

import { win } from '../api.ts';
import { reactDom } from '../react.ts';

export const portalToBody = (node: unknown): unknown => {
	const body = win.document?.body ?? (typeof document !== 'undefined' ? document.body : null);
	if (body && reactDom && typeof reactDom.createPortal === 'function') {
		return reactDom.createPortal(node, body);
	}
	return node;
};
