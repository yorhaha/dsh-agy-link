// Segmented control rail. The children are `Button variant="seg"/"segActive"`;
// the rail owns the track, the radius and the gap.
import { h } from '../react.ts';

export function segGroup(children: unknown[]): unknown {
	return h('div', { className: 'agy-seg' }, ...children);
}
