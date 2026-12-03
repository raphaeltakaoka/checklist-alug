import { isValidLocation } from '$lib/inspectionLocation.js';
import { isItemCategory, partCategory, partStateEntries } from '$lib/inspection.js';
import { INSPECTION_ACCESSORIES, INTERIOR_PRESENCE_ITEMS } from '$lib/inspectionAccessories.js';

/** Validation shared by step links, Continue, and final submission. */
export function inspectionErrors(report, throughStep = 1) {
	const errors = {};
	const requiresClient = report.inspectionType !== 'Interno';
	if (!/^[A-Z0-9]{7}$/.test(report.licensePlate || ''))
		errors.licensePlate = 'Informe os 7 caracteres da placa.';
	else if (!report.carId)
		errors.licensePlate = 'Selecione um veículo cadastrado nos resultados da busca.';
	if (requiresClient) {
		if (!report.clientName?.trim() || report.clientName.length > 200)
			errors.clientName = 'Informe o nome do cliente (até 200 caracteres).';
		if (!report.contactId)
			errors.clientName = 'Selecione um contato cadastrado nos resultados da busca.';
	}
	if (!report.inspectorName?.trim() || report.inspectorName.length > 120)
		errors.inspectorName = 'Informe o nome do inspetor (até 120 caracteres).';
	if (
		!report.inspectionDateTime ||
		Number.isNaN(new Date(report.inspectionDateTime).getTime())
	)
		errors.inspectionDateTime = 'Informe uma data e hora válidas.';
	if (throughStep >= 2 && !String(report.mileage || '').replace(/\D/g, ''))
		errors.mileage = 'Informe a quilometragem do veículo.';
	if (throughStep >= 2 && report.inspectionType === 'Entrega') {
		for (const field of Object.keys(INTERIOR_PRESENCE_ITEMS)) {
			if (typeof report[field] !== 'boolean') errors[field] = 'Selecione Sim ou Não.';
		}
		for (const id of Object.keys(INSPECTION_ACCESSORIES)) {
			const status = report.accessoryStates?.[id];
			if (!status || status === 'unverified') errors[id] = 'Selecione Sim ou Não.';
		}
	}
	if (throughStep >= 3) {
		if (partStateEntries(report.partStates).some(([key, part]) =>
			isItemCategory(partCategory(key)) && (typeof part.name !== 'string' || !part.name.trim() || part.name.length > 100)))
			errors.partStates = 'Informe o nome de cada item (até 100 caracteres).';
		const states = partStateEntries(report.partStates).map(([, state]) => state);
		if (
			states.some((part) => (part.photos?.length || 0) > 6) ||
			states.reduce((sum, part) => sum + (part.photos?.length || 0), 0) > 24
		)
			errors.partStates = 'Use até 6 fotos por peça e 24 fotos por vistoria.';
		if (states.some((part) => (part.comments?.length || 0) > 1000))
			errors.partStates = 'Use até 1.000 caracteres por descrição de dano.';
	}
	if (throughStep >= 4) {
		if (!isValidLocation(report.location))
			errors.location = 'Obtenha a localização atual antes de concluir.';
	}
	if (throughStep >= 4 && requiresClient) {
		if (!report.clientSignatureName?.trim() || report.clientSignatureName.length > 200)
			errors.clientSignatureName = 'Informe o nome de quem assina (até 200 caracteres).';
		if (!report.clientLicensePhoto)
			errors.clientLicensePhoto = 'Adicione uma foto da CNH do cliente.';
		if (!report.clientSignature)
			errors.clientSignature = 'Peça ao cliente para assinar antes de concluir.';
		else if (report.clientSignatureConfirmed !== true)
			errors.clientSignatureConfirmed = 'Toque em OK para confirmar a assinatura antes de concluir.';
	}
	return errors;
}

/** Suggest once; a deliberately cleared or edited name remains independent. */
export function suggestSignatureName(report) {
	if (!report.signatureNameInitialized) {
		report.clientSignatureName = report.clientSignatureName || report.clientName || '';
		report.signatureNameInitialized = true;
	}
}

export function firstErrorStep(errors) {
	if (
		['licensePlate', 'clientName', 'inspectorName', 'inspectionDateTime'].some(
			(key) => errors[key]
		)
	)
		return 1;
	if (errors.mileage || Object.keys(errors).some(field =>
		Object.hasOwn(INTERIOR_PRESENCE_ITEMS, field) || Object.hasOwn(INSPECTION_ACCESSORIES, field)
	)) return 2;
	if (errors.partStates) return 3;
	return 4;
}

/** Serializes writes and seals the writer before completing an inspection. */
export function createInspectionWriter(save, onState = () => {}, delay = 800) {
	let tail = Promise.resolve();
	let timer;
	let sealed = false;
	let disposed = false;
	let version = 0;
	const state = (value, error = null) => {
		if (!disposed) onState(value, error);
	};
	function enqueue(report) {
		const current = ++version;
		state('saving');
		const write = tail.catch(() => {}).then(() => save(report));
		tail = write;
		write.then(
			() => {
				if (current === version) state('saved');
			},
			(error) => {
				if (current === version) state('error', error);
			}
		);
		return write;
	}
	return {
		schedule(snapshot) {
			if (sealed || disposed) return;
			clearTimeout(timer);
			version++;
			state('unsaved');
			timer = setTimeout(() => {
				if (!sealed && !disposed) {
					const report = snapshot();
					if (report) enqueue(report).catch(() => {});
				}
			}, delay);
		},
		cancelScheduled() {
			clearTimeout(timer);
			version++;
		},
		flush(report) {
			clearTimeout(timer);
			if (sealed || disposed) return tail;
			return enqueue(report);
		},
		async complete(report) {
			if (sealed || disposed)
				throw new Error('Esta vistoria já está sendo concluída.');
			sealed = true;
			clearTimeout(timer);
			try {
				await enqueue(report);
			} catch (error) {
				sealed = false;
				throw error;
			}
		},
		dispose() {
			disposed = true;
			clearTimeout(timer);
		}
	};
}
