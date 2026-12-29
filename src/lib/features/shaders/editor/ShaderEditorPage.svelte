<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { SessionExpiredError, throwIfAuthenticatedApiError } from '#features/auth/auth-client.js';
	import EditorPanel from '#features/shaders/editor/EditorPanel.svelte';
	import ShaderCanvas from '#features/shaders/canvas/ShaderCanvas.svelte';
	import { type Probe, withProbe } from '#features/shaders/canvas/probe.js';
	import ShaderInfoModal from '#features/shaders/editor/ShaderInfoModal.svelte';
	import { getShaderPath } from '#lib/site.js';
	import { GRAPHICS_APIS, type GraphicsApi, graphicsApiOf, type ShaderLanguage } from '#features/shaders/model/graphics-api.js';
	import type { ShaderVisibility } from '#features/shaders/model/shader-visibility.js';
	import {
		addCommonBuffer,
		addUserBuffer,
		applyChannelUniform,
		canAddUserBuffer,
		convertBuffers,
		duplicateUserBuffer,
		findCommonCode,
		removeUserBuffer,
		resolveInitialBuffers,
		resolveInitialChannels,
		starterBuffers,
		withLatestBufferCode,
	} from '#features/shaders/editor/buffers.js';
	import {
		type EditableShader,
		forkShaderRecord,
		readShaderDraft,
		readShaderMutationId,
		removeShaderDraft,
		saveShaderDraft,
		saveShaderRecord,
	} from '#features/shaders/editor/persistence.js';
	import {
		addUniformLine,
		buildUniformCatalog,
		parseUniforms,
		removeUniformLine,
	} from '#features/shaders/editor/uniforms.js';
	import {
		listUnpersistedBinaryChannels,
		type ChannelEntry,
		type ShaderBuffer,
	} from '#features/shaders/model/shader-content.js';
	import { applyTweaks, decodeTweaks, encodeTweaks, findTweaks } from '#features/shaders/tweaks/tweaks.js';
	import TweaksPanel from '#features/shaders/tweaks/TweaksPanel.svelte';
	import { setShaderState, ShaderState } from '#features/shaders/model/shader-state.svelte.js';

	/** The `initial*` props are read once, the route remounts the editor with `{#key}` to open another shader. */
	interface Props {
		authorId?: string;
		authorName?: string;
		initialBuffers?: ShaderBuffer[];
		initialChannels?: ChannelEntry[];
		initialDescription?: string;
		initialId?: string;
		initialLanguage?: ShaderLanguage;
		initialName?: string;
		initialVisiblity?: ShaderVisibility;
		viewOnly?: boolean;
	}

	let { authorId, authorName, initialBuffers, initialChannels, initialDescription, initialId, initialLanguage = 'glsl', initialName, initialVisiblity, viewOnly = false }: Props = $props();
	const start = untrack(() => ({
		buffers: resolveInitialBuffers(initialBuffers),
		channels: resolveInitialChannels(initialChannels),
		language: initialLanguage,
		state: new ShaderState({ description: initialDescription, id: initialId, name: initialName, visiblity: initialVisiblity }),
	}));
	const shaderState = setShaderState(start.state);
	const startBuffer = start.buffers.find((buffer) => buffer.id === 'image') ?? start.buffers[0];

	let activeBufferId = $state(startBuffer?.id ?? 'image');
	let assetCleanupKeys = $state.raw<string[]>([]);
	let buffers = $state.raw(start.buffers);
	let channels = $state.raw(start.channels);
	let draftRestored = $state(false);
	let editorValue = $state(startBuffer?.code ?? '');
	let error = $state('');
	/** `save` is the first save of a shader, which asks for the name and visibility before publishing anything. */
	let infoModal = $state<'edit' | 'save' | null>(null);
	let justSaved = $state(false);
	let language = $state(start.language);
	let panelOpen = $state(false);
	/** Line whose value the canvas shows instead of the picture, apart from the code. */
	let probe = $state.raw<Probe | null>(null);
	let shaderCanvas = $state.raw<ReturnType<typeof ShaderCanvas> | null>(null);
	/** Code left behind by a switch between GLSL and WGSL, nothing translates one into the other. */
	let shelf = $state.raw<Partial<Record<ShaderLanguage, ShaderBuffer[]>>>({});
	let thumbnails = $state.raw<Record<string, string>>({});
	/** Code the sliders were made from. It stays the same while they move, their ranges and the choice of numbers depend on it. */
	let tweakBase = $state.raw(start.buffers);
	let tweakValues = $state.raw<Record<string, number[]>>({});
	let uniformValues = $state.raw<Record<string, string>>({});
	/** The webcam only opens on a click, even when the browser already granted it to the site for another shader. */
	let webcamAllowed = $state(false);
	let webcamFailed = $state(false);

	const activeChannels = $derived(webcamAllowed ? channels : channels.map((channel) => (channel.type === 'webcam' ? { ...channel, type: null } : channel)));
	/** Only the canvas gets these, saving and drafts read `buffers`. */
	const drawnBuffers = $derived(withProbe(buffers, probe));
	const tweaks = $derived(findTweaks(tweakBase));
	const webcamBlocked = $derived(!webcamAllowed && channels.some((channel) => channel.type === 'webcam'));

	function currentShader(): EditableShader {
		return {
			buffers: buffersWithLatestCode(),
			channels,
			description: shaderState.description,
			language,
			name: shaderState.name.trim() || 'Untitled Shader',
			visiblity: shaderState.visiblity,
		};
	}

	/** Serialized last saved state, comparing against it means undoing an edit also clears the unsaved changes warning. */
	let savedShader = JSON.stringify(currentShader());

	function hasUnsavedChanges(): boolean {
		return !viewOnly && JSON.stringify(currentShader()) !== savedShader;
	}

	function buffersWithLatestCode(): ShaderBuffer[] {
		return withLatestBufferCode(buffers, activeBufferId, editorValue);
	}

	function applyBuffers(nextBuffers: ShaderBuffer[], nextActiveId = activeBufferId) {
		activeBufferId = nextActiveId;
		buffers = nextBuffers;
		editorValue = nextBuffers.find((buffer) => buffer.id === nextActiveId)?.code ?? '';
		if (probe && !nextBuffers.some(({ id }) => id === probe?.bufferId)) probe = null;
	}

	/** Applies a structural change to the buffers, then reruns once the canvas got the new list. */
	async function changeBuffers(next: { activeBufferId?: string; buffers: ShaderBuffer[] }) {
		applyBuffers(next.buffers, next.activeBufferId);
		await tick();
		shaderCanvas?.run();
	}

	/** The canvas is replaced, what the previous one reported goes with it. */
	function setLanguage(next: ShaderLanguage) {
		if (next === language) return;
		language = next;
		error = '';
		thumbnails = {};
		uniformValues = {};
	}

	async function switchApi(api: GraphicsApi) {
		const nextLanguage = api === 'webgpu' ? 'wgsl' : 'glsl';
		probe = null;
		let next = buffersWithLatestCode();
		if (nextLanguage !== language) {
			const current = next;
			next = shelved ?? starterBuffers(nextLanguage);
			shelf = { [language]: current };
			setLanguage(nextLanguage);
		}
		if (api !== 'webgpu' && graphicsApiOf('glsl', next) !== api) next = convertBuffers(next, api);
		await changeBuffers({ activeBufferId: next.some(({ id }) => id === activeBufferId) ? activeBufferId : 'image', buffers: next });
		/** The switch is replaced with the canvas it sits on, the keyboard focus would go back to the top of the page. */
		document.querySelector<HTMLInputElement>('input[name="graphics-api"]:checked')?.focus();
	}

	function openShader(shader: EditableShader) {
		setLanguage(shader.language);
		probe = null;
		shelf = {};
		shaderState.uploads = [];
		channels = shader.channels;
		shaderState.description = shader.description;
		shaderState.name = shader.name;
		shaderState.visiblity = shader.visiblity;
		void changeBuffers({ activeBufferId: 'image', buffers: shader.buffers });
		savedShader = JSON.stringify(currentShader());
	}

	const shelvedLanguage = $derived<ShaderLanguage>(language === 'glsl' ? 'wgsl' : 'glsl');
	const shelved = $derived(shelf[shelvedLanguage]);
	/** Only code someone wrote is worth a notice, not an untouched starter. */
	const shelvedApi = $derived(shelved && JSON.stringify(shelved) !== JSON.stringify(starterBuffers(shelvedLanguage)) ? graphicsApiOf(shelvedLanguage, shelved) : null);

	const initialShader = currentShader();

	/** Local storage doesn't exist during SSR, so the draft replaces the initial shader once mounted. */
	onMount(() => {
		const draft = viewOnly ? null : readShaderDraft(shaderState.currentShaderId);
		if (draft) {
			openShader(draft);
			draftRestored = true;
			return;
		}
		const shared = decodeTweaks(location.hash.slice(1), tweaks);
		if (Object.keys(shared).length > 0) setTweaks(shared);
	});

	function discardDraft() {
		if (!confirm('Discard this draft and its code?')) return;
		removeShaderDraft(shaderState.currentShaderId);
		openShader(initialShader);
		draftRestored = false;
	}

	function handleChannelChange(channel: ChannelEntry) {
		const previous = channels.find((entry) => entry.id === channel.id);
		if (previous?.storageKey && previous.storageKey !== channel.storageKey) {
			assetCleanupKeys = [...new Set([...assetCleanupKeys, previous.storageKey])];
		}
		channels = channels.map((entry) => (entry.id === channel.id ? channel : entry));

		const isActive = channel.type != null;
		if (language === 'glsl' && (previous?.type != null) !== isActive) {
			void changeBuffers({ buffers: applyChannelUniform(buffersWithLatestCode(), channel.id, isActive) });
		}
	}

	function allowWebcam() {
		webcamAllowed = true;
		webcamFailed = false;
	}

	function handleWebcamError() {
		webcamAllowed = false;
		webcamFailed = true;
	}

	function run() {
		buffers = buffersWithLatestCode();
		shaderCanvas?.run();
	}

	function switchTab(id: string) {
		applyBuffers(buffersWithLatestCode(), id);
	}

	function addBuffer(compute = false) {
		if (canAddUserBuffer(buffers)) void changeBuffers(addUserBuffer(buffersWithLatestCode(), language, compute));
	}

	function addCommon() {
		if (!buffers.some((buffer) => buffer.id === 'common')) void changeBuffers({ activeBufferId: 'common', buffers: addCommonBuffer(buffersWithLatestCode(), language) });
	}

	function renameBuffer(id: string, label: string) {
		buffers = buffers.map((buffer) => (buffer.id === id ? { ...buffer, label } : buffer));
	}

	function editBuffer(id: string, code: string) {
		buffers = withLatestBufferCode(buffers, id, code);
	}

	function removeBuffer(id: string) {
		const label = buffers.find((buffer) => buffer.id === id)?.label;
		if (id !== 'image' && confirm(`Remove "${label}" and its code? This can't be undone.`)) void changeBuffers(removeUserBuffer(buffersWithLatestCode(), activeBufferId, id));
	}

	function duplicateBuffer(id: string) {
		if (id !== 'image' && canAddUserBuffer(buffers)) void changeBuffers(duplicateUserBuffer(buffersWithLatestCode(), id));
	}

	const uniformCatalog = $derived(buildUniformCatalog(buffers, editorValue, language));
	const presentNames = $derived(new Set(parseUniforms(editorValue).map(({ name }) => name)));
	const commonNames = $derived(new Set(activeBufferId === 'common' ? [] : parseUniforms(findCommonCode(buffers)).map(({ name }) => name)));

	function toggleUniform(name: string, type: string) {
		editorValue = presentNames.has(name) ? removeUniformLine(editorValue, name) : addUniformLine(editorValue, name, type);
		run();
	}

	/** Colors in globals or `const` need a compile, the runtime keeps one in flight per buffer so a drag stays responsive. */
	function previewCode(bufferId: string, code: string) {
		preview(withLatestBufferCode(buffersWithLatestCode(), bufferId, code));
	}

	function preview(next: ShaderBuffer[]) {
		const drawn = withProbe(next, probe);
		if (!shaderCanvas?.hotUpdate(drawn)) shaderCanvas?.run(false, drawn);
	}

	/** Turning the eye on or off is a run that keeps the clock and the buffers. */
	function changeProbe(next: Probe | null) {
		probe = next;
		shaderCanvas?.run(false, withProbe(buffersWithLatestCode(), next));
	}

	/** Any edit made outside of the sliders gives them new numbers to start from. */
	function syncTweaks() {
		const current = buffersWithLatestCode();
		const expected = applyTweaks(tweakBase, tweaks, tweakValues);
		if (current.length === expected.length && current.every(({ code, id }, index) => id === expected[index].id && code === expected[index].code)) return;
		tweakBase = current;
		tweakValues = {};
	}

	function setTweaks(values: Record<string, number[]>) {
		tweakValues = values;
		const next = applyTweaks(tweakBase, tweaks, values);
		applyBuffers(next);
		preview(next);
	}

	function changeTweak(id: string, numbers: number[]) {
		syncTweaks();
		setTweaks({ ...tweakValues, [id]: numbers });
	}

	async function copyTweaksLink() {
		await navigator.clipboard.writeText(`${location.origin}${location.pathname}#${encodeTweaks(tweakValues)}`);
	}

	/**
	 * Literal-only edits (colors, numbers) hot-swap on the keystroke, structural ones compile after a short typing pause.
	 * Hot swaps still get a constant-folded rebuild once the edits settle.
	 */
	$effect(() => {
		void editorValue;
		const hot = untrack(() => shaderCanvas?.hotUpdate(withProbe(buffersWithLatestCode(), probe))) ?? false;
		const timer = window.setTimeout(() => {
			buffers = buffersWithLatestCode();
			syncTweaks();
			shaderCanvas?.run(false);
		}, hot ? 1000 : 250);
		return () => window.clearTimeout(timer);
	});

	/** Channels whose image or video only lives in this tab, listed as `CH0, CH1`. */
	function pendingChannels(): string {
		return listUnpersistedBinaryChannels(channels).map((id) => `CH${id}`).join(', ');
	}

	function confirmSaved(shader: EditableShader) {
		savedShader = JSON.stringify(shader);
		justSaved = true;
		window.setTimeout(() => (justSaved = false), 2000);
	}

	function saveDraftLocally(): boolean {
		const shader = currentShader();
		const saved = saveShaderDraft(shaderState.currentShaderId, shader);
		if (saved) confirmSaved(shader);
		return saved;
	}

	/** Runs a save or a fork with `activity` held, failures end up in an alert. */
	async function mutateRecord(activity: 'forking' | 'saving', failure: string, task: () => Promise<void>, sessionExpiredMessage?: () => string) {
		if (shaderState.activity) return;
		shaderState.activity = activity;
		try {
			await task();
		} catch (err) {
			if (err instanceof SessionExpiredError) {
				window.alert(sessionExpiredMessage?.() ?? err.message);
				return;
			}
			console.error(failure, err);
			window.alert(err instanceof Error ? err.message : failure);
		} finally {
			shaderState.activity = null;
		}
	}

	/** Serialization drops channels whose asset isn't uploaded yet, so saves and forks stop here instead of losing them. */
	function alertPendingChannels(): boolean {
		const pending = pendingChannels();
		if (pending) window.alert(`Upload channel assets before saving: ${pending}.`);
		return pending !== '';
	}

	async function saveProject(infoConfirmed = false) {
		if (!page.data.sessionUser) {
			const pending = pendingChannels();
			if (!saveDraftLocally()) window.alert('This browser refused to store the draft. Copy your code before leaving the page.');
			else if (pending) window.alert(`Draft saved without ${pending}, log in to keep uploaded images and videos.`);
			return;
		}
		if (alertPendingChannels()) return;
		if (!shaderState.currentShaderId && !infoConfirmed) {
			infoModal = 'save';
			return;
		}

		await mutateRecord(
			'saving',
			'Failed to save shader.',
			async () => {
				const shader = currentShader();
				const previousId = shaderState.currentShaderId;
				const response = await saveShaderRecord({ ...shader, cleanupKeys: assetCleanupKeys, shaderId: previousId });
				await throwIfAuthenticatedApiError(response, `Failed to save shader (HTTP ${response.status}).`);
				const recordId = await readShaderMutationId(response);
				if (!recordId) return;
				shaderState.currentShaderId = recordId;
				assetCleanupKeys = [];
				removeShaderDraft(previousId);
				draftRestored = false;
				confirmSaved(shader);
				/** Code typed during the request stays in this editor, the next save moves to the shader's page. */
				const path = getShaderPath(recordId);
				if (page.url.pathname !== path && !hasUnsavedChanges()) await goto(path, { replace: true });
			},
			() => (saveDraftLocally()
				? 'Session expired. You have been logged out. A local draft was saved so you can sign in again and retry.'
				: 'Session expired. You have been logged out. Log in again to continue.'),
		);
	}

	async function forkProject() {
		if (alertPendingChannels()) return;
		await mutateRecord('forking', 'Failed to fork shader.', async () => {
			const response = await forkShaderRecord({ ...currentShader(), forkOf: shaderState.currentShaderId });
			await throwIfAuthenticatedApiError(response, `Failed to fork shader (HTTP ${response.status}).`);
			const recordId = await readShaderMutationId(response);
			if (recordId) await goto(getShaderPath(recordId));
		});
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		/** A shader holding the mouse already took the key. */
		if (event.defaultPrevented) return;
		if ((event.ctrlKey || event.metaKey) && event.key === 's' && !viewOnly) {
			event.preventDefault();
			void saveProject();
		}
	}

	beforeNavigate(({ cancel, shallow }) => {
		if (!shallow && hasUnsavedChanges() && !confirm('You have unsaved changes. Leave anyway?')) cancel();
	});
