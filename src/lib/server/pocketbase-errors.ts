import { error } from '@sveltejs/kit';
import { ClientResponseError } from 'pocketbase';

/** False for outages and timeouts, which the SDK also throws as `ClientResponseError`, with a status of 0 or 5xx. */
export function hasStatus(err: unknown, ...statuses: number[]): boolean {
	return err instanceof ClientResponseError && statuses.includes(err.status);
}

export function failUnavailable(err: unknown): never {
	console.error('PocketBase did not answer:', err);
	error(503, 'The database is not answering, try again in a moment.');
}

/** `catch` handler for a single record, only a real 404 says it is missing. */
export function failRecordLoad(notFoundMessage: string): (err: unknown) => never {
	return (err) => (hasStatus(err, 404) ? error(404, notFoundMessage) : failUnavailable(err));
}
