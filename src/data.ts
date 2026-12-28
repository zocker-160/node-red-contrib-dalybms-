
import {
    CELLS_PER_FRAME,
    CURRENT_OFFSET,
    TEMP_OFFSET,
    TEMPS_PER_FRAME
} from "./constants";

// all offsets below are relative to the 8 data bytes of a frame
// (frame byte 4 == data byte 0)


/* ---------- 0x90 ---------- */

export interface SocVoltageCurrent {
    /** cumulative total voltage in V */
    totalVoltage: number
    /** gathered (sampled) total voltage in V */
    gatherVoltage: number
    /** current in A, positive = charging, negative = discharging */
    current: number
    /** state of charge in % */
    soc: number
}

export function decodeSocVoltageCurrent(d: Buffer): SocVoltageCurrent {
    return {
        totalVoltage: d.readUInt16BE(0) / 10,
        gatherVoltage: d.readUInt16BE(2) / 10,
        current: (d.readUInt16BE(4) - CURRENT_OFFSET) / 10,
        soc: d.readUInt16BE(6) / 10,
    };
}


/* ---------- 0x91 ---------- */

export interface CellVoltageRange {
    /** in V */
    maxCellVoltage: number
    maxCellVoltageCell: number
    /** in V */
    minCellVoltage: number
    minCellVoltageCell: number
}

export function decodeCellVoltageRange(d: Buffer): CellVoltageRange {
    return {
        maxCellVoltage: d.readUInt16BE(0) / 1000,
        maxCellVoltageCell: d[2],
        minCellVoltage: d.readUInt16BE(3) / 1000,
        minCellVoltageCell: d[5],
    };
}


/* ---------- 0x92 ---------- */

export interface TemperatureRange {
    /** in °C */
    maxTemperature: number
    maxTemperatureSensor: number
    /** in °C */
    minTemperature: number
    minTemperatureSensor: number
}

export function decodeTemperatureRange(d: Buffer): TemperatureRange {
    return {
        maxTemperature: d[0] - TEMP_OFFSET,
        maxTemperatureSensor: d[1],
        minTemperature: d[2] - TEMP_OFFSET,
        minTemperatureSensor: d[3],
    };
}


/* ---------- 0x93 ---------- */

export type BatteryState = "idle" | "charging" | "discharging" | "unknown";

const BATTERY_STATES: BatteryState[] = ["idle", "charging", "discharging"];

export interface MosStatus {
    /**
     * data byte 0 is not evaluated by the Daly PC software,
     * the meaning is taken from the official Daly UART/485 protocol description
     */
    state: BatteryState
    chargeMos: boolean
    dischargeMos: boolean
    /** heartbeat counter 0..255 */
    bmsLife: number
    /** in Ah */
    remainingCapacity: number
}

export function decodeMosStatus(d: Buffer): MosStatus {
    return {
        state: BATTERY_STATES[d[0]] ?? "unknown",
        chargeMos: d[1] !== 0,
        dischargeMos: d[2] !== 0,
        bmsLife: d[3],
        remainingCapacity: d.readUInt32BE(4) / 1000,
    };
}


/* ---------- 0x94 ---------- */

export interface StatusInfo {
    cellCount: number
    temperatureSensorCount: number
    chargerConnected: boolean
    loadConnected: boolean
    /** DI1 .. DI4 */
    digitalInputs: boolean[]
    /** DO1 .. DO4 */
    digitalOutputs: boolean[]
    cycles: number
    /** MOS / fan temperature in °C, null if the BMS has no such sensor */
    mosTemperature: number | null
}

export function decodeStatusInfo(d: Buffer): StatusInfo {
    const dio = d[4];

    return {
        cellCount: d[0],
        temperatureSensorCount: d[1],
        chargerConnected: d[2] !== 0,
        loadConnected: d[3] !== 0,
        digitalInputs: [0, 1, 2, 3].map(i => ((dio >> i) & 1) === 1),
        digitalOutputs: [4, 5, 6, 7].map(i => ((dio >> i) & 1) === 1),
        cycles: d.readUInt16BE(5),
        // the PC software shows "--" for raw value 0xFF
        mosTemperature: d[7] === 0xFF ? null : d[7] - TEMP_OFFSET,
    };
}


/* ---------- 0x95 ---------- */

/**
 * every frame: data[0] = frame number (starting at 1), then 3x uint16 cell voltage in mV
 * @returns cell voltages in V
 */
export function decodeCellVoltages(frames: Buffer[], cellCount: number): number[] {
    const cells: number[] = [];

    for (const d of frames) {
        const offset = (d[0] - 1) * CELLS_PER_FRAME;
        for (let i = 0; i < CELLS_PER_FRAME; i++) {
            if (offset + i < cellCount) {
                cells[offset + i] = d.readUInt16BE(1 + i * 2) / 1000;
            }
        }
    }
    return cells;
}


/* ---------- 0x96 ---------- */

