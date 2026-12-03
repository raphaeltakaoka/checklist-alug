import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createInspectionWriter,
	firstErrorStep,
	inspectionErrors
} from './inspectionForm.js';
import { INSPECTION_ACCESSORIES } from './inspectionAccessories.js';

const report = {
	schemaVersion: 5,
	location: { latitude: -23.55052, longitude: -46.633308, accuracy: 12, capturedAt: '2026-11-06T12:00:00.000Z' },
	licensePlate: 'ABC1D23',
	carId: 'car-id',
	clientName: 'Cliente Teste',
	contactId: 'contact-test',
	clientSignatureName: 'Cliente Teste',
	inspectorName: 'Inspetor Teste',
	inspectionDateTime: '2026-09-02T10:00',
	mileage: '42.000',
	partStates: {},
	clientLicensePhoto: new Blob(['photo']),
	clientSignature: 'signature',
	clientSignatureConfirmed: true
};
const accessoryIds = Object.keys(INSPECTION_ACCESSORIES);
const delivery = {
	...report,
	inspectionType: 'Entrega',
	hasDocument: true,
	hasChildSeat: false,
	hasEToll: false,
	accessoryStates: Object.fromEntries(accessoryIds.map(id => [id, 'not-equipped']))
};
const deferred = () => {
	let resolve;
	let reject;
	const promise = new Promise((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
};

afterEach(() => vi.useRealTimers());

describe('inspection navigation validation', () => {
	it('requires the vehicle and location for an internal inspection without client details', () => {
		const internal = {
			...report,
			inspectionType: 'Interno',
			clientName: '',
			contactId: null,
			clientSignatureName: '',
			clientLicensePhoto: null,
			clientSignature: null,
			clientSignatureConfirmed: false
		};
		expect(inspectionErrors(internal, 4)).toEqual({});
		expect(inspectionErrors({ ...internal, carId: null, location: null }, 4))
			.toEqual({ licensePlate: expect.any(String), location: expect.any(String) });
	});
	it('allows location-free drafts but requires a valid location at conclusion', () => {
		const draft = { ...report, location: null };
		expect(inspectionErrors(draft, 3)).toEqual({});
		expect(firstErrorStep(inspectionErrors(draft, 4))).toBe(4);
		expect(inspectionErrors(draft, 4).location).toBeTruthy();
	});
	it('requires a registered vehicle even when a complete plate was typed', () => {
		const errors = inspectionErrors({ ...report, carId: null }, 1);
		expect(errors.licensePlate).toContain('Selecione um veículo');
		expect(firstErrorStep(errors)).toBe(1);
	});
	it('checks all preceding steps when jumping forward', () => {
		const missingMileage = { ...report, mileage: '' };
		expect(inspectionErrors(missingMileage, 1)).toEqual({});
		expect(firstErrorStep(inspectionErrors(missingMileage, 3))).toBe(2);
		expect(
			firstErrorStep(
				inspectionErrors({ ...missingMileage, licensePlate: 'ABC' }, 4)
			)
		).toBe(1);
	});
	it('requires all three presence answers to leave the delivery interior, and accepts No', () => {
		const draft = { ...delivery, hasDocument: null, hasChildSeat: null, hasEToll: null };
		expect(inspectionErrors(draft, 1)).toEqual({});
		const errors = inspectionErrors(draft, 2);
		expect(Object.keys(errors)).toEqual(['hasDocument', 'hasChildSeat', 'hasEToll']);
		expect(firstErrorStep(errors)).toBe(2);
		expect(firstErrorStep(inspectionErrors(draft, 4))).toBe(2);
		expect(inspectionErrors(delivery, 4)).toEqual({});
	});
	it('requires the seven accessory answers before leaving the delivery interior', () => {
		const draft = { ...delivery, accessoryStates: {} };
		expect(inspectionErrors(draft, 1)).toEqual({});
		expect(Object.keys(inspectionErrors(draft, 2))).toEqual(accessoryIds);
		expect(firstErrorStep(inspectionErrors(draft, 4))).toBe(2);
	});
	it.each(accessoryIds)('requires presence for %s only when the vehicle has the item', id => {
		const draft = { ...delivery, accessoryStates: { ...delivery.accessoryStates, [id]: 'unverified' } };
		expect(Object.keys(inspectionErrors(draft, 2))).toEqual([id]);
		for (const status of ['not-equipped', 'present', 'missing']) {
			draft.accessoryStates[id] = status;
			expect(inspectionErrors(draft, 4)).toEqual({});
		}
	});
	it.each(['Devolução', 'Interno'])('allows unanswered presence items for %s', inspectionType => {
		expect(inspectionErrors({
			...report, inspectionType, hasDocument: null, hasChildSeat: null, hasEToll: null,
			accessoryStates: { spareTire: 'unverified' }
		}, 2)).toEqual({});
	});
	it('requires the CNH and a confirmed signature only at completion', () => {
		const unsigned = {
			...report,
			clientLicensePhoto: null,
			clientSignature: null
		};
		expect(inspectionErrors(unsigned, 3)).toEqual({});
		expect(Object.keys(inspectionErrors(unsigned, 4))).toEqual([
			'clientLicensePhoto',
			'clientSignature'
		]);
		const unconfirmed = { ...report, clientSignatureConfirmed: false };
		expect(inspectionErrors(unconfirmed, 3)).toEqual({});
		expect(inspectionErrors(unconfirmed, 4)).toEqual({ clientSignatureConfirmed: expect.any(String) });
		expect(inspectionErrors(report, 4)).toEqual({});
	});
	it('checks individual and total photo limits without requiring damage photos', () => {
		expect(
			inspectionErrors(
				{ ...report, partStates: { hood: { photos: Array(7) } } },
				4
			).partStates
		).toBeTruthy();
		const parts = Object.fromEntries(
			['a', 'b', 'c', 'd', 'e'].map((key) => [key, { photos: Array(5) }])
		);
		expect(
			inspectionErrors({ ...report, partStates: parts }, 4).partStates
		).toBeTruthy();
		delete parts.e;
		expect(inspectionErrors({ ...report, partStates: parts }, 4)).toEqual({});
	});
});

describe('inspection writer', () => {
	it('finishes an in-flight draft before completion and cancels pending autosave', async () => {
		vi.useFakeTimers();
		const first = deferred();
		const writes = [];
		const save = vi.fn(async (value) => {
			if (value.version === 1) await first.promise;
			writes.push(value);
		});
		const writer = createInspectionWriter(save);
		const draft = writer.flush({ status: 'draft', version: 1 });
		await Promise.resolve();
		writer.schedule(() => ({ status: 'draft', version: 2 }));
		const completion = writer.complete({ status: 'completed', version: 3 });
		writer.schedule(() => ({ status: 'draft', version: 4 }));
		await vi.advanceTimersByTimeAsync(1000);
		expect(writes).toHaveLength(0);
		first.resolve();
		await Promise.all([draft, completion]);
		await vi.runAllTimersAsync();
		expect(writes.map((value) => value.status)).toEqual(['draft', 'completed']);
		expect(writes.at(-1).version).toBe(3);
	});
	it('reports failed saves and allows a successful retry', async () => {
		const states = [];
		const save = vi
			.fn()
			.mockRejectedValueOnce(new Error('Storage full'))
			.mockResolvedValue(undefined);
		const writer = createInspectionWriter(save, (state) => states.push(state));
		await expect(writer.flush(report)).rejects.toThrow('Storage full');
		expect(states.at(-1)).toBe('error');
		await writer.flush(report);
		expect(states.at(-1)).toBe('saved');
	});
	it('allows correction after completion fails, but prevents duplicate completion', async () => {
		const save = vi
			.fn()
			.mockRejectedValueOnce(new Error('Storage full'))
			.mockResolvedValue(undefined);
		const writer = createInspectionWriter(save);
		await expect(writer.complete({ status: 'completed' })).rejects.toThrow();
		await writer.flush({ status: 'draft' });
		await writer.complete({ status: 'completed' });
		await expect(writer.complete({ status: 'completed' })).rejects.toThrow();
		expect(save).toHaveBeenCalledTimes(3);
	});
	it('cancels autosave when required draft fields are cleared', async () => {
		vi.useFakeTimers();
		const save = vi.fn();
		const writer = createInspectionWriter(save);
		writer.schedule(() => report);
		writer.cancelScheduled();
		await vi.runAllTimersAsync();
		expect(save).not.toHaveBeenCalled();
	});

	it('does not run a delayed autosave after disposal', async () => {
		vi.useFakeTimers();
		const save = vi.fn();
		const writer = createInspectionWriter(save);
		writer.schedule(() => report);
		writer.dispose();
		await vi.runAllTimersAsync();
		expect(save).not.toHaveBeenCalled();
	});
});
