import { NodeAPI } from "node-red";
import { registerReadNode } from "./nodeCommon";


export = function (RED: NodeAPI) {
    registerReadNode(RED, "dalybms-settings",
        bms => bms.readSettings(),
        data => [
            data.rated && `${data.rated.capacity} Ah`,
            data.battery?.type,
            data.softwareVersion,
        ].filter(Boolean).join(" | ") || "ok"
    );
}
