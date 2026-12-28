import { dev } from '$app/env';
import { type Cookies, error } from '@sveltejs/kit';
import { getTokenPayload } from 'pocketbase';
import type { TypedPocketBase, UsersResponse } from '#lib/pocketbase-types.js';
import { createPocketBase } from '#lib/server/pocketbase.js';
import { failUnavailable, hasStatus } from '#lib/server/pocketbase-errors.js';

const COOKIE_NAME = 'shayders_auth';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/** The visitor's session for one request: an `HttpOnly` cookie holding a PocketBase token that page scripts never see. */
export class Session {
	/**
	 * Carries the cookie's token without checking it. PocketBase treats an invalid token as an anonymous visitor,
	 * so its API rules hold and reads don't wait for a refresh.
	 */
	readonly pb: TypedPocketBase = createPocketBase();
	readonly #cookies: Cookies;
	#user?: Promise<UsersResponse | null>;

	constructor(cookies: Cookies) {
		this.#cookies = cookies;
		this.pb.authStore.save(cookies.get(COOKIE_NAME) ?? '');
	}

	/** The user PocketBase vouches for, checked once per request. */
	user(): Promise<UsersResponse | null> {
		return (this.#user ??= this.#refresh());
	}

	/** The verified user when they are `userId`. The unverified token only spares everyone else a request, it grants nothing. */
	async owner(userId: string): Promise<UsersResponse | null> {
		return getTokenPayload(this.pb.authStore.token).id === userId ? this.user() : null;
	}

	async require(): Promise<UsersResponse> {
		return (await this.user()) ?? error(401, 'Session expired. Log in again to continue.');
	}

	start(token: string): void {
		this.#cookies.set(COOKIE_NAME, token, { httpOnly: true, maxAge: COOKIE_MAX_AGE_SECONDS, path: '/', sameSite: 'lax', secure: !dev });
	}

	/** The user, with a cookie good for another 30 days. For page loads only: a slow API response would bring the cookie back after a logout. */
	async renew(): Promise<UsersResponse | null> {
		const user = await this.user();
		if (user) this.start(this.pb.authStore.token);
		return user;
	}

	end(): void {
		this.pb.authStore.clear();
		this.#cookies.delete(COOKIE_NAME, { path: '/' });
	}

	async #refresh(): Promise<UsersResponse | null> {
		if (!this.pb.authStore.token) return null;

		const auth = await this.pb.collection('users').authRefresh<UsersResponse>().catch((err: unknown) => {
			/** Only a refusal ends the session, it survives an outage. */
			if (!hasStatus(err, 401, 403)) failUnavailable(err);
			this.end();
			return null;
		});
		return auth && auth.record;
	}
}
