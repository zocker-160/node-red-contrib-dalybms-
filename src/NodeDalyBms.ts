import { NodeAPI } from "node-red";
import { registerReadNode } from "./nodeCommon";


export = function (RED: NodeAPI) {
    registerReadNode(RED, "dalybms-read",
        bms => bms.readAll(),
        data => `${data.soc}% | ${data.totalVoltage} V | ${data.current} A`
    );
}
