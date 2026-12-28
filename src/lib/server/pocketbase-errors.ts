import { error } from '@sveltejs/kit';
import { ClientResponseError } from 'pocketbase';

const FIELD_LABELS: Record<string, string> = { avatar: 'Avatar', email: 'Email', name: 'Username', oldPassword: 'Current password', password: 'Password', passwordConfirm: 'Password confirmation' };

/** False for outages and timeouts, which the SDK also throws as `ClientResponseError`, with a status of 0 or 5xx. */
export function hasStatus(err: unknown, ...statuses: number[]): boolean {
	return err instanceof ClientResponseError && statuses.includes(err.status);
}

/** PocketBase's own message is only "Failed to create record.", the reasons are in its per-field errors. */
export function describeFormError(err: unknown, fallback: string): string {
	const fields: Record<string, { code: string; message: string }> = err instanceof ClientResponseError ? (err.response.data ?? {}) : {};
	if (fields.token) return 'This link has expired or was already used, ask for a new one.';
	const reasons = Object.entries(fields).map(([field, { code, message }]) =>
		field === 'email' && code === 'validation_not_unique' ? 'This email already has an account.' : `${FIELD_LABELS[field] ?? field}: ${message}`,
	);
	return reasons.join(' ') || (err instanceof Error ? err.message : fallback);
}

export function failUnavailable(err: unknown): never {
	console.error('PocketBase did not answer:', err);
	error(503, 'The database is not answering, try again in a moment.');
}

/** `catch` handler for a single record, only a real 404 says it is missing. */
export function failRecordLoad(notFoundMessage: string): (err: unknown) => never {
	return (err) => (hasStatus(err, 404) ? error(404, notFoundMessage) : failUnavailable(err));
}
