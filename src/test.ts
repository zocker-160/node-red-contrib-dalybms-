
import { parseArgs } from "util";
import assert from "node:assert/strict";
import { DalyBms, TimeoutError } from "./dalybms";
import { DalyData } from "./data";
import { MockBms, MockBmsState } from "./mockbms";
import { CMD } from "./constants";
import { SerialSingleton } from "./singleton";
import { DalySettings } from "./settings";


/*
 * usage:
 *
 *   read from a real BMS:
 *     node dist/test.js /dev/ttyUSB0 [--board 1] [--baud 9600] [--count 1] [--interval 2000]
 *                                    [--timeout 500] [--retries 3] [--no-extended] [--debug]
 *
 *   read settings instead of realtime data:
 *     node dist/test.js /dev/ttyUSB0 --settings [--board 1] [--debug]
 *
 *   self test against a simulated BMS (no hardware needed):
 *     node dist/test.js --mock [--settings] [--debug]
 */

const { values: args, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        mock: { type: "boolean", default: false },
        settings: { type: "boolean", default: false },
        board: { type: "string", default: "1" },
        baud: { type: "string", default: "9600" },
        count: { type: "string", default: "1" },
        interval: { type: "string", default: "2000" },
        timeout: { type: "string", default: "500" },
        retries: { type: "string", default: "3" },
        "no-extended": { type: "boolean", default: false },
        debug: { type: "boolean", default: false },
    }
});


async function readReal(path: string) {
    const bms = new DalyBms({
        path: path,
        baudRate: parseInt(args.baud!),
        board: parseInt(args.board!),
        timeout: parseInt(args.timeout!),
        retries: parseInt(args.retries!),
        extended: !args["no-extended"],
        debugMode: args.debug,
    });
    bms.setCallbacks(
        msg => console.log("status:", msg),
        err => console.error("error:", err)
    );

    try {
        const count = parseInt(args.count!);
        for (let i = 0; i < count; i++) {
            if (i > 0) await new Promise(r => setTimeout(r, parseInt(args.interval!)));

            const start = Date.now();
            const data = args.settings ? await bms.readSettings() : await bms.readAll();
            console.dir(data, { depth: null, breakLength: 120 });
            console.log(`read took ${Date.now() - start} ms`);
        }
    }
    finally {
        await bms.close();
    }
}


/* ---------------- mock tests ---------------- */

// values taken from a recording of the Daly PC software:
// SaveData/2023年5月9日17_21_46.csv, first row
const csvState: MockBmsState = {
    board: 1,
    totalVoltage: 52.6, gatherVoltage: 52.6, current: 0, soc: 0,
    state: 0, chargeMos: true, dischargeMos: true, bmsLife: 19, remainingCapacity: 0,
    cellVoltages: [
        3.242, 3.239, 3.238, 3.235, 3.235, 3.237, 3.238, 3.332,
        3.333, 3.334, 3.333, 3.336, 3.337, 3.34, 3.338, 3.341,
    ],
    temperatures: [28, 46],
    chargerConnected: false, loadConnected: false, dio: 0, cycles: 146,
    mosTemperatureRaw: 0xFF,
    balancingCells: [],
    alarmBytes: [0, 0, 128, 8, 0, 0, 0, 0],
    activeBalancer: null,
    wakeup: null,
};

// synthetic values, to cover everything the recording does not
const syntheticState: MockBmsState = {
    board: 3,
    totalVoltage: 13.1, gatherVoltage: 13.0, current: -12.3, soc: 87.5,
    state: 2, chargeMos: false, dischargeMos: true, bmsLife: 255, remainingCapacity: 87.512,
    cellVoltages: [3.275, 3.281, 3.266, 3.279],
    temperatures: [-5, 0, 12, 13, 14, 15, 16, 17, 18],
    chargerConnected: true, loadConnected: true, dio: 0b0010_0101, cycles: 1234,
    mosTemperatureRaw: 25 + 40,
    balancingCells: [2, 4],
    alarmBytes: [0b0000_0001, 0, 0, 0b0001_0000, 0b0001_0000, 0b1000_0000, 0, 0x2A],
    activeBalancer: { status: 1, current: -0.8, cell: 3, subVersion: 0x0102 },
    wakeup: [1, 0, 1, 0, 1, 0, 0, 1],
    dropFirst: [CMD.CellVoltageRange, CMD.Temperatures],
    sendAllCellFrames: true,
    noise: true,
};


async function withMock(state: MockBmsState, options: { timeout?: number, retries?: number } = {}) {
    const mock = new MockBms(state);
    const bms = new DalyBms({
        port: await mock.open(),
        board: state.board,
        timeout: options.timeout ?? 200,
        retries: options.retries ?? 3,
        debugMode: args.debug,
    });
    return { mock, bms };
}

