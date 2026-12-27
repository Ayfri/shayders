/** Lets `size` tasks run at once, the others wait their turn. */
export class SlotPool {
	private active = 0;
	private readonly waiting: (() => void)[] = [];

	public constructor(private readonly size: number) {}

	public async acquire(): Promise<void> {
		if (this.active < this.size) {
			this.active += 1;
			return;
		}
		const { promise, resolve } = Promise.withResolvers<void>();
		this.waiting.push(resolve);
		await promise;
	}

	public release(): void {
		const next = this.waiting.shift();
		if (next) next();
		else this.active -= 1;
	}
}
