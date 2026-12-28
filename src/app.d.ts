// See https://svelte.dev/docs/kit/types#app.d.ts for information about these interfaces.
/// <reference types="@cloudflare/workers-types" />

import type { AuthUser } from '#features/auth/auth-shared.js';
import type { Session } from '#features/auth/server/session.js';

declare global {
	namespace App {
		interface Locals {
			session: Session;
		}

		interface PageData {
			/** From the root layout, `null` for a visitor. */
			sessionUser: AuthUser | null;
		}
	}

	/** Bindings from wrangler.toml, read through `import { env } from 'cloudflare:workers'`. */
	namespace Cloudflare {
		interface Env {
			ASSETS_STORAGE: R2Bucket;
		}
	}
}

export {};