// raw settings answers, values in the comments
const hex = (s: string) => Buffer.from(s.replace(/\s/g, ""), "hex");

function textFrames(text: string, frameCount: number, firstFrame = 1, fill = 0x00): Buffer[] {
    return [...Array(frameCount).keys()].map(i => {
        const d = Buffer.alloc(8, fill);
        d[0] = firstFrame + i;
        d.write(text.substring(i * 7, i * 7 + 7), 1, "latin1");
        return d;
    });
}

const settingsAnswers: Partial<Record<number, Buffer[]>> = {
    // 100000 mAh, 3200 mV
    [CMD.RatedValues]: [hex("000186A0 00000C80")],
    // 1 board, 16 cells, 2 NTCs
    [CMD.AcquisitionBoards]: [hex("01 10 00 00 02 00 00 00")],
    // 1234 Ah, 1200 Ah
    [CMD.CumulativeCapacity]: [hex("000004D2 000004B0")],
    // LiFePO4, mode 1, 2024-07-12, 3600 s, 0.5 A
    [CMD.BatteryInfo]: [hex("00 01 18 07 0C 0E10 05")],
    [CMD.FirmwareIndex]: [Buffer.from("DL123456", "latin1")],
    // 0x56 (ip) is not supported
    [CMD.BatteryCode]: textFrames("BATCODE-0123456789-ABCDEFGHIJKL", 5),
    [CMD.SerialNumber]: textFrames("SN-0123456789ABCDEFGHIJKLMNOP", 5),
    // only frame 1 + 2, no second software version
    [CMD.SoftwareVersion]: textFrames("DL-SW-V1.2.3.4", 2),
    [CMD.HardwareVersion]: [
        ...textFrames("DL-HW-V2.0", 2),
        ...textFrames("ABCD", 2, 3, 0xFF),
    ],
    // 3.65 V, 3.75 V, 2.8 V, 2.5 V
    [CMD.CellVoltageLimits]: [hex("0E42 0EA6 0AF0 09C4")],
    // 58.4 V, 60.0 V, 44.8 V, 40.0 V
    [CMD.PackVoltageLimits]: [hex("0248 0258 01C0 0190")],
    // charge 100 A / 150 A (30000 - raw), discharge 150 A / 200 A (raw - 30000)
    [CMD.CurrentLimits]: [hex("7148 6F54 7B0C 7D00")],
    // 55, 60, 0, -5, 60, 65, -10, -20 °C
    [CMD.TemperatureLimits]: [hex("5F 64 28 23 64 69 1E 14")],
    // 100 %, 100 %, 10 %, 5 %
    [CMD.SocLimits]: [hex("03E8 03E8 0064 0032")],
    // 0.3 V, 0.5 V, 10 °C, 15 °C
    [CMD.DifferenceLimits]: [hex("012C 01F4 0A 0F 0000")],
    // 3.4 V, 0.03 V, 3.45 V
    [CMD.BalanceSettings]: [hex("0D48 001E 0D7A 0000")],
    // 500 A, 0.1 mΩ
    [CMD.ShortCircuit]: [hex("01F4 0064 00000000")],
    // 2026-12-28 17:30:05
    [CMD.Rtc]: [hex("1A 0C 1C 11 1E 05 00 00")],
    [CMD.BoardInfo]: [hex("01 00 000000000000")],
    // heat 5 / 10 °C, fan 45 / 40 °C, key logic 0xA5, TC protocol on, 25 mA
    [CMD.ControlSettings]: [hex("2D 32 55 50 A5 A5 0019")],
    [CMD.ActiveBalancerSwitch]: [hex("01 00 000000000000")],
    // 0x68 (active balancer settings) is not supported
    // PYLON via CAN
    [CMD.Inverter]: [hex("01 01 000000000000")],
};

