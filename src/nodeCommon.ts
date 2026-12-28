import { Node, NodeAPI, NodeDef } from "node-red";
import { DalyBms, DalyBmsOptions } from "./dalybms";
import { SerialPortNode, SerialSingleton } from "./singleton";
import { DEFAULT_BOARD, DEFAULT_RETRIES, DEFAULT_TIMEOUT } from "./constants";


export interface ReadNodeConfig extends NodeDef {
    serial: string
    board: string
    timeout: string
    retries: string
    extended?: boolean
}


function toInt(value: string | number | undefined, fallback: number): number {
    const n = parseInt(String(value));
    return Number.isNaN(n) ? fallback : n;
}


/**
 * registers a node which reads something from the BMS on every input message
 * and sends the result as msg.payload
 *
 * @param read what to read
 * @param summary status text after a successful read
 */
export function registerReadNode<T>(
        RED: NodeAPI,
        type: string,
        read: (bms: DalyBms) => Promise<T>,
        summary: (data: T) => string) {

    RED.nodes.registerType(type, function (this: Node, config: ReadNodeConfig) {
        RED.nodes.createNode(this, config);

        const serial = RED.nodes.getNode(config.serial) as SerialPortNode | null;
        if (!serial) {
            this.status({ fill: "red", shape: "ring", text: "no serial port configured" });
            return;
        }
        if (!serial.singleton) {
            serial.singleton = new SerialSingleton();
        }
        const singleton = serial.singleton;

        const options: DalyBmsOptions = {
            path: serial.serialport,
            baudRate: toInt(serial.serialbaud, 9600),
            dataBits: toInt(serial.databits, 8) as DalyBmsOptions["dataBits"],
            parity: (serial.parity || "none") as DalyBmsOptions["parity"],
            stopBits: toInt(serial.stopbits, 1) as DalyBmsOptions["stopBits"],
            board: toInt(config.board, DEFAULT_BOARD),
            timeout: toInt(config.timeout, DEFAULT_TIMEOUT),
            retries: toInt(config.retries, DEFAULT_RETRIES),
            extended: config.extended ?? true,
        };

        this.on("input", (msg, send, done) => {
            if (singleton.inUse) {
                this.status({ fill: "yellow", shape: "ring", text: "waiting" });
            }

            singleton.run(async () => {
                const bms = new DalyBms(options);
                bms.setCallbacks(
                    text => this.status({ fill: "blue", shape: "dot", text: text }),
                    err => this.status({ fill: "red", shape: "dot", text: String(err) })
                );

                try {
                    return await read(bms);
                }
                finally {
                    // the port must be closed before the next node is allowed to open it
                    await bms.close().catch(() => undefined);
                }
            })
            .then(data => {
                this.status({ fill: "green", shape: "dot", text: summary(data) });

                msg.payload = data;
                send(msg);
                done();
            })
            .catch(err => {
                const error = err instanceof Error ? err : new Error(String(err));
                this.status({ fill: "red", shape: "dot", text: error.message });
                done(error);
            });
        });
    });
}
