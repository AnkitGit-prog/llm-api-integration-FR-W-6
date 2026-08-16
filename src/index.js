import express from 'express';
import { z } from 'zod';
import { triageOutputSchema } from './llm/schema.js';
import OpenAI from 'openai';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());

const inputSchema = z.object({
  text: z.string().min(1).max(2000)
});

const client = new OpenAI({
  baseURL: process.env.LLM_BASE_URL,
  apiKey: process.env.LLM_API_KEY,
  timeout: 30000, // 30s timeout (Stage 4)
  maxRetries: 0   // We handle retries manually to avoid blind retries on 400
});

const systemPrompt = fs.readFileSync(path.join(__dirname, '../prompts/triage-v1.md'), 'utf-8');

async function callModelWithRetry(messages, attempt = 1) {
  const maxAttempts = 3;
  const start = Date.now();
  
  try {
    const res = await client.chat.completions.create({
      model: process.env.LLM_MODEL,
      messages,
      temperature: 0.1
    });
    
    return { 
      res, 
      durationMs: Date.now() - start, 
      error: null 
    };
  } catch (err) {
    if (attempt < maxAttempts && (err.status === 429 || err.status >= 500)) {
      // Exponential backoff with jitter
      const jitter = Math.random() * 500;
      const delay = Math.pow(2, attempt) * 1000 + jitter;
      console.warn(`[Retry] API error ${err.status}. Retrying in ${Math.round(delay)}ms...`);
      await new Promise(r => setTimeout(r, delay));
      return callModelWithRetry(messages, attempt + 1);
    }
    return { res: null, durationMs: Date.now() - start, error: err };
  }
}

app.post('/triage', async (req, res) => {
  // Stage 1: Validate Input
  const parseResult = inputSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({ 
      error: "Invalid input", 
      details: parseResult.error.format() 
    });
  }

  const { text } = parseResult.data;

  // Stage 4: Kill Switch
  if (process.env.LLM_ENABLED === 'false') {
    return res.status(503).json({ error: "LLM feature is currently disabled." });
  }

  // Stage 1: Stub Mode
  if (process.env.LLM_STUB === '1') {
    return res.json({
      category: "other",
      urgency: "normal",
      confidence: 1.0,
      reason: "Returned from stub mode."
    });
  }

  let messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: text }
  ];

  // Stage 2 & 3: Call Model and Repair Loop
  let repairCount = 0;
  let finalResult = null;
  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let totalDuration = 0;

  for (let i = 0; i < 2; i++) { // Max 2 tries (1 initial + 1 repair)
    const { res: apiRes, durationMs, error } = await callModelWithRetry(messages);
    totalDuration += durationMs;

    if (error) {
      if (error.status === 408 || error.type === 'timeout') {
        return res.status(504).json({ error: "Model request timed out" });
      }
      return res.status(502).json({ error: "Model provider error", details: error.message });
    }

    if (apiRes && apiRes.usage) {
      totalTokensIn += apiRes.usage.prompt_tokens;
      totalTokensOut += apiRes.usage.completion_tokens;
    }

    let rawText = apiRes.choices[0].message.content;
    
    // Strip markdown JSON fences
    let jsonString = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();

    try {
      const parsedJson = JSON.parse(jsonString);
      const validData = triageOutputSchema.safeParse(parsedJson);

      if (validData.success) {
        finalResult = validData.data;
        break; // Success!
      } else {
        // Validation failed, setup repair retry
        repairCount++;
        if (i === 0) {
          messages.push({ role: "assistant", content: rawText });
          messages.push({ 
            role: "user", 
            content: `Your previous answer was rejected for this reason: ${validData.error.message}. Return only corrected JSON matching the schema.`
          });
        }
      }
    } catch (parseErr) {
      // JSON Parse failed, setup repair retry
      repairCount++;
      if (i === 0) {
        messages.push({ role: "assistant", content: rawText });
        messages.push({ 
          role: "user", 
          content: `Your previous answer was rejected for this reason: Invalid JSON syntax. Return only corrected JSON matching the schema.`
        });
      }
    }

    // If it's the second loop and we still failed, quarantine
    if (i === 1) {
      const quarantineLog = {
        timestamp: new Date().toISOString(),
        promptVersion: 'triage-v1',
        input: text,
        rawOutput: rawText,
        error: "Failed to parse or validate after 1 repair retry"
      };
      fs.appendFileSync(path.join(__dirname, '../logs/quarantine.jsonl'), JSON.stringify(quarantineLog) + '\n');
      
      // Cost Logging for failure
      console.log(JSON.stringify({ 
        event: "llm_call", prompt_version: 'triage-v1', model: process.env.LLM_MODEL, 
        tokens_in: totalTokensIn, tokens_out: totalTokensOut, duration_ms: totalDuration, repair_count: repairCount, status: "failed"
      }));

      return res.status(422).json({ error: "Unprocessable model response" });
    }
  }

  // Cost Logging for success
  console.log(JSON.stringify({ 
    event: "llm_call", prompt_version: 'triage-v1', model: process.env.LLM_MODEL, 
    tokens_in: totalTokensIn, tokens_out: totalTokensOut, duration_ms: totalDuration, repair_count: repairCount, status: "success"
  }));

  // Never return raw model text, only our clean schema data
  return res.json(finalResult);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
