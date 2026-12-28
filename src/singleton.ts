
import { Node } from "node-red"


/**
 * config node of type "serial-port" (provided by node-red-node-serialport)
 */
export interface SerialPortNode extends Node {
    serialport: string
    serialbaud: number
    databits: number
    parity: string
    stopbits: number

    singleton?: SerialSingleton
}


/**
 * One instance per serial port (stored in the serial-port config node).
 *
 * Makes sure only one read node at a time uses the port,
 * all other requests get queued and run one after another.
 * This also allows multiple read nodes with different board numbers
 * on the same RS485 bus.
 */
export class SerialSingleton {
    private queue: Promise<unknown> = Promise.resolve();
    private pending: number = 0;

    get inUse(): boolean {
        return this.pending > 0;
    }

    run<T>(task: () => Promise<T>): Promise<T> {
        this.pending++;

        const result = this.queue
            .then(() => task())
            .finally(() => this.pending--);

        // a failed task must not block the following ones
        this.queue = result.catch(() => undefined);

        return result;
    }
}
