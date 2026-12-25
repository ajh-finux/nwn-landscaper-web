// SPDX-License-Identifier: MIT
// One authoritative operation at a time, with immutable settled gesture snapshots.
export class PalisadeAutoApply {
    constructor(callbacks) {
        this.callbacks = callbacks;
        this.reset();
    }
    reset() {
        this.queue = [];
        this.flight = null;
        this.failure = '';
        this.building = null;
    }
    get awaiting() {
        return !!(this.flight || this.building) && !this.failure;
    }
    get hasWork() {
        return !!this.flight || this.queue.length > 0;
    }
    enqueue(intent, loadedSignature) {
        const previous = this.queue.at(-1)?.signature ?? this.flight?.intent.signature ?? loadedSignature;
        if (intent.signature === previous) return false;
        this.queue.push(intent);
        this.advance();
        return true;
    }
    pause(message) {
        this.failure = message;
        this.callbacks.error(message);
        this.callbacks.state();
    }
    advance() {
        if (this.flight || this.building || this.failure || !this.queue.length) return;
        const intent = this.queue[0];
        const ticket = this.building = {};
        const build = () => {
            if (this.building !== ticket) return;
            this.building = null;
            try {
                const blocked = this.callbacks.blocked(intent);
                if (blocked) throw new Error(blocked);
                const command = this.callbacks.build(intent);
                this.queue.shift();
                this.flight = { intent, command, acknowledged: false, unchanged: false };
                void this.send(this.flight);
            } catch (err) {
                this.pause(err.message);
            }
        };
        try {
            const wait = this.callbacks.beforeBuild?.();
            if (wait?.then) wait.then(build, err => {
                if (this.building === ticket) {
                    this.building = null;
                    this.pause(err.message);
                }
            });
            else build();
        } catch (err) {
            this.building = null;
            this.pause(err.message);
        }
    }
    async send(flight) {
        this.callbacks.state();
        try {
            const receipt = await this.callbacks.submit(flight.command);
            if (this.flight !== flight) return;
            flight.acknowledged = true;
            flight.unchanged = receipt?.result?.changed === false || receipt?.changed === false;
            this.observe();
        } catch (err) {
            if (this.flight === flight) this.pause(err.message);
        }
    }
    observe() {
        const flight = this.flight;
        if (!flight?.acknowledged) return;
        const { base, version } = flight.command.curve;
        const observed = this.callbacks.version(flight.intent);
        const expected = flight.unchanged ? base : version;
        if (observed === expected) {
            this.flight = null;
            this.failure = '';
            this.callbacks.applied(flight.intent, expected);
            this.callbacks.state();
            this.advance();
        } else if (!flight.unchanged && observed === base) {
            // The guest may see a receipt before the patch. Never submit a
            // second command against the old base, or overwrite a newer draft.
            const blocked = this.callbacks.blocked(flight.intent);
            if (blocked && !this.failure) this.pause(blocked);
            else if (!this.failure) this.callbacks.state();
        } else if (!this.failure) this.pause('This palisade changed. Reopen it before applying more edits.');
    }
    retry() {
        if (!this.failure) return;
        const flight = this.flight;
        const intent = flight?.intent ?? this.queue[0];
        if (!intent) return;
        const blocked = this.callbacks.blocked(intent);
        if (blocked) return this.pause(blocked);
        if (flight) {
            const { base, version } = flight.command.curve;
            const observed = this.callbacks.version(intent);
            if (observed !== base && observed !== version)
                return this.pause('This palisade changed. Reopen it before applying more edits.');
        }
        this.failure = '';
        if (!flight) this.advance();
        else if (flight.acknowledged) this.observe();
        // A lost receipt is ambiguous. Retry the identical operation, not a
        // freshly generated version, even if more local gestures are queued.
        else void this.send(flight);
    }
}
