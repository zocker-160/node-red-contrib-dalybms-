
import { CHARS_PER_FRAME, CURRENT_OFFSET, TEMP_OFFSET } from "./constants";

// all offsets below are relative to the 8 data bytes of a frame
// (frame byte 4 == data byte 0), all values are big endian
//
// every group is null if the BMS does not answer the command


/* ---------- 0x50 ---------- */

export interface RatedValues {
    /** in Ah */
    capacity: number
    /** in V ("Rated Volt" in the PC software) */
    voltage: number
}

export function decodeRatedValues(d: Buffer): RatedValues {
    return {
        capacity: d.readUInt32BE(0) / 1000,
        voltage: d.readUInt32BE(4) / 1000,
    };
}


/* ---------- 0x51 ---------- */

export interface AcquisitionBoards {
    count: number
    /** number of cells of acquisition board 1..3 */
    cellCounts: number[]
    /** number of temperature sensors of acquisition board 1..3 */
    temperatureSensorCounts: number[]
}

export function decodeAcquisitionBoards(d: Buffer): AcquisitionBoards {
    return {
        count: d[0],
        cellCounts: [d[1], d[2], d[3]],
        temperatureSensorCounts: [d[4], d[5], d[6]],
    };
}


/* ---------- 0x52 ---------- */

export interface CumulativeCapacity {
    /** in Ah */
    charge: number
    /** in Ah */
    discharge: number
}

export function decodeCumulativeCapacity(d: Buffer): CumulativeCapacity {
    return {
        charge: d.readUInt32BE(0),
        discharge: d.readUInt32BE(4),
    };
}


/* ---------- 0x53 ---------- */

export const BATTERY_TYPES = ["LiFePO4", "Li-ion", "LTO", "Na-ion"];

export interface BatteryInfo {
    /** LiFePO4, Li-ion, LTO, Na-ion or "unknown" */
    type: string
    typeRaw: number
    /** not evaluated by the PC software, raw value */
    operationMode: number
    /** YYYY-MM-DD */
    productionDate: string
    /** in s, null = never sleep */
    sleepTime: number | null
    /** in A */
    currentWave: number
}

export function decodeBatteryInfo(d: Buffer): BatteryInfo {
    const sleep = d.readUInt16BE(5);

    return {
        type: BATTERY_TYPES[d[0]] ?? "unknown",
        typeRaw: d[0],
        operationMode: d[1],
        productionDate: `${2000 + d[2]}-${pad(d[3])}-${pad(d[4])}`,
        sleepTime: sleep === 0xFFFF ? null : sleep,
        currentWave: d[7] / 10,
    };
}


/* ---------- 0x54 ---------- */

export function decodeFirmwareIndex(d: Buffer): string {
    return cleanAscii(d);
}


/* ---------- 0x56, 0x57, 0x62, 0x63, 0x6A ---------- */

/**
 * multi frame text: data[0] = frame number (starting at 1), data[1..7] = ASCII
 * missing frames are filled with spaces, padding (0x00, 0xFF, spaces) gets removed
 *
 * @param maxLength total length of the text (last frame is not always full)
 * @param firstFrame frame number of the first frame belonging to this text
 */
export function decodeMultiFrameText(frames: Buffer[], maxLength: number, firstFrame: number = 1): string | null {
    const chars = Buffer.alloc(maxLength, 0x20);
    let found = false;

    for (const d of frames) {
        const offset = (d[0] - firstFrame) * CHARS_PER_FRAME;
        if (offset < 0 || offset >= maxLength) {
            continue;
        }
        d.copy(chars, offset, 1, 1 + Math.min(CHARS_PER_FRAME, maxLength - offset));
        found = true;
    }

    return found ? cleanAscii(chars) : null;
}


/* ---------- 0x59 / 0x5A / 0x5D ---------- */

export interface HighLowLimits {
    highL1: number
    highL2: number
    lowL1: number
    lowL2: number
}

function decodeHighLow(d: Buffer, divisor: number): HighLowLimits {
    return {
        highL1: d.readUInt16BE(0) / divisor,
        highL2: d.readUInt16BE(2) / divisor,
        lowL1: d.readUInt16BE(4) / divisor,
        lowL2: d.readUInt16BE(6) / divisor,
    };
}

