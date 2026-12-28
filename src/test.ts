
import { parseArgs } from "util";
import assert from "node:assert/strict";
import { DalyBms, TimeoutError } from "./dalybms";
import { DalyData } from "./data";
import { MockBms, MockBmsState } from "./mockbms";
import { CMD } from "./constants";
import { SerialSingleton } from "./singleton";


/*
 * usage:
 *
 *   read from a real BMS:
 *     node dist/test.js /dev/ttyUSB0 [--board 1] [--baud 9600] [--count 1] [--interval 2000]
 *                                    [--timeout 500] [--retries 3] [--no-extended] [--debug]
 *
 *   self test against a simulated BMS (no hardware needed):
 *     node dist/test.js --mock [--debug]
 */

const { values: args, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        mock: { type: "boolean", default: false },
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
            const data = await bms.readAll();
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
        const { bms } = await withMock(csvState);
        console.dir(await bms.readAll(), { depth: null, breakLength: 120 });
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
    console.log("                                       [--timeout 500] [--retries 3] [--no-extended] [--debug]");
    console.log("       node dist/test.js --mock [--debug]");
    process.exitCode = 1;
}
