<script lang="ts" module>
	const MOUSE_EASING = 0.06;
</script>

<script lang="ts">
	import { ShaderPreviewRenderer } from '#features/shaders/preview/preview-renderer.js';
	import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		buffers: ShaderBuffer[];
	}

	let { buffers }: Props = $props();

	/** Runs only while on screen, the pointer glow eases toward the cursor so entering the canvas never makes it jump. */
	function attachRenderer(canvas: HTMLCanvasElement) {
		const renderer = new ShaderPreviewRenderer(canvas, buffers, [], canvas.clientWidth, canvas.clientHeight);
		const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
		const mouse = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
		const target = { ...mouse };
		let frame = 0;

		const ease = () => {
			mouse.x += (target.x - mouse.x) * MOUSE_EASING;
			mouse.y += (target.y - mouse.y) * MOUSE_EASING;
			renderer.setMouse(mouse.x, mouse.y);
			frame = requestAnimationFrame(ease);
		};
		const setVisible = (visible: boolean) => {
			cancelAnimationFrame(frame);
			renderer.setHovered(visible);
			if (visible) ease();
		};
		const onPointerMove = (event: PointerEvent) => {
			const rect = canvas.getBoundingClientRect();
			target.x = event.clientX - rect.left;
			target.y = rect.height - (event.clientY - rect.top);
		};

		renderer.setMouse(mouse.x, mouse.y);
		const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting && !reducedMotion));
		observer.observe(canvas);
		/** Listens on window because content can sit above the canvas and swallow its pointer events. */
		addEventListener('pointermove', onPointerMove, { passive: true });
		return () => {
			observer.disconnect();
			removeEventListener('pointermove', onPointerMove);
			cancelAnimationFrame(frame);
			renderer.destroy();
		};
	}
</script>

<canvas {@attach attachRenderer} aria-hidden="true" class="block h-full w-full"></canvas>