/** cell voltage limits in V */
export function decodeCellVoltageLimits(d: Buffer): HighLowLimits {
    return decodeHighLow(d, 1000);
}

/** pack voltage limits in V */
export function decodePackVoltageLimits(d: Buffer): HighLowLimits {
    return decodeHighLow(d, 10);
}

/** SOC limits in % */
export function decodeSocLimits(d: Buffer): HighLowLimits {
    return decodeHighLow(d, 10);
}


/* ---------- 0x5B ---------- */

export interface CurrentLimits {
    /** charge over current in A */
    chargeL1: number
    chargeL2: number
    /** discharge over current in A */
    dischargeL1: number
    dischargeL2: number
}

export function decodeCurrentLimits(d: Buffer): CurrentLimits {
    // decoded exactly like the PC software does:
    // charge = 30000 - raw, discharge = raw - 30000
    return {
        chargeL1: (CURRENT_OFFSET - d.readUInt16BE(0)) / 10,
        chargeL2: (CURRENT_OFFSET - d.readUInt16BE(2)) / 10,
        dischargeL1: (d.readUInt16BE(4) - CURRENT_OFFSET) / 10,
        dischargeL2: (d.readUInt16BE(6) - CURRENT_OFFSET) / 10,
    };
}


/* ---------- 0x5C ---------- */

export interface TemperatureLimits {
    /** all in °C */
    chargeHighL1: number
    chargeHighL2: number
    chargeLowL1: number
    chargeLowL2: number
    dischargeHighL1: number
    dischargeHighL2: number
    dischargeLowL1: number
    dischargeLowL2: number
}

export function decodeTemperatureLimits(d: Buffer): TemperatureLimits {
    const t = (i: number) => d[i] - TEMP_OFFSET;

    return {
        chargeHighL1: t(0),
        chargeHighL2: t(1),
        chargeLowL1: t(2),
        chargeLowL2: t(3),
        dischargeHighL1: t(4),
        dischargeHighL2: t(5),
        dischargeLowL1: t(6),
        dischargeLowL2: t(7),
    };
}


/* ---------- 0x5E ---------- */

export interface DifferenceLimits {
    /** max cell voltage difference in V */
    cellVoltageL1: number
    cellVoltageL2: number
    /** max temperature difference in °C */
    temperatureL1: number
    temperatureL2: number
}

export function decodeDifferenceLimits(d: Buffer): DifferenceLimits {
    return {
        cellVoltageL1: d.readUInt16BE(0) / 1000,
        cellVoltageL2: d.readUInt16BE(2) / 1000,
        temperatureL1: d[4],
        temperatureL2: d[5],
    };
}


/* ---------- 0x5F ---------- */

export interface BalanceSettings {
    /** all in V */
    startVoltage: number
    startDiffVoltage: number
    stopVoltage: number
}

export function decodeBalanceSettings(d: Buffer): BalanceSettings {
    return {
        startVoltage: d.readUInt16BE(0) / 1000,
        startDiffVoltage: d.readUInt16BE(2) / 1000,
        stopVoltage: d.readUInt16BE(4) / 1000,
    };
}


/* ---------- 0x60 ---------- */

export interface ShortCircuit {
    /** in A */
    current: number
    /** current sampling resistance in mΩ */
    samplingResistance: number
}

export function decodeShortCircuit(d: Buffer): ShortCircuit {
    return {
        current: d.readUInt16BE(0),
        samplingResistance: d.readUInt16BE(2) / 1000,
    };
}


/* ---------- 0x61 ---------- */

/** YYYY-MM-DD hh:mm:ss (BMS local time) */
export function decodeRtc(d: Buffer): string {
    return `${2000 + d[0]}-${pad(d[1])}-${pad(d[2])} ${pad(d[3])}:${pad(d[4])}:${pad(d[5])}`;
}


/* ---------- 0x65 ---------- */

export interface BoardInfo {
    boardNumber: number
    slaveCount: number
}

export function decodeBoardInfo(d: Buffer): BoardInfo {
    return {
        boardNumber: d[0],
        slaveCount: d[1],
    };
}


/* ---------- 0x66 ---------- */

