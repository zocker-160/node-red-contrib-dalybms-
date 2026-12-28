import { SerialPort, SerialPortMock } from "serialport";
import {
    CELLS_PER_FRAME,
    CMD,
    DEFAULT_BAUDRATE,
    DEFAULT_BOARD,
    DEFAULT_RETRIES,
    DEFAULT_TIMEOUT,
    TEMPS_PER_FRAME
} from "./constants";
import { Frame, FrameParser } from "./frame";
import {
    DalyData,
    decodeActiveBalancer,
    decodeAlarms,
    decodeBalanceStatus,
    decodeCellVoltageRange,
    decodeCellVoltages,
    decodeMosStatus,
    decodeSocVoltageCurrent,
    decodeStatusInfo,
    decodeTemperatureRange,
    decodeTemperatures,
    decodeWakeupStatus
} from "./data";
import {
    DalySettings,
    decodeAcquisitionBoards,
    decodeActiveBalancerSettings,
    decodeActiveBalancerSwitch,
    decodeBalanceSettings,
    decodeBatteryInfo,
    decodeBoardInfo,
    decodeCellVoltageLimits,
    decodeControlSettings,
    decodeCumulativeCapacity,
    decodeCurrentLimits,
    decodeDifferenceLimits,
    decodeFirmwareIndex,
    decodeInverter,
    decodeMultiFrameText,
    decodePackVoltageLimits,
    decodeRatedValues,
    decodeRtc,
    decodeShortCircuit,
    decodeSocLimits,
    decodeTemperatureLimits
} from "./settings";


export type Port = SerialPort | SerialPortMock;

export interface DalyBmsOptions {
    /** serial device, e.g. /dev/ttyUSB0 (ignored if `port` is given) */
    path?: string
    /** use an already created port instead of opening `path` (e.g. SerialPortMock) */
    port?: Port

    baudRate?: number
    dataBits?: 5 | 6 | 7 | 8
    parity?: "none" | "even" | "odd" | "mark" | "space"
    stopBits?: 1 | 1.5 | 2

    /** board number / BMS address on the RS485 bus, default 1 */
    board?: number
    /** time in ms to wait for an answer */
    timeout?: number
    /** how often a request is repeated if there is no answer */
    retries?: number
    /** also request 0x99 (active balancer) and 0xD8 (wake up source) */
    extended?: boolean

    debugMode?: boolean
}

// the Daly PC software waits 10ms before sending each request
const COMMAND_DELAY = 10;


export class DalyBms {
    readonly board: number
    readonly timeout: number
    readonly retries: number
    readonly extended: boolean
    debugMode: boolean

    private port: Port
    private parser: FrameParser
    private frameHandler: ((frame: Frame) => void) | undefined

    status: ((msg: string) => void) | undefined
    error: ((err: string | Error) => void) | undefined

    constructor(options: DalyBmsOptions) {
        this.board = options.board ?? DEFAULT_BOARD;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT;
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.extended = options.extended ?? true;
        this.debugMode = options.debugMode ?? false;

        if (options.port) {
            this.port = options.port;
        }
        else if (options.path) {
            this.port = new SerialPort({
                path: options.path,
                baudRate: options.baudRate ?? DEFAULT_BAUDRATE,
                dataBits: options.dataBits ?? 8,
                parity: options.parity ?? "none",
                stopBits: options.stopBits ?? 1,
                autoOpen: false,
            });
        }
        else {
            throw new Error("either path or port has to be set");
        }

        // without an error listener, an error event would crash the whole process
        this.port.on("error", err => this.error?.(err));

        this.parser = this.port.pipe(new FrameParser());
        this.parser.on("data", (frame: Frame) => {
            if (this.debugMode) console.log("<<-", frame.toString());
            this.frameHandler?.(frame);
        });
    }

    setCallbacks(
            status: ((msg: string) => void),
            error: ((err: string | Error) => void)) {
        this.status = status;
        this.error = error;
    }

    async open(): Promise<void> {
        if (this.port.isOpen) {
            return;
        }
        return new Promise((resolve, reject) => {
            this.port.open(err => err ? reject(err) : resolve());
        });
    }

    async close(): Promise<void> {
        if (!this.port.isOpen) {
            return;
        }
        return new Promise((resolve, reject) => {
            this.port.close(err => err ? reject(err) : resolve());
        });
    }

