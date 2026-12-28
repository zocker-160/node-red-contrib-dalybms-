
import { SerialPortMock } from "serialport";
import {
    CELLS_PER_FRAME,
    CMD,
    CURRENT_OFFSET,
    DATA_LENGTH,
    HOST_ADDRESS_OFFSET,
    TEMP_OFFSET,
    TEMPS_PER_FRAME
} from "./constants";
import { Frame } from "./frame";


/**
 * simulated BMS state, min / max values get calculated from the arrays
 */
export interface MockBmsState {
    board: number

    totalVoltage: number
    gatherVoltage: number
    current: number
    soc: number

    state: number
    chargeMos: boolean
    dischargeMos: boolean
    bmsLife: number
    remainingCapacity: number

    cellVoltages: number[]
    temperatures: number[]
    chargerConnected: boolean
    loadConnected: boolean
    /** bit 0..3 = DI1..4, bit 4..7 = DO1..4 */
    dio: number
    cycles: number
    /** raw value, 0xFF = not available */
    mosTemperatureRaw: number

    /** cell numbers (starting at 1) which are balanced */
    balancingCells: number[]
    alarmBytes: number[]

    /** null = BMS does not answer 0x99 */
    activeBalancer: { status: number, current: number, cell: number, subVersion: number } | null
    /** null = BMS does not answer 0xD8 */
    wakeup: number[] | null

    /** raw data of every answer frame for all other (settings) commands, missing = not supported */
    settings?: Partial<Record<number, Buffer[]>>

    /** the first request of these commands gets no answer (tests retries) */
    dropFirst?: CMD[]
    /** send all 16 cell voltage frames, like some Daly firmwares do */
    sendAllCellFrames?: boolean
    /** add random garbage between frames and split them into small chunks */
    noise?: boolean
    /** BMS is dead */
    silent?: boolean
}


export class MockBms {
    readonly path: string
    readonly port: SerialPortMock
    state: MockBmsState

    private dropped = new Set<number>();

    constructor(state: MockBmsState, path: string = "/dev/DALYMOCK") {
        this.state = state;
        this.path = path;

        SerialPortMock.binding.reset();
        SerialPortMock.binding.createPort(path, { echo: false, record: false });

        this.port = new SerialPortMock({ path: path, baudRate: 9600, autoOpen: false });
    }

    async open(): Promise<SerialPortMock> {
        await new Promise<void>((resolve, reject) =>
            this.port.open(err => err ? reject(err) : resolve()));

        const binding = this.port.port!;
        binding.write = async (buf: Buffer) => {
            setTimeout(() => this.onRequest(Buffer.from(buf)), 2);
        };

        return this.port;
    }

    private onRequest(buf: Buffer) {
        const s = this.state;

        let req: Frame;
        try {
            req = Frame.fromBuffer(buf);
        }
        catch {
            return;
        }

        if (s.silent || req.address !== HOST_ADDRESS_OFFSET + s.board) {
            return;
        }
        if (s.dropFirst?.includes(req.cmd) && !this.dropped.has(req.cmd)) {
            this.dropped.add(req.cmd);
            return;
        }

        const answers = this.answer(req.cmd);
        if (answers.length === 0) {
            return;
        }

        let raw = Buffer.concat(answers.map(d => new Frame(s.board, req.cmd, d).toBuffer()));

        if (s.noise) {
            // garbage incl. a fake start flag, then deliver in small chunks
            raw = Buffer.concat([Buffer.from([0x00, 0xA5, 0x13, 0x37]), raw]);
            for (let i = 0; i < raw.byteLength; i += 5) {
                this.port.port!.emitData(raw.subarray(i, i + 5));
            }
        }
        else {
            this.port.port!.emitData(raw);
        }
    }

