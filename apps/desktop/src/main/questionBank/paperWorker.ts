import { parentPort, workerData } from "node:worker_threads";
import { installQuestionKindUpgrade } from "../../shared/questionBank/settleTypes";
import { paperIndexData, type IndexJob, type PaperMessage } from "./paperIndexData";

if (!parentPort) throw new Error("A paper reader needs a worker thread.");
installQuestionKindUpgrade();
const port = parentPort;
const job: IndexJob = workerData;
const post = (message: PaperMessage) => port.postMessage(message);
const reading = paperIndexData(job, hashes => new Promise(resolve => {
  port.once("message", resolve);
  post({ hashes });
}));
void reading.then(result => post({ result }), () => post({ failed: true }));