    /**
     * requests and decodes all realtime data, the same way the Daly PC software does
     */
    async readAll(): Promise<DalyData> {
        await this.open();

        this.status?.("reading voltage, current, SOC");
        const socVoltageCurrent = decodeSocVoltageCurrent(await this.requestSingle(CMD.SocVoltageCurrent));

        this.status?.("reading min / max values");
        const cellVoltageRange = decodeCellVoltageRange(await this.requestSingle(CMD.CellVoltageRange));
        const temperatureRange = decodeTemperatureRange(await this.requestSingle(CMD.TemperatureRange));

        this.status?.("reading status");
        const mosStatus = decodeMosStatus(await this.requestSingle(CMD.MosStatus));
        const statusInfo = decodeStatusInfo(await this.requestSingle(CMD.StatusInfo));

        const { cellCount, temperatureSensorCount } = statusInfo;

        this.status?.("reading cell voltages");
        const cellVoltages = cellCount > 0
            ? decodeCellVoltages(
                await this.request(CMD.CellVoltages, Math.ceil(cellCount / CELLS_PER_FRAME)),
                cellCount)
            : [];

        this.status?.("reading temperatures");
        const temperatures = temperatureSensorCount > 0
            ? decodeTemperatures(
                await this.request(CMD.Temperatures, Math.ceil(temperatureSensorCount / TEMPS_PER_FRAME)),
                temperatureSensorCount)
            : [];

        this.status?.("reading balancing state");
        const balancing = decodeBalanceStatus(await this.requestSingle(CMD.BalanceStatus), cellCount);

        this.status?.("reading alarms");
        const alarms = decodeAlarms(await this.requestSingle(CMD.Alarms));

        let activeBalancer = null;
        let wakeup = null;
        if (this.extended) {
            this.status?.("reading extended data");

            activeBalancer = await this.readOptional(CMD.ActiveBalancer, decodeActiveBalancer);
            wakeup = await this.readOptional(CMD.WakeupStatus, decodeWakeupStatus);
        }

        return {
            board: this.board,
            ...socVoltageCurrent,
            ...cellVoltageRange,
            ...temperatureRange,
            ...mosStatus,
            ...statusInfo,
            cellVoltages: cellVoltages,
            temperatures: temperatures,
            balancing: balancing,
            ...alarms,
            activeBalancer: activeBalancer,
            wakeup: wakeup,
        };
    }

    /**
     * requests and decodes all settings (read only)
     *
     * Only 0x50 is mandatory (fails if the BMS does not answer at all),
     * every other group is null if the BMS does not support the command.
     * Unsupported commands are retried at most once, to keep the read time acceptable.
     */
    async readSettings(): Promise<DalySettings> {
        await this.open();

        const retries = Math.min(this.retries, 1);
        const opt = <T>(cmd: CMD, decode: (d: Buffer) => T) => this.readOptional(cmd, decode, retries);
        const text = (cmd: CMD, frameCount: number, maxLength: number, firstFrame = 1) =>
            this.requestOptional(cmd, frameCount, retries, true)
                .then(frames => frames ? decodeMultiFrameText(frames, maxLength, firstFrame) : null);

        this.status?.("reading rated values");
        const rated = decodeRatedValues(await this.requestSingle(CMD.RatedValues));

        this.status?.("reading battery info");
        const acquisitionBoards = await opt(CMD.AcquisitionBoards, decodeAcquisitionBoards);
        const cumulativeCapacity = await opt(CMD.CumulativeCapacity, decodeCumulativeCapacity);
        const battery = await opt(CMD.BatteryInfo, decodeBatteryInfo);
        const firmwareIndex = await opt(CMD.FirmwareIndex, decodeFirmwareIndex);
        const batteryCode = await text(CMD.BatteryCode, 5, 32);
        const serialNumber = await text(CMD.SerialNumber, 5, 30);
        const ip = await text(CMD.Ip, 7, 48);

        this.status?.("reading versions");
        // frame 1 + 2: version, frame 3 + 4: second version (optional)
        const sw = await this.requestOptional(CMD.SoftwareVersion, 4, retries, true);
        const hw = await this.requestOptional(CMD.HardwareVersion, 4, retries, true);

        this.status?.("reading alarm thresholds");
        const limits = {
            cellVoltage: await opt(CMD.CellVoltageLimits, decodeCellVoltageLimits),
            packVoltage: await opt(CMD.PackVoltageLimits, decodePackVoltageLimits),
            current: await opt(CMD.CurrentLimits, decodeCurrentLimits),
            temperature: await opt(CMD.TemperatureLimits, decodeTemperatureLimits),
            soc: await opt(CMD.SocLimits, decodeSocLimits),
            difference: await opt(CMD.DifferenceLimits, decodeDifferenceLimits),
        };

        this.status?.("reading other settings");
        const balancing = await opt(CMD.BalanceSettings, decodeBalanceSettings);
        const shortCircuit = await opt(CMD.ShortCircuit, decodeShortCircuit);
        const rtc = await opt(CMD.Rtc, decodeRtc);
        const boardInfo = await opt(CMD.BoardInfo, decodeBoardInfo);
        const control = await opt(CMD.ControlSettings, decodeControlSettings);
        const activeBalancerEnabled = await opt(CMD.ActiveBalancerSwitch, decodeActiveBalancerSwitch);
        const activeBalancer = await opt(CMD.ActiveBalancerSettings, decodeActiveBalancerSettings);
        const inverter = await opt(CMD.Inverter, decodeInverter);

        return {
            board: this.board,
            rated: rated,
            acquisitionBoards: acquisitionBoards,
            cumulativeCapacity: cumulativeCapacity,
            battery: battery,
            firmwareIndex: firmwareIndex,
            batteryCode: batteryCode,
            serialNumber: serialNumber,
            ip: ip,
            softwareVersion: sw ? decodeMultiFrameText(sw, 14, 1) : null,
            softwareVersion2: sw ? decodeMultiFrameText(sw, 14, 3) : null,
            hardwareVersion: hw ? decodeMultiFrameText(hw, 14, 1) : null,
            hardwareVersion2: hw ? decodeMultiFrameText(hw, 14, 3) : null,
            limits: limits,
            balancing: balancing,
            shortCircuit: shortCircuit,
            rtc: rtc,
            boardInfo: boardInfo,
            control: control,
            activeBalancerEnabled: activeBalancerEnabled,
            activeBalancer: activeBalancer,
            inverter: inverter,
        };
    }