    private answer(cmd: number): Buffer[] {
        const s = this.state;
        const d = Buffer.alloc(DATA_LENGTH);

        switch (cmd) {
            case CMD.SocVoltageCurrent:
                d.writeUInt16BE(Math.round(s.totalVoltage * 10), 0);
                d.writeUInt16BE(Math.round(s.gatherVoltage * 10), 2);
                d.writeUInt16BE(Math.round(s.current * 10) + CURRENT_OFFSET, 4);
                d.writeUInt16BE(Math.round(s.soc * 10), 6);
                return [d];

            case CMD.CellVoltageRange: {
                const [max, maxNo, min, minNo] = minMax(s.cellVoltages);
                d.writeUInt16BE(Math.round(max * 1000), 0);
                d[2] = maxNo;
                d.writeUInt16BE(Math.round(min * 1000), 3);
                d[5] = minNo;
                return [d];
            }

            case CMD.TemperatureRange: {
                const [max, maxNo, min, minNo] = minMax(s.temperatures);
                d[0] = max + TEMP_OFFSET;
                d[1] = maxNo;
                d[2] = min + TEMP_OFFSET;
                d[3] = minNo;
                return [d];
            }

            case CMD.MosStatus:
                d[0] = s.state;
                d[1] = s.chargeMos ? 1 : 0;
                d[2] = s.dischargeMos ? 1 : 0;
                d[3] = s.bmsLife;
                d.writeUInt32BE(Math.round(s.remainingCapacity * 1000), 4);
                return [d];

            case CMD.StatusInfo:
                d[0] = s.cellVoltages.length;
                d[1] = s.temperatures.length;
                d[2] = s.chargerConnected ? 1 : 0;
                d[3] = s.loadConnected ? 1 : 0;
                d[4] = s.dio;
                d.writeUInt16BE(s.cycles, 5);
                d[7] = s.mosTemperatureRaw;
                return [d];

            case CMD.CellVoltages: {
                const count = s.sendAllCellFrames ? 16 : Math.ceil(s.cellVoltages.length / CELLS_PER_FRAME);
                return range(count).map(f => {
                    const fd = Buffer.alloc(DATA_LENGTH);
                    fd[0] = f + 1;
                    for (let i = 0; i < CELLS_PER_FRAME; i++) {
                        const v = s.cellVoltages[f * CELLS_PER_FRAME + i] ?? 0;
                        fd.writeUInt16BE(Math.round(v * 1000), 1 + i * 2);
                    }
                    return fd;
                });
            }

            case CMD.Temperatures: {
                const count = Math.ceil(s.temperatures.length / TEMPS_PER_FRAME);
                return range(count).map(f => {
                    const fd = Buffer.alloc(DATA_LENGTH);
                    fd[0] = f + 1;
                    for (let i = 0; i < TEMPS_PER_FRAME; i++) {
                        const t = s.temperatures[f * TEMPS_PER_FRAME + i];
                        fd[1 + i] = t === undefined ? 0 : t + TEMP_OFFSET;
                    }
                    return fd;
                });
            }

            case CMD.BalanceStatus:
                for (const cell of s.balancingCells) {
                    d[(cell - 1) >> 3] |= 1 << ((cell - 1) & 7);
                }
                return [d];

            case CMD.Alarms:
                Buffer.from(s.alarmBytes).copy(d);
                return [d];

            case CMD.ActiveBalancer:
                if (!s.activeBalancer) return [];
                d[0] = s.activeBalancer.status;
                d.writeUInt16BE(Math.round(s.activeBalancer.current * 10) + CURRENT_OFFSET, 1);
                d[3] = s.activeBalancer.cell;
                d.writeUInt16BE(s.activeBalancer.subVersion, 6);
                return [d];

            case CMD.WakeupStatus:
                if (!s.wakeup) return [];
                Buffer.from(s.wakeup).copy(d);
                return [d];
        }

        return s.settings?.[cmd] ?? [];
    }
}


function minMax(values: number[]): [number, number, number, number] {
    let max = 0, min = 0;
    values.forEach((v, i) => {
        if (v > values[max]) max = i;
        if (v < values[min]) min = i;
    });
    return [values[max] ?? 0, max + 1, values[min] ?? 0, min + 1];
}

function range(n: number): number[] {
    return [...Array(n).keys()];
}