export type KeyLogic = "disable" | "dmosAndSleep" | "dmos" | "dmosCmos" | "dmosCmosSleep";

const KEY_LOGIC: Record<number, KeyLogic> = {
    0xA5: "dmosAndSleep",
    0x5A: "dmos",
    0xAA: "dmosCmos",
    0xA6: "dmosCmosSleep",
};

export interface ControlSettings {
    /** all temperatures in °C */
    heatingOnTemperature: number
    heatingOffTemperature: number
    fanOnTemperature: number
    fanOffTemperature: number
    keyLogic: KeyLogic
    tcProtocol: boolean
    /** in mA */
    selfConsumption: number
}

export function decodeControlSettings(d: Buffer): ControlSettings {
    return {
        heatingOnTemperature: d[0] - TEMP_OFFSET,
        heatingOffTemperature: d[1] - TEMP_OFFSET,
        fanOnTemperature: d[2] - TEMP_OFFSET,
        fanOffTemperature: d[3] - TEMP_OFFSET,
        keyLogic: KEY_LOGIC[d[4]] ?? "disable",
        tcProtocol: d[5] === 0xA5,
        selfConsumption: d.readUInt16BE(6),
    };
}


/* ---------- 0x67 + 0x68 ---------- */

export interface ActiveBalancerSettings {
    serialCount: number
    /** in A */
    current: number
}

export function decodeActiveBalancerSwitch(d: Buffer): boolean {
    return d[0] !== 0;
}

export function decodeActiveBalancerSettings(d: Buffer): ActiveBalancerSettings {
    return {
        serialCount: d[0],
        current: d.readUInt16BE(1) / 10,
    };
}


/* ---------- 0x69 ---------- */

export const INVERTER_PROTOCOLS = [
    "NONE", "PYLON", "GROWATT", "SOFAR", "VOLTRONICPOWER", "GOODWE", "SRNE", "MUST",
    "VICTRONENERGY", "SMA", "DEYE", "AISWEI", "SACOLAR", "SOLARK", "XMT", "Solis",
    "Luxpowertek", "Studer", "Sorotec", "Sunsynk", "MEGAREVO", "R3",
];

export interface Inverter {
    /** inverter brand / protocol, "unknown" if not in the list of the PC software */
    protocol: string
    protocolIndex: number
    communication: "RS485" | "CAN" | "unknown"
}

export function decodeInverter(d: Buffer): Inverter {
    return {
        protocol: INVERTER_PROTOCOLS[d[0]] ?? "unknown",
        protocolIndex: d[0],
        communication: (["RS485", "CAN"] as const)[d[1]] ?? "unknown",
    };
}


/* ---------- everything ---------- */

export interface DalySettings {
    board: number

    rated: RatedValues | null
    acquisitionBoards: AcquisitionBoards | null
    cumulativeCapacity: CumulativeCapacity | null
    battery: BatteryInfo | null

    firmwareIndex: string | null
    batteryCode: string | null
    serialNumber: string | null
    /** labelled "IP" in the PC software */
    ip: string | null

    softwareVersion: string | null
    /** second software version (frame 3 + 4), not sent by every BMS */
    softwareVersion2: string | null
    hardwareVersion: string | null
    /** second hardware version (frame 3 + 4), not sent by every BMS */
    hardwareVersion2: string | null

    limits: {
        cellVoltage: HighLowLimits | null
        packVoltage: HighLowLimits | null
        current: CurrentLimits | null
        temperature: TemperatureLimits | null
        soc: HighLowLimits | null
        difference: DifferenceLimits | null
    }

    balancing: BalanceSettings | null
    shortCircuit: ShortCircuit | null
    rtc: string | null
    boardInfo: BoardInfo | null
    control: ControlSettings | null

    activeBalancerEnabled: boolean | null
    activeBalancer: ActiveBalancerSettings | null
    inverter: Inverter | null
}


/* ---------- helpers ---------- */

function pad(n: number): string {
    return String(n).padStart(2, "0");
}

/** printable ASCII only, padding removed */
function cleanAscii(buf: Buffer): string {
    return buf.toString("latin1")
        .replace(/[^\x20-\x7E]/g, "")
        .trim();
}
