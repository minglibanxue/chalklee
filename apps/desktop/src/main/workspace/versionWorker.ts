import { parentPort } from "node:worker_threads";
import { installQuestionKindUpgrade } from "../../shared/questionBank/settleTypes";
import { runVersionJob, type VersionJob } from "./versions";

if (!parentPort) throw new Error("Document versions need a worker thread.");
installQuestionKindUpgrade();
const port = parentPort;
port.once("message", async (job: VersionJob) => {
  port.postMessage(await runVersionJob(job));
});