    /**
     * sends a request and waits for `frameCount` answer frames,
     * repeats the request on timeout
     * @param allowPartial on timeout, accept an incomplete multi frame answer instead of failing
     * @returns data bytes of every answer frame, ordered by frame number
     */
    async request(cmd: CMD, frameCount: number = 1, retries: number = this.retries,
                  allowPartial: boolean = false): Promise<Buffer[]> {
        for (let attempt = 0; ; attempt++) {
            try {
                return await this.transaction(cmd, frameCount, allowPartial);
            }
            catch (err) {
                if (err instanceof TimeoutError && attempt < retries) {
                    if (this.debugMode) console.log("retry", attempt + 1, err.message);
                    continue;
                }
                throw err;
            }
        }
    }

    async requestSingle(cmd: CMD): Promise<Buffer> {
        const [data] = await this.request(cmd, 1);
        return data;
    }

    /**
     * for commands which are not supported by every BMS:
     * null instead of an error if there is no answer (default: no retries)
     */
    async requestOptional(cmd: CMD, frameCount: number = 1, retries: number = 0,
                          allowPartial: boolean = false): Promise<Buffer[] | null> {
        try {
            return await this.request(cmd, frameCount, retries, allowPartial);
        }
        catch (err) {
            if (err instanceof TimeoutError) {
                if (this.debugMode) console.log(`command 0x${hex(cmd)} not supported`);
                return null;
            }
            throw err;
        }
    }

    private async readOptional<T>(cmd: CMD, decode: (d: Buffer) => T, retries: number = 0): Promise<T | null> {
        const frames = await this.requestOptional(cmd, 1, retries);
        return frames ? decode(frames[0]) : null;
    }

    private async transaction(cmd: CMD, frameCount: number, allowPartial: boolean): Promise<Buffer[]> {
        await sleep(COMMAND_DELAY);

        return new Promise((resolve, reject) => {
            const frames = new Map<number, Buffer>();

            const cleanup = () => {
                clearTimeout(timer);
                this.frameHandler = undefined;
            };

            const finish = () => {
                cleanup();
                resolve([...frames.entries()]
                    .sort(([a], [b]) => a - b)
                    .map(([, data]) => data));
            };

            const timer = setTimeout(() => {
                if (allowPartial && frames.size > 0) {
                    finish();
                    return;
                }
                cleanup();
                reject(new TimeoutError(cmd, this.board, frames.size, frameCount));
            }, this.timeout);

            this.frameHandler = frame => {
                if (frame.address !== this.board || frame.cmd !== cmd) {
                    return;
                }

                if (frameCount === 1) {
                    frames.set(1, frame.data);
                }
                else {
                    // multi frame answers: data[0] is the frame number, starting at 1
                    // some BMS send more frames than needed, those get ignored
                    const frameNo = frame.data[0];
                    if (frameNo >= 1 && frameNo <= frameCount) {
                        frames.set(frameNo, frame.data);
                    }
                }

                if (frames.size === frameCount) {
                    finish();
                }
            };

            const req = Frame.request(this.board, cmd);
            if (this.debugMode) console.log("->>", req.toString());

            this.port.write(req.toBuffer(), err => {
                if (err) {
                    cleanup();
                    reject(err);
                }
            });
        });
    }
}


export class TimeoutError extends Error {
    constructor(cmd: CMD, board: number, received: number, expected: number) {
        super(expected > 1
            ? `no complete answer for 0x${hex(cmd)} from BMS ${board} (received ${received} of ${expected} frames)`
            : `no answer for 0x${hex(cmd)} from BMS ${board}`);
        this.name = "TimeoutError";
    }
}


function hex(n: number): string {
    return n.toString(16).toUpperCase().padStart(2, "0");
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}
