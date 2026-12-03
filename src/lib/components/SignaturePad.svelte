<script>
	import { tick, untrack } from 'svelte';

	let { signature = $bindable(), confirmed = $bindable(false), error = '' } = $props();
	const id = $props.id();
	const errorId = `${id}-signature-error`;

	let canvas;
	let ctx;
	let drawing = false;
	let lastX = 0;
	let lastY = 0;

	function attachCanvas(element) {
		canvas = element;
		ctx = element.getContext('2d');
		untrack(setupCanvas);
		const resizeObserver = new ResizeObserver(setupCanvas);
		resizeObserver.observe(element);
		return () => {
			resizeObserver.disconnect();
			canvas = null;
			drawing = false;
		};
	}

	function setupCanvas() {
		if (!canvas) return;

		// Back up the current signature if any
		const tempImage = signature;

		// Make it high-DPI friendly
		const rect = canvas.getBoundingClientRect();
		const ratio = Math.max(1, window.devicePixelRatio || 1);
		canvas.width = Math.round(rect.width * ratio);
		canvas.height = Math.round(rect.height * ratio);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

		ctx.strokeStyle = '#263d2e';
		ctx.lineWidth = 3;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';

		// Restore if there was a signature
		if (tempImage) {
			const img = new Image();
			img.onload = () => {
				if (!canvas || signature !== tempImage) return;
				ctx.drawImage(img, 0, 0, rect.width, rect.height);
			};
			img.src = tempImage;
		}
	}

	function getCoordinates(e) {
		const rect = canvas.getBoundingClientRect();
		return {
			x: e.clientX - rect.left,
			y: e.clientY - rect.top
		};
	}

	function startDrawing(e) {
		if (e.button !== undefined && e.button !== 0) return;
		canvas.setPointerCapture?.(e.pointerId);
		drawing = true;
		const coords = getCoordinates(e);
		lastX = coords.x;
		lastY = coords.y;

		// Draw a point immediately
		ctx.beginPath();
		ctx.arc(lastX, lastY, ctx.lineWidth / 2, 0, Math.PI * 2);
		ctx.fillStyle = ctx.strokeStyle;
		ctx.fill();
	}

	function draw(e) {
		if (!drawing) return;
		if (e.cancelable) e.preventDefault();
		const coords = getCoordinates(e);

		ctx.beginPath();
		ctx.moveTo(lastX, lastY);
		ctx.lineTo(coords.x, coords.y);
		ctx.stroke();

		lastX = coords.x;
		lastY = coords.y;
	}

	function stopDrawing(e) {
		if (!drawing) return;
		drawing = false;
		if (e?.pointerId != null && canvas.hasPointerCapture?.(e.pointerId)) {
			canvas.releasePointerCapture(e.pointerId);
		}
		// Update signature binding with base64 representation
		signature = canvas.toDataURL('image/png');
	}

	async function redoSignature() {
		drawing = false;
		if (canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
		signature = null;
		confirmed = false;
		await tick();
		canvas?.focus();
	}

	function confirmSignature() {
		stopDrawing();
		confirmed = true;
	}
</script>

<div class="field">
	<div
		class="relative w-full h-[200px] bg-white border border-slate-300 rounded-lg overflow-hidden"
	>
		{#if confirmed}
			<img src={signature} alt="Assinatura do cliente confirmada" class="w-full h-full" draggable="false" />
		{:else}
			<canvas
				{@attach attachCanvas}
				onpointerdown={startDrawing}
				onpointermove={draw}
				onpointerup={stopDrawing}
				onpointercancel={stopDrawing}
				class="w-full h-full cursor-crosshair touch-none"
				tabindex="0"
				aria-label="Área para assinatura do cliente com dedo, caneta ou mouse"
				aria-invalid={!!error && !signature}
				aria-describedby={error && !signature ? errorId : undefined}
			></canvas>
			{#if !signature}
				<div class="absolute inset-0 flex items-center justify-center pointer-events-none text-sm text-slate-500">
					Assine aqui com o dedo ou mouse
				</div>
			{/if}
		{/if}
	</div>
	{#if signature}
		<div class="flex items-center justify-end gap-2.5">
			<button type="button" class="text-action" onclick={redoSignature}>Refazer</button>
			{#if !confirmed}
				<button
					type="button"
					class="btn primary"
					data-invalid={!!error}
					aria-describedby={error ? errorId : undefined}
					onclick={confirmSignature}
				>OK</button>
			{/if}
		</div>
	{:else}
		<span class="muted" role="status">Aguardando assinatura</span>
	{/if}
	{#if error}
		<span class="field-error" id={errorId}>{error}</span>
	{/if}
</div>
