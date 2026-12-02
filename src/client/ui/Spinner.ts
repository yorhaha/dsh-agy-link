// Inline busy indicator; its colour is `currentColor`, so it reads correctly on
// a primary button, a ghost row and a bare label without a variant.
import { h } from '../react.ts';

export function Spinner(): unknown {
	return h('span', { className: 'agy-spinner', 'aria-hidden': true });
}