const expectedSettings: DalySettings = {
    board: 1,
    rated: { capacity: 100, voltage: 3.2 },
    acquisitionBoards: { count: 1, cellCounts: [16, 0, 0], temperatureSensorCounts: [2, 0, 0] },
    cumulativeCapacity: { charge: 1234, discharge: 1200 },
    battery: {
        type: "LiFePO4", typeRaw: 0, operationMode: 1,
        productionDate: "2024-07-12", sleepTime: 3600, currentWave: 0.5,
    },
    firmwareIndex: "DL123456",
    batteryCode: "BATCODE-0123456789-ABCDEFGHIJKL",
    serialNumber: "SN-0123456789ABCDEFGHIJKLMNOP",
    ip: null,
    softwareVersion: "DL-SW-V1.2.3.4",
    softwareVersion2: null,
    hardwareVersion: "DL-HW-V2.0",
    hardwareVersion2: "ABCD",
    limits: {
        cellVoltage: { highL1: 3.65, highL2: 3.75, lowL1: 2.8, lowL2: 2.5 },
        packVoltage: { highL1: 58.4, highL2: 60, lowL1: 44.8, lowL2: 40 },
        current: { chargeL1: 100, chargeL2: 150, dischargeL1: 150, dischargeL2: 200 },
        temperature: {
            chargeHighL1: 55, chargeHighL2: 60, chargeLowL1: 0, chargeLowL2: -5,
            dischargeHighL1: 60, dischargeHighL2: 65, dischargeLowL1: -10, dischargeLowL2: -20,
        },
        soc: { highL1: 100, highL2: 100, lowL1: 10, lowL2: 5 },
        difference: { cellVoltageL1: 0.3, cellVoltageL2: 0.5, temperatureL1: 10, temperatureL2: 15 },
    },
    balancing: { startVoltage: 3.4, startDiffVoltage: 0.03, stopVoltage: 3.45 },
    shortCircuit: { current: 500, samplingResistance: 0.1 },
    rtc: "2026-12-28 17:30:05",
    boardInfo: { boardNumber: 1, slaveCount: 0 },
    control: {
        heatingOnTemperature: 5, heatingOffTemperature: 10,
        fanOnTemperature: 45, fanOffTemperature: 40,
        keyLogic: "dmosAndSleep", tcProtocol: true, selfConsumption: 25,
    },
    activeBalancerEnabled: true,
    activeBalancer: null,
    inverter: { protocol: "PYLON", protocolIndex: 1, communication: "CAN" },
};