</script>

<svelte:window onbeforeunload={(event) => hasUnsavedChanges() && event.preventDefault()} onkeydown={handleWindowKeydown} />

{#snippet notice(text: string, action: string, onclick: () => void)}
	<div class="flex shrink-0 items-center gap-3 border-b border-yellow-600/40 bg-yellow-950/40 px-3 py-1.5 text-xs leading-snug text-yellow-200">
		<span class="min-w-0 flex-1">{text}</span>
		<button {onclick} class="shrink-0 rounded border border-yellow-600/60 px-2 py-1 transition-colors hover:bg-yellow-600/20">{action}</button>
	</div>
{/snippet}

<div class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background font-sans text-foreground wide:flex-row">
	<div class="flex min-h-32 min-w-0 flex-1 flex-col">
		{#if draftRestored}
			{@render notice('Your local draft is back.', 'Discard draft', discardDraft)}
		{/if}
		{#if shelvedApi}
			{const { label } = $derived(GRAPHICS_APIS[shelvedApi])}
			{@render notice(`Your ${label} code is kept until you leave this page. Only the ${GRAPHICS_APIS[graphicsApiOf(language, buffers)].label} version is saved.`, `Back to ${label}`, () => switchApi(shelvedApi))}
		{/if}
		{#if webcamBlocked}
			{@render notice(webcamFailed ? 'The webcam is blocked or missing, check the permission in your browser.' : 'This shader uses your webcam. The image stays in your browser.', webcamFailed ? 'Try again' : 'Turn on webcam', allowWebcam)}
		{/if}
		<div class="relative flex min-h-0 flex-1 flex-col">
			<div class="min-h-0 flex-1">
				{#key language}
					<ShaderCanvas
						bind:this={shaderCanvas}
						buffers={drawnBuffers}
						probe={drawnBuffers === buffers && !error ? null : probe}
						onProbeStop={() => changeProbe(null)}
						channels={activeChannels}
						bind:error
						bind:uniformValues
						bind:thumbnails
						isSavingLocally={!viewOnly && !page.data.sessionUser}
						{language}
						onApiChange={switchApi}
						onOpenInfo={() => (infoModal = 'edit')}
						onWebcamError={handleWebcamError}
						{viewOnly}
						{authorId}
						{authorName}
						onFork={forkProject}
					/>
				{/key}
			</div>
			<!-- Authors keep it without any slider, its help says how to get one. -->
			{#if tweaks.length > 0 || !viewOnly}
				<TweaksPanel
					{language}
					onChange={changeTweak}
					onCopyLink={viewOnly && tweakBase === start.buffers ? copyTweaksLink : undefined}
					onReset={() => setTweaks({})}
					{tweaks}
					values={tweakValues}
					{viewOnly}
				/>
			{/if}
		</div>
	</div>

	<EditorPanel
		bind:value={editorValue}
		errors={error}
		{language}
		onBufferEdit={editBuffer}
		onPreview={previewCode}
		onRun={run}
		{probe}
		onProbeChange={changeProbe}
		onProbeMove={(next) => (probe = next)}
		uniforms={uniformCatalog}
		{uniformValues}
		{commonNames}
		{presentNames}
		onToggleUniform={toggleUniform}
		bind:panelOpen
		{buffers}
		{activeBufferId}
		{thumbnails}
		{channels}
		onAllowWebcam={allowWebcam}
		onChannelChange={handleChannelChange}
		onTabChange={switchTab}
		onAddBuffer={addBuffer}
		onAddCommon={addCommon}
		onRemoveBuffer={removeBuffer}
		onRenameBuffer={renameBuffer}
		onDuplicateBuffer={duplicateBuffer}
		onSave={() => saveProject()}
		{justSaved}
		{viewOnly}
		{webcamAllowed}
	/>
</div>

<ShaderInfoModal
	open={infoModal !== null}
	onClose={() => (infoModal = null)}
	onSave={infoModal === 'save' ? () => saveProject(true) : undefined}
	readonly={viewOnly}
/>
