import { parentPort, workerData } from "node:worker_threads";
import { installQuestionKindUpgrade } from "../../shared/questionBank/settleTypes";
import { DocumentQuestionStorage } from "./packedQuestions";
import { paperIndexData, type IndexJob, type PaperMessage } from "./paperIndexData";

if (!parentPort) throw new Error("A paper reader needs a worker thread.");
installQuestionKindUpgrade();
const port = parentPort;
const post = (message: PaperMessage) => port.postMessage(message);
async function read(job: IndexJob) {
  const result = await paperIndexData(job, hashes => new Promise(resolve => {
    if (!hashes.length) { resolve(new Map()); return; }
    port.once("message", resolve);
    post({ hashes });
  }));
  if (!result) throw new Error("Unable to read paper");
  if (job.batch) {
    const storage = new DocumentQuestionStorage();
    const packed = storage.cachePages(storage.index(result.entries));
    port.once("message", receive);
    if (packed) {
      post({ result: { ...result, entries: [], packed } });
      return;
    }
  }
  post({ result });
}

function receive(job: IndexJob) {
  void read(job).catch(() => post({ failed: true }));
}
receive(workerData);
