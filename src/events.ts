export type GuardEventName = "warn" | "block" | "loop" | "settle" | "error";
export interface GuardEvent<T = unknown> {
	type: GuardEventName;
	at: number;
	data: T;
}
export type GuardListener = (event: GuardEvent) => void;
export class GuardEvents {
	private listeners = new Map<GuardEventName, Set<GuardListener>>();
	on(type: GuardEventName, listener: GuardListener): () => void {
		const set = this.listeners.get(type) ?? new Set<GuardListener>();
		set.add(listener);
		this.listeners.set(type, set);
		return () => set.delete(listener);
	}
	emit<T>(type: GuardEventName, data: T): void {
		const event: GuardEvent<T> = { type, at: Date.now(), data };
		for (const listener of this.listeners.get(type) ?? []) {
			try {
				listener(event);
			} catch {
				/* events cannot break enforcement */
			}
		}
	}
}
