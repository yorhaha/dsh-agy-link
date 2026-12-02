// Runtime controls: permission policy, OS sandbox, transport, background wakeup,
// the reverse MCP bridge and the default custom agent.
//
// Every row states its current value in the control itself — a switch for a
// binary, a select for an enumerated policy — so no row needs a "current: …"
// label to be readable.

import { h, useEffect, useState } from '../react.ts';
import type { Translator } from '../hooks/useTranslation.ts';
import type { StatusPayload } from '../status.ts';
import { Button } from '../ui/Button.ts';
import { TextField } from '../ui/Field.ts';
import { Row, rowCaption } from '../ui/Row.ts';
import { segGroup } from '../ui/SegGroup.ts';
import { Select } from '../ui/Select.ts';
import { Switch } from '../ui/Switch.ts';

export interface RuntimeControlsProps {
	t: Translator;
	status: StatusPayload;
	loadingAction: string | null;
	setCfg: (key: string, value: unknown) => Promise<void>;
}

function switchRow(opts: {
	key: string;
	t: Translator;
	title: string;
	desc: string;
	cfgKey: string;
	value: boolean;
	tag?: string;
	loadingAction: string | null;
	setCfg: (key: string, value: unknown) => Promise<void>;
}): unknown {
	const busy = opts.loadingAction === `config:${opts.cfgKey}`;
	const title = opts.tag === undefined ? opts.title : `${opts.title} · ${opts.tag}`;
	return h(Row, {
		key: opts.key,
		left: rowCaption(title, opts.desc),
		right: h(Switch, {
			checked: opts.value,
			label: opts.title,
			disabled: busy,
			onChange: () => void opts.setCfg(opts.cfgKey, !opts.value),
		}),
	});
}

function renderPermissionRow(props: RuntimeControlsProps): unknown {
	const { t, status, loadingAction, setCfg } = props;
	const modes = [
		{ value: 'skip', label: t('config.modeSkip') },
		{ value: 'auto', label: t('config.modeAuto') },
		{ value: 'accept-edits', label: t('config.modeAcceptEdits') },
		{ value: 'plan', label: t('config.modePlan') },
	];
	return h(Row, {
		key: 'permission',
		left: rowCaption(t('config.permissionMode'), t('config.permissionModeDesc')),
		right: h(Select, {
			value: status.permissionMode || 'skip',
			options: modes,
			ariaLabel: t('config.permissionMode'),
			disabled: loadingAction === 'config:permissionMode',
			onChange: (e: { target?: { value?: string } }) => void setCfg('permissionMode', e?.target?.value ?? 'skip'),
		}),
	});
}

function renderTransportRow(props: RuntimeControlsProps): unknown {
	const { t, status, loadingAction, setCfg } = props;
	const transport = status.transport === 'acp' ? 'acp' : 'cli';
	const acpInfo = status.acpStatus;
	// The stat must describe the REAL machine, not just the pool's own map:
	// `activeProcesses` excludes draining children and any stray `agy acp` the
	// pool lost track of, which is how "1 process" was shown while two servers
	// ran.
	const procTotal = acpInfo
		? (acpInfo.activeProcesses ?? 0) + (acpInfo.drainingProcesses ?? 0) + (acpInfo.strayProcesses ?? 0)
		: 0;
	const notes: string[] = [];
	if ((acpInfo?.drainingProcesses ?? 0) > 0) notes.push(t('config.acpStatsDraining', { draining: acpInfo!.drainingProcesses! }));
	if ((acpInfo?.strayProcesses ?? 0) > 0) notes.push(t('config.acpStatsStray', { stray: acpInfo!.strayProcesses! }));
	const stats = acpInfo === undefined || acpInfo === null || transport !== 'acp'
		? ''
		: ` · ${t('config.acpStats', { procs: procTotal, sessions: acpInfo.sessions })}${notes.length > 0 ? ` ${notes.join(' ')}` : ''}`;
	return h(Row, {
		key: 'transport',
		left: rowCaption(t('config.transport'), `${t('config.transportDesc')}${stats}`),
		right: segGroup([
			h(Button, {
				key: 'cli',
				variant: transport === 'cli' ? 'segActive' : 'seg',
				disabled: loadingAction === 'config:transport',
				onClick: () => void setCfg('transport', 'cli'),
			}, t('config.transportCli')),
			h(Button, {
				key: 'acp',
				variant: transport === 'acp' ? 'segActive' : 'seg',
				disabled: loadingAction === 'config:transport',
				onClick: () => void setCfg('transport', 'acp'),
			}, t('config.transportAcp')),
		]),
	});
}

function renderAgentRow(props: RuntimeControlsProps & { draft: string; setDraft: (v: string) => void }): unknown {
	const { t, status, loadingAction, setCfg, draft, setDraft } = props;
	const saved = (status.agent ?? '').trim();
	const busy = loadingAction === 'config:agent';
	return h(Row, {
		key: 'agent',
		left: rowCaption(t('config.agent'), t('config.agentDesc')),
		right: [
			h(TextField, {
				key: 'field',
				value: draft,
				placeholder: t('config.agentPlaceholder'),
				ariaLabel: t('config.agent'),
				onChange: setDraft,
			}),
			h(Button, {
				key: 'save',
				variant: 'default',
				size: 'sm',
				disabled: busy || draft.trim() === saved,
				onClick: () => void setCfg('agent', draft.trim()),
			}, t('config.save')),
			saved !== ''
				? h(Button, {
					key: 'clear',
					variant: 'ghost',
					size: 'sm',
					disabled: busy,
					onClick: () => void setCfg('agent', ''),
				}, t('config.clear'))
				: null,
		],
	});
}

export function RuntimeControlsSection(props: RuntimeControlsProps): unknown {
	const { t, status, loadingAction, setCfg } = props;
	const [agentDraft, setAgentDraft] = useState(status.agent ?? '');
	useEffect(() => {
		setAgentDraft(status.agent ?? '');
	}, [status.agent]);

	return h('div', { className: 'agy-rows' },
		renderPermissionRow(props),
		switchRow({
			key: 'sandbox',
			t,
			title: t('config.sandbox'),
			desc: t('config.sandboxDesc'),
			cfgKey: 'sandbox',
			value: status.sandbox === true,
			loadingAction,
			setCfg,
		}),
		renderTransportRow(props),
		// Opt-in: an absent field means "off", so the switch must not claim to be
		// on when the host never reported a value.
		switchRow({
			key: 'wakeup',
			t,
			title: t('config.backgroundWakeup'),
			desc: t('config.backgroundWakeupDesc'),
			cfgKey: 'backgroundWakeup',
			value: status.backgroundWakeup === true,
			loadingAction,
			setCfg,
		}),
		// Reverse MCP bridge: experimental and off by default, but it MUST be
		// reachable from the panel (#196).
		switchRow({
			key: 'mcp',
			t,
			title: t('config.mcpBridge'),
			desc: t('config.mcpBridgeDesc'),
			cfgKey: 'mcpBridge',
			value: status.mcpBridge === true,
			tag: t('config.experimental'),
			loadingAction,
			setCfg,
		}),
		renderAgentRow({ ...props, draft: agentDraft, setDraft: setAgentDraft }),
	);
}