const tests: [string, () => Promise<void>][] = [

    ["decodes values of the PC software recording", async () => {
        const { bms } = await withMock(csvState);
        const data = await bms.readAll();
        await bms.close();

        const expected: Partial<DalyData> = {
            board: 1,
            totalVoltage: 52.6, gatherVoltage: 52.6, current: 0, soc: 0,
            maxCellVoltage: 3.341, maxCellVoltageCell: 16,
            minCellVoltage: 3.235, minCellVoltageCell: 4,
            maxTemperature: 46, maxTemperatureSensor: 2,
            minTemperature: 28, minTemperatureSensor: 1,
            state: "idle", chargeMos: true, dischargeMos: true, bmsLife: 19, remainingCapacity: 0,
            cellCount: 16, temperatureSensorCount: 2,
            chargerConnected: false, loadConnected: false,
            digitalInputs: [false, false, false, false],
            digitalOutputs: [false, false, false, false],
            cycles: 146, mosTemperature: null,
            cellVoltages: csvState.cellVoltages,
            temperatures: [28, 46],
            balancing: Array(16).fill(false),
            // SOC 0% and 18°C temperature difference
            alarms: ["socLowL2", "temperatureDiffL2"],
            alarmBytes: [0, 0, 128, 8, 0, 0, 0, 0],
            activeBalancer: null,
            wakeup: null,
        };
        assert.deepEqual(data, expected);
    }],

    ["decodes synthetic values (noise, retries, extra frames, extended data)", async () => {
        const { bms } = await withMock(syntheticState);
        const data = await bms.readAll();
        await bms.close();

        const expected: DalyData = {
            board: 3,
            totalVoltage: 13.1, gatherVoltage: 13.0, current: -12.3, soc: 87.5,
            maxCellVoltage: 3.281, maxCellVoltageCell: 2,
            minCellVoltage: 3.266, minCellVoltageCell: 3,
            maxTemperature: 18, maxTemperatureSensor: 9,
            minTemperature: -5, minTemperatureSensor: 1,
            state: "discharging", chargeMos: false, dischargeMos: true,
            bmsLife: 255, remainingCapacity: 87.512,
            cellCount: 4, temperatureSensorCount: 9,
            chargerConnected: true, loadConnected: true,
            digitalInputs: [true, false, true, false],
            digitalOutputs: [false, true, false, false],
            cycles: 1234, mosTemperature: 25,
            cellVoltages: [3.275, 3.281, 3.266, 3.279],
            temperatures: [-5, 0, 12, 13, 14, 15, 16, 17, 18],
            balancing: [false, true, false, true],
            // byte 3 bit 4 and byte 5 bit 7 are not part of the alarm table,
            // byte 6 + 7 are not evaluated at all
            alarms: ["cellOverVoltageL1", "reserved_3_4", "chargeMosAdhesionFault", "reserved_5_7"],
            alarmBytes: [1, 0, 0, 16, 16, 128, 0, 42],
            activeBalancer: { status: 1, current: -0.8, cell: 3, subVersion: 0x0102 },
            wakeup: { key: 1, button: 0, rs485: 1, can: 0, current: 1, relaySwitch: 1 },
        };
        assert.deepEqual(data, expected);
    }],

    ["ignores answers of other boards", async () => {
        const { bms } = await withMock({ ...csvState, board: 2 }, { timeout: 50, retries: 0 });
        const other = new DalyBms({ port: (bms as any).port, board: 1, timeout: 50, retries: 0 });
        await assert.rejects(other.readAll(), TimeoutError);
        await bms.close();
    }],

    ["fails with TimeoutError if the BMS does not answer", async () => {
        const { bms } = await withMock({ ...csvState, silent: true }, { timeout: 50, retries: 2 });
        const start = Date.now();
        await assert.rejects(bms.readAll(), /no answer for 0x90 from BMS 1/);
        // 1 try + 2 retries
        assert.ok(Date.now() - start >= 150);
        await bms.close();
    }],

    ["singleton runs tasks one after another", async () => {
        const singleton = new SerialSingleton();
        const log: string[] = [];
        const task = (name: string, ms: number, fail = false) => async () => {
            log.push(`${name} start`);
            await new Promise(r => setTimeout(r, ms));
            log.push(`${name} end`);
            if (fail) throw new Error(name);
            return name;
        };

        const results = await Promise.allSettled([
            singleton.run(task("a", 30)),
            singleton.run(task("b", 10, true)),
            singleton.run(task("c", 5)),
        ]);
        assert.equal(singleton.inUse, false);
        assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected", "fulfilled"]);
        assert.deepEqual(log, ["a start", "a end", "b start", "b end", "c start", "c end"]);
    }],

    ["settings: decodes all settings (noise, unsupported commands, partial text answers)", async () => {
        const { bms } = await withMock({ ...csvState, settings: settingsAnswers, noise: true },
                                       { timeout: 100 });
        const settings = await bms.readSettings();
        await bms.close();

        assert.deepEqual(settings, expectedSettings);
    }],

    ["settings: everything except 0x50 unsupported, each retried at most once", async () => {
        const { bms } = await withMock(
            { ...csvState, settings: { [CMD.RatedValues]: settingsAnswers[CMD.RatedValues] } },
            { timeout: 50, retries: 3 });
        let requests = 0;
        const write = (bms as any).port.port.write;
        (bms as any).port.port.write = (buf: Buffer) => { requests++; return write(buf); };

        const settings = await bms.readSettings();
        await bms.close();

        assert.deepEqual(settings.rated, { capacity: 100, voltage: 3.2 });
        assert.equal(settings.battery, null);
        assert.equal(settings.softwareVersion, null);
        assert.equal(settings.limits.cellVoltage, null);
        assert.equal(settings.inverter, null);
        // 0x50 once, 23 unsupported commands twice each (1 retry)
        assert.equal(requests, 1 + 23 * 2);
    }],

    ["settings: fails if the BMS does not answer at all", async () => {
        const { bms } = await withMock({ ...csvState, settings: settingsAnswers, silent: true },
                                       { timeout: 50, retries: 1 });
        await assert.rejects(bms.readSettings(), /no answer for 0x50 from BMS 1/);
        await bms.close();
    }],
];


async function runMockTests() {
    let failed = 0;
    for (const [name, test] of tests) {
        try {
            await test();
            console.log(`✔ ${name}`);
        }
        catch (err) {
            failed++;
            console.log(`✘ ${name}`);
            console.error(err);
        }
    }

    if (args.debug || failed === 0) {
        // show what a payload looks like
        const { bms } = await withMock({ ...csvState, settings: settingsAnswers });
        console.dir(args.settings ? await bms.readSettings() : await bms.readAll(),
                    { depth: null, breakLength: 120 });
        await bms.close();
    }

    console.log(failed === 0 ? "\nall tests passed" : `\n${failed} test(s) failed`);
    process.exitCode = failed === 0 ? 0 : 1;
}


if (args.mock) {
    runMockTests();
}
else if (positionals.length === 1) {
    readReal(positionals[0]).catch(err => {
        console.error(err);
        process.exitCode = 1;
    });
}
else {
    console.log("usage: node dist/test.js <serial port> [--board 1] [--baud 9600] [--count 1] [--interval 2000]");
    console.log("                                       [--timeout 500] [--retries 3] [--no-extended] [--settings] [--debug]");
    console.log("       node dist/test.js --mock [--settings] [--debug]");
    process.exitCode = 1;
}