/**
 * every frame: data[0] = frame number (starting at 1), then 7x uint8 temperature
 * @returns temperatures in °C
 */
export function decodeTemperatures(frames: Buffer[], sensorCount: number): number[] {
    const temps: number[] = [];

    for (const d of frames) {
        const offset = (d[0] - 1) * TEMPS_PER_FRAME;
        for (let i = 0; i < TEMPS_PER_FRAME; i++) {
            if (offset + i < sensorCount) {
                temps[offset + i] = d[1 + i] - TEMP_OFFSET;
            }
        }
    }
    return temps;
}


/* ---------- 0x97 ---------- */

/**
 * data[0..5] bitfield, bit 0 of data[0] = cell 1
 */
export function decodeBalanceStatus(d: Buffer, cellCount: number): boolean[] {
    const balancing: boolean[] = [];
    for (let i = 0; i < cellCount && i < 48; i++) {
        balancing[i] = ((d[i >> 3] >> (i & 7)) & 1) === 1;
    }
    return balancing;
}


/* ---------- 0x98 ---------- */

/**
 * ALARM_NAMES[byte][bit], translated from the alarm table of the Daly PC software
 * null = reserved
 */
export const ALARM_NAMES: (string | null)[][] = [
    [
        "cellOverVoltageL1", "cellOverVoltageL2",
        "cellUnderVoltageL1", "cellUnderVoltageL2",
        "packOverVoltageL1", "packOverVoltageL2",
        "packUnderVoltageL1", "packUnderVoltageL2",
    ],
    [
        "chargeOverTemperatureL1", "chargeOverTemperatureL2",
        "chargeUnderTemperatureL1", "chargeUnderTemperatureL2",
        "dischargeOverTemperatureL1", "dischargeOverTemperatureL2",
        "dischargeUnderTemperatureL1", "dischargeUnderTemperatureL2",
    ],
    [
        "chargeOverCurrentL1", "chargeOverCurrentL2",
        "dischargeOverCurrentL1", "dischargeOverCurrentL2",
        "socHighL1", "socHighL2",
        "socLowL1", "socLowL2",
    ],
    [
        "cellVoltageDiffL1", "cellVoltageDiffL2",
        "temperatureDiffL1", "temperatureDiffL2",
        null, null, null, null,
    ],
    [
        "chargeMosOverTemperature", "dischargeMosOverTemperature",
        "chargeMosTemperatureSensorFault", "dischargeMosTemperatureSensorFault",
        "chargeMosAdhesionFault", "dischargeMosAdhesionFault",
        "chargeMosOpenCircuitFault", "dischargeMosOpenCircuitFault",
    ],
    [
        "afeChipFault", "cellSamplingDisconnected",
        "temperatureSensorFault", "eepromFault",
        "rtcFault", "prechargeFailure",
        "vehicleCommunicationFault", null,
    ],
];

export interface Alarms {
    /** names of all currently active alarms */
    alarms: string[]
    /** raw 8 alarm bytes ("fault code 1..8" in the PC software) */
    alarmBytes: number[]
}

export function decodeAlarms(d: Buffer): Alarms {
    const alarms: string[] = [];

    ALARM_NAMES.forEach((names, byte) => {
        names.forEach((name, bit) => {
            if (((d[byte] >> bit) & 1) === 1) {
                alarms.push(name ?? `reserved_${byte}_${bit}`);
            }
        });
    });

    return {
        alarms: alarms,
        alarmBytes: [...d],
    };
}


/* ---------- 0x99 ---------- */

export interface ActiveBalancer {
    status: number
    /** in A */
    current: number
    /** cell which is currently balanced */
    cell: number
    subVersion: number
}

export function decodeActiveBalancer(d: Buffer): ActiveBalancer {
    return {
        status: d[0],
        current: (d.readUInt16BE(1) - CURRENT_OFFSET) / 10,
        cell: d[3],
        subVersion: d.readUInt16BE(6),
    };
}


/* ---------- 0xD8 ---------- */

export interface WakeupStatus {
    key: number
    button: number
    rs485: number
    can: number
    current: number
    relaySwitch: number
}

export function decodeWakeupStatus(d: Buffer): WakeupStatus {
    return {
        key: d[0],
        button: d[1],
        rs485: d[2],
        can: d[3],
        current: d[4],
        relaySwitch: d[7],
    };
}


/* ---------- everything ---------- */

export interface DalyData extends
        SocVoltageCurrent,
        CellVoltageRange,
        TemperatureRange,
        MosStatus,
        StatusInfo,
        Alarms {

    board: number

    /** in V, cell 1 first */
    cellVoltages: number[]
    /** in °C, sensor 1 first */
    temperatures: number[]
    /** true if the cell is currently balanced, cell 1 first */
    balancing: boolean[]

    /** null if not requested or not supported by the BMS */
    activeBalancer: ActiveBalancer | null
    /** null if not requested or not supported by the BMS */
    wakeup: WakeupStatus | null
}
