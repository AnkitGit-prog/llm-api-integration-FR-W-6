import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runEvals() {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf-8'));
  let passed = 0;
  const failed = [];

  console.log(`Running eval for ${cases.length} cases...`);

  for (let i = 0; i < cases.length; i++) {
    const { input, expectedCategory } = cases[i];
    
    try {
      const response = await fetch('http://localhost:3000/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: input })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();

      if (result.category === expectedCategory) {
        passed++;
        console.log(`[PASS] Case ${i+1}: expected '${expectedCategory}', got '${result.category}'`);
      } else {
        failed.push({ input, expected: expectedCategory, actual: result.category, result });
        console.log(`[FAIL] Case ${i+1}: expected '${expectedCategory}', got '${result.category}'`);
      }
    } catch (err) {
      failed.push({ input, expected: expectedCategory, error: err.message });
      console.log(`[ERROR] Case ${i+1}: ${err.message}`);
    }
  }

  console.log(`\nEval Result: ${passed}/${cases.length} passed.`);
  if (failed.length > 0) {
    console.log("Failed cases:");
    console.log(JSON.stringify(failed, null, 2));
  }
}

runEvals();
