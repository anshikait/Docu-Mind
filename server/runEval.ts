import { EVAL_DATASET_PATH, EVAL_OUT_DIR } from "./config.js";
import { runEvaluation, TreeSystem } from "./evaluation/evaluator.js";
import { VectorRAG } from "./evaluation/vectorBaseline.js";
import { GeminiLLM } from "./llm/geminiClient.js";
import { VectorlessRAG } from "./pipeline.js";
import { ensureSampleAssets } from "./seedSamples.js";

async function main() {
  await ensureSampleAssets();
  const llm = new GeminiLLM();
  const judge = new GeminiLLM();
  const treeSys = new TreeSystem(new VectorlessRAG(llm, true));
  const vecSys = new VectorRAG(llm);

  console.log("Verifying VectorRAG embedder...");
  const ver = await vecSys.verifyEmbedder();
  console.log(ver.message);

  console.log(`Running evaluation on ${EVAL_DATASET_PATH}...`);
  const { reportMd } = await runEvaluation(
    EVAL_DATASET_PATH,
    [treeSys, vecSys],
    judge,
    5,
    EVAL_OUT_DIR,
    (msg) => console.log(" ", msg)
  );
  console.log("\n" + reportMd);
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
